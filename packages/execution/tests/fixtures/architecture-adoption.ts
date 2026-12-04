import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { TestContext } from 'node:test';
import { stringify } from 'yaml';
import { textDigest } from '../../../foundation/src/index.js';
import {
  Architecture,
  architectureGate,
  architectureQuestion,
  prepareArchitectureProposal,
} from '../../../architecture/src/index.js';
import { GitHub } from '../../../collaboration/src/index.js';
import { Coordination, Journal } from '../../../coordination/src/index.js';
import { HostTask } from '../../src/index.js';
import { git } from '../../src/git.js';

/** Supply a complete committed generic architecture, real approval gate and real checkpoint journal. */
export class AdoptionFixture {
  readonly root = mkdtempSync(join(tmpdir(), 'arcnexus-adoption-'));
  readonly workspace = join(this.root, 'project');
  readonly architecture = new Architecture();
  readonly parent: HostTask;
  readonly task: HostTask;
  readonly proposal;
  readonly contract = 'src/contract.md';
  readonly dependent = 'client/contract.md';

  /** Prepare an exactly approved operation/activity update without using the repository's own policy. */
  constructor(
    context: TestContext,
    handler = 'check',
    command = '/usr/bin/true',
    private readonly verifyArchitect = false,
    private readonly staged = false,
  ) {
    this.prepare();
    const capture = this.architecture.capture(this.workspace);
    this.parent = this.admit(capture);
    const journal = this.parent.journal.child('Deliver a useful guide', 'delivery');
    assert(journal instanceof Journal);
    this.task = new HostTask({ ...this.parent.config }, journal.goal, journal, this.parent);
    Object.assign(this.task, { worktree: this.workspace, branch: '10-task', issue: '10' });
    this.proposal = this.propose(handler, command);
    this.parent.note({ architectureProposal: { proposal: this.proposal, report: 'fixture' } });
    this.provider(context);
    context.after(() => {
      this.parent.journal.close();
      rmSync(this.root, { recursive: true, force: true });
    });
  }

  /** Control only the availability subprocess for deterministic authority and recovery characterization. */
  controlAvailability(context: TestContext, status = 0, executable = '/usr/bin/true') {
    const spawn = childProcess.spawn;
    const mock = context.mock.method(
      childProcess,
      'spawn',
      (...[command, args, options]: Parameters<typeof childProcess.spawn>) => {
        assert.equal(command, '/usr/bin/bwrap');
        assert.equal(args?.at(-2), 'operation-availability');
        assert.equal(args?.at(-1), executable);
        return spawn(status === 0 ? '/usr/bin/true' : '/usr/bin/false', [], options);
      },
    );
    syncBuiltinESMExports();
    context.after(() => {
      mock.mock.restore();
      syncBuiltinESMExports();
    });
  }

  /** Record the genuine exact host question and human answer through the normal decision mechanism. */
  async approve(proposal = this.proposal) {
    if (proposal !== this.proposal)
      this.parent.note({ architectureProposal: { proposal, report: 'fixture' } });
    this.parent.ask = async () => 'approve';
    await this.parent.requestDecision(
      this.parent.capture.project.architect!,
      architectureGate(proposal),
      architectureQuestion(proposal),
      new AbortController().signal,
    );
  }

  /** Link the approved guide change to an exact implementation target. */
  implementationProposal(path: string) {
    return prepareArchitectureProposal(this.task.capture, {
      ...this.proposal,
      changes: this.proposal.files,
      implementation: ['Implement the service prerequisite'],
      assignments: [
        {
          id: 'implementation',
          owner: 'service',
          purpose: 'Implement the service prerequisite',
          protectedPaths: [],
          implementationPaths: [path],
          dependsOn: [],
        },
      ],
    });
  }

  /** Add an ordinary committed candidate edit for unauthorized-authority and ownership scenarios. */
  commit(path: string, text: string) {
    this.write(path, text);
    git(this.workspace, 'add', path);
    git(this.workspace, 'commit', '-m', 'Fixture candidate change');
  }

  /** Keep the production approval and checkpoint path while isolating hosted GitHub mutations. */
  private provider(context: TestContext) {
    let head: string | undefined;
    context.mock.method(GitHub.prototype, 'remoteHead', async () => head);
    context.mock.method(GitHub.prototype, 'push', async (_: string, __: string, commit: string) => {
      head = commit;
    });
  }

  /** Build a complete architecture rooted in one real Git repository, with ownership for every file. */
  private prepare() {
    mkdirSync(this.workspace);
    git(this.workspace, 'init', '-b', '10-task');
    git(this.workspace, 'config', 'user.name', 'Adoption fixture');
    git(this.workspace, 'config', 'user.email', 'fixture@example.invalid');
    git(this.workspace, 'remote', 'add', 'origin', 'https://github.com/example/fixture.git');
    for (const [path, content] of Object.entries(definitions)) this.write(path, content);
    this.write('src/service.txt', 'Original implementation');
    const contracts = [this.contract, this.dependent].map((file) => {
      const owner = file === this.contract ? 'service' : 'client';
      const content = `# ${owner}\n`;
      this.write(file, content);
      return { id: owner, owner, stage: 'proposed', file, digest: textDigest(content) };
    });
    this.write('registry.yaml', stringify({ contracts }));
    git(this.workspace, 'add', '.');
    git(this.workspace, 'commit', '-m', 'Fixture authority');
  }

