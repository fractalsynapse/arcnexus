import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { HostAssignment } from '../../../../apps/launcher/src/index.js';
import { assignment } from '../../../../apps/launcher/tests/fixtures/host-assignment.js';
import { fixture } from '../../../../apps/host/tests/fixtures/hosted-workflow.js';
import { Context } from 'cordis';
import { databaseSetupPlugin } from '../../../../apps/db/src/index.js';
import { Capacity } from '../../../capacity/src/index.js';
import { Coordination, WorkflowRequests } from '../../../coordination/src/index.js';
import { openPlatform } from '../../src/index.js';

type RuntimeImage = NonNullable<Parameters<WorkflowRequests['claim']>[0]['runtime']>;

export interface Observation {
  operator: string;
  project: string;
  remote: string;
  provider: string;
  receipt: string;
  revision: string;
  runtime: RuntimeImage;
}

export interface AdmissionBoundary {
  resolveAdmission(request: Request, selection: Observation): Promise<Observation | undefined>;
  validateAdmission(request: Request, observation: Observation): Promise<boolean>;
}

export function boundary(platform: Awaited<ReturnType<typeof openPlatform>>): AdmissionBoundary {
  assert.equal(
    typeof Reflect.get(platform, 'resolveAdmission'),
    'function',
    'Platform must resolve trusted exact assignment admission',
  );
  assert.equal(
    typeof Reflect.get(platform, 'validateAdmission'),
    'function',
    'Platform must revalidate retained assignment observations',
  );
  return platform as typeof platform & AdmissionBoundary;
}

export async function admissionFixture(t: TestContext) {
  const base = await localRepositoryFixture(t);
  const deployment = await deploymentFixture(base);
  const platform = await deployment.open();
  const selected = await platform.context.catalog.add(deployment.config.operator, {
    remote: base.remote,
  });
  const requests = new WorkflowRequests(base.database);
  const caller = { remote: base.remote, principal: deployment.config.operator };
  const receipt = await requests.submit(
    caller,
    randomUUID(),
    { command: 'task_run', goal: 'First independent goal' },
    base.revision,
  );
  const identity: Observation = {
    operator: caller.principal,
    project: selected.id,
    remote: base.remote,
    provider: deployment.config.projects[0]!.provider,
    receipt: receipt.id,
    revision: base.revision,
    runtime: { image: assignment.image.approvedImage, base: assignment.image.base },
  };
  deployment.assignments.set(receipt.id, trustedAssignment(identity, base.project.root));
  return { ...base, ...deployment, platform, identity, requests, caller };
}

/** Bind the committed source to a direct bare remote accepted by trusted checkout. */
async function localRepositoryFixture(t: TestContext) {
  const base = await fixture(t);
  const bare = join(base.project.directory, 'origin.git');
  const remote = pathToFileURL(bare).href;
  const catalog = join(base.project.root, '.arc/architecture/project.yaml');
  writeFileSync(catalog, readFileSync(catalog, 'utf8').replace(base.remote, remote));
  base.project.git('remote', 'set-url', 'origin', remote);
  base.project.git('add', '.arc/architecture/project.yaml');
  base.project.git('commit', '-m', 'Bind admission fixture to local bare repository');
  base.project.git('clone', '--bare', '--', base.project.root, bare);
  const { revision } = base.project.architecture.capture(base.project.root).source;
  await seedIdentity(base, remote);
  return { ...base, remote, revision };
}

/** Admit and cut over the exact new remote before any hosted receipt is submitted. */
async function seedIdentity(base: Awaited<ReturnType<typeof fixture>>, remote: string) {
  const seed = new Coordination(base.project.storage).admit(remote, 'Bare fixture admission');
  assert.ok('record' in seed);
  seed.finish({ kind: 'satisfied' });
  seed.close();
  const setup = new Context();
  await setup.use(databaseSetupPlugin(base.database));
  await setup.databaseSetup.cutover(base.project.storage, remote);
}

function trustedAssignment(identity: Observation, checkout: string): HostAssignment {
  return {
    ...assignment,
    project: identity.project,
    remote: identity.remote,
    revision: identity.revision,
    request: identity.receipt,
    checkout,
  };
}

async function deploymentFixture(base: Awaited<ReturnType<typeof fixture>>) {
  const operator: string = randomUUID();
  const capacity = new Capacity(base.database);
  const provider = await capacity.claim(await capacity.issue(operator), {
    name: 'Assigned provider',
    platform: 'fixture',
  });
  await capacity.decide(operator, provider.id, 'admitted');
  const deployment = new Deployment(base, operator, provider.id);
  return {
    capacity,
    config: deployment.config,
    assignments: deployment.assignments,
    open: () => deployment.open(),
    request: (token?: string) => deployment.request(token),
  };
}

/** Retains independent deployment authority and re-readable local assignments. */
class Deployment {
  readonly token: string = randomUUID();
  readonly assignments = new Map<string, HostAssignment>();
  readonly config;
  readonly file;

  /** Bind real source and admitted provider without accepting request labels. */
  constructor(
    private readonly base: Awaited<ReturnType<typeof fixture>>,
    operator: string,
    provider: string,
  ) {
    this.file = join(base.project.root, 'deployment.json');
    this.config = {
      operator,
      projects: [
        {
          remote: base.remote,
          directory: base.project.root,
          hosted: true,
          provider,
        },
      ],
    };
  }

  /** Reopen Platform so changed deployment configuration is actually observed. */
  async open() {
    writeFileSync(this.file, JSON.stringify(this.config));
    const options = {
      database: this.base.database,
      file: this.file,
      token: this.token,
      assignment: async (selection: Observation) => this.assignments.get(selection.receipt),
    };
    return openPlatform(options);
  }

  /** Supply a credential independently of the observation identity. */
  request(credential: string = this.token) {
    return new Request('http://fixture.local', {
      headers: { authorization: 'Bearer ' + credential },
    });
  }
}
