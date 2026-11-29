import { legacyIssueCreationFailure } from '../../../collaboration/src/issue-failure.js';

const objectId = '(?:[a-f0-9]{64}|[a-f0-9]{40})';
const urlTail = '[^\\s<>"\\x27\\x60]+';
const githubUrl = `https://github\\.com/[\\w.-]+/[\\w.-]+/(?:commit/${objectId}(?![\\w/-])(?:[?#]${urlTail})?|blob/${objectId}/${urlTail})`;
const githubPath = new RegExp(
  `^/[\\w.-]+/[\\w.-]+/(?:commit/(${objectId})|blob/${objectId}/(.+))$`,
  'i',
);
const quotedId = '[`]?\\b(' + objectId + ')\\b[`]?';
const gitLabel =
  '(?:(?:commit|checkpoint|revision|baseline)(?:[ \\t]+(?:hash|ID|SHA(?:-256)?))?|Git[ \\t]+(?:ref(?:erence)?|SHA(?:-256)?))';
const references = new RegExp(
  `(${githubUrl})|(\\b${gitLabel}(?:[ \\t]+|[ \\t]*[:=][ \\t]*))?${quotedId}`,
  'gi',
);
const gitLabelAtEnd = new RegExp(`\\b${gitLabel}[ \\t:*_=]*$`, 'i');
const taskMarkers = /<!--\s*arcnexus-(?:goal|task):[a-f0-9]+\s*-->/gi;

interface ReferencePart {
  text: string;
  href?: string;
}

/** Resolve the same canonical GitHub repository for links in prose and structured records. */
export function githubRepository(remote?: string) {
  const url = remote && URL.parse(remote);
  if (!url || url.origin !== 'https://github.com') return;
  const path = url.pathname.replace(/\/$|\.git$/g, '');
  if (!/^\/[\w.-]+\/[\w.-]+$/.test(path)) return;
  return url.origin + path;
}

/** Display the same compact Git identity in links and selectors. */
export function shortCommit(revision: string) {
  return revision.slice(0, 8);
}

/** Keep the exact revision in the official link and display a compact label. */
export function githubCommitReference(revision: string, remote?: string): ReferencePart {
  const root = githubRepository(remote);
  return {
    text: shortCommit(revision),
    ...(root && /^[\da-f]+$/i.test(revision) ? { href: root + '/commit/' + revision } : {}),
  };
}

/** Format a plain message with the same preprocessing used by Markdown messages. */
export function githubMessageReferences(text: string, remote?: string): ReferencePart[] {
  return githubTextReferences(displayMessageText(text), remote);
}

/** Link commit refs and preserve ordinary text, GitHub file links and unrelated digests. */
export function githubTextReferences(
  display: string,
  remote?: string,
  preceding = '',
): ReferencePart[] {
  const parts: ReferencePart[] = [];
  let start = 0;
  for (const match of display.matchAll(references)) {
    const [source, url, prefix, revision] = match;
    if (
      !url &&
      !prefix &&
      revision?.length !== 40 &&
      !(match.index === 0 && gitLabelAtEnd.test(preceding)) &&
      !/^:[\w.]/.test(display.slice(match.index + source.length))
    )
      continue;
    parts.push({ text: display.slice(start, match.index) + (prefix ?? '') });
    const href = url && trimUrl(url);
    parts.push(href ? explicitReference(href) : githubCommitReference(revision!, remote));
    start = match.index + (href ?? source).length;
  }
  parts.push({ text: display.slice(start) });
  return parts.filter(({ text }) => text);
}

/** Normalize retained failures and remove internal annotations before formatting a message. */
export function displayMessageText(text: string) {
  return (legacyIssueCreationFailure(text) ?? text).replace(taskMarkers, '');
}

function explicitReference(url: string): ReferencePart {
  const match = URL.parse(url)?.pathname.match(githubPath);
  if (!match) return { text: url };
  const [, revision, path] = match;
  return { href: url, text: path ?? shortCommit(revision!) };
}

/** Leave punctuation surrounding a raw URL in the surrounding prose. */
function trimUrl(url: string) {
  let href = url.replace(/[.,;:!?]+$/, '');
  while (href.endsWith(')') || href.endsWith(']')) {
    const closing = href.at(-1)!;
    const opening = closing === ')' ? '(' : '[';
    if (href.split(closing).length <= href.split(opening).length) break;
    href = href.slice(0, -1);
  }
  return href;
}
