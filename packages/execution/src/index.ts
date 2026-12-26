export { investigationIdentity } from './investigation.js';
import { publishTaskProgress } from './task-records.js';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { textDigest } from '../../foundation/src/index.js';
import type { Agent, ActivationInput } from '../../agent/src/index.js';
import type { ActivitySelection, Capture, TaskContext } from '../../architecture/src/index.js';
import type { HostPhase, Journal, JournalEvent } from '../../coordination/src/index.js';
import type { Candidate } from '../../verification/src/index.js';
import { reconcileCheckpoint, saveCheckpoint } from './checkpoint.js';
import type { TaskEvent, TaskOutcome, TaskSession } from '../../workflow/src/index.js';
import { openGitHubAdapter } from '../../collaboration/src/index.js';
import { activateActor, type ContextRefresh } from './activation.js';
import { callerRevision, inboxIdentity, usedResearch } from './research.js';
import { formatterPreview } from './formatter.js';
import { observePreparedPublication, recoverPrepared } from './prepared-recovery.js';
import { applyEdits, type CheckedEdit, canEdit } from './edits.js';
import { git } from './git.js';
export { verifyIsolation } from './local-draft.js';
import type { HostConfig } from './host-config.js';
import { assertTestingScope } from './testing-red.js';
import { runCheck } from './run-check.js';
import { amendmentOnly, bindObligation } from './obligation.js';
import { pendingStewardCheck, type StewardScope } from './steward-check.js';
import type { CheckScope } from './check.js';
export type { CheckResult, CheckScope } from './check.js';
import { cleanCandidate, ownerReviewObservations } from './review-observations.js';
import { Execution } from './execution.js';
import {
  Clarifications,
  decisionContext,
  type Clarification,
  type ReviewOptions,
} from './clarifications.js';
import { readToolFile } from './tool-files.js';
import { HostArtifacts } from './host-artifacts.js';
import { approvedGuide, recoverArchitectureWrites } from './architecture-edits.js';
import { boundContributor, prepareContributor } from './contributor-import.js';
export { stackReport } from './test-stack-protocol.js';
export { stackCommands, snapshotDigest } from './test-stack.js';
export {
  withResponseCorrections,
  withStewardContribution,
  withTaskConversations,
} from './correction-turns.js';
export { Execution, Clarifications, boundContributor, prepareContributor };
export { siblingInvocation } from './sibling-invocation.js';
export { guestWorkspace, verifyCheckSandbox, environment } from './check-sandbox.js';
export { type CheckedEdit, editFingerprint } from './edits.js';
export { reconcileCheckpoint, saveCheckpoint } from './checkpoint.js';
export { citesVerifiedRun, verifiedGoalRun, type VerifiedGoalRun } from './goal-evidence.js';
export { applicationStorage } from './host-config.js';
export { InvalidCodexResponse } from './codex.js';
export { checkMatches, databaseMount } from './check.js';
export {
  checkpointCheckRequest,
  verifyCheckpointChecks,
  type CheckpointCheckRequest,
} from './checkpoint-checks.js';
export { retainedEvidence } from './context-evidence.js';
export { reflect } from './reflection.js';
/** Carry the admitted authority and one worktree through the workflow. */
export class HostTask implements TaskSession {
  ask?: TaskSession['ask'];
  capture: Capture;
  readonly evidence: string[] = [];
  worktree?: string;
  branch?: string;
  issue?: string;
  timeline?: string;
  readonly #artifacts: HostArtifacts;
  private listener?: (event: JournalEvent) => void;

  /** Bind the session to a captured project and its already claimed journal. */
  constructor(
    readonly config: HostConfig,
    readonly goal: string,
    readonly journal: Journal,
    readonly parent?: HostTask,
    readonly inbox?: { owner: string; question: string },
  ) {
    this.capture = config.capture;
    this.#artifacts = new HostArtifacts(this, this.evidenceDirectory());
    this.#artifacts.restoreEvidence();
  }

  /** Propagate hosted writer loss to every active provider and tool. */
  get signal() {
    return this.journal.signal;
  }

