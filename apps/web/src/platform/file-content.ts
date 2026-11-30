import { createElement as h, type ReactElement } from 'react';
import {
  FileContentView,
  GrowingTextarea,
  MarkdownFileEditor,
  YamlEditor,
} from '../../../../packages/ui/src/index.js';
import { useFileScope } from './file-scope.js';

/** Render the file through the same viewers and editors used by the run dialogs. */
export function FileContent(): ReactElement | null {
  const { detail, project, editing, body, write, route } = useFileScope();
  if (!project || !route) return null;
  if (detail.error) return h('p', { role: 'alert' }, detail.error);
  if (!detail.value) return h('p', { role: 'status' }, 'Loading file content…');
  const { entry, content } = detail.value;
  const { editor, format } = route.view;
  if (!editing) return h(FileContentView, { path: entry.path, content, format });
  if (editor) return h(editor, { entry, content: body ?? content, write });
  if (format === 'markdown')
    return h(MarkdownFileEditor, { content, draftBody: body, editBody: write });
  return format === 'yaml'
    ? h(YamlEditor, { content: body ?? content, change: write })
    : h(GrowingTextarea, {
        'aria-label': 'File contents',
        value: body ?? content,
        onChange: (event) => write(event.currentTarget.value),
      });
}
