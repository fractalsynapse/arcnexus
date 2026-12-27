import { fixtureBash } from '../../../architecture/tests/fixtures/activity.js';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { TestContext } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Agent } from '../../../agent/src/index.js';
import { Architecture, type TaskContext } from '../../../architecture/src/index.js';
import { Coordination, Journal } from '../../../coordination/src/index.js';
import { activities, type Milestone, type Plan } from '../../../direction/src/index.js';
import type { ActivityOutcome } from '../../../workflow/src/index.js';
import { ActivationTools } from '../../src/activation-tools.js';
import { git } from '../../src/git.js';
import { foregroundTools, HostTask, steward } from '../../src/index.js';
import { shellCall } from './worker-mcp.js';
import { checkedEdit } from './steward.js';
import { taskCommands } from '../../src/task-commands.js';
const commands = ['arc-edit', 'arc-supplier', 'npm test'];

const remote = 'https://example.com/foreign-handoff.git';
export const diagnostic = 'other.txt(1,1): error TS2345: unfinished foreign consumer migration';
export const answer = '  Foreign consumer migrated.\n\nThe original required checks must pass.  ';
export const question = 'Finish the accepted consumer migration.\nReturn its complete result.';
export const ownedContent = 'Secured caller correction\n';

/** Give both owners explicit accepted criteria and applicable Implementation work. */
function milestone(id: string, owner: string): Milestone {
  return {
    id,
    owner,
    criteria: [
      { id: `${id}-criterion`, description: `Complete ${id} without changing acceptance` },
    ],
    steps: activities.map((activity) => ({
      activity,
      ...(activity === 'implementation' || (activity === 'review' && owner === 'other')
        ? {
            checklist: [
              { id: 'work', criteria: [`${id}-criterion`], expected: 'Satisfy acceptance' },
            ],
          }
        : { checklist: [], inapplicable: 'Outside the controlled scenario' }),
    })),
  };
}

export const requester = milestone('requester', 'owner');
export const supplier = milestone('accepted-migration', 'other');
export const plan: Plan = {
  focus: {
    purpose: 'Sequence accepted foreign work',
    objectives: ['Pass checks'],
    constraints: ['Keep ownership'],
  },
  milestones: [requester, supplier],
};

/** Exercise production steward, request assembly, MCP, Git checkpoints and SQLite with controlled checks. */
export class ForeignHandoffScenario {
  readonly root = mkdtempSync(join(tmpdir(), 'arcnexus-foreign-handoff-'));
  readonly workspace = join(this.root, 'project');
  readonly storage = join(this.root, 'state');
  readonly architecture = new Architecture();
  readonly signal = new AbortController().signal;
  readonly task: HostTask;
  readonly contexts: TaskContext[] = [];
  readonly requests: ReturnType<Architecture['request']>[] = [];
  readonly checks: Array<{ id: string; status: number; log: string }> = [];
  receipt?: unknown;
  mode: 'initial' | 'acknowledge' | 'handoff' | 'review' | 'resume' = 'initial';

  /** Capture a committed isolated project and replace only external model and check execution. */
  constructor(t: TestContext, initialPlan = plan) {
    this.prepareSource();
    this.task = this.admit();
    Object.assign(this.task, { worktree: this.workspace, branch: '7-task', issue: '7' });
    this.task.record({ plan: initialPlan });
    t.mock.method(this.task, 'activate', async (...args: Parameters<HostTask['activate']>) =>
      this.reply(args[1], args[2]),
    );
    t.mock.method(this.task, 'check', async (...args: Parameters<HostTask['check']>) =>
      this.observe(args[0], args[2]),
    );
    t.after(() => {
      this.task.journal.close();
      rmSync(this.root, { recursive: true, force: true });
    });
  }

  /** Admit a real isolated journal with the committed architecture and external evidence storage. */
  private admit() {
    const capture = this.architecture.capture(this.workspace);
    const journal = new Coordination(this.storage).admit(
      remote,
      'Explicit accepted foreign handoff',
    );
    assert(journal instanceof Journal);
    return new HostTask(
      {
        capture,
        common: join(this.workspace, '.git'),
        executable: '',
        base: 'staging',
        fresh: true,
        runtime: { image: 'fixture', base: 'test' },
        storage: this.storage,
      },
      journal.goal,
      journal,
    );
  }

