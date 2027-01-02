import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import nativeTest from 'node:test';
import { HostTask } from '../../../execution/src/index.js';
import type { TaskEvent } from '../../../workflow/src/index.js';
import {
  PreparedRecoveryFixture,
  checked,
  prepared,
  withIntegrationLease,
} from '../fixtures/prepared-publication.js';
import { beforeCouncil, PublicationProvider } from '../fixtures/publication-provider.js';

export const suite = {
  owner: 'delivery',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;

// The ordinary confined suite cannot launch nested namespaces; its skips provide no native proof.
const test = process.env.ARCNEXUS_NATIVE_TESTS === '1' ? nativeTest : nativeTest.skip;

type AcceptanceEvent = {
  verification?: {
    identity: import('../../../verification/src/index.js').VerificationIdentity;
    checks: Array<{ id: string; status: number }>;
  };
  verdict?: import('../../../verification/src/index.js').Verdict;
};

/** Assert exact durable inputs, rather than accepting a generic merged status as recovery. */
function preserved(
  fixture: PreparedRecoveryFixture,
  original: Awaited<ReturnType<typeof prepared>>,
) {
  assert(fixture.tasks.every((task) => task.taskID === original.task));
  for (const history of fixture.observed) {
    const issues = history.flatMap((event) => {
      const record = event as { issue?: string; publication?: { issue: string } };
      return [record.issue, record.publication?.issue].filter(Boolean);
    });
    assert(issues.length && issues.every((issue) => issue === '7'));
  }
  assert.equal(fixture.issues, 1);
  assert.equal(fixture.plans, 1);
  assert.deepEqual(fixture.prompts, ['Which requirement must recovery preserve?']);
  assert.equal(fixture.git('show', '7-task:checked.txt') + '\n', checked);
  const history = fixture.observed.at(-1)!;
  for (const event of original.history)
    assert(history.some((current) => JSON.stringify(current) === JSON.stringify(event)));
  assert.equal(fixture.git('merge-base', '7-task', original.checkpoint), original.checkpoint);
}

/** Model a retained landing from the predecessor, whose journal predates council events. */
function predecessor(t: import('node:test').TestContext) {
  const retained = HostTask.prototype.retainedPublication;
  t.mock.method(HostTask.prototype, 'retainedPublication', function (this: HostTask) {
    const prior = retained.call(this);
    return (
      prior && {
        ...prior,
        events: prior.events.filter(
          (e) =>
            !Object.hasOwn(e as object, 'councilDecision') &&
            !Object.hasOwn(e as object, 'councilStarted'),
        ),
      }
    );
  });
}

for (const effect of ['push', 'open', 'merge'] as const) {
  test('lost ' + effect + ' response resumes final delivery with one issue and PR', async (t) => {
    const fixture = new PreparedRecoveryFixture(t);
    const provider = new PublicationProvider(fixture, t);
    const original = await prepared(fixture);
    if (effect === 'push') provider.head = undefined;
    provider.lose = effect;
    const lost = await fixture.run();
    assert(lost.kind === (effect === 'merge' ? 'blocked' : 'failed'), JSON.stringify(lost));
    assert('reason' in lost);
    assert.match(
      lost.reason,
      effect === 'merge' ? /exact Git landing/ : new RegExp('Lost ' + effect),
    );
    const merged = effect === 'merge' ? provider.pull?.commit : undefined;
    if (merged) fixture.advance('after-merge.txt', 'Later independent staging work\n');
    if (merged) predecessor(t);
    const offset = provider.calls.length;
    const recovered = await fixture.run();
    assert.equal(recovered.kind, 'merged', JSON.stringify(recovered));
    assert(recovered.kind === 'merged');
    assert.equal(recovered.commit, provider.pull?.commit);
    if (merged) historicalMerge(fixture, provider, offset, merged, recovered.commit);
    assert.equal(provider.opened, 1);
    assert.equal(provider.merged, 1);
    if (!merged) assert.equal(provider.calls[offset], 'observe PR 7-task');
    if (effect !== 'merge') assert(provider.calls.slice(offset).includes('observe branch 7-task'));
    assert(!provider.calls.slice(offset).some((call) => call.startsWith(effect + ' ')));
    preserved(fixture, original);
  });
}

test('outdated open PR is reconciled to fresh recovered acceptance and the same delivery', async (t) => {
  const fixture = new PreparedRecoveryFixture(t);
  const provider = new PublicationProvider(fixture, t);
  const original = await prepared(fixture);
  provider.lose = 'open';
  assert.equal((await fixture.run()).kind, 'failed');
  predecessor(t);
  const prior = structuredClone(provider.pull);
  const reviewed = fixture.reviews.length;
  const { staging } = fixture.advance();
  const offset = provider.calls.length;
  const decided = beforeCouncil(t, provider, offset);
  const result = await fixture.run();
  assert.equal(result.kind, 'merged', JSON.stringify(result));
  decided();
  assert(result.kind === 'merged');
  recoveredMerge(fixture, provider, prior?.url, reviewed, result.commit, staging);
  assert.equal(provider.calls[offset], 'observe PR 7-task');
  const resumed = provider.calls.slice(offset);
  const observed = resumed.indexOf('observe branch 7-task');
  const pushed = resumed.findIndex((call) => call.startsWith('push '));
  assert(observed >= 0 && pushed > observed);
  preserved(fixture, original);
});

for (const conflict of ['head', 'target', 'branch', 'unavailable', 'branch-unavailable'] as const) {
  test('retained publication ' + conflict + ' refuses effects and retains evidence', async (t) => {
    const fixture = new PreparedRecoveryFixture(t);
    const provider = new PublicationProvider(fixture, t);
    const original = await prepared(fixture);
    provider.lose = 'open';
    assert.equal((await fixture.run()).kind, 'failed');
    if (conflict === 'unavailable') provider.unavailable = true;
    else if (conflict === 'branch-unavailable') provider.branchUnavailable = true;
    else if (conflict === 'branch') provider.head = 'unrelated-branch-head';
    else provider.pull = { ...provider.pull!, [conflict]: 'unrelated-identity' };
    const offset = provider.calls.length;
    const result = await fixture.run();
    assert.equal(result.kind, 'failed', JSON.stringify(result));
    assert.match(result.reason, /unavailable|match|changed|conflict/i);
    assert(provider.calls.slice(offset).every((call) => call.startsWith('observe ')));
    assert.equal(provider.opened, 1);
    assert.equal(provider.merged, 0);
    assert(result.evidence.length);
    if (conflict.includes('unavailable')) unavailableEvidence(result.evidence);
    if (conflict === 'branch-unavailable') {
      assert.deepEqual(provider.calls.slice(offset), [
        'observe PR 7-task',
        'observe branch 7-task',
      ]);
      retainedHold(fixture, provider, result.evidence);
    }
    for (const path of result.evidence) assert.doesNotThrow(() => readFileSync(path));
    preserved(fixture, original);
  });
}

test('another staging movement during recovered provider verification prevents merge', async (t) => {
  const fixture = new PreparedRecoveryFixture(t);
  const provider = new PublicationProvider(fixture, t);
  await prepared(fixture);
  provider.moveDuringVerify = true;
  const result = await fixture.run();
  assert.equal(result.kind, 'blocked', JSON.stringify(result));
  assert.match(result.reason, /changed staging authority/);
  assert.equal(provider.merged, 0);
  assert.equal(provider.opened, 1);
});

test('DE-18: an unavailable guarded Git transport retains the verified PR as blocked', async (t) => {
  const fixture = new PreparedRecoveryFixture(t);
  const provider = new PublicationProvider(fixture, t);
  const lease = withIntegrationLease(fixture);
  provider.canPublish = false;
  await prepared(fixture);
  const result = await fixture.run();
  assert(
    result.kind === 'blocked' && /No guarded Git transport/.test(result.reason),
    JSON.stringify(result),
  );
  assert.equal(result.resume, 'staging');
  assert(result.evidence.some((path) => path.endsWith('publication-provider-failure.log')));
  assert.equal(provider.pull?.state, 'open');
  assert.equal(provider.opened, 1);
  assert.deepEqual(lease(), { begun: 1, pending: false });
  assert(!provider.calls.some((call) => call.startsWith('merge ')));
  provider.enableExactMerge();
  assert.equal((await fixture.run()).kind, 'merged');
  assert.equal(provider.opened, 1);
  assert.equal(fixture.issues, 1);
});

for (const lostPush of [false, true]) {
  test(`DE-18: same hosted task reassembles the retained PR after staging moves (lost push: ${lostPush})`, async (t) => {
    const fixture = new PreparedRecoveryFixture(t, true);
    const provider = new PublicationProvider(fixture, t);
    provider.enableExactMerge();
    const lease = withIntegrationLease(fixture);
    const original = await prepared(fixture);
    let staging: string | undefined;
    let decided: (() => void) | undefined;
    provider.onVerify = () => {
      if (staging) return;
      staging = fixture.advanceImplementation();
      decided = beforeCouncil(t, provider, provider.calls.length);
      if (lostPush) provider.lose = 'push';
    };
    const first = await fixture.run();
    decided?.();
    const result = lostPush ? await resumeCheckpointPush(fixture, provider, first) : first;
    assert(result.kind === 'merged' && staging, JSON.stringify(result));
    assert.equal(provider.opened, 1);
    assert.deepEqual(lease(), { begun: 1, pending: false });
    assert.equal(fixture.reviews.length, 2);
    exactFreshAcceptance(fixture, result.commit, staging);
    preserved(fixture, original);
  });
}

/** Recheck that recovery observes the same issue checkpoint and does not repeat the successful push. */
async function resumeCheckpointPush(
  fixture: PreparedRecoveryFixture,
  provider: PublicationProvider,
  first: Awaited<ReturnType<PreparedRecoveryFixture['run']>>,
) {
  assert(
    first.kind === 'blocked' && /Lost push acknowledgment/.test(first.reason),
    JSON.stringify(first),
  );
  const checkpoint = provider.head;
  assert(checkpoint);
  const result = await fixture.run();
  assert.equal(provider.calls.filter((call) => call === 'push ' + checkpoint).length, 1);
  return result;
}

for (const scenario of ['conflict', 'owner-check', 'unchanged'] as const) {
  test(`DE-18: accountable staging repair for ${scenario} preserves the original publication`, async (t) => {
    const fixture = new PreparedRecoveryFixture(t, scenario === 'owner-check' ? 'staging' : true);
    const provider = new PublicationProvider(fixture, t);
    provider.enableExactMerge();
    const lease = withIntegrationLease(fixture);
    await prepared(fixture);
    const sibling = 'Sibling checked bytes\n';
    let staging: string | undefined;
    fixture.stagingSteward = (task) => {
      if (scenario !== 'unchanged')
        fixture.repairCheckedFile(task, checked + sibling + 'owner repaired\n');
    };
    provider.onVerify = () => {
      if (!staging) beforeCouncil(t, provider, provider.calls.length);
      staging ??=
        scenario === 'owner-check'
          ? fixture.advanceImplementation()
          : fixture.advanceImplementation('checked.txt', sibling);
    };
    const result = await fixture.run();
    assert.equal(provider.opened, 1);
    assert.equal(fixture.issues, 1);
    assert.equal(fixture.stagingFindings.length, 1, JSON.stringify(result));
    assertStagingRepair(result, fixture, lease(), scenario, staging, sibling);
  });
}

function assertStagingRepair(
  result: Awaited<ReturnType<PreparedRecoveryFixture['run']>>,
  fixture: PreparedRecoveryFixture,
  lease: { begun: number; pending: boolean },
  scenario: string,
  staging: string | undefined,
  sibling: string,
) {
  if (scenario === 'unchanged') {
    assert.equal(result.kind, 'blocked', JSON.stringify(result));
    assert.deepEqual(lease, { begun: 0, pending: false });
    return;
  }
  assert(result.kind === 'merged' && staging, JSON.stringify(result));
  assert.equal(fixture.git('rev-parse', result.commit + '^'), staging);
  assert.equal(
    fixture.git('show', result.commit + ':checked.txt'),
    (checked + sibling + 'owner repaired').trim(),
  );
  assert.deepEqual(lease, { begun: 1, pending: false });
}

/** Prove that the same run assessed new bytes and integrated with the newer exact parent. */
function exactFreshAcceptance(fixture: PreparedRecoveryFixture, commit: string, staging: string) {
  const history = fixture.observed.at(-1)! as Array<
    AcceptanceEvent & {
      stagingPreparation?: { revision: string };
    }
  >;
  const refresh = history.findLastIndex((event) => event.stagingPreparation?.revision === staging);
  assert(refresh >= 0);
  for (const events of [history.slice(0, refresh), history.slice(refresh + 1)]) {
    const owner = latestOwnerCheck(events);
    assert(owner?.status === 0 && owner.id === 'node recovery-check.mjs original');
  }
  const accepted = history.flatMap(({ verdict }) =>
    verdict?.kind === 'accepted' ? [verdict] : [],
  );
  assert.equal(accepted.length, 2);
  assert.notEqual(accepted[0]?.candidate, accepted[1]?.candidate);
  assert.equal(
    history.findLast((event) => event.verification)?.verification?.identity.base,
    staging,
  );
  assert.equal(fixture.git('rev-parse', commit + '^'), staging);
  assert.equal(fixture.git('show', commit + ':staging.txt'), 'independent staging contribution');
}

/** Reject duplicate publication, missing fresh review and publication of the wrong tree or parent. */
function recoveredMerge(
  fixture: PreparedRecoveryFixture,
  provider: PublicationProvider,
  url: string | undefined,
  reviews: number,
  commit: string,
  staging: string,
  corrected = false,
) {
  assert.equal(provider.pull?.url, url);
  assert.equal(provider.opened, 1);
  assert.equal(provider.merged, 1);
  assert(fixture.reviews.length > reviews, 'Recovered candidate requires independent reassessment');
  recoveredAcceptance(fixture, staging, commit, corrected);
  assert.equal(fixture.git('rev-parse', commit + '^'), staging);
  assert.equal(
    fixture.git('rev-parse', commit + '^{tree}'),
    fixture.git('rev-parse', '7-task^{tree}'),
  );
}

/** Bind recovered checks and independent acceptance to the resulting tree and newly captured base. */
function recoveredAcceptance(
  fixture: PreparedRecoveryFixture,
  staging: string,
  commit: string,
  corrected = false,
) {
  const history = fixture.observed.at(-1)! as AcceptanceEvent[];
  const prior = history.find((event) => event.verification)?.verification;
  const assessment = history.findLast((event) => event.verification)?.verification;
  const verdict = history.findLast((event) => event.verdict)?.verdict;
  assert(assessment && verdict?.kind === 'accepted');
  assert.equal(assessment.identity.tree, fixture.git('rev-parse', commit + '^{tree}'));
  assert.equal(assessment.identity.base, staging);
  assert.notEqual(assessment.identity.capture, prior?.identity.capture);
  if (corrected) assert.notEqual(assessment.identity.acceptance, prior?.identity.acceptance);
  else assert.equal(assessment.identity.acceptance, prior?.identity.acceptance);
  assert.notEqual(assessment.identity.inputs, prior?.identity.inputs);
  assert.deepEqual(verdict.verification, assessment.identity);
  assert.deepEqual(verdict.criteria, ['continuity']);
  assert.deepEqual(
    assessment.checks.map(({ id, status }) => ({ id, status })),
    [
      { id: 'node recovery-check.mjs original', status: 0 },
      { id: 'node recovery-check.mjs current', status: 0 },
    ],
  );
}

/** Distinguish the newest unavailable observation from the retained lost-effect diagnostic. */
function unavailableEvidence(evidence: readonly string[]) {
  const diagnostic = evidence.findLast((path) => path.endsWith('publication-provider-failure.log'));
  assert(diagnostic, 'Unavailable provider facts require retained complete diagnostics');
  const log = readFileSync(diagnostic, 'utf8');
  assert(log.includes('Complete provider observation stdout\n  retained detail\n'));
  assert(log.includes('Complete provider observation stderr\n  restore credentials\n'));
}

/** Confirm the historical merge after staging advances without replaying any external effect. */
function historicalMerge(
  fixture: PreparedRecoveryFixture,
  provider: PublicationProvider,
  offset: number,
  merged: string,
  recovered: string,
) {
  assert.equal(recovered, merged);
  assert.notEqual(fixture.git('rev-parse', 'staging'), merged);
  assert.equal(fixture.git('merge-base', merged, 'staging'), merged);
  assert.deepEqual(provider.calls.slice(offset), ['confirm ' + merged, 'delete 7-task']);
}

/** Require the current prerequisite to retain the observed PR and complete diagnostic artifact. */
function retainedHold(
  fixture: PreparedRecoveryFixture,
  provider: PublicationProvider,
  evidence: readonly string[],
) {
  const history = fixture.observed.at(-1)! as Array<{
    publicationObserved?: { pull?: unknown };
    publicationHold?: { diagnostic: string; requiredAction: string; evidence: string[] };
  }>;
  assert.deepEqual(
    history.findLast((event) => event.publicationObserved?.pull)?.publicationObserved?.pull,
    provider.pull,
  );
  const hold = history.findLast((event) => event.publicationHold)?.publicationHold;
  assert(hold);
  assert.match(hold.diagnostic, /Issue-branch facts unavailable/);
  assert.equal(
    hold.requiredAction,
    'Resolve the provider diagnostic and observe PR and issue-branch facts before retrying effects',
  );
  assert(hold.evidence.every((path) => evidence.includes(path)));
}

test('staging moves again after outdated PR recovery obtains fresh acceptance', async (t) => {
  const fixture = new PreparedRecoveryFixture(t);
  const provider = new PublicationProvider(fixture, t);
  const original = await prepared(fixture);
  provider.lose = 'open';
  assert.equal((await fixture.run()).kind, 'failed');
  const prior = structuredClone(provider.pull);
  const reviews = fixture.reviews.length;
  const { staging } = fixture.advance();
  provider.moveDuringVerify = true;
  const offset = provider.calls.length;
  const result = await fixture.run();
  assert.equal(result.kind, 'blocked', JSON.stringify(result));
  assert.match(result.reason, /changed staging authority/);
  assert(fixture.reviews.length > reviews);
  recoveredAcceptance(fixture, staging, provider.head!);
  assert.notEqual(fixture.git('rev-parse', 'staging'), staging);
  assert.equal(provider.pull?.url, prior?.url);
  assert.equal(provider.opened, 1);
  assert.equal(provider.merged, 0);
  const calls = provider.calls.slice(offset);
  assert.equal(calls[0], 'observe PR 7-task');
  assert(
    calls.indexOf('observe branch 7-task') < calls.findIndex((call) => call.startsWith('push ')),
  );
  assert(!calls.some((call) => call.startsWith('merge ') || call.startsWith('open ')));
  preserved(fixture, original);
});

test('a failed recovered check repairs within the same delivery before review of the retained PR', async (t) => {
  const fixture = new PreparedRecoveryFixture(t, true);
  const provider = new PublicationProvider(fixture, t);
  const original = await prepared(fixture);
  provider.lose = 'open';
  assert.equal((await fixture.run()).kind, 'failed');
  const url = provider.pull!.url;
  const { staging } = fixture.advance('baseline', 'invalid recovered baseline\n  café detail\n');
  const reviews = fixture.reviews.length;
  fixture.repairFailedCheck = true;
  const result = await fixture.run();
  assert(result.kind === 'merged', JSON.stringify(result));
  assert.equal(fixture.reviews.length, reviews + 1);
  const checked = failedCommand(fixture, result.evidence);
  const completed = checked.findLastIndex((entry) => 'position' in entry);
  assert(completed >= 0);
  const owner = latestOwnerCheck(checked.slice(0, completed));
  assert.equal(latestOwnerCheck(checked.slice(completed + 1)), undefined);
  assert(owner?.id === 'node recovery-check.mjs original' && owner.status === 0);
  recoveredMerge(fixture, provider, url, reviews, result.commit, staging, true);
  preserved(fixture, original);
});

/** Require the failed native check, retained diagnostics and repair plan in order before review. */
function failedCommand(fixture: PreparedRecoveryFixture, evidence: readonly string[]) {
  const history = fixture.observed.at(-1)! as TaskEvent[];
  const index = history.findLastIndex((event) => 'candidateCheckFailure' in event);
  const event = history[index];
  assert(event && 'candidateCheckFailure' in event);
  const failure = event.candidateCheckFailure;
  assert.deepEqual(
    failure.checks.map(({ id, status }) => ({ id, status })),
    [{ id: 'node recovery-check.mjs current', status: 1 }],
  );
  const log = failure.checks[0]!.log;
  assert(evidence.includes(log));
  assert(
    readFileSync(log, 'utf8').endsWith(
      'Recovered required command rejected baseline:\ninvalid recovered baseline\n  café detail\n',
    ),
  );
  const correction = history.findIndex(
    (entry) => 'plan' in entry && entry.candidateCheckRepair === failure.identity,
  );
  assert(correction > index);
  const review = history.findLastIndex((entry) => 'verdict' in entry);
  assert(review > correction);
  return history.slice(correction + 1, review);
}

/** Read the latest scoped operation observation from the real check journal. */
function latestOwnerCheck(history: readonly unknown[]) {
  const entries = history as readonly {
    scope?: { owner: string };
    check?: { id: string; status: number };
  }[];
  return entries.findLast(({ scope }) => scope?.owner === 'work')?.check;
}
