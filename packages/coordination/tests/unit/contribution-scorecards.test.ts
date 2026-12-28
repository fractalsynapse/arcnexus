import { DatabaseSync } from 'node:sqlite';
import { journalPath } from '../../src/journal-path.js';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { Coordination, Journal, engineeringReport } from '../../src/index.js';

export const suite = { owner: 'coordination', level: 'unit', tags: ['regression'] } as const;
function verifyUnlocked(t: TestContext, journal: Journal, path: string) {
  const sibling = new DatabaseSync(path);
  t.after(() => sibling.close());
  const read = journal.timeline.bind(journal);
  t.mock.method(journal, 'timeline', () => {
    sibling.exec('BEGIN IMMEDIATE; ROLLBACK');
    return read();
  });
}

function start(t: TestContext, probeLock = false) {
  const storage = mkdtempSync(join(tmpdir(), 'scorecards-'));
  t.after(() => rmSync(storage, { recursive: true, force: true }));
  const remote = 'https://example.invalid/warehouse.git';
  const journal = new Coordination(storage).admit(remote, 'Keep stock accurate');
  assert(journal instanceof Journal);
  t.after(() => journal.close());
  const milestones = [
    { id: 'sku', owner: 'index' },
    { id: 'billing', owner: 'pricing' },
    { id: 'report', owner: 'ledger', dependsOn: ['sku'] },
  ];
  journal.record({
    plan: { milestones },
    graph: { version: 1, original: milestones.map((m) => m.id) },
  });
  for (const [node, startedAt] of [
    ['sku', 0],
    ['billing', 10],
    ['report', 100],
  ]) {
    journal.record({
      milestoneTiming: { phase: 'dispatched', node, at: startedAt, startedAt, queuedMs: 4 },
    });
  }
  if (probeLock) verifyUnlocked(t, journal, journalPath(storage, remote));
  return journal;
}
function close(journal: Journal, id: string, at: number, final = false) {
  return journal.record({
    milestoneClosed: { id, checkpoint: 'head-' + id },
    milestoneTiming: { node: id, phase: 'accepted', final, at },
  });
}
function stage(journal: Journal, node: string, phase: string, at: number, elapsedMs: number) {
  journal.record({
    contributionNode: node,
    hostTiming: { phase, start: new Date(at).toISOString(), elapsedMs },
  });
}

test('CO-25 closure saves independent scorecards for overlapping work without sibling attribution', (t) => {
  const j = start(t, true);
  stage(j, 'sku', 'verification', 10, 50);
  stage(j, 'billing', 'activation', 30, 40);
  stage(j, 'sku', 'integration', 50, 30);
  j.record({ contributionNode: 'sku', edits: [{ path: 'index/one.ts' }] });
  j.record({ contributionNode: 'billing', edits: [{ path: 'pricing/two.ts' }] });
  j.record({ contributionNode: 'sku', milestoneThread: { threadId: 'original' } });
  j.record({ contributionNode: 'sku', buildReuse: { digest: 'accepted' } });
  const frame = close(j, 'sku', 100);
  const { milestoneScorecard: card } = frame.observation as {
    milestoneScorecard: ReturnType<typeof engineeringReport>['milestones'][string];
  };
  assert.deepEqual(card.files, ['index/one.ts']);
  assert.deepEqual(card.threads, ['original']);
  assert.equal(card.buildReuses, 1);
  assert.equal(card.elapsedMs, 100);
  assert.equal(card.queuedMs, 4);
  assert.equal(card.observedMs, 70);
  assert.equal(card.overlapMs, 10);
  assert.equal(card.unattributedMs, 30);
  assert.equal(card.cost.estimate, null);
});

test('CO-25 final council is charged to the finishing assignment, with queue and work effort distinct', (t) => {
  const j = start(t);
  close(j, 'sku', 100);
  close(j, 'billing', 130);
  close(j, 'report', 160, true);
  j.record({ milestoneTiming: { node: 'report', phase: 'delivered', at: 185 } });
  const frame = j.finish({ kind: 'merged', commit: 'delivered' });
  const { taskScorecard: report } = frame.observation as {
    taskScorecard: ReturnType<typeof engineeringReport>;
  };
  assert.deepEqual(report.criticalPath, { nodes: ['sku', 'report'], elapsedMs: 185 });
  assert.equal(report.elapsedMs, 185);
  assert.equal(report.milestones.report!.elapsedMs, 85);
  assert.equal(report.milestones.billing!.elapsedMs, 120);
  assert.equal(report.milestones.sku!.queuedMs, 4);
  assert.equal(report.commit, 'delivered');
  assert.deepEqual(report.acceptedOriginal, ['sku', 'billing', 'report']);
});

