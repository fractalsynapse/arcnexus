import assert from 'node:assert/strict';
import test from 'node:test';
import { parse } from 'yaml';
import { Architecture, type Capture } from '../../src/index.js';
import { requestActivity, requestAuthority } from '../fixtures/request-authority.js';

export const suite = { owner: 'architecture', level: 'unit', tags: ['regression'] } as const;

const currentPath = `.arc/research/acting/${'1'.repeat(64)}.md`;
const oldPath = `.arc/research/acting/${'2'.repeat(64)}.md`;

/** Build a report with the rendered frontmatter fields and optional revision. */
function report(question: string, revision: string) {
  return `---\nquestion: ${question}\nsummary: Summary for ${question}\nconsulted: 2026-12-29\nrevision: ${revision}\n---\n`;
}

/** Build the fixture capture with current and earlier retained reports. */
function reportCapture() {
  const activity = { ...requestActivity, instructions: 'Read captured evidence.' };
  const base = requestAuthority({
    purpose: 'Act',
    activityFlow: { sequence: ['work'], requested: ['research'] },
    activities: {
      work: { ...activity, shell: { commands: ['cat', 'arc-research request'] } },
      research: { ...activity, purpose: 'Investigate.' },
    },
  });
  const reports = new Map([
    [currentPath, report('Current question', 'generic-revision')],
    [oldPath, report('Old question', 'older-revision')],
  ]);
  const capture = {
    ...base,
    source: {
      ...base.source,
      paths: [...base.source.paths, ...reports.keys()],
      read: (path: string) => reports.get(path) ?? base.source.read(path),
    },
  } as Capture;
  return capture;
}

/** Exercise the real request builder with the retained reports. */
function inbox() {
  const capture = reportCapture();
  const { input } = new Architecture().request(capture, {
    component: 'acting',
    activity: 'work',
  }).request;
  const section = input.split('## Research inbox\n')[1]?.split('\n\n## ')[0];
  assert.ok(section);
  const [source, ...body] = section.split('\n\n');
  return {
    source,
    value: parse(body.join('\n\n')) as {
      total: number;
      recent: Array<Record<string, unknown>>;
    },
  };
}

test('research inbox preserves current questions and labels historical reports', () => {
  const { source, value } = inbox();
  assert.match(source ?? '', /revalidate command and capability references/);
  assert.equal(value.total, 2);
  assert.equal(
    value.recent.some(({ question }) => question === 'Current question'),
    true,
  );
  assert.equal(
    value.recent.some(({ question }) => question === 'Old question'),
    false,
  );
  assert.equal(
    value.recent.find(({ revision }) => revision === 'older-revision')?.historical,
    true,
  );
});
