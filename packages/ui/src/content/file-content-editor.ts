import { createElement as h, type ComponentProps, type ReactElement } from 'react';
import { GrowingTextarea } from '../controls/growing-textarea.js';
import { fileFormat, type FileFormat } from './file-content-view.js';
import { MarkdownFileEditor } from './markdown-file-editor.js';
import { YamlEditor } from './yaml-editor.js';

type MarkdownOptions = Pick<
  ComponentProps<typeof MarkdownFileEditor>,
  'draftBody' | 'editBody' | 'showMetadata'
>;

interface FileEditorProps {
  path: string;
  content: string;
  write?(content: string): void;
  format?: FileFormat;
  markdown?: MarkdownOptions;
}

/** Keep the default file editors consistent across workspaces and review dialogs. */
export function FileContentEditor({
  path,
  content,
  write,
  format = fileFormat(path),
  markdown,
}: FileEditorProps): ReactElement {
  if (format === 'markdown') return h(MarkdownFileEditor, { content, write, ...markdown });
  if (format === 'yaml') return h(YamlEditor, { content, change: write });
  return h(GrowingTextarea, {
    'aria-label': 'File contents',
    value: content,
    readOnly: !write,
    onChange: (event) => write?.(event.currentTarget.value),
  });
}
