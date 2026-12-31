export { supplierEpisodes } from './supplier-episodes.js';
export { agentAdmissionPlugin, type AgentAdmission } from './postgres/agent-admission.js';
export { requiredCheckAssignment, requiredCheckResult } from './required-check.js';
import { textDigest as digest } from '../../foundation/src/index.js';
import { createHash } from 'node:crypto';
import type { Context } from 'cordis';
import { sqliteBackend } from './sqlite-store.js';
import { scoredClosure } from './contribution-scorecards.js';
export { engineeringReport } from './contribution-scorecards.js';
import { JournalHistory } from './journal-history.js';
import type { JournalBackend, JournalStore } from './journal-store.js';
import { type StagingIntegration, StagingIntegrationUnavailable } from './staging-integration.js';
export type {
  StagingAttempt,
  StagingBarrier,
  StagingCorrectionBasis,
  StagingLanding,
} from './staging-integration.js';
export { StagingIntegrationUnavailable, type StagingIntegration };
import { journalPath } from './journal-path.js';
import {
  completedRefinementRounds,
  cycleIdentity,
  descendantEvents,
  researchReports,
  verifiedRun,
  findings,
  priorGraph,
  readTimeline,
  readTimelineFile,
  type TimelineWindow,
} from './journal-queries.js';
import type { JournalEvent, RetainedRun } from './journal-types.js';
import { append, finishEvent, isArchitecture, retained, retire } from './journal-retention.js';
export { RunMeasurements } from './measurements.js';
export type { TimelineSlice, TimelineWindow } from './journal-queries.js';
export type { JournalEvent, RetainedRun } from './journal-types.js';
export {
  coordinationDataPlugin,
  importedCoordinationDataPlugin,
  type ResolveJournalProject,
} from './data.js';
export { postgresTimelineChanges } from './postgres/follow.js';
export { importSqliteJournal } from './postgres/import.js';
export { readImportedTimeline } from './postgres/read-timeline.js';
export { hasExecutionRevision } from './postgres/execution-records.js';
export { executionDataPlugin } from './postgres/execution-data.js';
export { projectHistoryDataPlugin } from './postgres/project-history.js';
export { capturedFindings, findingsSelection } from './postgres/project-findings.js';
export { summarizeComponents } from './component-survey.js';
export { summarizeAssessment } from './assessment-comparison.js';
export { retainedEvidenceText } from './postgres/host-evidence.js';
export { reconcileHosted } from './postgres/reconcile.js';
export {
  retainedGitMergeObservation,
  retainGitMergeAcknowledgment,
  claimGitStagingDispatch,
} from './postgres/staging-publisher.js';
export { allowsGitWorkCheckpoint } from './postgres/work-checkpoint.js';
export { prioritizedWorkflowsMigration } from './postgres/prioritized-workflows-schema.js';
export {
  adoptTaskRuntime,
  adoptPlanRuntime,
  taskRuntimeApproval,
  planRuntimeApproval,
  adoptArchitectRuntime,
  architectRuntimeApproval,
} from './postgres/runtime-adoption.js';
export * from './staging-recovery.js';
export type { ArchitectureContinuation } from './architecture-continuation.js';
export {
  operationEvidenceDataPlugin,
  readOperationEvidence,
} from './postgres/operation-evidence.js';
export { WorkflowRequests, type WorkflowGate } from './postgres/workflow-requests.js';
export { hostedProjectCoordination, type HostedProject } from './postgres/session-store.js';
export { cutoverSqliteJournal } from './postgres/cutover.js';
export { importHostedArtifacts } from './postgres/cutover-artifacts.js';
export { timelineChanges, type TimelineChanges } from './timeline-feed.js';

declare module 'cordis' {
  interface Context {
    coordination: Coordination;
  }
}

import { measureHost, type HostPhase } from './host-timing.js';
export type { HostPhase };

/** Store the ordered observations for a single admitted task. */
export class Journal extends JournalHistory {
  private architecture = false;

  /** Bind this writer to the database row claimed at admission. */
  constructor(
    private readonly database: JournalStore,
    run: number,
    readonly goal: string,
    retained?: RetainedRun,
    taskID = digest(goal),
    readonly parent?: number,
  ) {
    super(database, run, taskID, retained);
  }

  /** Compare the writer against the selected backend's exact project binding. */
  belongsTo(key: string) {
    return this.database.key === key;
  }

