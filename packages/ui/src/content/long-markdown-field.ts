import { createElement as h, useState } from 'react';
import { DialogButton } from '../controls/dialog-button.js';
import { Disclosure } from '../controls/disclosure.js';
import { MarkdownEditor } from './markdown-editor.js';
import { markdownDraft } from './markdown-editing.js';
import { MarkdownView } from './markdown-view.js';

/** Keep one Markdown draft across a collapsed field and its fullscreen editor. */
export function LongMarkdownField({
  label,
  body,
  edit,
}: {
  label: string;
  body: string;
  edit?(body: string): void;
}) {
  const [fullscreen, showFullscreen] = useState(false);
  const [draft] = useState(() => markdownDraft(body));
  const editor = edit
    ? h(MarkdownEditor, { body, edit, draft })
    : h(MarkdownView, { content: body });
  return h(Disclosure, {
    label,
    variant: 'section',
    collapseLabel: 'Hide ' + label,
    children: fullscreen ? null : editor,
    headerAction: h(DialogButton, {
      icon: 'expand',
      title: 'Expand ' + label,
      fullscreen: true,
      onOpenChange: showFullscreen,
      children: editor,
    }),
  });
}
