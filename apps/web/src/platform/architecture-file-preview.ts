import { createElement as h, Fragment, useState, type ChangeEvent } from 'react';
import {
  CheckboxField,
  Disclosure,
  GrowingTextarea,
  MarkdownEditor,
  YamlEditor,
  YamlView,
} from '../../../../packages/ui/src/index.js';
import { splitMarkdown } from '../../../../packages/foundation/src/markdown-document.js';
import { catalogRoot } from '../../../../packages/architecture/src/catalog-paths.js';
import { architectureFamily } from '../../../../packages/architecture/src/file-draft.js';
import { definitionIssues } from '../../../../packages/architecture/src/catalog-schema.js';
import { ArchitectureYamlEditor } from './architecture-yaml-editor.js';

/** Present the exact review content with the same controls as the workspace editors. */
export function ArchitectureFilePreview({
  path,
  content,
  write,
}: {
  path: string;
  content: string;
  write?: (content: string) => void;
}) {
  if (/\.ya?ml$/i.test(path)) return h(YamlReviewContent, { path, content, write });
  if (/\.md$/i.test(path)) return markdownContent(content, write);
  return h(GrowingTextarea, {
    className: 'arc-architecture-textarea',
    'aria-label': 'File contents',
    value: content,
    readOnly: !write,
    onChange: (event: ChangeEvent<HTMLTextAreaElement>) => write?.(event.currentTarget.value),
  });
}

/** Browse the standard YAML tree before entering the existing draft editor. */
function YamlReviewContent({
  path,
  content,
  write,
}: Parameters<typeof ArchitectureFilePreview>[0]) {
  const [editing, edit] = useState(false);
  const definition = proposedDefinition(path);
  return h(
    'div',
    { className: 'arc-platform-stack' },
    write && h(CheckboxField, { label: 'Edit', checked: editing, onChange: edit }),
    editing && write
      ? definition
        ? h(ArchitectureYamlEditor, { ...definition, content, write })
        : h(YamlEditor, { content, change: write })
      : h(YamlView, { content }),
  );
}

export function architecturePreviewIssues(path: string, content: string) {
  const definition = proposedDefinition(path);
  return definition ? definitionIssues(definition.family, definition.id, content) : [];
}

function proposedDefinition(path: string) {
  const prefix = catalogRoot + '/';
  if (!path.startsWith(prefix)) return;
  const [group, filename, extra] = path.slice(prefix.length).split('/');
  if (extra !== undefined || !filename?.endsWith('.yaml')) return;
  const family = architectureFamily.safeParse(group);
  if (family.success) return { family: family.data, id: filename.slice(0, -'.yaml'.length) };
}

function markdownContent(content: string, write?: (content: string) => void) {
  const { body, metadata, frontmatter } = splitMarkdown(content);
  return h(
    Fragment,
    null,
    metadata &&
      h(Disclosure, { label: 'File metadata', children: h(YamlView, { content: metadata }) }),
    h(MarkdownEditor, { body, edit: write && ((text: string) => write(frontmatter + text)) }),
  );
}
