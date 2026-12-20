import { createElement as h, useState, type ComponentProps, type ReactElement } from 'react';
import {
  CheckboxField,
  FileContentEditor,
  FileContentView,
  fileFormat,
} from '../../../../packages/ui/src/index.js';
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
}): ReactElement {
  const format = fileFormat(path);
  if (format === 'yaml') return h(YamlReviewContent, { path, content, write });
  return h(FileContentEditor, { path, content, write, format, markdown: { showMetadata: true } });
}

/** Browse the standard YAML tree before entering the existing draft editor. */
function YamlReviewContent({
  path,
  content,
  write,
}: Pick<ComponentProps<typeof FileContentEditor>, 'path' | 'content' | 'write'>) {
  const [editing, edit] = useState(false);
  const definition = proposedDefinition(path);
  return h(
    'div',
    { className: 'arc-platform-stack' },
    write && h(CheckboxField, { label: 'Edit', checked: editing, onChange: edit }),
    editing && write
      ? definition
        ? h(ArchitectureYamlEditor, { ...definition, content, write })
        : h(FileContentEditor, { path, content, write, format: 'yaml' })
      : h(FileContentView, { path, content }),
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
