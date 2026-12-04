import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { parse, stringify } from 'yaml';
import { Context } from 'cordis';
import { Client } from 'pg';
import { databaseSetupPlugin } from '../../../../apps/db/src/index.js';
import {
  Coordination,
  Journal,
  WorkflowRequests,
  hostedProjectCoordination,
  type RequiredCheckAssignment,
} from '../../../coordination/src/index.js';
import { HostTask } from '../../src/index.js';
import { ProductionCheckFixture } from './production-check.js';
import { PostgresqlProvider } from './postgresql-provider.js';

/** Proposed trusted composition, deliberately not represented as an existing product API. */
export interface PreparedCheck {
  assignment: RequiredCheckAssignment;
  owner: { remote: string; worker: string; request: string };
  contributions: Pick<WorkflowRequests, 'completeRequiredCheck'>;
  prepare(
    context: {
      project: string;
      assignment: RequiredCheckAssignment;
      operation: unknown;
    },
    signal: AbortSignal,
  ): Promise<{
    fixture: string;
    socketDirectory: string;
    evidence: string[];
    dispose(): Promise<string[]>;
  }>;
}

/** Construct a genuinely admitted durable contribution independently of the disposable database. */
export class PostgresqlCheckFixture {
  readonly provider = new PostgresqlProvider();
  readonly production: ProductionCheckFixture;
  readonly database = new Client({ connectionString: this.provider.url });
  readonly requests = new WorkflowRequests(this.database);
  readonly owner: PreparedCheck['owner'];
  readonly caller: { remote: string; principal: string };
  task?: HostTask;
  assignment?: RequiredCheckAssignment;
  preparation?: Parameters<PreparedCheck['prepare']>[0];

  /** Register cleanup while leaving retained artifacts in operator-owned storage. */
  constructor(
    t: TestContext,
    private readonly interrupt = false,
  ) {
    this.production = new ProductionCheckFixture(t);
    // Keep authority canonical while the isolated Git transport uses insteadOf.
    const remote = this.production.git('config', '--get', 'remote.origin.url');
    this.owner = { remote, worker: randomUUID(), request: randomUUID() };
    this.caller = { remote, principal: 'execution-native-operator' };
    t.after(async () => {
      await this.database.end();
    });
  }

  /** Migrate, cut over and admit through the same public services used by production. */
  async open() {
    await this.provider.controls();
    this.command();
    this.production.requirePostgresql();
    await this.database.connect();
    await this.migrate();
    await this.claim();
    const coordination = hostedProjectCoordination({
      project: this.owner.remote,
      worker: this.owner.worker,
      request: this.owner.request,
      connectionString: this.provider.url,
    });
    const storage = join(this.provider.storage, this.owner.request);
    mkdirSync(storage, { recursive: true });
    this.task = await this.production.open({
      coordination,
      storage,
      runtime: this.provider.runtime,
    });
    await this.requests.bind(this.owner, this.owner.request, this.task.journal.taskID);
    this.assignment = await this.assign(this.task);
    return this.task;
  }

  /** Establish the independent durable control plane before claiming a receipt. */
  private async migrate() {
    const context = new Context();
    await context.use(databaseSetupPlugin(this.database));
    await context.databaseSetup.migrate();
    const seed = new Coordination(this.production.storage).admit(this.owner.remote, 'Seed check');
    assert(seed instanceof Journal);
    seed.finish({ kind: 'satisfied' });
    seed.close();
    await context.databaseSetup.cutover(this.production.storage, this.owner.remote);
  }

  /** Install the emitted probe and canonical locked dependency inputs before capture. */
  private command() {
    const root = this.production.root;
    for (const name of ['package.json', 'package-lock.json']) {
      writeFileSync(
        join(root, name),
        readFileSync(new URL('../../../../../' + name, import.meta.url)),
      );
    }
    writeFileSync(
      join(root, 'nested/command.mjs'),
      readFileSync(new URL('./postgresql-probe.js', import.meta.url)),
    );
    const operationPath = join(root, '.arc/architecture/operations/fixture-check.yaml');
    const operation = parse(readFileSync(operationPath, 'utf8'));
    if (this.interrupt) operation.args.push('interrupt');
    writeFileSync(operationPath, stringify(operation));
    const path = join(root, '.arc/architecture/components/work.yaml');
    const component = parse(readFileSync(path, 'utf8'));
    component.owns.push('package.json', 'package-lock.json');
    writeFileSync(path, stringify(component));
  }

  /** Capture the actual receipt, source, authority, resolved check and admitted image. */
  private async assign(task: HostTask) {
    return this.requests.assignRequiredCheck(this.owner, {
      id: randomUUID(),
      receipt: this.owner.request,
      execution: task.journal.taskID,
      run: task.journal.run,
      candidate: this.production.git('rev-parse', 'HEAD^{tree}'),
      authority: task.capture.source.revision,
      owner: 'work',
      activity: 'testing',
      check: { operation: 'fixture-check', parameters: { 'disposable-postgresql': true } },
      provider: 'admitted-linux-provider',
      runtime: this.provider.runtime.image,
      fixture: this.provider.ready.fixture,
      attempt: randomUUID(),
    });
  }

  /** Admit the original receipt with its current claim before binding the Host journal. */
  private async claim() {
    const revision = this.production.git('rev-parse', 'HEAD');
    await this.requests.submit(
      this.caller,
      this.owner.request,
      { command: 'task_run', goal: 'Diagnose native checks' },
      revision,
    );
    const claimed = await this.requests.claim({ ...this.owner, revision });
    assert.equal(claimed?.id, this.owner.request);
  }

  /** Supply trusted-only provenance and lifecycle separately from operation arguments. */
  prepared(task: HostTask): PreparedCheck {
    assert(this.assignment);
    return {
      assignment: this.assignment,
      owner: this.owner,
      contributions: this.requests,
      prepare: async (context, signal) => {
        signal.throwIfAborted();
        this.preparation = context;
        const evidence = task.store('postgresql-preparation.json', JSON.stringify(context));
        return {
          fixture: this.provider.ready.fixture,
          socketDirectory: this.provider.socket,
          evidence: [evidence],
          dispose: async () => {
            const refusal = await this.provider.dispose(this.provider.ready.neighbor);
            assert.equal(refusal.outcome, 'owner-mismatch');
            const result = await this.provider.dispose(this.provider.ready.fixture);
            assert.equal(result.outcome, 'stopped');
            await this.provider.stopped();
            return [task.store('postgresql-cleanup.json', JSON.stringify({ refusal, result }))];
          },
        };
      },
    };
  }
}
