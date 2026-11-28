import { createElement as h } from 'react';
import { LongMarkdownField } from '../../../../packages/ui/src/index.js';
import { yamlValue, type YamlFields, type YamlPath } from './architecture-yaml-patch.js';

/** Present one document while writing the instruction sequence accepted by the Host. */
export function ArchitectureInstructionsField({
  fields,
  path,
}: {
  fields: YamlFields;
  path: YamlPath;
}) {
  const value = yamlValue(fields.document, path);
  const { editList } = fields;
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === 'string'))
    return h(
      'p',
      { role: 'status' },
      editList
        ? 'Correct the instructions in Raw to use the Markdown editor.'
        : 'Read the instructions in Raw.',
    );
  const body = value.join('\n\n');
  return h(LongMarkdownField, {
    label: 'Instructions',
    body,
    edit:
      editList &&
      ((text: string) => {
        if (text !== body) editList(path, { replace: text.trim() ? [text] : [] });
      }),
  });
}
