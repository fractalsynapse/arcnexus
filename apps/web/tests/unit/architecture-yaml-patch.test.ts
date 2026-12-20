import assert from 'node:assert/strict';
import test from 'node:test';
import { parseDocument } from 'yaml';
import { patchYamlList } from '../../src/platform/architecture-yaml-patch.js';

export const suite = { owner: 'web-app', level: 'unit', tags: ['regression'] } as const;

test('moving the commented second YAML item to the top retains its comment', () => {
  const source =
    'objectives:\n  - One\n  # explains Two\n  - Two\n  # explains Three\n  - Three\nsummary: Snippet\n';
  const result = patchYamlList(parseDocument(source), source, 'objectives', { from: 1, to: 0 });
  assert.equal(
    result,
    'objectives:\n  # explains Two\n  - Two\n  - One\n  # explains Three\n  - Three\nsummary: Snippet\n',
  );
  assert.equal(
    patchYamlList(parseDocument(result), result, 'objectives', { from: 0, to: 1 }),
    source,
  );
});

test('reordering leaves a collection comment at its original indentation', () => {
  const source = 'objectives:\n# describes list\n  - One\n  - Two\nsummary: Snippet\n';
  const result = patchYamlList(parseDocument(source), source, 'objectives', { from: 1, to: 0 });
  assert.equal(result, source.replace('  - One\n  - Two', '  - Two\n  - One'));
});

test('moving an item back preserves both collection and item comment placement', () => {
  const source =
    'objectives:\n# describes list\n  - One\n  # explains Two\n  - Two\nsummary: Snippet\n';
  const reordered = patchYamlList(parseDocument(source), source, 'objectives', { from: 1, to: 0 });
  const restored = patchYamlList(parseDocument(reordered), reordered, 'objectives', {
    from: 0,
    to: 1,
  });
  assert.equal(restored, source);
});

test('reordering a CRLF list preserves multiline item comments and line endings', () => {
  const source = [
    'objectives:',
    '# describes list',
    '  - One',
    '  # explains Two',
    '  # with a second line',
    '  - Two',
    'summary: Snippet',
    '',
  ].join('\r\n');
  const moved = patchYamlList(parseDocument(source), source, 'objectives', { from: 1, to: 0 });
  assert(!moved.includes('\r\r\n'));
  assert.equal(
    patchYamlList(parseDocument(moved), moved, 'objectives', { from: 0, to: 1 }),
    source,
  );
});