test('CO-25 a rejected council still costs time and an unfinished delivery earns no delivered work', (t) => {
  const j = start(t);
  close(j, 'sku', 100);
  close(j, 'billing', 130);
  close(j, 'report', 160, true);
  stage(j, 'report', 'review', 160, 24);
  const report = engineeringReport(j.timeline(), 186, { kind: 'failed' });
  const last = report.milestones.report!;
  assert.equal(last.elapsedMs, 86);
  assert.equal(last.phaseMs.review, 24);
  assert.equal(report.estimatedUsdPerDeliveredOriginal, null);
  assert.equal(report.commit, undefined);
});

test('CO-25 a reopened node preserves the previous clock and records its correction separately', (t) => {
  const j = start(t);
  close(j, 'sku', 100);
  j.record({ milestoneTiming: { node: 'sku', phase: 'reopened', at: 105 } });
  j.record({ repair: { milestone: 'sku' }, contributionNode: 'sku' });
  j.record({ contributionNode: 'sku', reusedFrom: 'original.log' });
  const report = engineeringReport(j.timeline(), 134, { kind: 'blocked' });
  const item = report.milestones.sku!;
  assert.equal(item.elapsedMs, 134);
  assert.equal(item.repairs, 1);
  assert.equal(item.reusedChecks, 1);
  assert.deepEqual(report.acceptedOriginal, []);
});

test('CO-25 supplier feedback replay preserves all observations while charging one wait until the requester returns', (t) => {
  const j = start(t);
  const feedback = {
    kind: 'supplier',
    requester: 'sku',
    owner: 'pricing',
    reason: 'publish discount rules',
    evidence: ['revision'],
  };
  j.record({ feedback });
  j.record({
    nativeStarted: { milestone: 'billing', orderedActivity: true, activation: 'foreign' },
  });
  j.record({ feedback: { ...feedback } });
  j.record({ nativeStarted: { milestone: 'sku', orderedActivity: true, activation: 'resumed' } });
  j.record({ feedback });
  const { milestoneScorecard: card } = close(j, 'sku', 100).observation as {
    milestoneScorecard: ReturnType<typeof engineeringReport>['milestones'][string];
  };
  assert.equal(card.supplierRequests, 2);
  assert.equal(card.supplierObservations, 3);
});

function changedFiles(j: ReturnType<typeof start>) {
  const record = (path: string, before: string | null, after: string | null) =>
    j.record({ contributionNode: 'sku', edits: [{ path, before, after }] });
  record('src/a.ts', 'v1', 'v2');
  record('src/a.ts', 'v2', 'v3');
  record('src/temporary.ts', null, 'new');
  record('src/temporary.ts', 'new', null);
  record('src/gone.ts', 'old', null);
  const write = { path: 'shared/registry.yaml', before: '1', after: '2', id: 'batch' };
  j.record({ contributionNode: 'sku', architectureWrite: write });
  j.record({ contributionNode: 'sku', approvedBatch: 'batch', checkpoint: { head: 'approved' } });
  j.record({
    contributionNode: 'sku',
    architectureWrite: { ...write, path: 'pending.md', id: 'pending' },
  });
  j.record({ contributionNode: 'billing', architectureWrite: { ...write, id: 'another' } });
  j.record({
    contributionNode: 'billing',
    approvedBatch: 'another',
    checkpoint: { head: 'second' },
  });
}

test('CO-25 efficiency counts net changes once per owner across recovery and Host application', (t) => {
  const j = start(t);
  changedFiles(j);
  assert.equal(engineeringReport(j.timeline(), 0).milestones.sku!.milestoneEfficiency, null);
  close(j, 'sku', 60000);
  j.record({ milestoneTiming: { node: 'sku', phase: 'reopened', at: 65000 } });
  const frame = close(j, 'sku', 120000);
  const { milestoneScorecard: card } = frame.observation as {
    milestoneScorecard: ReturnType<typeof engineeringReport>['milestones'][string];
  };
  assert.deepEqual(card.files, ['src/a.ts', 'src/gone.ts', 'shared/registry.yaml']);
  assert.equal(card.filesModified, 3);
  assert.equal(card.milestoneEfficiency, 1.5);
  const { milestones } = engineeringReport(j.timeline(), 120010);
  assert.equal(milestones.sku!.milestoneEfficiency, 1.5);
  assert.equal(milestones.billing!.milestoneEfficiency, 0.5);
  assert.equal(milestones.report!.milestoneEfficiency, 0);
});

