import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from 'cordis';
import { Client } from 'pg';
import { databaseSetupPlugin } from '../../../../apps/db/src/index.js';
import {
  Coordination,
  Journal,
  WorkflowRequests,
  hostedProjectCoordination,
} from '../../src/index.js';

export type CheckAssignment = {
  id: string;
  receipt: string;
  execution: string;
  run: number;
  candidate: string;
  authority: string;
  owner: string;
  activity: string;
  check: {
    operation: string;
    parameters: { selectors: string[]; 'disposable-postgresql': boolean };
  };
  provider: string;
  runtime: string;
  fixture: string;
  attempt: string;
};
export type CheckResult = { assignment: CheckAssignment; outcome: unknown; artifacts: string[] };

/** Proposed public call shape for CO-29–CO-31; Implementation must export its canonical types. */
export interface RequiredChecks {
  assignRequiredCheck(owner: Owner, assignment: CheckAssignment): Promise<CheckAssignment>;
  completeRequiredCheck(owner: Owner, result: CheckResult): Promise<unknown>;
  requiredChecks(caller: Caller, receipt: string): Promise<CheckResult[]>;
}
type Caller = { remote: string; principal: string };
type Owner = { remote: string; worker: string; request: string };

/** Discover actual public methods after real admission, without manufacturing persistence. */
export function requiredChecks(requests: WorkflowRequests): WorkflowRequests & RequiredChecks {
  assert(
    'completeRequiredCheck' in requests && typeof requests.completeRequiredCheck === 'function',
    'CO-29: real admitted receipt requires public fenced required-check completion',
  );
  assert(
    'requiredChecks' in requests && typeof requests.requiredChecks === 'function',
    'CO-29: required-check results require public retained reads',
  );
  assert(
    'assignRequiredCheck' in requests && typeof requests.assignRequiredCheck === 'function',
    'CO-29: required-check assignment requires a public ownership fence',
  );
  return requests as WorkflowRequests & RequiredChecks;
}

/** Own isolated setup and real hosted sessions; never mutate retained application storage. */
export class RequiredCheckFixture {
  readonly directory = mkdtempSync(join(tmpdir(), 'arc-required-check-'));
  readonly project = 'https://example.invalid/' + randomUUID() + '.git';
  readonly caller = { remote: this.project, principal: 'isolated-test-operator' };
  readonly database: Client;
  readonly journals: Journal[] = [];
  requests: WorkflowRequests;

  /** Bind only the operator supplied isolated database. */
  constructor(readonly url: string) {
    this.database = new Client({ connectionString: url });
    this.requests = new WorkflowRequests(this.database);
  }

  /** Migrate and cut over through the installed public database plugin. */
  async open() {
    await this.database.connect();
    const context = new Context();
    await context.use(databaseSetupPlugin(this.database));
    await context.databaseSetup.migrate();
    const seed = new Coordination(this.directory).admit(
      this.project,
      'Seed required-check project',
    );
    assert(seed instanceof Journal);
    seed.finish({ kind: 'satisfied' });
    seed.close();
    await context.databaseSetup.cutover(this.directory, this.project);
  }

  /** Create the actual receipt, claim, root run and bound logical execution. */
  async admit(goal: string) {
    const id = randomUUID();
    const owner = { remote: this.project, worker: randomUUID(), request: id };
    const request = { command: 'task_run', goal };
    await this.requests.submit(this.caller, id, request, 'required-check-test-candidate');
    const claimed = await this.requests.claim({
      ...owner,
      revision: 'required-check-test-candidate',
    });
    assert.equal(claimed?.id, id);
    const journal = this.journal(owner, goal);
    await this.requests.bind(owner, id, journal.taskID);
    const receipt = await this.requests.read(this.caller, id);
    assert.deepEqual(receipt.request, request);
    assert.equal(receipt.execution, journal.taskID);
    assert.equal(receipt.state, 'running');
    return { owner, journal, receipt };
  }

  /** Start a dedicated hosted journal session using the current receipt claim. */
  journal(owner: Owner, goal: string) {
    const coordination = hostedProjectCoordination({
      project: this.project,
      worker: owner.worker,
      request: owner.request,
      connectionString: this.url,
    });
    const journal = coordination.admit(this.project, goal);
    assert(journal instanceof Journal);
    this.journals.push(journal);
    return journal;
  }

  /** Reclaim the same admitted execution and verify the retired root remains its recovery source. */
  async reclaim(owner: Owner, retained: { execution: string; run: number; goal: string }) {
    const replacement = { ...owner, worker: randomUUID() };
    const receipt = await this.requests.read(this.caller, owner.request);
    assert.equal(
      (await this.requests.claim({ ...replacement, revision: receipt.revision }))?.id,
      owner.request,
    );
    const journal = this.journal(replacement, retained.goal);
    assert.equal(journal.taskID, retained.execution);
    assert.equal(journal.retained?.run, retained.run);
    return journal;
  }

  /** Close all dedicated peers before removing temporary seed storage. */
  async close() {
    for (const journal of this.journals) journal.close();
    await this.database.end();
    rmSync(this.directory, { recursive: true, force: true });
  }
}

/** Distinguishable complete context detects dropped fields and accidental reuse. */
export function assignment(receipt: string, journal: Journal): CheckAssignment {
  return {
    id: randomUUID(),
    receipt,
    execution: journal.taskID,
    run: journal.run,
    candidate: 'candidate-tree-a',
    authority: 'captured-architecture-a',
    owner: 'coordination',
    activity: 'testing',
    check: {
      operation: 'owner-tests',
      parameters: { selectors: [], 'disposable-postgresql': false },
    },
    provider: 'admitted-linux-provider',
    runtime: 'sha256:required-check-runtime',
    fixture: randomUUID(),
    attempt: randomUUID(),
  };
}
