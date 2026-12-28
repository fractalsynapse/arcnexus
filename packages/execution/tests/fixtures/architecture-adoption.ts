import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import fs, { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
import { HostTask, editFingerprint, saveCheckpoint, reconcileCheckpoint } from '../../src/index.js';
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
    kind: 'check' | 'checkpoint' | 'sequence' | 'amendment' = 'check',
    command = 'cat src/service.txt',
    private readonly verifyArchitect = false,
    private readonly staged = false,
  ) {
    this.prepare(kind === 'checkpoint', kind === 'sequence', kind === 'amendment');
    const capture = this.architecture.capture(this.workspace);
    this.parent = this.admit(capture);
    const journal = this.parent.journal.child('Deliver a useful guide', 'delivery');
    assert(journal instanceof Journal);
    this.task = new HostTask({ ...this.parent.config }, journal.goal, journal, this.parent);
    Object.assign(this.task, { worktree: this.workspace, branch: '10-task', issue: '10' });
    this.proposal = this.propose(command);
    this.parent.note({ architectureProposal: { proposal: this.proposal, report: 'fixture' } });
    this.provider(context);
    context.after(() => {
      this.parent.journal.close();
      rmSync(this.root, { recursive: true, force: true });
    });
  }

  /** Control the guest availability probes for deterministic authority and recovery characterization. */
  controlAvailability(context: TestContext) {
    if (process.env.ARCNEXUS_NATIVE_TESTS === '1') return;
    const version = this.task.capture.project.capabilities.environments.host!.bash;
    const local = <T>(path: T) => (path === '/usr/bin/node' ? process.execPath : path);
    const { accessSync } = fs;
    const access = context.mock.method(fs, 'accessSync', (path: fs.PathLike, mode?: number) =>
      accessSync(local(path), mode),
    );
    const spawn = childProcess.spawn;
    const mock = context.mock.method(
      childProcess,
      'spawn',
      (...[command, args, options]: Parameters<typeof childProcess.spawn>) => {
        if (command === '/usr/bin/ldd') return spawn(command, args.map(local), options);
        assert.equal(command, '/usr/bin/bwrap');
        if (args?.at(-1) === '-s') return spawn('/usr/bin/printf', ['%s', version], options);
        assert.equal(args?.at(-2), 'command-availability');
        return spawn('/usr/bin/true', [], options);
      },
    );
    syncBuiltinESMExports();
    context.after(() => {
      mock.mock.restore();
      access.mock.restore();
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

  /** Save and confirm a service edit through the production checkpoint boundary. */
  async commitImplementation(path: string, signal: AbortSignal) {
    const { task, workspace } = this;
    task.edits('service', 'implementation', [
      {
        path,
        expected: editFingerprint(workspace, task.capture, 'service', path),
        content: 'Implemented prerequisite',
      },
    ]);
    saveCheckpoint(task);
    await reconcileCheckpoint(task, signal);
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
  private prepare(checkpoint: boolean, sequence: boolean, amendment: boolean) {
    mkdirSync(this.workspace);
    git(this.workspace, 'init', '-b', '10-task');
    git(this.workspace, 'config', 'user.name', 'Adoption fixture');
    git(this.workspace, 'config', 'user.email', 'fixture@example.invalid');
    git(this.workspace, 'remote', 'add', 'origin', 'https://github.com/example/fixture.git');
    for (const [path, content] of Object.entries(definitions(checkpoint, sequence, amendment)))
      this.write(path, content);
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
        runtime: { image: 'fixture', base: 'test' },
        base: 'staging',
        fresh: true,
        storage,
      },
      journal.goal,
      journal,
    );
  }

  /** Propose exact new declarations and a required check without granting candidate-side authority. */
  private propose(command: string) {
    const changes = this.changes(command);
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

  /** Change the exact command only in the proposed activity. */
  private changes(command: string) {
    const shell = { commands: ['arc-edit', command.split(' ')[0]!] };
    return [this.activityChange('service', 'implementation', shell, command)];
  }

  /** Exercise an approved Architect check on the next authority. */
  private architectVerification() {
    return this.activityChange(
      'architecture',
      'updating',
      { commands: ['cat'] },
      'cat src/service.txt',
    );
  }

  /** Preserve unrelated declarations in the reviewed component. */
  private activityChange(
    owner: string,
    name: string,
    shell: { commands: string[] },
    command: string,
  ) {
    const component = this.task.capture.components[owner]!;
    if (component.activityFlow.verification)
      return {
        path: '.arc/architecture/components/' + owner + '.yaml',
        content: stringify({
          ...component,
          activityFlow: {
            ...component.activityFlow,
            verification: { after: 'review', commands: [command] },
          },
        }),
      };
    const entry = { ...component.activities[name], shell, verification: [command] };
    return {
      path: '.arc/architecture/components/' + owner + '.yaml',
      content: stringify({ ...component, activities: { ...component.activities, [name]: entry } }),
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
  environment: 'host',
  shell: {},
  data: { resources: [] },
  verification: [],
  standards: [],
};

const amendmentFlow = {
  verification: { after: 'review', commands: ['cat src/service.txt'] },
  sequences: {
    clarify: {
      contractOnly: true,
      purpose: 'Clarify',
      sequence: ['implementation', 'review'],
    },
  },
};

function componentDefinition(checkpoint: boolean, sequence: boolean, amendment: boolean) {
  const commands = [{ command: 'npm test -- {owner}', service: 'tests' }];
  const implementation = {
    ...activity,
    shell: { commands: checkpoint ? ['arc-edit', 'npm test'] : ['arc-edit'] },
    verification: checkpoint ? commands : [],
  };
  return (id: string, purpose: string, owns: string[]) =>
    stringify({
      id,
      purpose,
      owns,
      activityFlow: {
        sequence: ['documentation', 'implementation', 'review'],
        requested: [],
        ...(amendment && id === 'service' && amendmentFlow),
        ...(sequence && id === 'client' && { verification: { after: 'review', commands } }),
      },
      activities: { documentation: activity, implementation, review: activity },
    });
}

function definitions(
  checkpoint: boolean,
  sequence: boolean,
  amendment: boolean,
): Record<string, string> {
  const component = componentDefinition(checkpoint, sequence, amendment);
  return {
    ...base,
    '.arc/architecture/components/service.yaml': component('service', 'Provide the service', [
      'src',
    ]),
    '.arc/architecture/components/client.yaml': component('client', 'Consume the service', [
      'client',
    ]),
  };
}

const base = {
  '.arc/architecture/project.yaml': stringify({
    id: 'fixture',
    remote: 'https://github.com/example/fixture.git',
    contractRegistry: 'registry.yaml',
    planTemplate: '.arc/architecture/plan.md',
    director: { component: 'architecture', activity: 'updating' },
    council: [{ component: 'architecture', activity: 'independent' }],
    architect: { component: 'architecture', activity: 'updating' },
    checks: { environment: 'host', amendment: ['cat registry.yaml'], acceptance: [] },
    capabilities: {
      environments: {
        host: {
          bash: childProcess.execFileSync('/usr/bin/bash', ['-c', 'printf %s "$BASH_VERSION"'], {
            encoding: 'utf8',
          }),
          commands: ['arc-edit', 'cat', 'npm test', 'service-check'],
          services: ['tests'],
          scripts: [],
        },
      },
      groups: {},
      resources: [],
    },
  }),
  '.arc/architecture/plan.md': '# Plan\n',
  '.arc/architecture/components/architecture.yaml': stringify({
    id: 'architecture',
    purpose: 'Maintain approved guides',
    owns: ['.arc', 'registry.yaml', 'AGENTS.md'],
    activityFlow: { sequence: ['documentation'], requested: [] },
    activities: { updating: activity, documentation: activity, independent: activity },
  }),
  '.arc/architecture/standards/service-guide.yaml': stringify({
    id: 'service-guide',
    document: 'src/contract.md',
  }),
  '.arc/architecture/roles/engineer.yaml': stringify({
    id: 'engineer',
    purpose: 'Perform engineering',
  }),
  '.arc/architecture/execution-profiles/worker.yaml': stringify({
    id: 'worker',
    model: 'gpt-6.2-sol',
    reasoning: 'medium',
    webSearch: 'disabled',
  }),
};

/** Read the actual command from the adopted authority. */
export function serviceCheck(task: HostTask) {
  return task.capture
    .inspect('service', 'implementation')
    .grants.shell.verification.includes('cat src/service.txt');
}
