import { createContext, createElement as h, Fragment, useContext } from 'react';
import { ExternalLink } from '../controls/external-link.js';
import { githubMessageReferences } from './github-references.js';

export const GitReferenceScope = createContext<string | undefined>(undefined);

/** Render message refs in the repository selected by the application. */
export function GitReferenceText({ text }: { text: string }) {
  const remote = useContext(GitReferenceScope);
  return h(
    Fragment,
    null,
    githubMessageReferences(text, remote).map(({ href, text }, index) =>
      href ? h(ExternalLink, { href, key: index }, text) : text,
    ),
  );
}
