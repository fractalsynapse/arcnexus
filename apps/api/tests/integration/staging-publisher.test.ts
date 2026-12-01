import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Context } from 'cordis';
import { Client } from 'pg';
import {
  StagingPublisher,
  type ProtectedStagingRequest,
} from '../../../../packages/collaboration/src/index.js';
import {
  protectedPublisherPath,
  stagingPublisherApi,
  stagingPublisherPlugin,
} from '../../src/staging-publisher.js';

export const suite = { owner: 'api-app', level: 'integration', tags: ['regression'] } as const;

const repository = 'example/target';
const candidate = {
  remote: 'https://github.com/' + repository + '.git',
  target: 'staging',
  branch: '27-task',
  pr: 'https://github.com/' + repository + '/pull/27',
  head: 'a'.repeat(40),
  parent: 'b'.repeat(40),
  candidate: 'c'.repeat(40),
  receipt: '1ab2c333-4444-4555-8666-777888999000',
  run: 12,
  worker: 'fixture-host',
};
const integrated = 'd'.repeat(40);
const moved = 'e'.repeat(40);
const ref = 'refs/heads/staging';
const reader = 'fixture-rules-token';
const merger = 'fixture-app-token';
const transport = 'fixture-worker-token';
const actor = { actor_type: 'Integration', actor_id: 17, bypass_mode: 'pull_request' };
const update = { type: 'update', parameters: { update_allows_fetch_and_merge: false } };
const deletion = { type: 'deletion' };
const review = { type: 'pull_request', parameters: { required_approving_review_count: 1 } };
const checks = {
  type: 'required_status_checks',
  parameters: { required_status_checks: [{ context: 'CI' }] },
};
const otherActor = { actor_type: 'Team', actor_id: 23, bypass_mode: 'always' };

const commonRuleset = {
  target: 'branch',
  source: repository,
  source_type: 'Repository',
  enforcement: 'active',
};
const ruleCondition = (include: string[], exclude: string[] = []) => ({
  ref_name: { include, exclude },
});

/** Model exact live policy, actual remote facts and a single trusted claim. */
class GatewayFixture {
  readonly effects: string[] = [];
  claimed = false;
  readonly minted: string[] = [];
  rulesCredentialUnavailable = false;
  target = 'staging';
  observedBase = candidate.parent;
  missingBypass = false;
  omittedUpdateParameters = false;
  fork = false;
  reviewOnly = false;
  approvals = 1;
  unauthorizedActor = false;
  unexpectedAncestry = false;
  status = 200;
  retargetOnWrite = false;
  loseReply = false;
  private readonly publisher = new StagingPublisher(
    {
      remote: candidate.remote,
      target: 'staging',
      rulesToken: async () => {
        this.minted.push('rules');
        if (this.rulesCredentialUnavailable) throw new Error('GitHub App rules access unavailable');
        return reader;
      },
      mergeToken: async () => {
        this.minted.push('merge');
        return merger;
      },
      publisherApp: actor.actor_id,
      writerRuleset: 1,
      verificationRuleset: 2,
      otherRefsRuleset: 3,
    },
    async (input) => this.claim(input),
    this.request.bind(this),
  );
  private readonly api = stagingPublisherApi(
    transport,
    this.publisher.publish.bind(this.publisher),
  );

