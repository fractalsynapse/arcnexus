import type { ArchitectScorecard } from '../../src/architect-scorecard.js';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { Coordination, Journal, type JournalEvent } from '../../src/index.js';

export const suite = { owner: 'coordination', level: 'unit', tags: ['regression'] } as const;

const remote = 'https://example.invalid/descendant-history.git';
const goal = 'Refinement';
const phaseGoal = 'Architect';
const phaseScope = 'round:1:architect';

/** Exercise real nested admissions across connections to one temporary SQLite store. */
class HistoryFixture {
  readonly store: Coordination;
  root: Journal;
  readonly expected: JournalEvent[] = [];

  /** Create an isolated project and release the connection before removing its storage. */
  constructor(t: TestContext) {
    const directory = mkdtempSync(join(tmpdir(), 'arcnexus-descendant-history-'));
    this.store = new Coordination(directory);
    this.root = this.admit();
    t.after(() => {
      this.root.close();
      rmSync(directory, { recursive: true, force: true });
    });
  }

  /** Admit the same unfinished foreground cycle through the public store. */
  admit() {
    const journal = this.store.admit(remote, goal, true, 'refine', true);
    assert(journal instanceof Journal);
    return journal;
  }

  /** Admit a normal nested session and require a real journal. */
  child(parent: Journal, childGoal: string, scope: string) {
    const journal = parent.child(childGoal, scope);
    assert(journal instanceof Journal);
    return journal;
  }

  /** Retain every canonical event of a logical task including recovery observations. */
  collect(journal: Journal) {
    this.expected.push(...journal.timeline());
  }

  /** Finish and reopen the foreground cycle to model an interrupted invocation. */
  reopen() {
    this.root.finish({ kind: 'blocked', reason: 'interrupted' });
    this.root.close();
    this.root = this.admit();
  }
}

/** Populate distinct nested observations, then finish the interrupted first attempt. */
function firstAttempt(fixture: HistoryFixture) {
  const phase = fixture.child(fixture.root, phaseGoal, phaseScope);
  phase.record({ finding: 'architect first finding', answer: 'First line\n\nFull first answer' });
  const task = fixture.child(phase, 'Prerequisite', 'supplier');
  task.record({ finding: 'supplier first finding', profile: 'careful', usage: { input: 123 } });
  task.finish({ kind: 'blocked', reason: 'first attempt' });
  fixture.collect(task);
  phase.finish({ kind: 'blocked', reason: 'pending supplier' });
  fixture.collect(phase);
}

/** Continue both nested logical tasks and preserve their separate terminal observations. */
function continuedAttempt(fixture: HistoryFixture) {
  const phase = fixture.child(fixture.root, phaseGoal, phaseScope);
  phase.record({
    finding: 'architect resumed finding',
    answer: 'Second line\n\nFull second answer',
  });
  const task = fixture.child(phase, 'Prerequisite', 'supplier');
  task.record({ finding: 'supplier resumed finding', profile: 'fast', usage: { output: 47 } });
  const nested = fixture.child(task, 'Nested review', 'review');
  nested.record({ finding: 'nested review finding', answer: 'Complete\nreview answer' });
  nested.finish({ kind: 'satisfied' });
  fixture.collect(nested);
  task.finish({ kind: 'merged', commit: 'delivered-commit' });
  fixture.collect(task);
  phase.finish({ kind: 'planned' });
  fixture.collect(phase);
}

/** Record distinguishable neighboring tasks that must never enter the selected history. */
function otherScopes(fixture: HistoryFixture) {
  for (const scope of ['round:1:plan', 'round:2:architect']) {
    const sibling = fixture.child(fixture.root, phaseGoal, scope);
    const nested = fixture.child(sibling, 'Prerequisite', 'supplier');
    nested.record({ finding: `excluded ${scope}` });
    nested.finish({ kind: 'satisfied' });
    sibling.finish({ kind: 'planned' });
  }
}

/** Compare canonical events once each, irrespective of duplicate timeline collection. */
function uniqueOrdered(events: JournalEvent[]) {
  return [...new Map(events.map((event) => [event.sequence, event])).values()].sort((a, b) =>
    BigInt(a.sequence) < BigInt(b.sequence) ? -1 : 1,
  );
}