  /** Resolve the exact approved guide from this child's actual architecture-phase ancestor. */
  get guide() {
    return approvedGuide(this);
  }

  /** Read the prior attempt and its immutable worktree location. */
  retainedPublication() {
    const retained = this.journal.retained;
    return retained && { ...retained, worktree: join(this.location(retained.run), 'worktree') };
  }

  /** Record a delivery intent or provider observation through the task journal. */
  note(event: TaskEvent | Record<string, unknown>, detail?: unknown) {
    this.#artifacts.retainCheck(event);
    const recorded = this.journal.record(bindObligation(this, event));
    this.listener?.(detail === undefined ? recorded : { ...recorded, detail });
  }

  /** Subscribe the foreground observer to committed task observations. */
  listen(observer: (event: JournalEvent) => void) {
    this.timeline = 'journal:' + this.taskID;
    this.listener = observer;
  }

  /** Read complete project source or a registered immutable artifact from the requested offset. */
  readFile(path: string, offset = 0) {
    return readToolFile(this, path, offset);
  }

  /** Match actual caller continuity while independent review remains bound to its current capture. */
  inboxScope(selection: ActivitySelection, data: Omit<TaskContext, 'goal' | 'worktree'>) {
    return inboxIdentity(this, selection, data, callerRevision(this, selection));
  }

  /** Read the latest terminal outcome for an exact retained child. */
  childOutcome(goal: string, scope: string) {
    const events = this.journal.childEvents(goal, scope) as Array<{ outcome?: TaskOutcome }>;
    return events.findLast((event) => event?.outcome)?.outcome;
  }

  /** Link Host timings to this task and forward each durable measurement once. */
  measure<T>(phase: HostPhase, work: () => Promise<T>) {
    return this.journal.measure(phase, work, this.listener);
  }

  /** Record Workflow observations through Coordination. */
  record(event: TaskEvent) {
    this.note(event);
  }

  /** Reconcile retained provider documentation independently of the workflow outcome. */
  async documentProgress(outcome: TaskOutcome, signal: AbortSignal) {
    await publishTaskProgress(this, signal, outcome);
  }

  /** Read journaled Workflow checkpoints, including previously published activities. */
  history(): readonly TaskEvent[] {
    const events = this.observations<TaskEvent & { plannerRefresh?: string }>();
    return events.slice(events.findLastIndex((event) => event.plannerRefresh) + 1);
  }

  /** Ask a durable host approval question bound to its exact reviewed proposal and actor scope. */
  async requestDecision(
    selection: ActivitySelection,
    proposal: string,
    question: string,
    signal: AbortSignal,
    options: ReviewOptions & { legacyQuestion?: string } = {},
  ) {
    const assignment = decisionContext(proposal);
    const clarifications = new Clarifications(this, selection, signal);
    question = clarifications.reviewQuestion(assignment, question, options.legacyQuestion);
    await clarifications.decide(assignment, question, {
      ...options,
      accepts: options.accepts ?? ((answer) => /^(approve|skip)$/i.test(answer.trim())),
    });
    const receipt = this.decisionRecord(selection, proposal, question);
    if (!receipt) throw new Error('The human decision has no retained host receipt');
    return receipt;
  }

  /** Read only a host gate bound to this task, captured revision, actor, proposal and exact question. */
  decisionRecord(selection: ActivitySelection, proposal: string, question: string) {
    const scope = inboxIdentity(this, selection, decisionContext(proposal));
    const gate = this.observations<{ clarification?: Clarification }>().findLast(
      ({ clarification }) => clarification?.scope === scope && clarification.question === question,
    )?.clarification;
    if (
      !gate ||
      gate.answer === undefined ||
      !gate.evidence ||
      !this.evidence.includes(gate.evidence) ||
      !this.#artifacts.available(gate.evidence)
    )
      return;
    return { scope, question, answer: gate.answer, evidence: gate.evidence };
  }