  /** Signal the hosted execution when its dedicated writer connection is lost. */
  get signal() {
    return this.database.signal;
  }

  /** Confirm the live writer before beginning protected Host effects. */
  assertWriter() {
    this.database.guard(this.run);
  }

  /** Match any retired writer in this task, including one preceding an interrupted recovery. */
  retainsRun(run: number) {
    return (
      !!this.retained &&
      run < this.run &&
      !!this.database
        .prepare('SELECT id FROM runs WHERE id = ? AND task_id = ? AND active = 0')
        .get(run, this.taskID)
    );
  }

  /** Retain the bytes of an artifact registered by this writer. */
  retainArtifact(reference: string, bytes: Buffer) {
    this.assertWriter();
    const registered = this.database
      .prepare("SELECT 1 FROM events WHERE run=? AND json_extract(content, '$.artifact')=?")
      .get(this.run, reference);
    if (!registered) throw new Error('Artifact has no recorded reference in the current attempt');
    this.database.retainArtifact(
      this.taskID,
      reference,
      createHash('sha256').update(bytes).digest('hex'),
      bytes,
    );
  }

  /** Read the authoritative bytes of a retained artifact. */
  readArtifact(reference: string) {
    return this.database.readArtifact(reference);
  }

  /** Check whether original bytes are available without replaying their contents. */
  hasArtifact(reference: string) {
    return this.database.hasArtifact(reference);
  }

  /** A child workflow may not inherit engineering strategy from another objective. */
  priorGraph() {
    if (this.parent == null) return priorGraph(this.database, this.goal, this.taskID);
  }

  /** Bind a captured project-history read to the current database and project. */
  get projectHistory() {
    return this.database.projectHistory?.bind(this.database);
  }

  /** Use the staging fence shared by independent and project-exclusive hosted tasks. */
  get parallelPublication() {
    return Boolean(this.database.stagingIntegration);
  }

  /** Identify the hosting receipt that owns this task's fenced publication. */
  get stagingReceipt() {
    return this.database.stagingReceipt;
  }

  /** Protect a single staging effect with the backend's durable integration boundary. */
  withStagingIntegration<T>(
    integrate: (lease: StagingIntegration) => Promise<T>,
    signal?: AbortSignal,
  ) {
    if (!this.database.stagingIntegration)
      throw new StagingIntegrationUnavailable('No hosted staging integration lease is available');
    return this.database.stagingIntegration(this.run, integrate, signal);
  }

  /** Expose the content identity independently of the logical task identity. */
  get goalID() {
    return digest(this.goal);
  }

  /** Retain operation timings under the same write fence as workflow observations. */
  measure<T>(
    phase: HostPhase,
    work: () => Promise<T>,
    listen?: (frame: JournalEvent) => void,
    contributionNode?: string,
  ) {
    return measureHost(phase, work, (entry) => {
      const frame = this.record(contributionNode ? { ...entry, contributionNode } : entry);
      listen?.(frame);
      return frame;
    });
  }

  /** Append only while the native backend still owns this project. */
  record(event: unknown) {
    // One writer owns this run. Replay its committed prefix before taking the shared lock.
    const observation = scoredClosure(event, () => this.timeline());
    this.database.exec('BEGIN IMMEDIATE');
    try {
      this.database.guard(this.run);
      const frame = append(this.database, this, observation);
      if (isArchitecture(event)) this.architecture = true;
      this.observeTiming(event);
      this.database.exec('COMMIT');
      return frame;
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
  }

