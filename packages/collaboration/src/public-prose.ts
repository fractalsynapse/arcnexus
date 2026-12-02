const externalUrl = /(<https?:\/\/[^\s`<>"']+>|https?:\/\/[^\s`<>"']+)/gi;
// Standalone paths may follow prose punctuation or an assignment. Slashes in relative paths stay intact.
const absolutePath =
  /(?<![^\s`"'([=,:;<>])(?:(["'`])((?:file:\/\/|\/(?!\/))[^\r\n]*?)\1|(?:file:\/\/|\/(?![/\s]))(?:\\[ \t]|[^\s`"'(),;<>[\]])+)/gi;

type Evidence = (path: string) => string | undefined;

/** Remove Host paths throughout a public record without changing its Markdown links. */
export function redactPrivatePaths(text: string) {
  return transformProse(text, (prose) => replacePaths(prose));
}

/** Keep untrusted wording readable while preserving complete external link destinations. */
export function publicProse(text: string, evidence?: Evidence) {
  const prepared = text
    .replace(/\bBearer\s+\S+|\b(?:gh[pousr]_|github_pat_|sk-proj-)\w+/gi, '[redacted]')
    .replace(/<!--([\s\S]*?)-->/g, '$1')
    .replace(/\0/g, '');
  return transformProse(prepared, (prose) =>
    replacePaths(prose, evidence)
      .replace(/\b[0-9a-f]{40,64}\b/gi, (hash) => hash.slice(0, 8))
      .replace(/</g, '&lt;')
      .replace(/@(?=[\w-])/g, '&#64;'),
  ).trim();
}

function transformProse(text: string, transform: (prose: string) => string) {
  return text
    .split(externalUrl)
    .map((part, index) => (index % 2 ? part : transform(part)))
    .join('');
}

function replacePaths(text: string, evidence?: Evidence) {
  return text.replace(absolutePath, (path, quote?: string, quotedPath?: string) => {
    if (quote && quotedPath) return quote + privateReference(quotedPath, evidence) + quote;
    return privateReference(path, evidence);
  });
}

function privateReference(path: string, evidence?: Evidence) {
  const punctuation = /[.!?:]+$/.exec(path)?.[0] ?? '';
  const location = punctuation ? path.slice(0, -punctuation.length) : path;
  return (evidence?.(location) ?? 'the retained run evidence') + punctuation;
}