  /** Retain the terminal outcome and verified native evidence. */
  finish(outcome: TaskOutcome) {
    this.#artifacts.finish();
    if (this.journal.projectHistory && ['merged', 'satisfied', 'planned'].includes(outcome.kind))
      this.#artifacts.discardScratch();
    const event = this.journal.finish({
      ...outcome,
      evidence: [...new Set([...outcome.evidence, ...this.evidence])],
    });
    this.listener?.(event);
  }

  /** Close the storage connection without removing retained source or evidence. */
  close() {
    this.journal.close();
  }

  /** Read the public task identity used for recoverable hosted issue creation. */
  get taskID() {
    return this.journal.taskID;
  }

  /** Identify the exact goal text for hosted issue history queries. */
  get goalID() {
    return this.journal.goalID;
  }

  /** Read one activity stream across previous attempts and the current writer. */
  observations<T>(source: 'all' | 'current' | 'command' = 'all'): T[] {
    return this.journal.observations(source) as T[];
  }

  /** Materialize a read-only planning snapshot at the captured revision. */
  planningWorkspace(signal: AbortSignal) {
    signal.throwIfAborted();
    this.journal.assertWriter();
    const { source } = this.capture;
    this.recoverMeasureWorkspace();
    const path = join(this.directory(), 'measure-worktree');
    this.note({ measureWorkspace: this.journal.run });
    git(source.root, 'worktree', 'add', '--detach', path, source.revision);
    this.worktree = path;
  }

  /** Remove a detached measurement workspace left by an interrupted attempt. */
  private recoverMeasureWorkspace() {
    const prior = this.observations<{ measureWorkspace?: number }>().findLast(
      ({ measureWorkspace }) => measureWorkspace !== undefined,
    )?.measureWorkspace;
    if (!prior) return;
    const path = join(this.location(prior), 'measure-worktree');
    if (existsSync(path)) {
      if (git(path, 'branch', '--show-current')) throw new Error('Goal measure workspace changed');
      this.worktree = path;
      this.removeWorktree();
    }
  }

  /** Recover the approved base and branch, then create the clean worktree for this attempt. */
  async setupWorkspace(issue: string, signal: AbortSignal) {
    if (this.branch && this.worktree) return;
    this.journal.assertWriter();
    if (!/^\d+$/.test(issue)) throw new Error('Invalid workspace issue');
    const base = this.capture.source.revision;
    this.recoverMeasureWorkspace();
    this.branch = boundContributor(this)?.branch ?? `${issue}-task`;
    this.issue = issue;
    await observePreparedPublication(this, signal);
    const ref = `refs/heads/${this.branch}`;
    await reconcileCheckpoint(this, signal);
    if (await this.recoverWorkspace(signal)) await reconcileCheckpoint(this, signal);
    await recoverPrepared(this, signal);
    await reconcileCheckpoint(this, signal);
    const { root } = this.capture.source;
    if (!git(root, 'for-each-ref', '--format=%(objectname)', ref))
      git(root, 'update-ref', ref, base, '0'.repeat(40));
    this.validateWorkspaceHead(base);
    this.note({ branch: this.branch, issue, workspace: this.journal.run, baseRevision: base });
    this.removeWorktree();
    const worktree = join(this.directory(), 'worktree');
    git(root, 'worktree', 'add', worktree, this.branch);
    this.worktree = worktree;
  }

  /** Preserve and remove an abandoned task-owned workspace before reconstructing it. */
  private async recoverWorkspace(signal: AbortSignal) {
    const previous = this.observations<{ workspace?: number; baseRevision?: string }>().findLast(
      ({ workspace }) => workspace !== undefined,
    );
    if (!previous?.workspace) return;
    const path = join(this.location(previous.workspace), 'worktree');
    if (!existsSync(path)) return;
    if (
      !previous.baseRevision ||
      git(path, 'merge-base', 'HEAD', previous.baseRevision) !== previous.baseRevision
    )
      throw new Error('The retained workspace base changed');
    if (git(path, 'branch', '--show-current') !== this.branch)
      throw new Error('The abandoned worktree belongs to a different branch');
    this.worktree = path;
    await recoverArchitectureWrites(this, signal);
    const saved = saveCheckpoint(this);
    this.removeWorktree();
    return saved;
  }

