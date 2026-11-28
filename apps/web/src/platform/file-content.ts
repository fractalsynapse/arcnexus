import { createElement as h, type ReactElement } from 'react';
import { splitMarkdown } from '../../../../packages/foundation/src/markdown-document.js';
import { MarkdownEditor, MarkdownView, YamlView } from '../../../../packages/ui/src/index.js';
import { ArchitectureYamlEditor } from './architecture-yaml-editor.js';
import { useFileScope } from './file-scope.js';

/** Share the standard Markdown renderer and editor with other file workspaces. */
export function FileContent(): ReactElement | null {
  const { detail, project, editing, body, write, route, document } = useFileScope();
  if (!project) return null;
  if (detail.error) return h('p', { role: 'alert' }, detail.error);
  const value = detail.value;
  if (!value) return h('p', { role: 'status' }, 'Loading file content…');
  const content = value.content;
  if (route?.phase === 'architect' && !document)
    return editing
      ? h(ArchitectureYamlEditor, {
          family: route.kind,
          id: value.entry.id,
          content: body ?? content,
          write,
        })
      : h(YamlView, { content });
  if (!editing) return h(MarkdownView, { content });
  return h(MarkdownEditor, { body: body ?? splitMarkdown(content).body, edit: write });
}
