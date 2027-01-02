import assert from 'node:assert/strict';
import test from 'node:test';
import { hostAssignmentSchema, parseConfiguredHosts } from '../../src/index.js';

export const suite = { owner: 'launcher-app', level: 'unit', tags: ['host'] } as const;

import { assignment } from '../fixtures/host-assignment.js';

test('a Host assignment requires approved image identities and local absolute paths', () => {
  assert.equal(hostAssignmentSchema.safeParse(assignment).success, true);
  assert.equal(
    hostAssignmentSchema.safeParse({ ...assignment, checkout: './target' }).success,
    false,
  );
  assert.equal(hostAssignmentSchema.safeParse({ ...assignment, network: 'host' }).success, false);
  const image = { ...assignment.image, ref: 'registry.test/arc/host:latest' };
  assert.equal(hostAssignmentSchema.safeParse({ ...assignment, image }).success, false);
});

test('trusted assignments can provision a local source and opt into separate Host egress', () => {
  const hosted = {
    ...assignment,
    source: '/fixture/source',
    egress: 'arcnexus_outbound',
    github: { appId: 'fixture', privateKeyFile: '/secrets/github.pem' },
  };
  assert.deepEqual(hostAssignmentSchema.parse(hosted), hosted);
  assert.equal(hostAssignmentSchema.safeParse({ ...hosted, egress: 'host' }).success, false);
  assert.equal(hostAssignmentSchema.safeParse({ ...hosted, source: './source' }).success, false);
});

test('the isolated Host accepts a receipt-pinned parallel assignment', () => {
  const receipt = '891c6289-dbe8-4b85-87c0-0193fa2dc0d1';
  assert.deepEqual(
    hostAssignmentSchema.parse({ ...assignment, request: receipt, parallel: true }),
    {
      ...assignment,
      request: receipt,
      parallel: true,
    },
  );
  assert.equal(
    hostAssignmentSchema.safeParse({
      ...assignment,
      request: receipt,
      parallel: true,
      seedCredentials: '/fixture/other/auth.json',
    }).success,
    false,
  );
  assert.equal(
    hostAssignmentSchema.safeParse({ ...assignment, request: '../foreign' }).success,
    false,
  );
});

test('trusted assignments expose only their local staging-publisher transport binding', () => {
  const tokenFile = '/secrets/publisher-transport-token';
  const url = 'http://api/internal/staging-publisher';
  const scoped = { ...assignment, stagingPublisher: { url, tokenFile } };
  assert.deepEqual(hostAssignmentSchema.parse(scoped), scoped);
  for (const unsafe of [
    url + '?token=secret',
    url + '#secret',
    url.replace('api', 'user:key@api'),
  ]) {
    assert.equal(
      hostAssignmentSchema.safeParse({
        ...assignment,
        stagingPublisher: { url: unsafe, tokenFile },
      }).success,
      false,
    );
  }
});

test('production assignable Hosts refuse missing receipts and credential homes without a fallback', () => {
  const { request, ...binding } = assignment;
  assert.equal(hostAssignmentSchema.safeParse(binding).success, false);
  assert.deepEqual(hostAssignmentSchema.parse({ ...binding, request }), assignment);
  assert.equal(
    hostAssignmentSchema.safeParse({ ...assignment, credentials: '/fixture/account' }).success,
    false,
  );
  assert.equal(hostAssignmentSchema.safeParse({ ...assignment, appServer: false }).success, false);
});

test('exploration cannot be enabled by a notice or a shared repository binding', () => {
  assert.equal(
    hostAssignmentSchema.safeParse({ ...assignment, localExploration: true }).success,
    false,
  );
});

test('removed isolation fields fail with an explicit migration error', () => {
  for (const field of ['testStack', 'testStackSocket', 'postgresqlImage', 'assembly']) {
    assert.throws(
      () => parseConfiguredHosts([{ ...assignment, [field]: 'legacy' }]),
      new RegExp(`Legacy host\\.${field} is no longer supported;.*development Compose`),
    );
  }
});