  /** Admit one nested session while retaining this live writer and its shared connection. */
  child(goal: string, scope: string, fresh = true): Admission | undefined {
    this.database.exec('BEGIN IMMEDIATE');
    try {
      this.database.guard(this.run);
      const parent = this.database
        .prepare('SELECT active, lease FROM runs WHERE id = ?')
        .get(this.run);
      if (!parent?.active || parent.lease !== this.database.holder())
        throw new Error('Cannot admit a child from an inactive parent or foreign writer');
      const result = claim(this.database, goal, fresh, JSON.stringify([this.taskID, scope]), {
        parent: this.run,
      });
      this.database.exec('COMMIT');
      return result;
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
  }

  /** Read the canonical retained stream for a child phase without opening a second writer or store. */
  childEvents(goal: string, scope: string): readonly unknown[] {
    const task = taskIdentity(digest(goal), JSON.stringify([this.taskID, scope]));
    return retained(this.database, task)?.events ?? [];
  }

  /** Read a child's complete canonical history and every logical descendant across attempts. */
  childTimeline(goal: string, scope: string): JournalEvent[] {
    const task = taskIdentity(digest(goal), JSON.stringify([this.taskID, scope]));
    return descendantEvents(this.database, task);
  }

  /** Store the terminal event and release the lane in one transaction. */
  finish(outcome: unknown) {
    this.database.exec('BEGIN IMMEDIATE');
    try {
      this.database.guard(this.run);
      if (
        this.database
          .prepare('SELECT id FROM runs WHERE parent_id = ? AND active = 1')
          .get(this.run)
      )
        throw new Error('Cannot finish a session with an active child');
      const updated = this.database
        .prepare('UPDATE runs SET active = 0 WHERE id = ? AND active = 1')
        .run(this.run);
      if (!updated.changes) throw new Error('This task already has a terminal outcome');
      const event = finishEvent(this.database, this, outcome, this.architecture);
      this.database.exec('COMMIT');
      return event;
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
  }

  /** Authorize a retained artifact by its original host event in this verified project's store. */
  artifactRecorded(path: string) {
    return Boolean(
      this.database
        .prepare("SELECT 1 FROM events WHERE json_extract(content, '$.artifact') = ? LIMIT 1")
        .get(path),
    );
  }

  /** Read recent observed failures and repairs for architectural assessment without creating another store. */
  findings() {
    return findings(this.database);
  }

  /** Read every completed refinement round across invocations in this verified project's event order. */
  completedRounds(): JournalEvent[] {
    return completedRefinementRounds(this.database);
  }

  /** Retrieve reusable research by owner from the existing append-only journal. */
  researchReports(component: string, id?: string): unknown[] {
    return researchReports(this.database, component, id);
  }

  /** Read the observed verification and delivery events for this revision. */
  verifiedRun(revision: string) {
    return verifiedRun(this.database, revision);
  }

  /** Close the connection. An unfinished task keeps its recorded position and lane. */
  close() {
    if (this.parent === undefined) this.database.close();
  }
}

/** Manage the native SQLite lane for a verified project. */
export class Coordination {
  private readonly backend: JournalBackend;

  /** Bind the native or hosted backend selected by the trusted composition. */
  constructor(private readonly storage: string | JournalBackend) {
    this.backend = typeof storage === 'string' ? sqliteBackend(storage) : storage;
  }

  /** Identify a checkout pinned by a trusted independent Host assignment. */
  get independentHosted() {
    return Boolean(this.backend.independentHosted);
  }

  /** Reopen a protected guide workflow at the exact originally assigned receipt. */
  get exclusiveReceipt() {
    return this.backend.exclusiveReceipt;
  }

  /** Retain the logical root identity when an authorized retry uses a new transport receipt. */
  receiptScope(scope?: string, continuation?: { scopeReceipt?: string | null }) {
    const current = this.exclusiveReceipt;
    if (!current) return scope;
    const receipt = continuation ? continuation.scopeReceipt : current;
    return receipt ? JSON.stringify([receipt, scope]) : scope;
  }

  /** Verify a supplied parent against this project's actual canonical journal file. */
  owns(remote: string, journal: Journal) {
    return journal.belongsTo(this.backend.key(remote));
  }

  /** Replay the project journal without creating, migrating or acquiring a writer. */
  readTaskTimeline(remote: string, task: string, window: TimelineWindow = {}) {
    if (typeof this.storage === 'string')
      return readTimelineFile(journalPath(this.storage, remote), task, window);
    const database = this.backend.open(remote);
    try {
      return readTimeline(database, task, window);
    } finally {
      database.close();
    }
  }

  /** Claim the lane for a goal when the current staging base permits fresh admission. */
  admit(remote: string, goal: string): Admission;

  /** When given a stale checkout, admit only a goal with retained publication evidence. */
  admit(
    remote: string,
    goal: string,
    fresh: boolean,
    scope?: string,
    cycle?: boolean,
  ): Admission | undefined;

  /** Claim the lane and recover a departed writer only for its retained publication. */
  admit(
    remote: string,
    goal: string,
    fresh = true,
    scope?: string,
    cycle = false,
  ): Admission | undefined {
    const database = this.backend.open(remote);
    try {
      database.exec('BEGIN IMMEDIATE');
      database.guard();
      const result = claim(database, goal, fresh, scope, { cycle });
      database.exec('COMMIT');
      if (!(result instanceof Journal)) database.close();
      return result;
    } catch (error) {
      database.close();
      throw error;
    }
  }

  /** Reuse the oldest unfinished round in its namespace or capture a new inventory. */
  round(remote: string, captureInventory: () => string, namespace = 'task') {
    const key = (this.backend.roundPrefix ?? '') + namespace;
    const database = this.backend.open(remote);
    try {
      database.exec('BEGIN IMMEDIATE');
      database.guard();
      const previous = database
        .prepare(
          'SELECT id, inventory FROM rounds WHERE finished = 0 AND namespace = ? ORDER BY id LIMIT 1',
        )
        .get(key);
      const inventory = previous ? String(previous.inventory) : captureInventory();
      const id =
        previous?.id ??
        database
          .prepare('INSERT INTO rounds(inventory, namespace) VALUES (?, ?)')
          .run(inventory, key).lastInsertRowid;
      database.exec('COMMIT');
      return { id: Number(id), inventory };
    } finally {
      database.close();
    }
  }

  /** Close a round only after each goal has a completed outcome. */
  completeRound(remote: string, id: number) {
    const database = this.backend.open(remote);
    try {
      database.exec('BEGIN IMMEDIATE');
      database.guard();
      database.prepare('UPDATE rounds SET finished = 1 WHERE id = ?').run(id);
      database.exec('COMMIT');
    } finally {
      database.close();
    }
  }

  /** Read a completed logical task outcome without taking the project writer lane. */
  completedTask(remote: string, goal: string, scope: string) {
    const database = this.backend.open(remote);
    try {
      const row = database
        .prepare(
          `
        SELECT json_extract(events.content, '$.outcome') AS outcome
        FROM events JOIN runs ON events.run = runs.id
        WHERE runs.task_id = ? AND runs.active = 0
          AND json_extract(events.content, '$.outcome.kind') IN ('merged', 'satisfied')
        ORDER BY events.id DESC LIMIT 1
      `,
        )
        .get(taskIdentity(digest(goal), scope));
      return typeof row?.outcome === 'string' ? row.outcome : undefined;
    } finally {
      database.close();
    }
  }
}

type Admission = Journal | { activeGoal: string; run: number };
type ClaimOptions = { parent?: number; cycle?: boolean };
const activeRun =
  'SELECT id, task_id, goal, lease FROM runs WHERE active = 1 AND parent_id IS NOT DISTINCT FROM ?';

/** Inspect prior evidence and the relevant writer in the same admission transaction. */
function claim(
  database: JournalStore,
  goal: string,
  fresh: boolean,
  scope?: string,
  { parent, cycle = false }: ClaimOptions = {},
): Admission | undefined {
  const goalID = digest(goal);
  const key = taskIdentity(goalID, scope);
  const task = cycle ? cycleIdentity(database, key) : key;
  const active = database.prepare(activeRun).get(parent ?? null);
  if (active && (active.task_id !== task || !database.canReclaim(active.lease)))
    return { activeGoal: String(active.goal), run: Number(active.id) };
  if (!fresh && !retained(database, task)) return undefined;
  if (active) retire(database, Number(active.id));
  const prior = retained(database, task);
  const lease = database.holder();
  const { lastInsertRowid } = database
    .prepare(
      'INSERT INTO runs (goal_id, task_id, goal, active, lease, parent_id) VALUES (?, ?, ?, 1, ?, ?)',
    )
    .run(goalID, task, goal, lease, parent ?? null);
  const journal = new Journal(database, Number(lastInsertRowid), goal, prior, task, parent);
  if (cycle) append(database, journal, { cycle: key });
  if (prior) append(database, journal, { recovering: prior.run });
  return journal;
}

function taskIdentity(goalID: string, scope?: string) {
  return scope === undefined ? goalID : digest(JSON.stringify([scope, goalID]));
}

export function coordinationPlugin(storage: string) {
  return (context: Context) => {
    context.provide('coordination', new Coordination(storage));
  };
}
export type { RequiredCheckAssignment, RequiredCheckResult } from './required-check.js';
