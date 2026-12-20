import { createElement as h, Fragment } from 'react';
import { splitMarkdown } from '../../../foundation/src/markdown-document.js';
import { Disclosure } from '../controls/disclosure.js';
import { MarkdownEditor } from './markdown-editor.js';
import { YamlView } from './yaml-view.js';

/** Edit a file body while keeping its existing frontmatter outside the editor. */
export function MarkdownFileEditor({
  content,
  draftBody,
  showMetadata,
  write,
  editBody,
}: {
  content: string;
  draftBody?: string;
  showMetadata?: boolean;
  write?: (content: string) => void;
  editBody?: (body: string) => void;
}) {
  const { body, metadata, frontmatter } = splitMarkdown(content);
  return h(
    Fragment,
    null,
    showMetadata &&
      metadata &&
      h(Disclosure, { label: 'File metadata', children: h(YamlView, { content: metadata }) }),
    h(MarkdownEditor, {
      body: draftBody ?? body,
      edit: editBody ?? (write && ((text) => write(frontmatter + text))),
    }),
  );
}
