import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CollaborationRecords,
  collaborationRecordText,
  collaborationSource,
  collaborationSubject,
  collaborationText,
} from '../../src/index.js';
import { documentWorkComment } from '../../src/github-delivery-record.js';
import { recordTemplatePaths } from '../../src/record-template-paths.js';
import { ProviderResults, pr, repository } from '../fixtures/provider-results.js';

export const suite = { owner: 'collaboration', level: 'unit', tags: ['regression'] } as const;

const progress = {
  subject: 'Testing complete',
  summary: 'Preserve an empty captured tool scope.',
  changes: 'Check the selected activity.',
  verification: 'The activity check passed.',
  next: 'Continue to implementation.',
};
const reviewProgress = {
  ...progress,
  criteria: 'Check scope.',
  work: '#1',
  risks: 'None recorded.',
};

test('a collaboration subject excludes Markdown list markers and follow-on context', () => {
  assert.equal(
    collaborationSubject('- Make cited handoff evidence recoverable. Preserve the existing goal.'),
    'Make cited handoff evidence recoverable.',
  );
});

test('a resumed comment keeps its exact rendered text and is reconciled after a lost response', async () => {
  const { journal, source } = fixture();
  const before = new CollaborationRecords(journal, source);
  const record = before.render('comment', 'checkpoint:fixture', progress);
  const after = new CollaborationRecords(journal, {
    ...source,
    revision: 'new revision',
    files: Object.values(recordTemplatePaths),
    read() {
      assert.fail('A continuation must use its admitted template bytes');
    },
  });
  const retained = after.render('comment', record.event, { ...progress, next: 'Different text' });
  assert.deepEqual(retained, record);
  await proveProviderDeduplication(retained);
  after.written(retained);
  assert.deepEqual(after.pendingComments(), []);
});

test('invalid selected templates hold and public wording strips private paths and internal markers', () => {
  const { journal, source } = fixture();
  const records = new CollaborationRecords(journal, {
    ...source,
    files: [recordTemplatePaths.comment],
  });
  assert.throws(() => records.admit(), /Collaboration template hold: missing/);
  assert.equal(journal.events().length, 0);
  assert.equal(
    collaborationText(
      'Use @octocat in /home/runner/private and abcdef0123456789abcdef0123456789abcdef01',
    ),
    'Use &#64;octocat in the retained run evidence and abcdef01',
  );
});

test('public records redact managed and custom host paths while retaining repository paths and usable links', () => {
  const absolute = '/var/lib/arcnexus/repository/packages/execution/src/index.ts';
  const configured = '/mnt/custom ArcNexus state/compilation.log';
  const file = 'packages/execution/src/index.ts';
  const url = 'https://github.com/example/project/blob/' + 'a'.repeat(40) + '/' + file;
  const summary = `Read \`${absolute}\`, report "${configured}", see file:///srv/run/private.log, and retain \`${file}\` and [source](${url}).`;
  const expected = `Read \`the retained run evidence\`, report "the retained run evidence", see the retained run evidence, and retain \`${file}\` and [source](${url}).`;
  assert.equal(collaborationText(summary), expected);
  const { journal, source } = fixture();
  const record = new CollaborationRecords(journal, source).render('comment', 'progress', {
    ...progress,
    summary,
  });
  assert.ok(record.text.includes(expected));
  assert.equal(record.fields.summary, expected);
  assert.equal(
    collaborationSource('https://github.com/example/project.git', 'a'.repeat(40), absolute),
    'the retained run evidence',
  );
  assert.equal(
    collaborationText('See /custom/runtime/41-3-check.log.', (path) =>
      path === '/custom/runtime/41-3-check.log' ? 'run #41 · check.log' : undefined,
    ),
    'See run #41 · check.log.',
  );
});

test('record field HTML keeps closing tags while path delimiters cannot bypass redaction', () => {
  const { journal, source } = fixture();
  const summary =
    '<details><summary>Original instruction</summary> < /private> <file:///srv/evidence.log></details>';
  const record = new CollaborationRecords(journal, source).render('comment', 'wrapped-paths', {
    ...progress,
    summary,
  });
  assert.match(record.text, /<details><summary>Original instruction<\/summary>.*<\/details>/);
  assert.doesNotMatch(record.text, /\/private|file:|\/srv/);
});