  /** Write complete generic guidance and committed source rather than borrowing live configuration. */
  private prepareSource() {
    mkdirSync(this.workspace);
    git(this.workspace, 'init', '-b', '7-task');
    git(this.workspace, 'config', 'user.name', 'Handoff fixture');
    git(this.workspace, 'config', 'user.email', 'fixture@example.invalid');
    git(this.workspace, 'remote', 'add', 'origin', remote);
    this.write('registry.yaml', { contracts: [] });
    this.write('plan.md', 'Controlled handoff plan');
    this.write('.arc/architecture/project.yaml', {
      id: 'fixture',
      remote,
      contractRegistry: 'registry.yaml',
      planTemplate: 'plan.md',
      capabilities: {
        environments: { host: { bash: fixtureBash(), commands, scripts: [] } },
        groups: {},
        resources: [],
      },
      checks: { environment: 'host', acceptance: [] },
      director: { component: 'guidance', activity: 'planning' },
      council: [{ component: 'guidance', activity: 'review' }],
    });
    this.writeDefinitions();
    git(this.workspace, 'add', '.');
    git(this.workspace, 'commit', '-m', 'Fixture base');
  }

  /** Declare actual roles, profiles, unique ownership and captured commands for request assembly. */
  private writeDefinitions() {
    this.write('.arc/architecture/roles/engineer.yaml', {
      id: 'engineer',
      purpose: 'Correct owned work',
    });
    this.write('.arc/architecture/execution-profiles/controlled.yaml', {
      id: 'controlled',
      model: 'gpt-6.2-sol',
      reasoning: 'high',
      webSearch: 'disabled',
    });
    this.writeOwners();
  }

  /** Capture unique owner scopes and the exact activity grants independently of transport behavior. */
  private writeOwners() {
    const implementation = handoffActivity();
    for (const [id, owns] of Object.entries({
      owner: ['fixture.txt'],
      other: ['other.txt'],
      guidance: ['.arc', 'registry.yaml', 'plan.md'],
    }))
      this.write(`.arc/architecture/components/${id}.yaml`, {
        id,
        owns,
        purpose: `Maintain ${id}`,
        activityFlow: {
          sequence: id === supplier.owner ? ['implementation', 'review'] : ['implementation'],
          requested: [],
        },
        activities: {
          ...(id === 'guidance'
            ? {
                planning: { ...implementation, shell: {}, verification: [] },
                review: { ...implementation, shell: {}, verification: [] },
              }
            : {}),
          implementation,
          ...(id === supplier.owner ? { review: implementation } : {}),
        },
      });
  }

  /** Write fixture data as complete files before source capture. */
  private write(path: string, value: unknown) {
    mkdirSync(dirname(join(this.workspace, path)), { recursive: true });
    writeFileSync(
      join(this.workspace, path),
      typeof value === 'string' ? value : JSON.stringify(value),
    );
  }

  /** Record controlled command outcomes honestly; this is not native confinement or live inference. */
  private observe(id: string, scope: Parameters<HostTask['check']>[2]) {
    const migrated = this.task
      .observations<any>()
      .some(({ editReceipt }) => editReceipt?.path === 'other.txt');
    const status = migrated ? 0 : 23;
    const log = this.task.store(
      'repository-types.log',
      status ? diagnostic : 'Affected repository check passed\n',
    );
    const check = {
      id,
      status,
      log,
      command: 'npm',
      args: ['test'],
      cwd: this.workspace,
      durationMs: 0,
    };
    this.task.note({ check, scope });
    this.checks.push(check);
    return check;
  }

  /** Bind a fresh receipt-owned endpoint to this activation. */
  private endpoint(
    selection: Parameters<HostTask['activate']>[1],
    input: TaskContext,
    actions: ActivationTools,
  ) {
    const { task, signal } = this;
    const grants = task.capture.inspect(selection.component, selection.activity).grants;
    return foregroundTools(task, new Agent(this.architecture))(
      selection,
      {
        task: input,
        signal,
        worktree: this.workspace,
        bindServices: () => actions.commands(),
        prepare: () => taskCommands(task, task, grants, signal, selection),
      },
      () => {},
    );
  }

