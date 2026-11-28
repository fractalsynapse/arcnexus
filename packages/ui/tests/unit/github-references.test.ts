import assert from 'node:assert/strict';
import test from 'node:test';
import { githubMessageReferences } from '../../src/content/github-references.js';
import { renderMarkdown } from '../../src/content/markdown.js';

export const suite = { owner: 'ui', level: 'unit', tags: ['regression'] } as const;

const remote = 'https://github.com/fixture/project.git';
const commit = 'a'.repeat(40);
const digest = 'b'.repeat(64);

test('message refs use the active repository and keep the full identity in links', () => {
  assert.deepEqual(
    githubMessageReferences(`Applied commit \`${commit}\` to ${commit}:src/main.ts`, remote),
    [
      { text: 'Applied commit ' },
      { text: 'aaaaaaaa', href: 'https://github.com/fixture/project/commit/' + commit },
      { text: ' to ' },
      { text: 'aaaaaaaa', href: 'https://github.com/fixture/project/commit/' + commit },
      { text: ':src/main.ts' },
    ],
  );
});

test('official cross-repository URLs retain their target and unrelated digests stay plain', () => {
  const href = 'https://github.com/another/project/commit/' + digest;
  assert.deepEqual(
    githubMessageReferences(`${href} artifact ${digest}<!-- arcnexus-task:${digest} -->`, remote),
    [{ text: 'bbbbbbbb', href }, { text: ' artifact ' + digest }],
  );
});

test('Markdown messages link fenced revisions and hide internal issue markers', () => {
  const source = `<!-- arcnexus-task:${digest} -->\n\n\`\`\`text\ngit show ${commit}\n\`\`\``;
  const message = renderMarkdown(source, { remote, breaks: true });
  assert.ok(message.includes('/commit/' + commit + '"'));
  assert.ok(message.includes('>aaaaaaaa</a>'));
  assert.ok(!message.includes('arcnexus-task:'));
  const document = renderMarkdown(source, { remote });
  assert.ok(document.includes('git show ' + commit));
});
