import assert from 'node:assert/strict';
import test from 'node:test';
import type { Capture } from '../../src/index.js';
import { researchInbox, researchIndex } from '../../src/research.js';

export const suite = { owner: 'architecture', level: 'unit', tags: ['regression'] } as const;

const revisionPath = `.arc/research/team/${'b'.repeat(64)}.md`;

function revisionReport(revision?: string) {
  return `---\nquestion: Is the current command available?\nsummary: Check the captured grants.\nconsulted: 2026-12-29\n${revision === undefined ? '' : `revision: ${revision}\n`}---\n`;
}

function revisionCapture(revision: string, reportRevision?: string) {
  return {
    project: { knowledgeRoot: '.arc' },
    source: {
      revision,
      paths: [revisionPath],
      read: () => revisionReport(reportRevision),
    },
  } as unknown as Parameters<typeof researchIndex>[0];
}

test('the research index derives summaries from the selected owner reports', () => {
  const path = `.arc/research/team/${'a'.repeat(64)}.md`;

  const other = path.replace('/team/', '/reviewer/');
  const report =
    '---\nquestion: Is order stable?\nsummary: The provider guarantees stable order.\nconsulted: 2026-11-17\n---\n';
  const capture = {
    project: { knowledgeRoot: '.arc' },
    source: {
      paths: [other, path],
      read: (requested: string) => {
        assert.equal(requested, path);
        return report;
      },
    },
  } as unknown as Capture;
  assert.deepEqual(researchIndex(capture, 'team'), {
    directory: '.arc/research/team',
    total: 1,
    recent: [
      {
        path,
        question: 'Is order stable?',
        summary: 'The provider guarantees stable order.',
        consulted: '2026-11-17',
        historical: true,
      },
    ],
  });
});

test('current reports keep their question and recorded revision', () => {
  const current = researchIndex(revisionCapture('current-revision', 'current-revision'), 'team');
  assert.deepEqual(current.recent[0], {
    path: revisionPath,
    question: 'Is the current command available?',
    summary: 'Check the captured grants.',
    consulted: '2026-12-29',
    revision: 'current-revision',
  });
  assert.equal(researchInbox(current).historical, false);
  assert.equal(
    researchInbox(current).index.recent[0]?.question,
    'Is the current command available?',
  );
});

test('earlier and unknown revisions are historical and hide their stale questions', () => {
  for (const reportRevision of ['older-revision', undefined]) {
    const historical = researchIndex(revisionCapture('current-revision', reportRevision), 'team');
    assert.equal(historical.recent[0]?.historical, true);
    assert.equal(
      historical.recent[0]?.revision,
      reportRevision === undefined ? undefined : 'older-revision',
    );
    assert.equal(historical.recent[0]?.question, 'Is the current command available?');
    const inbox = researchInbox(historical);
    assert.equal(inbox.historical, true);
    assert.equal(inbox.index.recent[0]?.question, undefined);
    assert.equal(inbox.index.recent[0]?.summary, 'Check the captured grants.');
    assert.equal(inbox.index.recent[0]?.historical, true);
  }
});

test('research indexing retains every report and complete authored metadata', () => {
  const question = 'Complete research direction. '.repeat(100);
  const summary = 'Complete report summary. '.repeat(100);
  const paths = Array.from(
    { length: 20 },
    (_, id) => `.arc/research/team/${id.toString(16).padStart(64, '0')}.md`,
  );
  const capture = {
    project: { knowledgeRoot: '.arc' },
    source: {
      paths,
      read: () =>
        `---\nquestion: ${JSON.stringify(question)}\nsummary: ${JSON.stringify(summary)}\nconsulted: 2026-11-19\n---\n`,
    },
  } as unknown as Capture;
  const index = researchIndex(capture, 'team');
  assert.equal(index.total, paths.length);
  assert.equal(index.recent.length, paths.length);
  for (const report of index.recent) {
    assert.equal(report.question, question);
    assert.equal(report.summary, summary);
  }
});
