import { createElement as h, useContext } from 'react';
import { ExternalLink } from '../controls/external-link.js';
import { GitReferenceScope } from './git-reference-text.js';
import { githubCommitReference } from './github-references.js';

/** Render an explicitly identified revision using the active project by default. */
export function CommitLink({ remote, revision }: { remote?: string; revision?: string }) {
  const projectRemote = useContext(GitReferenceScope);
  if (!revision) return 'Unavailable';
  const { href, text } = githubCommitReference(revision, remote ?? projectRemote);
  return href ? h(ExternalLink, { href }, text) : h('code', null, text);
}