  /** Invoke the public internal gateway without making a real provider request. */
  submit(secret = transport, input = candidate) {
    return this.api(
      new Request('http://gateway' + protectedPublisherPath, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + secret },
        body: JSON.stringify(input),
      }),
    );
  }

  /** Model the exact pending receipt claim and refuse concurrent duplicates. */
  private claim(input: ProtectedStagingRequest) {
    assert.deepEqual(input, candidate);
    if (this.claimed) return false;
    this.claimed = true;
    return true;
  }

  /** Keep the rule-monitor and merge authorization paths distinguishable in the fixture. */
  private async request(input: URL | RequestInfo, init?: RequestInit) {
    const url = new URL(String(input));
    assert.equal(url.origin, 'https://api.github.com');
    assert.equal(init?.redirect, 'error');
    const path = url.pathname.slice(('/repos/' + repository).length);
    const authorization = new Headers(init?.headers).get('authorization');
    if (path === '') {
      assert.equal(authorization, 'Bearer ' + reader);
      return Response.json({ full_name: repository, fork: this.fork });
    }
    if (path.startsWith('/rules')) {
      assert.ok(!init?.method || init.method === 'GET');
      assert.equal(authorization, 'Bearer ' + reader);
      return Response.json(this.rules(path));
    }
    assert.equal(authorization, 'Bearer ' + merger);
    if (path === '/git/ref/heads/staging')
      return Response.json({ ref, object: { sha: this.observedBase, type: 'commit' } });
    if (path === '/pulls/27') return Response.json(this.pull());
    if (path === '/git/commits/' + candidate.head)
      return Response.json({ sha: candidate.head, tree: { sha: candidate.candidate } });
    if (path === '/compare/' + candidate.parent + '...' + candidate.head)
      return Response.json({
        status: 'ahead',
        merge_base_commit: { sha: this.unexpectedAncestry ? moved : candidate.parent },
      });
    return this.merge(path, init);
  }

  /** Model the provider's direct merge result after protected checks and identity reads. */
  private merge(path: string, init?: RequestInit) {
    assert.equal(path, '/pulls/27/merge');
    assert.equal(init?.method, 'PUT');
    this.effects.push(String(init?.body));
    if (this.loseReply) throw new Error('Transport lost after PUT');
    if (this.retargetOnWrite) {
      this.target = 'main';
      this.status = 405;
    }
    return Response.json({ merged: this.status === 200, sha: integrated }, { status: this.status });
  }

  /** Return PR facts with the same full source and destination identity as the receipt. */
  private pull() {
    const repo = { full_name: repository };
    return {
      html_url: candidate.pr,
      state: 'open',
      draft: false,
      head: { ref: candidate.branch, sha: candidate.head, repo },
      base: { ref: this.target, sha: this.observedBase, repo },
    };
  }

  /** Return independent rulesets and the applied branch view. */
  private rules(path: string) {
    const updateRule = this.omittedUpdateParameters ? { type: 'update' } : update;
    const writer = {
      ...commonRuleset,
      id: 1,
      rules: [updateRule, deletion],
      conditions: ruleCondition([ref]),
      ...(this.missingBypass ? {} : { bypass_actors: [actor] }),
    };
    const verify = {
      ...commonRuleset,
      id: 2,
      rules: this.reviewOnly ? [this.pullRule()] : [this.pullRule(), checks],
      conditions: ruleCondition([ref]),
      bypass_actors: [],
    };
    const other = {
      ...commonRuleset,
      id: 3,
      rules: [updateRule],
      conditions: ruleCondition(['~ALL'], [ref]),
      bypass_actors: this.unauthorizedActor ? [actor] : [otherActor],
    };
    if (path === '/rules/branches/staging')
      return [writer, verify].flatMap(({ id, rules }) =>
        rules.map(({ type }) => ({ ruleset_id: id, type })),
      );
    return [writer, verify, other].find(({ id }) => path === '/rulesets/' + id);
  }

  /** Model the explicit GitHub approval count without changing the PR-only rule. */
  private pullRule() {
    return { ...review, parameters: { required_approving_review_count: this.approvals } };
  }
}

test('protected publisher installs with one GitHub App key and no personal credential', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'arc-publisher-config-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const appKeyFile = join(directory, 'app.pem');
  const workerTokenFile = join(directory, 'worker-token');
  const config = join(directory, 'config.json');
  writeFileSync(appKeyFile, 'fixture-key', { mode: 0o600 });
  writeFileSync(workerTokenFile, transport, { mode: 0o600 });
  writeFileSync(
    config,
    JSON.stringify({
      remote: candidate.remote,
      target: candidate.target,
      publisherApp: actor.actor_id,
      writerRuleset: 1,
      verificationRuleset: 2,
      otherRefsRuleset: 3,
      appKeyFile,
      workerTokenFile,
    }),
  );
  const context = new Context();
  await context.use(stagingPublisherPlugin(config, new Client()));
  assert.equal(typeof context.stagingPublisherApi, 'function');
});

