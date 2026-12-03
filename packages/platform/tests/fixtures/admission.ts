import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { HostAssignment } from '../../../../apps/launcher/src/index.js';
import { assignment } from '../../../../apps/launcher/tests/fixtures/host-assignment.js';
import { fixture } from '../../../../apps/host/tests/fixtures/hosted-workflow.js';
import { admissionService } from '../../../capacity/tests/fixtures/admission.js';
import { WorkflowRequests } from '../../../coordination/src/index.js';
import type { RuntimeImage } from '../../../foundation/src/index.js';
import { openPlatform } from '../../src/index.js';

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
  const base = await fixture(t);
  const operator = randomUUID();
  const token = randomUUID();
  const capacity = await admissionService(base.database);
  const provider = await capacity.claim(await capacity.issue(operator), {
    name: 'Assigned provider',
    platform: 'fixture',
  });
  await capacity.decide(operator, provider.id, 'admitted');
  const file = join(base.project.root, 'deployment.json');
  const config = {
    operator,
    projects: [
      { remote: base.remote, directory: base.project.root, hosted: true, provider: provider.id },
    ],
  };
  const assignments = new Map<string, HostAssignment>();
  const open = async () => {
    writeFileSync(file, JSON.stringify(config));
    const options = {
      database: base.database,
      file,
      token,
      assignment: async (selection: Observation) => assignments.get(selection.receipt),
    };
    return openPlatform(options);
  };
  const platform = await open();
  const selected = await platform.context.catalog.add(operator, { remote: base.remote });
  const requests = new WorkflowRequests(base.database);
  const caller = { remote: base.remote, principal: operator };
  const receipt = await requests.submit(
    caller,
    randomUUID(),
    { command: 'task_run', goal: 'First independent goal' },
    base.revision,
  );
  const identity: Observation = {
    operator,
    project: selected.id,
    remote: base.remote,
    provider: provider.id,
    receipt: receipt.id,
    revision: base.revision,
    runtime: { image: assignment.image.approvedImage, base: assignment.image.base },
  };
  assignments.set(receipt.id, {
    ...assignment,
    project: selected.id,
    remote: base.remote,
    revision: base.revision,
    request: receipt.id,
    checkout: base.project.root,
  });
  return {
    ...base,
    platform,
    open,
    config,
    assignments,
    identity,
    capacity,
    requests,
    caller,
    request: (credential = token) =>
      new Request('http://fixture.local', {
        headers: { authorization: 'Bearer ' + credential },
      }),
  };
}
