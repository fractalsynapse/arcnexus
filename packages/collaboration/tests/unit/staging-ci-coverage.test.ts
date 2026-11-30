import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ProviderResults,
  head,
  pr,
  readyResponse,
  successfulRun,
} from '../fixtures/provider-results.js';

export const suite = { owner: 'collaboration', level: 'unit', tags: ['delivery'] } as const;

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
      await provider.provider.verifyStagingPush(pr, head, 'staging', (evidence, status) => {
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
      await assert.rejects(
        fixture.provider.verifyStagingPush(pr, head, 'staging'),
        foreign ? /check suite for a different head/ : /unlisted check suite/,
      );
    },
  );
}

function providerResponse(args: string[], visible: boolean, foreign = false) {
  const path = args[1];
  if (path?.endsWith('/rules/branches/staging'))
    return JSON.stringify([
      {
        type: 'required_status_checks',
        parameters: { required_status_checks: [{ context: 'Staging deploy', integration_id: 8 }] },
      },
    ]);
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
