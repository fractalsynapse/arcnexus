import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { TestContext } from 'node:test';
import { stringify } from 'yaml';
import { Architecture, type Capture } from '../../../architecture/src/index.js';
import { Coordination, Journal } from '../../../coordination/src/index.js';
import {
  editFingerprint,
  Execution,
  HostTask,
  saveCheckpoint,
} from '../../../execution/src/index.js';

const remote = 'https://github.com/example/recovered-verification.git';
export const goal = 'Recover checked bytes while preserving the original requirements';
export const answer = '  Keep café and the original boundary.\n\nDo not reinterpret approval.  \n';
export const originalRequirement = 'Preserve checked bytes and the exact human answer';
export const signal = new AbortController().signal;

/** Supply real committed captures, assembled records and durable history without hosted effects. */
export class RecoveredProject {
  readonly directory = mkdtempSync(join(tmpdir(), 'arcnexus-recovered-verification-'));
  readonly root = join(this.directory, 'source');
  readonly storage = join(this.directory, 'state');
  readonly architecture = new Architecture();
  readonly execution = new Execution(
    this.architecture,
    new Coordination(this.storage),
    this.storage,
  );
  readonly original: Capture;
  readonly checkpoint: string;
  task: HostTask;
  private generation = 0;

  /** Commit explicit authority and checked source separately before opening the first assessment. */
  constructor(
    context: TestContext,
    private readonly options: { services?: string[]; check?: string } = {},
  ) {
    mkdirSync(this.root);
    this.git(this.root, 'init', '-b', 'staging');
    this.git(this.root, 'config', 'user.name', 'Verification fixture');
    this.git(this.root, 'config', 'user.email', 'fixture@example.invalid');
    this.git(this.root, 'remote', 'add', 'origin', remote);
    this.configure();
    this.commit(this.root, 'Original staging');
    this.original = this.architecture.capture(this.root);
    this.task = this.open(this.original, this.original, this.original.source.revision);
    this.checkpoint = this.checkpointBytes('secured checked bytes café\nsecond line\n');
    context.after(() => {
      this.task.close();
      rmSync(this.directory, { recursive: true, force: true });
    });
  }

  /** Capture a new staging parent, optionally changing approved bindings or instructions. */
  advance(change: 'base' | 'capture' | 'mapping' | 'required' | 'activity' = 'base') {
    if (change === 'capture')
      this.write('.arc/architecture/roles/auditor.yaml', {
        id: 'auditor',
        instructions: ['Assess recovered ownership and preserve historical authority'],
      });
    if (change === 'mapping') this.project(['node current-tag']);
    if (change === 'required') {
      this.project(['node original-tag', 'node new-tag']);
    }
    if (change === 'activity') {
      this.configureAssessment(['node activity-tag']);
    }
    this.commit(this.root, 'New approved staging capture');
    return this.architecture.capture(this.root);
  }

  /** Reopen the same logical task at another physical path with its actual retained journal. */
  reopen(base = this.original, capture = base, head = this.checkpoint) {
    this.task.finish({
      kind: 'blocked',
      reason: 'Controlled assessment interruption',
      evidence: [],
    });
    this.task.close();
    this.task = this.open(base, capture, head);
    return this.task;
  }

  /** Obtain the production Candidate rather than an assignment-shaped approximation. */
  assemble() {
    return this.execution.assemble(this.task, signal);
  }

  /** Make a changed tree while leaving engineering base and approved capture fixed. */
  changeCandidate() {
    return this.checkpointBytes('corrected checked bytes\n');
  }

  /** Record the source mutation through the same receipt and commit boundary as a steward. */
  private checkpointBytes(content: string) {
    const path = 'checked.txt';
    const { worktree, capture } = this.task;
    assert(worktree);
    this.task.edits('work', 'implementation', [
      { path, expected: editFingerprint(worktree, capture, 'work', path), content },
    ]);
    const checkpoint = saveCheckpoint(this.task);
    assert(checkpoint);
    return checkpoint.head;
  }

  /** Replace installed dependency identity outside the candidate, as a changed assessment environment. */
  environment = 'original';

  /** Change the controlled dependency identity independently of source. */
  changeEnvironment() {
    this.environment = 'changed';
  }

  /** Commit fixture data without depending on global Git identity or a remote network. */
  commit(directory: string, message: string) {
    this.git(directory, 'add', '-A');
    this.git(directory, 'commit', '--allow-empty', '-qm', message);
    return this.git(directory, 'rev-parse', 'HEAD');
  }