test('record text conceals local HTTP evidence URLs while preserving public destinations', () => {
  const path = '/var/lib/arcnexus/repository/private/internal.md';
  const url = 'https://github.com/example/project/blob/' + 'a'.repeat(40) + '/docs/plan.md';
  for (const origin of [
    'http://localhost:4000',
    'https://worker.localhost.',
    'http://127.0.0.2',
    'http://[::1]',
    'http://[::ffff:127.0.0.1]',
    'https://forge.internal',
    'http://192.168.1.1',
    'http://[fc00::1]',
  ]) {
    const text = `[Source](${url}) has [local evidence](${origin}/evidence?path=${path}) and <${origin}${path}>.`;
    const { journal, source } = fixture();
    const { text: rendered } = new CollaborationRecords(journal, source).render('comment', origin, {
      ...progress,
      summary: text,
    });
    for (const output of [rendered, collaborationText(text)]) {
      assert.ok(output.includes(url));
      assert.ok(!output.includes(origin));
      assert.ok(!output.includes(path));
    }
  }
});

test('public URLs cannot wrap private paths in decoded query or fragment parameters', () => {
  const host = 'https://example.com/evidence';
  const path = '/var/lib/arcnexus/repository/private.md';
  const relative = host + '?path=docs%2Freadme.md#section';
  const urls = [
    host + '?path=' + path,
    host + '?label=report&path=' + encodeURIComponent(path),
    host + '#path=' + encodeURIComponent(path),
  ];
  const summary = [relative, ...urls].join(' ');
  const { journal, source } = fixture();
  const record = new CollaborationRecords(journal, source).render('comment', 'link-parameters', {
    ...progress,
    summary,
  });
  for (const output of [record.fields.summary, collaborationText(summary)]) {
    assert.ok(output?.includes(relative));
    for (const url of urls) assert.ok(!output?.includes(url));
  }
});

test('only the bound author can reconcile progress comments or an original review body', async (t) => {
  const { journal, source } = fixture();
  const records = new CollaborationRecords(journal, source);
  const update = records.render('comment', 'checkpoint:author', progress);
  const original = records.render('review', 'review:author', reviewProgress);
  const body = collaborationRecordText(update);
  const sameTextByHuman = { body, actor: 'another-human', app: null };
  const entries = [sameTextByHuman];
  const pull = { ...sameTextByHuman, body: collaborationRecordText(original) };
  const { provider } = new ProviderResults(t, (args) => {
    if (args[1] === 'user') return 'trusted-author';
    if (args[1] === repository + '/pulls/99') return JSON.stringify(pull);
    assert.equal(args[1], repository + '/issues/99/comments');
    if (!args.includes('POST')) return JSON.stringify(entries);
    entries.push({ body: args.at(-1)!.slice('body='.length), actor: 'trusted-author', app: null });
    throw new Error('Lost acknowledgment');
  });
  await assert.rejects(provider.workComment(pr, update, original), /Lost acknowledgment/);
  await provider.workComment(pr, update, original);
  assert.deepEqual(entries, [sameTextByHuman, { body, actor: 'trusted-author', app: null }]);
  pull.actor = 'trusted-author';
  await provider.workComment(
    pr,
    records.render('comment', 'checkpoint:another', progress),
    original,
  );
  assert.equal(entries.length, 2);
});

async function proveProviderDeduplication(record: ReturnType<CollaborationRecords['render']>) {
  const bodies: { body: string; actor: string }[] = [];
  const author = async () => ({ actor: 'trusted-author' });
  const pages = async <T>(_path: string, _fields: string, decode: (items: unknown[]) => T) =>
    decode(bodies);
  const command = async (args: string[]) => {
    bodies.push({ body: args.at(-1)!.slice('body='.length), ...(await author()) });
    throw new Error('Lost acknowledgment');
  };
  await assert.rejects(
    documentWorkComment('fixture/local', '1', record, pages, command, author),
    /Lost/,
  );
  await documentWorkComment('fixture/local', '1', record, pages, command, author);
  assert.equal(bodies.length, 1);
  assert.match(bodies[0]!.body, /Continue to implementation/);
  assert.doesNotMatch(bodies[0]!.body, /^#+ /m);
}

function fixture() {
  const entries: unknown[] = [];
  return {
    source: { revision: 'retained revision', read: () => '' },
    journal: {
      run: 1,
      events: () => entries.slice(),
      record: (event: object) => void entries.push(event),
    },
  };
}
