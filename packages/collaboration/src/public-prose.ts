import { BlockList, isIP } from 'node:net';

const externalUrl = /(<https?:\/\/[^\s`<>"']+>|https?:\/\/[^\s`<>"']+)/gi;
const linkPunctuation = /[.!?:),;]+$/;
const retainedEvidence = 'the retained run evidence';
// Recognize standalone paths without consuming relative paths or HTML closing tags.
const absolutePath =
  /(?<![^\s`"'([=,:;<>])(?!(?<=<)\/[a-z][\w:-]*[ \t]*>)(?:(["'`])((?:file:\/\/|\/(?!\/))[^\r\n]*?)\1|(?:file:\/\/|\/(?![/\s]))(?:\\[ \t]|[^\s`"'(),;<>[\]])+)/gi;

const localAddresses = new BlockList();
for (const [address, prefix, family] of [
  ['0.0.0.0', 8, 'ipv4'],
  ['10.0.0.0', 8, 'ipv4'],
  ['100.64.0.0', 10, 'ipv4'],
  ['127.0.0.0', 8, 'ipv4'],
  ['169.254.0.0', 16, 'ipv4'],
  ['172.16.0.0', 12, 'ipv4'],
  ['192.168.0.0', 16, 'ipv4'],
  ['::', 127, 'ipv6'],
  ['fc00::', 7, 'ipv6'],
  ['fe80::', 10, 'ipv6'],
] as const)
  localAddresses.addSubnet(address, prefix, family);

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
    .map((part, index) => (index % 2 ? shareableLink(part) : transform(part)))
    .join('');
}

/** Keep public destinations intact and conceal URLs for local evidence or network services. */
function shareableLink(reference: string) {
  const autolink = reference.startsWith('<');
  const value = autolink ? reference.slice(1, -1) : reference;
  const suffix = linkPunctuation.exec(value)?.[0] ?? '';
  const url = URL.parse(value.replace(linkPunctuation, ''));
  if (
    url &&
    !url.username &&
    !url.password &&
    !localHostname(url.hostname) &&
    !hasPrivateParameters(url)
  )
    return reference;
  return retainedEvidence + (autolink ? '' : suffix);
}

/** Decode parameter values while leaving ordinary link anchors and relative paths intact. */
function hasPrivateParameters(url: URL) {
  const fragment = new URLSearchParams(url.hash.slice(1));
  for (const parameters of [url.searchParams, fragment])
    for (const value of parameters.values()) if (replacePaths(value) !== value) return true;
  return false;
}

/** Classify explicitly non-public hosts without resolving or contacting them. */
function localHostname(hostname: string) {
  const host = hostname.replace(/^\[|\]$|\.$/g, '');
  const ip = isIP(host);
  if (ip) return localAddresses.check(host, ip === 6 ? 'ipv6' : 'ipv4');
  return !host.includes('.') || /\.(?:localhost|local|internal|lan|home\.arpa)$/.test(host);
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
  return (evidence?.(location) ?? retainedEvidence) + punctuation;
}
