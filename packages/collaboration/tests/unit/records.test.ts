import assert from 'node:assert/strict';
import test from 'node:test';
import { CollaborationRecords, collaborationSubject, collaborationText } from '../../src/index.js';
import { documentWorkComment } from '../../src/github-delivery-record.js';
import { recordTemplatePaths } from '../../src/record-template-paths.js';

export const suite = { owner: 'collaboration', level: 'unit', tags: ['regression'] } as const;

const progress = {
  subject: 'Testing complete',
  summary: 'Preserve an empty captured tool scope.',
  changes: 'Check the selected activity.',
  verification: 'The activity check passed.',
  next: 'Continue to implementation.',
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

async function proveProviderDeduplication(record: ReturnType<CollaborationRecords['render']>) {
  const bodies: { body: string }[] = [];
  const pages = async <T>(_path: string, _fields: string, decode: (items: unknown[]) => T) =>
    decode(bodies);
  const command = async (args: string[]) => {
    bodies.push({ body: args.at(-1)!.slice('body='.length) });
    throw new Error('Lost acknowledgment');
  };
  await assert.rejects(documentWorkComment('fixture/local', '1', record, pages, command), /Lost/);
  await documentWorkComment('fixture/local', '1', record, pages, command);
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
