import { createContext, createElement as h, Fragment, useContext } from 'react';
import { ExternalLink } from '../controls/external-link.js';
import { githubTextReferences } from './github-references.js';

export const GitReferenceScope = createContext<string | undefined>(undefined);

/** Render links in source excerpts and structured values while preserving their text. */
export function GitReferenceText({ text }: { text: string }) {
  const remote = useContext(GitReferenceScope);
  return h(
    Fragment,
    null,
    githubTextReferences(text, remote).map(({ href, text }, index) =>
      href ? h(ExternalLink, { href, key: index }, text) : text,
    ),
  );
}