  /** Check the current branch tip against the last observed durable checkpoint. */
  private validateWorkspaceHead(base: string) {
    const expected = this.observations<{ confirmed?: string }>().findLast(
      ({ confirmed }) => confirmed,
    )?.confirmed;
    const local = git(this.capture.source.root, 'rev-parse', `refs/heads/${this.branch}`);
    if (local !== (expected ?? base))
      throw new Error('The task branch diverged from its recorded checkpoint');
  }

  /** Protect uncommitted authorized edits, then remove only this attempt's worktree. */
  cleanup() {
    if (!this.worktree) this.removeRetainedPublicationWorkspace();
    saveCheckpoint(this);
    this.removeWorktree();
  }

  /** Clean the original task workspace after resuming its already committed publication. */
  private removeRetainedPublicationWorkspace() {
    const events = this.observations<{
      workspace?: number;
      branch?: string;
      publication?: { branch: string; head: string };
    }>();
    const publication = events.findLast(({ publication }) => publication)?.publication;
    const previous = events.findLast(({ workspace }) => workspace !== undefined);
    if (!publication || !previous?.workspace || previous.branch !== publication.branch) return;
    const path = join(this.location(previous.workspace), 'worktree');
    if (!existsSync(path)) return;
    if (
      git(path, 'branch', '--show-current') !== publication.branch ||
      git(path, 'rev-parse', 'HEAD') !== publication.head
    )
      throw new Error('Retained publication worktree changed');
    this.worktree = path;
  }

  /** Remove a clean workspace only after checking that it belongs to application storage. */
  private removeWorktree() {
    if (!this.worktree) return;
    if (!this.worktree.startsWith(this.config.storage + '/'))
      throw new Error('Task worktree lies outside application storage');
    git(this.capture.source.root, 'worktree', 'remove', this.worktree);
    this.worktree = undefined;
  }

  /** Select the captured GitHub provider for this task. */
  provider(signal: AbortSignal) {
    this.journal.assertWriter();
    return openGitHubAdapter(this.capture.source.remote, signal, this.config.github);
  }

  /** Verify the local commit and retained worktree before any new push. */
  validatePublication(branch: string, head: string, parent: string, candidate: string) {
    const { root } = this.capture.source;
    if (
      git(root, 'rev-parse', `refs/heads/${branch}`) !== head ||
      git(root, 'merge-base', head, parent) !== parent ||
      git(root, 'rev-parse', `${head}^{tree}`) !== candidate
    )
      throw new Error('The retained publication branch, parent or tree changed');
  }

  /** Resolve the already-checkpointed head that exactly matches the accepted tree. */
  commit(candidate: Candidate) {
    const worktree = this.worktree;
    if (!worktree || !this.branch || !this.issue) throw new Error('No publication worktree');
    if (
      git(worktree, 'branch', '--show-current') !== this.branch ||
      git(worktree, 'rev-parse', 'HEAD^{tree}') !== candidate.digest ||
      git(worktree, 'status', '--porcelain')
    )
      throw new Error('The candidate or its publication branch changed');
    return {
      worktree,
      branch: this.branch,
      issue: this.issue,
      head: git(worktree, 'rev-parse', 'HEAD'),
    };
  }

  /** Expose a verified formatter path only while a steward worktree is active. */
  get formatPreview() {
    return this.branch ? formatterPreview(this.capture.source.root) : undefined;
  }

  /** Run an actor through the same prepared envelope used by inspection. */
  activate(
    agent: Agent,
    selection: ActivationInput['selection'],
    data: Omit<TaskContext, 'worktree'>,
    signal: AbortSignal,
    refresh?: ContextRefresh,
  ) {
    this.journal.assertWriter();
    return this.measure('activation', () =>
      activateActor(this, agent, selection, data, signal, refresh),
    );
  }

  /** Return the research evidence used by this captured actor activation. */
  researchEvidence(
    selection: ActivationInput['selection'],
    data: Omit<TaskContext, 'goal' | 'worktree'>,
  ) {
    return usedResearch(this, selection, data);
  }

