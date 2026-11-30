import assert from 'node:assert/strict';
import test from 'node:test';
import type { ProviderCheck } from '../../src/check-failure.js';
import {
  observeStagingRequirements,
  stagingCheckRequirements,
  verifyIntegratedCI,
} from '../../src/staging-ci.js';

export const suite = { owner: 'collaboration', level: 'unit', tags: ['regression'] } as const;

const mergeCommit = 'a'.repeat(40);
const wait = new Error('Specific staging CI context is still pending');
const pinned = {
  repository: 'example/repository',
  pr: 'https://github.com/example/repository/pull/9',
  head: mergeCommit,
};
const required = stagingCheckRequirements([
  {
    type: 'required_status_checks',
    parameters: { required_status_checks: [{ context: 'Repository checks', integration_id: 4 }] },
  },
]);

for (const matched of [true, false]) {
  test(
    'post-merge CI requires configured context and App at the exact squash commit: ' + matched,
    async () => {
      const stop = new AbortController();
      const states: string[] = [];
      const check: ProviderCheck = {
        name: 'Repository checks',
        status: 'COMPLETED',
        conclusion: 'SUCCESS',
        appId: matched ? 4 : 5,
      };
      const proof = verifyIntegratedCI({
        pinned,
        required,
        read: async (evidence) => {
          assert.equal(evidence.head, mergeCommit);
          evidence.observedChecks = [check];
          evidence.suites = [];
          return snapshot(check);
        },
        fault: async () => assert.fail('There was no terminal CI failure'),
        observe: (_event, state) => {
          states.push(state);
          if (state === 'pending') stop.abort(wait);
        },
        signal: stop.signal,
      });
      if (matched) await proof;
      else await assert.rejects(proof, { cause: wait });
      assert.deepEqual(states, [matched ? 'verified' : 'pending']);
    },
  );
}

function snapshot(check: ProviderCheck) {
  return {
    checks: [check],
    observedChecks: [check],
    suites: [],
    pendingSuites: [],
    progress: { suites: new Set<number>(), intermediate: [] },
  };
}

test('external CI can be absent only when rulesets and classic protection both prove it', async () => {
  const read = async (path: string) =>
    path.includes('/rules/')
      ? []
      : {
          name: 'staging',
          protection: {
            enabled: false,
            required_status_checks: { enforcement_level: 'off', contexts: [], checks: [] },
          },
        };
  assert.deepEqual(await observeStagingRequirements(read, pinned.repository, 'staging'), []);
  await assert.rejects(observeStagingRequirements(async () => [], pinned.repository, 'staging'));
});

test('classic status policy keeps App identity as well as contexts from current rulesets', async () => {
  const read = async (path: string) =>
    path.includes('/rules/')
      ? [{ type: 'required_status_checks', parameters: { required_status_checks: required } }]
      : {
          name: 'staging',
          protection: {
            enabled: true,
            required_status_checks: {
              enforcement_level: 'everyone',
              contexts: ['Deploy', 'Lint'],
              checks: [{ context: 'Deploy', app_id: 9 }],
            },
          },
        };
  assert.deepEqual(await observeStagingRequirements(read, pinned.repository, 'staging'), [
    ...required,
    { context: 'Deploy', integration_id: 9 },
    { context: 'Lint' },
  ]);
});