  /** Admit the foreground writer that owns this architecture phase and its sequential child. */
  private admit(capture: ReturnType<Architecture['capture']>) {
    const storage = join(this.root, 'state');
    const journal = new Coordination(storage).admit(capture.source.remote, 'Assess architecture');
    assert(journal instanceof Journal);
    return new HostTask(
      {
        capture,
        common: join(this.workspace, '.git'),
        executable: '',
        base: 'staging',
        fresh: true,
        storage,
      },
      journal.goal,
      journal,
    );
  }

  /** Propose exact new declarations and a required check without granting candidate-side authority. */
  private propose(handler: string, command: string) {
    const changes = this.changes(handler, command);
    if (this.verifyArchitect) changes.push(this.architectVerification());
    return prepareArchitectureProposal(this.task.capture, {
      purpose: 'Make the implemented check available to subsequent activities',
      consequences: ['Service completion requires the actual check result'],
      implementation: [],
      changes,
      ...(this.staged && {
        assignments: [
          {
            id: 'prerequisite',
            owner: 'service',
            purpose: 'Update the service contract',
            protectedPaths: [this.contract],
            implementationPaths: [],
            dependsOn: [],
          },
          {
            id: 'consumer',
            owner: 'client',
            purpose: 'Update the client contract',
            protectedPaths: [this.dependent],
            implementationPaths: [],
            dependsOn: ['prerequisite'],
          },
        ],
      }),
    });
  }

  /** Construct the complete operation and activity bytes that the fixture human actually reviews. */
  private changes(handler: string, command: string) {
    const component = this.task.capture.components.service!;
    const operation = {
      id: 'service-check',
      category: 'build',
      tool: handler,
      command,
      network: false,
    };
    return [
      {
        path: '.arc/architecture/operations/service-check.yaml',
        content: stringify(operation),
      },
      {
        path: '.arc/architecture/components/service.yaml',
        content: stringify({
          ...component,
          activities: {
            ...component.activities,
            implementation: {
              ...component.activities.implementation,
              operations: [...component.activities.implementation!.operations, 'service-check'],
              verification: ['service-check'],
            },
          },
        }),
      },
    ];
  }

  /** Have the exact proposal install its own completion gate on the selected Architect activity. */
  private architectVerification() {
    const architect = this.task.capture.components.architecture!;
    return {
      path: '.arc/architecture/components/architecture.yaml',
      content: stringify({
        ...architect,
        activities: {
          updating: {
            ...architect.activities.updating,
            operations: ['service-check'],
            verification: ['service-check'],
          },
        },
      }),
    };
  }

  /** Write authored fixture bytes without an overlay source or simulated capture. */
  private write(path: string, content: string) {
    mkdirSync(dirname(join(this.workspace, path)), { recursive: true });
    writeFileSync(join(this.workspace, path), content);
  }
}

const activity = {
  role: 'engineer',
  profile: 'worker',
  instructions: 'Perform the accepted responsibility.',
  operations: [],
  standards: [],
};

const definitions: Record<string, string> = {
  '.arc/architecture/project.yaml': stringify({
    id: 'fixture',
    remote: 'https://github.com/example/fixture.git',
    contractRegistry: 'registry.yaml',
    planTemplate: '.arc/architecture/plan.md',
    director: { component: 'architecture', activity: 'updating' },
    verifier: { component: 'architecture', activity: 'updating' },
    architect: { component: 'architecture', activity: 'updating' },
    checks: { acceptance: [] },
  }),
  '.arc/architecture/plan.md': '# Plan\n',
  '.arc/architecture/components/architecture.yaml': stringify({
    id: 'architecture',
    purpose: 'Maintain approved guides',
    owns: ['.arc', 'registry.yaml', 'AGENTS.md'],
    activityFlow: { sequence: [], requested: [] },
    activities: { updating: activity },
  }),
  '.arc/architecture/components/service.yaml': stringify({
    id: 'service',
    purpose: 'Provide the service',
    owns: ['src'],
    activityFlow: { sequence: ['documentation', 'implementation', 'review'], requested: [] },
    activities: {
      documentation: activity,
      implementation: { ...activity, operations: ['checked-edit'] },
      review: activity,
    },
  }),
  '.arc/architecture/components/client.yaml': stringify({
    id: 'client',
    purpose: 'Consume the service',
    owns: ['client'],
    activityFlow: { sequence: ['documentation', 'review'], requested: [] },
    activities: { documentation: activity, review: activity },
  }),
  '.arc/architecture/standards/service-guide.yaml': stringify({
    id: 'service-guide',
    document: 'src/contract.md',
  }),
  '.arc/architecture/operations/checked-edit.yaml': stringify({
    id: 'checked-edit',
    category: 'edit',
    tool: 'edit',
  }),
  '.arc/architecture/roles/engineer.yaml': stringify({
    id: 'engineer',
    purpose: 'Perform engineering',
  }),
  '.arc/architecture/execution-profiles/worker.yaml': stringify({
    id: 'worker',
    model: 'fixture-provider',
    reasoning: 'medium',
    webSearch: 'disabled',
    operationCategories: ['build', 'edit'],
  }),
};
