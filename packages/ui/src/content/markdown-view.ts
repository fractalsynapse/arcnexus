import { createElement as h, useContext } from 'react';
import { splitMarkdown } from '../../../foundation/src/markdown-document.js';
import { renderMarkdown } from './markdown.js';
import { GitReferenceScope } from './git-reference-text.js';

/** Show authored document content or human-facing Markdown with project references. */
export function MarkdownView({
  content,
  message,
  className,
}: {
  content: string;
  message?: boolean;
  className?: string;
}) {
  const remote = useContext(GitReferenceScope);
  return h('article', {
    className: ['arc-markdown arc-md-view', className].filter(Boolean).join(' '),
    'data-message': message || undefined,
    dangerouslySetInnerHTML: {
      __html: renderMarkdown(message ? content : splitMarkdown(content).body, {
        remote,
        breaks: message,
      }),
    },
  });
}