test('protected publisher requires Host authorization and performs one exact squash', async () => {
  const fixture = new GatewayFixture();
  assert.equal((await fixture.submit('operator credential')).status, 401);
  const result = await fixture.submit();
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { kind: 'merged', commit: integrated });
  assert.deepEqual(
    fixture.effects.map((body) => JSON.parse(body)),
    [{ merge_method: 'squash', sha: candidate.head }],
  );
  assert.equal((await fixture.submit()).status, 409);
  assert.equal(fixture.effects.length, 1);
});

test('publisher holds without usable rules access from the App', async () => {
  const fixture = new GatewayFixture();
  fixture.rulesCredentialUnavailable = true;
  assert.deepEqual(await (await fixture.submit()).json(), {
    kind: 'refused',
    reason: 'GitHub App rules access unavailable',
  });
  assert.deepEqual(fixture.minted, ['rules']);
  assert.deepEqual(fixture.effects, []);
});

test('protected publisher preserves mandatory review when repository has no external status rule', async () => {
  const fixture = new GatewayFixture();
  fixture.reviewOnly = true;
  assert.deepEqual(await (await fixture.submit()).json(), { kind: 'merged', commit: integrated });
  assert.equal(fixture.effects.length, 1);
});

test('protected staging requires the PR and permits zero human approvers', async () => {
  const fixture = new GatewayFixture();
  fixture.approvals = 0;
  assert.deepEqual(await (await fixture.submit()).json(), { kind: 'merged', commit: integrated });
  assert.equal(fixture.effects.length, 1);
});

for (const condition of [
  'missingBypass',
  'unauthorizedActor',
  'unexpectedAncestry',
  'target',
  'observedBase',
] as const) {
  test(
    'protected publisher refuses live ' + condition + ' mismatch before the effect',
    async () => {
      const fixture = new GatewayFixture();
      if (condition === 'target') fixture.target = 'main';
      else if (condition === 'observedBase') fixture.observedBase = moved;
      else fixture[condition] = true;
      const response = await fixture.submit();
      const result = (await response.json()) as { kind: string };
      assert.equal(result.kind, condition === 'observedBase' ? 'stale' : 'refused');
      assert.deepEqual(fixture.effects, []);
    },
  );
}

test('retargeting after the final reading is a definitive provider refusal rather than a merge', async () => {
  const fixture = new GatewayFixture();
  fixture.retargetOnWrite = true;
  const response = await fixture.submit();
  assert.equal(((await response.json()) as { kind: string }).kind, 'refused');
  assert.equal(fixture.effects.length, 1);
  assert.equal(fixture.target, 'main');
});

test('protected publisher separates definite rejection from an unknown acknowledgment', async () => {
  const refused = new GatewayFixture();
  refused.status = 405;
  const response = await refused.submit();
  assert.equal(((await response.json()) as { kind: string }).kind, 'refused');
  const uncertain = new GatewayFixture();
  uncertain.loseReply = true;
  assert.equal((await uncertain.submit()).status, 409);
  assert.equal((await uncertain.submit()).status, 409);
  assert.equal(uncertain.effects.length, 1);
});

test('omitted update parameters require a stand-alone repository with no upstream to sync', async () => {
  const standalone = new GatewayFixture();
  standalone.omittedUpdateParameters = true;
  assert.equal((await (await standalone.submit()).json()).kind, 'merged');
  const fork = new GatewayFixture();
  fork.omittedUpdateParameters = true;
  fork.fork = true;
  const refused = await (await fork.submit()).json();
  assert.equal(refused.kind, 'refused');
  assert.match(refused.reason, /upstream update path/);
  assert.deepEqual(fork.effects, []);
});
