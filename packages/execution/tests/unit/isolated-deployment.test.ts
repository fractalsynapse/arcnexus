import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { Client } from 'pg';
import type { IsolatedDeploymentApproval } from '../../../architecture/src/catalog.js';
import {
  assertFocusedOverlapAuthority,
  verifyIsolatedDeploymentAuthority,
} from '../../src/isolated-deployment.js';

export const suite = { owner: 'execution', level: 'unit', tags: ['regression'] } as const;

function git(directory: string, ...args: string[]) {
  return execFileSync('git', ['-C', directory, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'test',
      GIT_AUTHOR_EMAIL: 'test@example.invalid',
      GIT_COMMITTER_NAME: 'test',
      GIT_COMMITTER_EMAIL: 'test@example.invalid',
    },
  }).trim();
}

function repository() {
  const directory = mkdtempSync(join(tmpdir(), 'isolated-deployment-'));
  git(directory, 'init', '-q');
  writeFileSync(join(directory, 'base.txt'), 'base\n');
  git(directory, 'add', 'base.txt');
  git(directory, 'commit', '-qm', 'base');
  const baseline = git(directory, 'rev-parse', 'HEAD');
  writeFileSync(join(directory, 'next.txt'), 'next\n');
  git(directory, 'add', 'next.txt');
  git(directory, 'commit', '-qm', 'next');
  const revision = git(directory, 'rev-parse', 'HEAD');
  return { directory, baseline, revision };
}

function database(options: {
  refine?: boolean;
  deployment?: string;
  accepted?: boolean;
}): Pick<Client, 'query'> {
  return {
    async query(sql: string) {
      if (sql.includes('FROM arcnexus_coordination.workflow_requests'))
        return { rows: options.refine ? [{ id: 'background-refine' }] : [] } as never;
      if (sql.includes('FROM arcnexus_coordination.hosted_deployment'))
        return { rows: options.deployment ? [{ identity: options.deployment }] : [] } as never;
      if (sql.includes('{verdict,kind}'))
        return { rows: options.accepted ? [{ accepted: true }] : [] } as never;
      throw new Error('Unexpected query: ' + sql);
    },
  } as unknown as Pick<Client, 'query'>;
}

function approval(repo: { baseline: string }): IsolatedDeploymentApproval {
  return {
    architect: 'architect-1',
    approval: 'test approval',
    deployment: 'af496de4-ea79-4810-93f3-e22b8f8b9eb7',
    baseline: repo.baseline,
    engineeringDelivery: {
      execution: 'c92dfb76f905633383c85f4d3db29e210ed34005e11c8a881f35ef24ba6b347c',
      candidate: '19c56c4a5fa5e2b9d5c09b102a4c0eda710ad0ff',
    },
  };
}

test('refuses focused overlap when the isolated deployment approval is absent', async (t) => {
  const repo = repository();
  t.after(() => rmSync(repo.directory, { recursive: true, force: true }));
  await assert.rejects(
    assertFocusedOverlapAuthority({
      project: 'file:///repo',
      directory: repo.directory,
      revision: repo.revision,
      request: 'focused',
      approval: undefined,
      database: database({ refine: true }),
    }),
    /approval is required/,
  );
});

test('accepts focused overlap only with a matching approval and accepted engineering delivery', async (t) => {
  const repo = repository();
  t.after(() => rmSync(repo.directory, { recursive: true, force: true }));
  const result = await assertFocusedOverlapAuthority({
    project: 'file:///repo',
    directory: repo.directory,
    revision: repo.revision,
    request: 'focused',
    approval: approval(repo),
    database: database({
      refine: true,
      deployment: 'af496de4-ea79-4810-93f3-e22b8f8b9eb7',
      accepted: true,
    }),
  });
  assert.equal(result.status, 'approved');
});

test('does not require approval when no background Refine overlaps', async (t) => {
  const repo = repository();
  t.after(() => rmSync(repo.directory, { recursive: true, force: true }));
  const result = await assertFocusedOverlapAuthority({
    project: 'file:///repo',
    directory: repo.directory,
    revision: repo.revision,
    request: 'focused',
    approval: undefined,
    database: database({ refine: false }),
  });
  assert.equal(result.status, 'not-required');
});

test('refuses a mismatched deployment, missing accepted verdict or foreign baseline', async (t) => {
  const repo = repository();
  t.after(() => rmSync(repo.directory, { recursive: true, force: true }));
  const base = {
    project: 'file:///repo',
    directory: repo.directory,
    revision: repo.revision,
    approval: approval(repo),
  };
  await assert.rejects(
    verifyIsolatedDeploymentAuthority({
      ...base,
      database: database({ deployment: 'different-deployment', accepted: true }),
    }),
    /does not match the hosted deployment/,
  );
  await assert.rejects(
    verifyIsolatedDeploymentAuthority({
      ...base,
      database: database({
        deployment: 'af496de4-ea79-4810-93f3-e22b8f8b9eb7',
        accepted: false,
      }),
    }),
    /no accepted verdict/,
  );
  await assert.rejects(
    verifyIsolatedDeploymentAuthority({
      ...base,
      approval: { ...approval(repo), baseline: 'f'.repeat(40) },
      database: database({
        deployment: 'af496de4-ea79-4810-93f3-e22b8f8b9eb7',
        accepted: true,
      }),
    }),
    /not an ancestor/,
  );
});