  /** Apply structured edits only in the admitted steward's editable activities. */
  edits(owner: string, activity: string, edits: readonly CheckedEdit[], activation?: string) {
    if (!this.worktree || !canEdit(this.capture, owner, activity) || amendmentOnly(this, owner))
      throw new Error(`Checked edits are unavailable in ${owner}/${activity}`);
    const authority = this.capture.source.revision;
    const observed = applyEdits(this.worktree, this.capture, owner, edits, (editIntent) => {
      if (activity === 'testing') assertTestingScope(this, owner, editIntent);
      this.note({ owner, activity, authority, nativeActivation: activation, editIntent });
    });
    this.note({ owner, activity, edits: observed });
    return observed;
  }

  /** Resolve an unresolved check from the task's retained steward observations. */
  pendingCheck(scope: StewardScope, id?: string) {
    return pendingStewardCheck(this.observations(), scope, id, this.capture);
  }

  /** Bind exact owner observations to the clean checkpoint when the edit history permits it. */
  ownerReviewChecks() {
    return ownerReviewObservations(this.observations(), cleanCandidate(this));
  }

  /** Read reusable research observations from the same project journal. */
  researchReports(owner: string, id?: string) {
    return this.journal.researchReports(owner, id);
  }

  /** Run a declared check and record its real exit, duration and transcript. */
  async check(id: string, signal: AbortSignal, scope?: CheckScope) {
    this.journal.assertWriter();
    return this.measure('verification', () => runCheck(this, id, signal, scope));
  }

  /** Publish complete artifact bytes through the admitted project writer. */
  store(name: string, contents: string) {
    return this.#artifacts.store(name, contents);
  }

  /** Retain the bytes produced by a completed native operation. */
  retainArtifact(reference: string) {
    this.#artifacts.retain(reference);
  }

  /** Restore only immutable artifacts belonging to this execution. */
  restoreArtifact(reference: string, digest: string) {
    this.#artifacts.restore(reference, digest);
  }

  /** Allocate scratch space for an artifact-producing native operation. */
  artifact(name: string) {
    return this.#artifacts.allocate(name);
  }

  /** Keep evidence mounts stable across attempts and isolated from the worktrees. */
  private evidenceDirectory() {
    return join(this.location(this.journal.run), '..', '..', 'evidence', this.taskID);
  }

  /** Use a run-local directory under trusted application storage. */
  private directory() {
    const path = this.location(this.journal.run);
    mkdirSync(path, { recursive: true, mode: 0o700 });
    return path;
  }

  /** Derive artifact locations from the verified project and journal identities. */
  private location(run: number) {
    const project = textDigest(this.capture.source.remote);
    return join(this.config.storage, project, 'runs', String(run));
  }
}
/** Require the execution-owned session at a native service boundary. */
export function hostTask(session: TaskSession): HostTask {
  if (!(session instanceof HostTask)) throw new Error('Task is not admitted by native execution');
  return session;
}
export * from './repository.js';
export { executionPlugin, executionPluginFor } from './execution-plugin.js';
export { steward } from './steward.js';
export type { HoldContext, StewardOutcome } from './hold-context.js';
export { approvedArchitecture } from './architecture-edits.js';
export { approveStewardBatch, verificationPrerequisite } from './steward-approval.js';
export { integrationInputs, verifyOwnerEnvironments } from './verification-prerequisite.js';
export { checkFailureSignature } from './steward-check.js';
export { activityVerificationIDs, requireActivityVerification } from './steward-check.js';
export * from './app-server.js';
export { landedCheckAuthority, stagingAuthority, verifyLandedChecks } from './landed-checks.js';
export { orderedChecks, orderedStageChecks } from './check-order.js';
export { candidateChecks, candidateAuthority } from './guide-checks.js';
export * from './task-records.js';
export { confinedBash } from './bash.js';
export * from './command-checks.js';
export { privateInput, type PostgreSQLBinding } from './postgresql.js';
export * from './project-tools.js';
export { foregroundTools, projectParsers } from './foreground-tools.js';
export { approvedActivityAuthority } from './architecture-adoption.js';
