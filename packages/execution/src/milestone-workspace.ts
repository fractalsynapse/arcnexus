import { checkoutHistory, stageCheckedTree } from './checkpoint.js';
import { AgentActivityHold } from '../../agent/src/index.js';
import { linkedProducer, type RequestEvent } from './paused-requester.js';
import { receiveDeliveries } from './contribution-commit.js';
import { currentAssignment } from './correction-turns.js';
import { active } from './contribution-context.js';
import { existsSync, mkdirSync, realpathSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { textDigest } from '../../foundation/src/index.js';
import type { Milestone, Plan } from '../../direction/src/index.js';
import { manageDevelopmentServices } from './development-stack.js';
import {
  contributionStatus,
  git,
  previewIndex,
  pendingDependency,
  populateRegistration,
  registeredCheckout,
  requirePrivateCheckout,
  verifyContributionBytes,
} from './git.js';
import type { HostTask } from './index.js';

type Node = Pick<Milestone, 'id' | 'owner'>;
interface Binding extends Node {
  checkpointFrom?: string;
  branch: string;
  base: string;
  run: number;
}
interface Entry extends RequestEvent {
  milestoneIntegrated?: import('./contribution-commit.js').Integration;
  retiringContribution?: string;
  retiredContribution?: string;

  contributionWorkspace?: Binding;
  contributionBranch?: string;
  materializationIntent?: string;
  contributionMaterialized?: string;
  contributionCheckpoint?: { head: string; parent: string };
  contributionConfirmed?: string;
  editIntent?: unknown;
}

export function contributionNode(task: HostTask) {
  return currentContribution(task)?.binding.id ?? currentAssignment();
}

/** Resolve activity-local obligations against the dispatched identity even when another owner is first. */
export function assignedNode(plan: Plan | undefined, completed?: number, explicit?: string) {
  const id = explicit ?? active.getStore()?.binding.id;
  return id ? plan?.milestones.find((node) => node.id === id) : plan?.milestones[completed ?? 0];
}

const leases = new Set<string>();

/** Scope every async continuation to the correct task as well as its milestone. */
export function currentContribution(task: TaskCheckout) {
  const workspace = active.getStore();
  return workspace?.task === task ? workspace : undefined;
}

/** A local checkpoint must never become a confirmed publication for the whole task. */
export function workspaceRecord(task: HostTask, event: object) {
  const scope = currentContribution(task);
  const node = contributionNode(task);
  if (!scope) return node ? { ...event, contributionNode: node } : event;
  const { checkpoint, confirmed, ...rest } = event as Entry;
  return {
    ...rest,
    contributionBranch: scope.branch,
    contributionNode: node,
    ...(checkpoint !== undefined && { contributionCheckpoint: checkpoint }),
    ...(confirmed !== undefined && { contributionConfirmed: confirmed }),
  };
}

/** Scope Git state, while leaving shared outcomes and evidence visible across the task. */
export function workspaceEvents<T>(task: HostTask, history: T[]) {
  const scope = currentContribution(task);
  if (!scope) return history;
  return branchEvents(history, scope.branch);
}

function branchEvents<T>(history: T[], branch: string) {
  return history.map((event) => {
    const record = event as Entry;
    if (record.contributionBranch === branch) {
      if (record.contributionCheckpoint)
        return { ...record, checkpoint: record.contributionCheckpoint } as T;
      if (record.contributionConfirmed)
        return { ...record, confirmed: record.contributionConfirmed } as T;
    } else if (record.checkpoint || record.confirmed || record.editIntent) {
      const { checkpoint, confirmed, editIntent, ...rest } = record;
      return rest as T;
    }
    return event;
  });
}

type Assignment = Node & Pick<Milestone, 'dependsOn' | 'checkpointFrom'>;

/** Read only the confirmed requesting branch, ignoring unrelated parallel activations. */
function dispatchBase(task: HostTask, node: Assignment, history: Entry[]) {
  if (!node.checkpointFrom) return git(task.worktree!, 'rev-parse', 'HEAD');
  const requester = history.find(
    (e) => e.contributionWorkspace?.id === node.checkpointFrom,
  )?.contributionWorkspace;
  if (!requester || requester.owner === node.owner)
    throw Error('Missing independent paused requester');
  const space = new ContributionWorkspace(task, requester);
  if (leases.has(space.path)) throw Error('Active requester cannot supply a checkpoint');
  const relevant = history.filter(
    (e) => !e.contributionBranch || e.contributionBranch === requester.branch,
  );
  const head = linkedProducer(node, branchEvents(relevant, requester.branch));
  if (space.verifiedHead() !== head) throw Error('Changed requester checkpoint');
  return head;
}

function resolveBinding(task: HostTask, node: Assignment, history: Entry[], previous?: Binding) {
  const suffix = textDigest(JSON.stringify([task.taskID, node.id]));
  const branch = task.issue + '-milestone-' + suffix;
  if (
    previous &&
    (previous.branch !== branch ||
      previous.owner !== node.owner ||
      previous.checkpointFrom !== node.checkpointFrom)
  )
    throw Error('Milestone owner or task binding changed');
  const binding = previous ?? {
    id: node.id,
    owner: node.owner,
    base: dispatchBase(task, node, history),
    ...(node.checkpointFrom && { checkpointFrom: node.checkpointFrom }),
    branch,
    run: task.journal.run,
  };
  return binding;
}

/** Resolve and fence the original Git checkout before restoring any activity. */
export function openContribution(task: HostTask, node: Assignment) {
  if (!task.branch || !task.worktree || !task.issue || currentContribution(task))
    throw Error('An independent contribution requires its central task worktree');
  task.journal.assertWriter();
  const history = task.observations<Entry>();
  const previous = history.findLast(
    (event) => event.contributionWorkspace?.id === node.id,
  )?.contributionWorkspace;
  const binding = resolveBinding(task, node, history, previous);
  const { branch } = binding;
  const root = task.capture.source.root;
  const head = git(root, 'for-each-ref', '--format=%(objectname)', 'refs/heads/' + branch);
  if (!previous) {
    if (head) throw Error('Foreign milestone branch');
    task.note({ contributionWorkspace: binding });
  }
  const workspace = new ContributionWorkspace(task, binding);
  workspace.restore(head, history);
  if (previous) workspace.deliveryConflict = receiveDeliveries(workspace, node.dependsOn ?? []);
  return workspace;
}

/** A private branch persists across activity changes, corrections and worker loss. */
export class ContributionWorkspace {
  deliveryConflict?: string;
  private prepared = false;
  private received = false;
  readonly path: string;
  readonly branch: string;

  /** Resolve the worktree from the original dispatch and recorded branch. */
  constructor(
    readonly task: HostTask,
    readonly binding: Binding,
  ) {
    this.branch = binding.branch;
    const folder = workspaceFolder(task, binding.run);
    this.path = join(folder, 'milestone-' + textDigest(this.branch));
  }

  /** Bind execution effects without changing any sibling or parent checkout. */
  async run<T>(work: () => Promise<T>, signal?: AbortSignal) {
    if (leases.has(this.path)) throw Error('Milestone already has an active writer');
    this.task.journal.assertWriter();
    leases.add(this.path);
    try {
      return await active.run(this, async () => {
        this.checkInterruptedEdits();
        if (
          signal &&
          !this.prepared &&
          Object.values(this.task.capture.project.capabilities.environments).some(
            (env) => env.services?.length,
          )
        ) {
          if (!this.task.capture.project.developmentCompose)
            throw new AgentActivityHold(
              'Missing development service provider: configure developmentCompose for the captured project',
              [],
            );
          await this.task.measure('services', () =>
            manageDevelopmentServices(this.task, signal, 'up'),
          );
          this.prepared = true;
        }
        return work();
      });
    } finally {
      leases.delete(this.path);
    }
  }

  /** Release the isolated services after integration and Reflection have both completed. */
  async release(signal: AbortSignal) {
    if (!this.prepared) return;
    await this.run(() =>
      this.task.measure('services', () => manageDevelopmentServices(this.task, signal, 'down')),
    );
    this.prepared = false;
  }

  /** Reconcile interrupted writes under the lease before exposing a resumed dependency. */
  private checkInterruptedEdits() {
    const changed = this.recovering()
      ? this.dirty()
      : this.received && pendingDependency(this.path);
    if (changed)
      verifyContributionBytes(
        this.path,
        previewIndex(this.path, () => stageCheckedTree(this.task)),
        checkoutHistory(this.task, this.binding.id),
      );
  }

  /** Limit strict byte checks to the acknowledged isolated escalation, including restored answers. */
  private recovering() {
    return (
      this.task.config.localExploration &&
      this.task
        .history()
        .some((e) =>
          'recoveredAnswer' in e
            ? e.recoveredAnswer.activation.milestone === this.binding.id
            : 'milestoneTiming' in e &&
              e.milestoneTiming.phase === 'trial' &&
              e.milestoneTiming.node === this.binding.id &&
              e.milestoneTiming.answer,
        )
    );
  }

  /** Include untracked files even when the developer hides them from status. */
  private dirty() {
    const status = contributionStatus(this.path, checkoutHistory(this.task, this.binding.id));
    if (status.split('\0').some((entry) => entry.startsWith('!! ')))
      throw Error('Unrecorded ignored file in contribution');
    return status;
  }

  /** Resolve only a clean, historically recorded contribution under the original task claim. */
  verifiedHead(strict = this.recovering()) {
    if (strict) requirePrivateCheckout(this.task.capture.source.root, this.path);
    const head = this.recordedHead();
    if (strict ? this.dirty() : git(this.path, 'status', '--porcelain'))
      throw Error('Contribution changed after its recorded checkpoint');
    return head;
  }

  /** Check ancestry without admitting worktree contents for use or integration. */
  dependencyHead() {
    this.received = true;
    return this.recordedHead();
  }

  /** Read the committed identity without consuming interrupted edits. */
  private recordedHead() {
    this.task.journal.assertWriter();
    const head = this.head();
    const latest = this.task
      .observations<Entry>()
      .findLast((e) => e.contributionBranch === this.branch && e.contributionCheckpoint);
    if (head !== (latest?.contributionCheckpoint?.head ?? this.binding.base))
      throw Error('Contribution changed after its recorded checkpoint');
    return head;
  }

  /** Read the branch through its own linked checkout, never the caller's process cwd. */
  head() {
    if (
      git(this.path, 'branch', '--show-current') !== this.branch ||
      git(this.path, 'rev-parse', '--path-format=absolute', '--git-common-dir') !==
        git(
          this.task.capture.source.root,
          'rev-parse',
          '--path-format=absolute',
          '--git-common-dir',
        )
    )
      throw Error('Foreign contribution worktree');
    return git(this.path, 'rev-parse', 'HEAD');
  }

  /** Reattach only an intact recorded ref under the original writer claim. */
  attach(expected: string, strict = this.recovering()) {
    this.task.journal.assertWriter();
    const pending = !!strict && this.pendingCheckout(expected);
    if (
      pending &&
      existsSync(this.path) &&
      !existsSync(join(this.path, '.git')) &&
      realpathSync(this.path) === this.path
    )
      rmdirSync(this.path);
    if (strict) requirePrivateCheckout(this.task.capture.source.root, this.path);
    if (!strict && existsSync(this.path)) return;
    const root = this.task.capture.source.root;
    if (git(root, 'rev-parse', 'refs/heads/' + this.branch) !== expected)
      throw Error('Changed contribution branch');
    const here = this.registration(root, expected, pending);
    if (existsSync(this.path)) {
      if (!here || !here.includes('HEAD ' + expected) || this.head() !== expected)
        throw Error('Foreign contribution registration');
      if (pending) this.materialize(expected);
      return;
    }
    const options = here ? ['--force'] : [];
    if (!strict) return void git(root, 'worktree', 'add', ...options, this.path, this.branch);
    if (!pending)
      this.task.note({ contributionBranch: this.branch, materializationIntent: expected });
    git(root, 'worktree', 'add', '--no-checkout', ...options, this.path, this.branch);
    this.materialize(expected);
  }

  /** Recover only the matching Git initialization lock under the journaled intent. */
  private registration(root: string, expected: string, pending: boolean): string[] | undefined {
    const branch = 'branch refs/heads/' + this.branch;
    const here = registeredCheckout(root, this.path, branch);
    if (!here) return;
    if (pending && here.includes('locked initializing') && existsSync(this.path)) {
      if (
        here.includes('HEAD ' + '0'.repeat(expected.length)) &&
        !here.some((value) => value.startsWith('branch '))
      ) {
        git(this.path, 'symbolic-ref', 'HEAD', 'refs/heads/' + this.branch);
        return this.registration(root, expected, pending);
      }
      if (here.includes(branch) && here.includes('HEAD ' + expected) && this.head() === expected) {
        git(root, 'worktree', 'unlock', this.path);
        return this.registration(root, expected, false);
      }
    }
    if (!here.includes(branch) || here.some((field) => field.startsWith('locked')))
      throw Error('Foreign or locked contribution registration');
    return here;
  }

  /** Identify only the unfinished restoration of this branch under the current claim. */
  private pendingCheckout(expected: string) {
    const latest = this.task
      .observations<Entry>()
      .findLast(
        (e) =>
          e.contributionBranch === this.branch &&
          (e.materializationIntent || e.contributionMaterialized),
      );
    if (!latest?.materializationIntent) return false;
    if (latest.materializationIntent !== expected) throw Error('Changed checkout intent');
    return true;
  }

  /** Complete an empty registration or confirm the exact previously rendered checkout. */
  private materialize(expected: string) {
    requirePrivateCheckout(this.path, this.path);
    if (this.head() !== expected) throw Error('Changed contribution branch');
    populateRegistration(this.path, expected);
    if (contributionStatus(this.path, { base: expected, updates: [] }))
      throw Error('Changed materialized checkout');
    this.task.note({ contributionBranch: this.branch, contributionMaterialized: expected });
  }

  /** Recover the write-ahead checkpoint only at its recorded parent or exact saved head. */
  restore(observed: string, history: readonly Entry[]) {
    const { base } = this.binding;
    const { root } = this.task.capture.source;
    const latest = history.findLast(
      (event) => event.contributionBranch === this.branch && event.contributionCheckpoint,
    )?.contributionCheckpoint;
    const expected = latest?.head ?? base;
    if (observed !== expected) {
      if (observed && observed !== latest?.parent)
        throw Error('Milestone branch differs from recorded checkpoint');
      if (!observed && (latest || existsSync(this.path)))
        throw Error('Missing recorded milestone checkpoint');
      git(
        root,
        'update-ref',
        'refs/heads/' + this.branch,
        expected,
        observed || '0'.repeat(base.length),
      );
    }
    this.attach(expected);
    if (this.head() !== expected) throw Error('Unconfirmed milestone checkpoint');
  }
}

/** Only confirmed landings may retire branches. A retry reconciles an interrupted removal. */
export function retireContributions(task: HostTask) {
  const history = task.observations<Entry>();
  const pending = history.flatMap((event) =>
    event.contributionWorkspace ? [event.contributionWorkspace] : [],
  );
  for (const binding of pending) {
    if (history.some((e) => e.retiredContribution === binding.branch)) continue;
    const result = history.findLast(
      (e) => e.milestoneIntegrated?.branch === binding.branch,
    )?.milestoneIntegrated;
    if (
      !result ||
      result.owner !== binding.owner ||
      result.node !== binding.id ||
      result.base !== binding.base
    )
      throw Error('Unconfirmed milestone integration: ' + binding.id);
    const space = new ContributionWorkspace(task, binding);
    retire(
      space,
      result.source,
      history.some((e) => e.retiringContribution === binding.branch),
    );
  }
}

function retire(space: ContributionWorkspace, source: string, resuming: boolean) {
  const { task, path, branch } = space;
  const root = task.capture.source.root;
  const ref = 'refs/heads/' + branch;
  task.journal.assertWriter();
  if (leases.has(path)) throw Error('Active milestone writer during cleanup');
  const current = git(root, 'for-each-ref', '--format=%(objectname)', ref);
  if (current !== source && (!resuming || current))
    throw Error('Changed milestone branch during cleanup');
  if (existsSync(path)) {
    if (space.verifiedHead() !== source) throw Error('Changed integration source');
    if (!resuming) task.note({ retiringContribution: branch });
    git(root, 'worktree', 'remove', path);
  } else if (!resuming) throw Error('Missing milestone checkout before retirement');
  if (current) git(root, 'update-ref', '-d', ref, source);
  task.note({ retiredContribution: branch });
}

/** Derive only the task's own private project storage from trusted identity. */
export function workspaceFolder(task: HostTask, run: number) {
  const project = textDigest(task.capture.source.remote);
  const folder = join(task.config.storage, project, 'runs', String(run));
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  return folder;
}

/** Keep integration and contribution Git bindings separate across concurrent continuations. */
export abstract class TaskCheckout {
  private workspace?: string;
  private integrationBranch?: string;

  /** Resolve this continuation’s assigned checkout. */
  get worktree() {
    return currentContribution(this)?.path ?? this.workspace;
  }

  /** Replace only the central task directory. */
  set worktree(path: string | undefined) {
    if (currentContribution(this)) throw Error('Cannot replace a contribution worktree');
    this.workspace = path;
  }

  /** Bind Git effects to the active contribution or the task itself. */
  get branch() {
    return currentContribution(this)?.branch ?? this.integrationBranch;
  }

  /** Set the task ref outside milestone execution. */
  set branch(branch: string | undefined) {
    if (currentContribution(this)) throw Error('Cannot replace a contribution branch');
    this.integrationBranch = branch;
  }
}
