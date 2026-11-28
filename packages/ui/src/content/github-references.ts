const objectId = '(?:[a-f0-9]{64}|[a-f0-9]{40})';
const githubUrl = `https://github\\.com/[\\w.-]+/[\\w.-]+/(?:commit/${objectId}(?![\\w/-])|blob/${objectId}/[\\w/%.-]+)`;
const quotedId = '[`]?\\b(' + objectId + ')\\b[`]?';
const gitLabel =
  '(?:commit|checkpoint|revision|baseline|Git[ \\t]+ref(?:erence)?|(?:Git[ \\t]+)?SHA)';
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

/** Link commit refs and preserve ordinary text, GitHub file links and unrelated digests. */
export function githubMessageReferences(
  text: string,
  remote?: string,
  preceding = '',
): ReferencePart[] {
  const display = displayMessageText(text);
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
    parts.push(url ? explicitReference(url) : githubCommitReference(revision!, remote));
    start = match.index + source.length;
  }
  parts.push({ text: display.slice(start) });
  return parts.filter(({ text }) => text);
}

/** Remove internal annotations before a human-facing format splits the message into tokens. */
export function displayMessageText(text: string) {
  return text.replace(taskMarkers, '');
}

function explicitReference(url: string): ReferencePart {
  const [, , , , revision, ...path] = new URL(url).pathname.split('/');
  return { href: url, text: path.join('/') || shortCommit(revision!) };
}