  /** Execute local Git as setup and retain complete command output on failure. */
  git(directory: string, ...args: string[]) {
    return execFileSync('git', args, {
      cwd: directory,
      encoding: 'utf8',
      maxBuffer: Infinity,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  }

  /** Write a complete authored declaration before its immutable capture. */
  private write(path: string, value: unknown) {
    const target = join(this.root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, typeof value === 'string' ? value : stringify(value));
  }

  /** Resolve source, owner, profile, role and commands through Architecture.capture. */
  private configure() {
    this.project(['node original-tag']);
    if (this.options.check) this.write('probe.cjs', this.options.check);
    this.write('registry.yaml', { contracts: [] });
    this.write('plan.md', '# Fixture ordered plan\n');
    this.write('baseline.txt', 'Original staging bytes\n');
    const probes = this.options.check ? ['probe.cjs'] : [];
    this.write('.arc/architecture/components/work.yaml', {
      id: 'work',
      activityFlow: { sequence: ['implementation'], requested: [] },
      purpose: 'Own the checked contribution',
      owns: ['.gitattributes', 'checked.txt', 'baseline.txt', ...probes],
      activities: {
        implementation: {
          ...this.actor(),
          instructions: 'Implement',
          shell: { commands: ['arc-edit', 'node'] },
          verification: this.options.check ? ['node probe.cjs'] : [],
        },
        planning: { ...this.actor(), instructions: 'Plan the work' },
      },
    });
    this.write('.arc/architecture/execution-profiles/reviewer.yaml', {
      id: 'reviewer',
      model: 'gpt-6.2-sol',
      reasoning: 'high',
      webSearch: 'disabled',
    });
    this.configureAssessment();
  }

  /** Provide common scoped profile and environment declarations. */
  private actor() {
    return {
      role: 'auditor',
      profile: 'reviewer',
      standards: [],
      environment: 'host',
      shell: { commands: ['node'] },
      data: { resources: [] },
      verification: [],
    };
  }

  /** Declare independent assessment role, profile and read-only activity together. */
  private configureAssessment(verification: string[] = []) {
    this.write('.arc/architecture/components/auditor.yaml', {
      id: 'auditor',
      purpose: 'Independently assess',
      activityFlow: { sequence: [], requested: [] },
      owns: ['.arc', 'registry.yaml', 'plan.md'],
      activities: {
        assessment: {
          ...this.actor(),
          instructions: 'Preserve original requirements',
          verification,
          standards: [],
        },
      },
    });
    this.write('.arc/architecture/roles/auditor.yaml', {
      id: 'auditor',
      instructions: ['Read evidence'],
    });
  }

  /** Declare assembled commands independently of optional owner test suites. */
  private project(acceptance: string[]) {
    this.write('.arc/architecture/project.yaml', {
      id: 'fixture',
      remote,
      contractRegistry: 'registry.yaml',
      planTemplate: 'plan.md',
      director: { component: 'work', activity: 'planning' },
      council: [{ component: 'auditor', activity: 'assessment', requiresResults: true }],
      capabilities: {
        environments: {
          host: {
            services: this.options.services,
            bash: '5.2.15(1)-release',
            commands: ['node', 'arc-edit'],
            scripts: [],
          },
        },
        resources: [],
        groups: {},
      },
      checks: { environment: 'host', acceptance },
    });
  }

  /** Bind each attempt to a real session with base and active authority retained separately. */
  private open(base: Capture, capture: Capture, head: string) {
    const journal = new Coordination(this.storage).admit(remote, goal);
    assert(journal instanceof Journal);
    const task = new HostTask(
      {
        capture: base,
        ...(this.options.check && { runtime: { image: 'fixture', base: 'test' } }),
        common: join(this.root, '.git'),
        executable: '',
        base: 'staging',
        fresh: true,
        storage: this.storage,
      },
      goal,
      journal,
    );
    task.capture = capture;
    task.worktree = this.checkout(head);
    task.branch = '7-task';
    task.issue = '7';
    task.note({
      workspace: journal.run,
      baseRevision: base.source.revision,
      branch: task.branch,
      issue: '7',
    });
    return task;
  }

  /** Move recovered readers to a fresh path while preserving the committed branch fixture. */
  private checkout(head: string) {
    const generation = this.generation++;
    const worktree = join(
      this.directory,
      generation === 0 ? 'initial-checkpoint' : 'assessment-' + generation,
    );
    if (generation === 0) this.git(this.root, 'worktree', 'add', '-b', '7-task', worktree, head);
    else this.git(this.root, 'worktree', 'add', '--detach', worktree, head);
    return worktree;
  }
}
