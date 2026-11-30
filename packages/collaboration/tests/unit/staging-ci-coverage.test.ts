import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ProviderResults,
  head,
  pr,
  readyResponse,
  review,
  successfulRun,
} from '../fixtures/provider-results.js';

export const suite = { owner: 'collaboration', level: 'unit', tags: ['delivery'] } as const;

test('a verified native-only staging policy accepts the exact PR with no required GitHub approver', async (t) => {
  const provider = new ProviderResults(t, (args) => {
    assert(!args[1]?.includes('/commits/'), 'Optional external checks should not be awaited');
    return args[1] === 'graphql'
      ? JSON.stringify({ data: { repository: { pullRequest: review } } })
      : readyResponse(args);
  });
  let state;
  await provider.provider.verify(
    pr,
    head,
    'staging',
    'OPEN',
    '1-task',
    (_, next) => {
      state = next;
    },
    async () => assert.fail('Unexpected GitHub approval gate'),
    [],
  );
  assert.equal(state, 'verified');
  assert.deepEqual(
    provider.calls.map(([, path]) => path),
    ['repos/example/project/pulls/99', 'graphql', 'repos/example/project/pulls/99'],
  );
});

for (const onset of ['later poll', 'during read', 'run before suite']) {
  test(
    'staging CI retains earlier check identities while discovering new suites ' + onset,
    async (t) => {
      const state = { visible: false, inventories: 0 };
      const provider = new ProviderResults(t, (args) => {
        if (
          args[1]?.endsWith('/check-suites') &&
          ++state.inventories === 2 &&
          onset !== 'later poll'
        )
          state.visible = true;
        const runFirst = onset === 'run before suite' && args[1]?.includes('/check-runs?');
        return providerResponse(args, state.visible || Boolean(runFirst));
      });
      const observations: string[] = [];
      const staging = provider.provider.stagingChecks;
      await staging.verify(pr, head, await staging.policy('staging'), (evidence, status) => {
        observations.push(status);
        if (status === 'pending') state.visible = true;
        else
          assert.deepEqual(
            evidence.observedChecks?.map(({ runId }) => runId),
            [42, 43],
          );
      });
      assert.deepEqual(
        observations,
        onset === 'later poll' ? ['pending', 'verified'] : ['verified'],
      );
    },
  );
}

for (const foreign of [false, true]) {
  test(
    'staging CI holds when a new run names a missing or foreign suite: ' + foreign,
    async (t) => {
      let inventories = 0;
      const fixture = new ProviderResults(t, (args) => {
        if (args[1]?.includes('/check-runs?')) return providerResponse(args, true);
        const subsequent = args[1]?.endsWith('/check-suites') && ++inventories > 1;
        return providerResponse(args, Boolean(foreign && subsequent), foreign);
      });
      const staging = fixture.provider.stagingChecks;
      await assert.rejects(
        staging.verify(pr, head, await staging.policy('staging')),
        foreign ? /check suite for a different head/ : /unlisted check suite/,
      );
    },
  );
}

function checkPolicy(path?: string) {
  if (path?.endsWith('/rules/branches/staging'))
    return JSON.stringify([
      {
        type: 'required_status_checks',
        parameters: { required_status_checks: [{ context: 'Staging deploy', integration_id: 8 }] },
      },
    ]);
  if (path?.endsWith('/branches/staging'))
    return JSON.stringify({
      name: 'staging',
      protection: {
        required_status_checks: { enforcement_level: 'off', contexts: [], checks: [] },
      },
    });
}

function providerResponse(args: string[], visible: boolean, foreign = false) {
  const path = args[1];
  const policy = checkPolicy(path);
  if (policy) return policy;
  const ids = visible ? [5, 6] : [5];
  const counts = { total_count: ids.length };
  if (path?.endsWith('/check-suites'))
    return JSON.stringify({
      ...counts,
      check_suites: ids.map((id) => completeSuite(id, foreign && id === 6)),
    });
  if (path?.includes('/check-runs?'))
    return JSON.stringify({
      ...counts,
      check_runs: ids.map((id) => ({
        ...successfulRun,
        id: id === 5 ? 42 : 43,
        check_suite: { id },
        name: id === 5 ? successfulRun.name : 'Staging deploy',
      })),
    });
  return readyResponse(args);
}

function completeSuite(id: number, foreign: boolean) {
  return {
    id,
    head_sha: foreign ? 'b'.repeat(40) : head,
    status: 'completed',
    conclusion: 'success',
    latest_check_runs_count: 1,
  };
}