test('CO-25 diff density measures a single large edit without crediting churn or unknown lines', (t) => {
  const j = start(t);
  j.record({ contributionNode: 'sku', edits: [{ path: 'file', before: '1', after: '2' }] });
  j.record({
    contributionNode: 'sku',
    milestoneIntegrated: { node: 'sku', diff: [{ path: 'file', added: 39, deleted: 11 }] },
  });
  j.record({ contributionNode: 'billing', edits: [{ path: 'image', before: '1', after: '2' }] });
  close(j, 'sku', 120000);
  const { sku, billing } = engineeringReport(j.timeline(), 120000).milestones;
  assert.equal(sku!.linesChanged, 50);
  assert.equal(sku!.linesPerFile, 50);
  assert.equal(sku!.linesPerMinute, 25);
  assert.equal(sku!.aboveEfficiencyTarget, false);
  assert.equal(billing!.linesChanged, null);
});

test('CO-25 resuming retained work charges both attempts without including time between trials', (t) => {
  const j = start(t);
  j.record({ contributionNode: 'sku', edits: [{ path: 'sku.ts' }] });
  j.record({ outcome: { kind: 'blocked' } });
  j.record({ milestoneTiming: { phase: 'trial', node: 'sku', at: 600000, startedAt: 600000 } });
  j.record({
    contributionNode: 'sku',
    milestoneIntegrated: { node: 'sku', diff: [{ path: 'sku.ts', added: 55, deleted: 5 }] },
  });
  close(j, 'sku', 660000);
  const replay = (timestamp: string | null) =>
    engineeringReport(
      j.timeline().map((frame) => ({ ...frame, timestamp })),
      660000,
    ).milestones.sku!;
  const card = replay(new Date(120000).toISOString());
  assert.equal(card.processingMs, 180000);
  assert.equal(card.elapsedMs, 60000);
  assert.equal(card.milestoneEfficiency, 1 / 3);
  assert.equal(card.linesPerMinute, 20);
  assert.equal(card.aboveEfficiencyTarget, false);
  assert.equal(replay(null).linesPerMinute, null);
});

function deadlineFrames() {
  const observations = [
    {
      plan: {
        milestones: [
          { id: 'export', owner: 'warehouse' },
          { id: 'tax', owner: 'rates' },
        ],
      },
    },
    { milestoneTiming: { phase: 'dispatched', node: 'export', startedAt: 0, at: 0 } },
    { nativeStarted: { activation: 'plan', component: 'direction', activity: 'planning' } },
    { nativeFinished: { activation: 'plan' } },
    { outcome: { kind: 'blocked' } },
    { hostRuntime: { image: 'next' } },
    {
      contributionNode: 'tax',
      hostTiming: { phase: 'verification', start: new Date(50).toISOString(), elapsedMs: 10 },
    },
    { milestoneTiming: { phase: 'expired', node: 'export', at: 70 } },
  ];
  return observations.map((observation, i) => ({
    sequence: String(i),
    timestamp: new Date(i * 10).toISOString(),
    run: 1,
    goalID: 'g',
    taskID: 't',
    observation,
  }));
}

test('CO-25 the deadline covers sibling effort, Director turns and restart gaps without transferring ownership', () => {
  const frames = deadlineFrames();
  const row = engineeringReport(frames, 70).milestones.export!;
  assert.equal(row.activations, 0);
  assert.deepEqual(row.wallClock, {
    director: 10,
    recovery: 10,
    'tax/verification': 10,
    unobserved: 40,
  });
});

test('CO-25 a checkpoint for one writer cannot deliver the shared behavior', (t) => {
  const j = start(t);
  const scenario = {
    before: 'reserved',
    action: 'reverse invoice',
    after: 'restored once',
  };
  const behavior = { ...scenario, effects: [] };
  const milestones = [
    { id: 'sku', owner: 'index', behavior },
    { id: 'billing', owner: 'pricing', behavior },
  ];
  j.record({ plan: { milestones } });
  close(j, 'sku', 30);
  const score = (commit?: string) =>
    engineeringReport(j.timeline(), 180, { kind: commit ? 'merged' : 'failed', commit }).behaviors;
  assert.deepEqual(score(), [
    {
      ...scenario,
      contributions: ['sku', 'billing'],
      pending: ['billing'],
      delivered: false,
    },
  ]);
  close(j, 'billing', 160);
  assert.equal(score()[0]?.delivered, false);
  assert.equal(score('accepted')[0]?.delivered, true);
});
