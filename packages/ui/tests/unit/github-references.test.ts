import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { displayMessageText, githubTextReferences } from '../../src/content/github-references.js';
import { renderMarkdown } from '../../src/content/markdown.js';
import { SourceCitations } from '../../src/content/source-citations.js';

export const suite = { owner: 'ui', level: 'unit', tags: ['regression'] } as const;

const remote = 'https://github.com/fixture/project.git';
const commit = 'a'.repeat(40);
const digest = 'b'.repeat(64);

test('message refs use the active repository and keep the full identity in links', () => {
  assert.deepEqual(
    githubTextReferences(`Applied commit \`${commit}\` to ${commit}:src/main.ts`, remote),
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
    githubTextReferences(
      displayMessageText(`${href} artifact ${digest}<!-- arcnexus-task:${digest} -->`),
      remote,
    ),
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

test('SHA-256 only links when the text identifies a Git revision', () => {
  const source = `Artifact SHA: ${digest}; Revision SHA-256: \`${digest}\`.`;
  assert.deepEqual(githubTextReferences(source, remote), [
    { text: `Artifact SHA: ${digest}; Revision SHA-256: ` },
    { href: remote.replace(/\.git$/, '') + '/commit/' + digest, text: 'bbbbbbbb' },
    { text: '.' },
  ]);
  assert.ok(
    renderMarkdown(source, { remote, breaks: true }).includes('>bbbbbbbb</a>'),
    'Markdown preserves the Git qualifier across inline code tokens',
  );
});

test('raw GitHub file links preserve exact paths, query parameters and line ranges', () => {
  const href = `https://github.com/another/project/blob/${commit}/docs/Decision_(old).md?plain=1#L8-L10`;
  assert.deepEqual(githubTextReferences(`See (${href}).`, remote), [
    { text: 'See (' },
    { href, text: 'docs/Decision_(old).md' },
    { text: ').' },
  ]);
  const markdown = renderMarkdown(`\`\`\`text\n${href}\n\`\`\``, { remote, breaks: true });
  assert.ok(markdown.includes('href="' + href + '"'));
});

test('malformed GitHub-looking paths remain visible without crashing the renderer', () => {
  const url = 'https://github.com/fixture/../commit/' + commit;
  assert.deepEqual(githubTextReferences(url, remote), [{ text: url }]);
  assert.ok(renderMarkdown(url, { remote, breaks: true }).includes(url));
  assert.deepEqual(githubTextReferences(url.replace('/commit/', '/blob/') + '/guide.md', remote), [
    { text: url.replace('/commit/', '/blob/') + '/guide.md' },
  ]);
});

test('historical GitHub issue failures use the current message in Markdown and plain text', () => {
  const command = 'Command failed: /usr/bin/gh issue create --title fixture';
  const diagnostic = 'GraphQL: Title is too long (maximum is 256 characters) (createIssue)';
  const cases = [
    [
      command + '\n' + diagnostic,
      'GitHub rejected the tracking issue because its title was too long.',
    ],
    [command + '\nConnection reset', 'GitHub could not create the tracking issue.'],
  ] as const;
  for (const [source, summary] of cases) {
    assert.equal(displayMessageText(source), summary);
    assert.equal(renderMarkdown(source, { remote, breaks: true }).trim(), '<p>' + summary + '</p>');
    assert.ok(renderMarkdown(source, { remote }).includes(command));
    const quoted = renderMarkdown('```text\n' + source + '\n```', { remote, breaks: true });
    assert.ok(quoted.includes(source));
    const cited = renderToStaticMarkup(
      h(SourceCitations, { sources: [{ path: 'log.txt', quote: source }] }),
    );
    assert.ok(cited.includes(source));
  }
});