  /** Build the real request and invoke its advertised tools through the real MCP transport. */
  private async reply(selection: Parameters<HostTask['activate']>[1], input: TaskContext) {
    this.contexts.push(input);
    const request = this.architecture.request(this.task.capture, selection, input);
    this.requests.push(request);
    const actions = new ActivationTools(this.task, selection, input, this.signal);
    const host = await this.endpoint(selection, input, actions);
    const client = new Client({ name: 'controlled-handoff', version: '1' });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(await host.start())));
      assert.deepEqual((await client.listTools()).tools.map((t) => t.name).sort(), [
        'data',
        'service',
        'shell',
      ]);
      await this.act(client);
      if (this.mode === 'review')
        return actions.finish({
          kind: 'repair',
          activity: 'implementation',
          reason: 'Recheck the owned migration after review.',
        });
      return actions.finish({ kind: 'completed', summary: diagnostic, answer: diagnostic });
    } finally {
      await client.close();
      await host.close();
    }
  }

  /** Secure the caller before failure, explicitly hand off, or acknowledge without requesting work. */
  private async act(client: Client) {
    if (this.mode === 'initial') {
      const result = await shellCall(client, 'arc-edit', {
        path: 'fixture.txt',
        expected: null,
        content: ownedContent,
      });
      assert(!result.isError, JSON.stringify(result));
      this.receipt = this.task
        .observations<any>()
        .findLast(({ editReceipt }) => editReceipt)?.editReceipt;
      assert(this.receipt);
      assert.equal(git(this.workspace, 'show', 'HEAD:fixture.txt'), ownedContent.trimEnd());
    }
    if (this.requests.at(-1)!.component === requester.owner)
      if (this.mode === 'handoff' || this.mode === 'resume') await this.refuseForeign(client);
    if (this.mode !== 'handoff') return;
    const result = await shellCall(client, 'arc-supplier', {
      owner: supplier.owner,
      milestone: supplier.id,
      reason: `Required npm test needs ${supplier.criteria[0]!.id}`,
      question,
    });
    assert(!result.isError, JSON.stringify(result));
  }

  /** Refuse foreign writes before and after supplier work without losing bytes or receipts. */
  private async refuseForeign(client: Client) {
    const path = join(this.workspace, 'other.txt');
    const before = git(this.workspace, 'status', '--porcelain');
    const receipts = this.task.observations<any>().filter(({ editReceipt }) => editReceipt);
    const supplied = this.mode === 'resume';
    const result = await shellCall(client, 'arc-edit', {
      path: 'other.txt',
      expected: null,
      content: 'Unauthorized caller write',
    });
    assert(result.isError, JSON.stringify(result));
    assert.match(JSON.stringify(result.content), /captured owners: other/);
    assert.equal(git(this.workspace, 'status', '--porcelain'), before);
    if (supplied) assert.equal(readFileSync(path, 'utf8'), 'Migrated foreign consumer\n');
    else assert.throws(() => readFileSync(path), /ENOENT/);
    assert.deepEqual(
      this.task.observations<any>().filter(({ editReceipt }) => editReceipt),
      receipts,
    );
    assert.equal(this.requests.at(-1)!.component, requester.owner);
    assert.equal(this.requests.at(-1)!.activity, 'implementation');
  }

  /** Activate the selected criterion and activity through the public steward entry. */
  run(selected = requester, activity: 'implementation' | 'review' = 'implementation') {
    return steward(new Agent(this.architecture), this.task, selected, activity, this.signal);
  }

  /** Persist the same supplier feedback and accepted link as Workflow. */
  schedule(outcome: Extract<ActivityOutcome, { kind: 'supplier' }>) {
    const request = { ...outcome, requester: requester.id };
    this.task.record({
      activation: {
        milestone: requester.id,
        owner: requester.owner,
        step: 'implementation',
        index: 2,
        outcome,
      },
    });
    this.task.record({ feedback: request });
    this.task.record({
      plan: { ...plan, milestones: [supplier, requester] },
      supplier: { milestone: supplier.id, request },
    });
    return request;
  }

  /** Apply the accepted supplier's checked contribution and record its complete Workflow return shape. */
  async supply() {
    await this.editSupplier();
    const evidence = [this.task.store('supplier-result.md', answer)];
    this.task.record({
      activation: {
        milestone: supplier.id,
        owner: supplier.owner,
        step: 'implementation',
        index: 2,
        outcome: { kind: 'completed', answer, evidence },
      },
    });
    return evidence;
  }

  /** Secure the other owner's source through its own checked scope and real Git checkpoint. */
  private async editSupplier() {
    const actions = new ActivationTools(
      this.task,
      { component: 'other', activity: 'implementation' },
      { milestone: { id: supplier.id }, acceptance: supplier.criteria },
      this.signal,
    );
    await checkedEdit(actions, {
      path: 'other.txt',
      expected: null,
      content: 'Migrated foreign consumer\n',
    });
  }

  /** Check exact retained receipts, source bytes and accepted identities after either caller route. */
  assertRetained() {
    const receipts = this.task
      .observations<any>()
      .flatMap(({ editReceipt }) => (editReceipt ? [editReceipt] : []));
    assert.deepEqual(
      receipts.filter(({ path }) => path === 'fixture.txt'),
      [this.receipt],
    );
    assert.equal(readFileSync(join(this.workspace, 'fixture.txt'), 'utf8'), ownedContent);
    assert.deepEqual(
      this.task
        .history()
        .findLast((event) => 'plan' in event)
        ?.plan?.milestones.find(({ id }) => id === requester.id),
      requester,
    );
    assert.deepEqual(this.contexts.at(-1)!.acceptance, requester.criteria);
    assert.equal(
      this.task.pendingCheck({ owner: 'owner', activity: 'implementation' })?.expected,
      this.mode === 'resume' ? undefined : 'pass',
    );
  }
}

function handoffActivity() {
  return {
    role: 'engineer',
    profile: 'controlled',
    instructions: 'Use captured commands',
    standards: [],
    shell: { commands },
    environment: 'host',
    data: { resources: [] },
    verification: ['npm test'],
  };
}