/** Verify that later cycles and unrelated roots do not reuse the earlier child's history. */
function assertFreshIsolation(fixture: HistoryFixture) {
  fixture.root.finish({ kind: 'refined' });
  fixture.root.close();
  const unrelated = fixture.store.admit(remote, 'Unrelated root');
  assert(unrelated instanceof Journal);
  unrelated.record({ finding: 'excluded unrelated root' });
  unrelated.finish({ kind: 'satisfied' });
  unrelated.close();
  fixture.root = fixture.admit();
  const fresh = fixture.child(fixture.root, phaseGoal, phaseScope);
  fresh.record({ finding: 'excluded fresh invocation' });
  fresh.finish({ kind: 'planned' });
  const freshExpected = fresh.timeline();
  assert.deepEqual(fixture.root.childTimeline(phaseGoal, phaseScope), freshExpected);
  fixture.root.finish({ kind: 'blocked' });
  fixture.root.close();
  fixture.root = fixture.admit();
  assert.deepEqual(fixture.root.childTimeline(phaseGoal, phaseScope), freshExpected);
}

test('child history includes canonical descendants across retries and excludes other cycles', (t) => {
  const fixture = new HistoryFixture(t);
  firstAttempt(fixture);
  fixture.reopen();
  continuedAttempt(fixture);
  otherScopes(fixture);
  const immediate = fixture.root.childEvents(phaseGoal, phaseScope);
  assert(immediate.some((value) => JSON.stringify(value).includes('architect first finding')));
  assert(!immediate.some((value) => JSON.stringify(value).includes('supplier first finding')));
  assert.deepEqual(
    fixture.root.childTimeline(phaseGoal, phaseScope),
    uniqueOrdered(fixture.expected),
  );
  assertFreshIsolation(fixture);
});

test('Architect keeps interrupted usage and child Reflection across attempts without double counting', (t) => {
  const fixture = new HistoryFixture(t);
  const first = fixture.child(fixture.root, phaseGoal, phaseScope);
  const architect = { component: 'design', activity: 'assess' };
  first.record({ architectureExecution: { revision: 'initial', architect } });
  first.record({ nativeStarted: { ...architect, activation: 'interrupted' } });
  first.finish({ kind: 'blocked' });
  const resumed = fixture.child(fixture.root, phaseGoal, phaseScope);
  assert.equal(resumed.taskID, first.taskID);
  const operation = {
    ...architect,
    name: 'read-file',
    phase: 'completed',
    readPath: '.arc/architecture/components/design.yaml',
  };
  resumed.record({ operation });
  resumed.record({ operation });
  resumed.record({ operation: { ...operation, phase: 'refused', readPath: 'other' } });
  reflectTwice(fixture.child(resumed, 'Independent review', 'review'));
  const event = resumed.finish({ kind: 'failed' });
  assertInterruptedScorecard(event);
  assert.deepEqual(fixture.root.finish({ kind: 'blocked' }).observation, {
    outcome: { kind: 'blocked' },
  });
});

function reflectTwice(child: Journal) {
  const origin = { activation: 'review' };
  child.record({ reflectionPending: { origin } });
  child.record({ reflectionRepair: { origin } });
  child.record({ reflectionFailure: { origin } });
  child.record({ reflectionPending: { origin } });
  const completion = {
    reflectionCompleted: origin.activation,
    stewardProposals: [{ id: 'improvement' }],
  };
  child.record(completion);
  child.record(completion);
  child.finish({ kind: 'satisfied' });
}

function assertInterruptedScorecard(event: JournalEvent) {
  const { architectureScorecard: card } = event.observation as {
    architectureScorecard: ArchitectScorecard;
  };
  assert.equal(card.attempts, 2);
  assert.equal(card.receipt.missingUsage, 1);
  assert.equal(card.receipt.incomplete, 1);
  assert.equal(card.updating.componentFilesRead, 1);
  assert.equal(card.assessment, null);
  assert.equal(card.outcome, 'failed');
  assert.deepEqual(card.reflection, {
    eligible: 1,
    failed: 1,
    unresolvedFailures: 0,
    completed: 1,
    repairs: 1,
    proposals: 1,
  });
}
