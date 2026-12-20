import { createElement as h } from 'react';
import { LongMarkdownField } from '../../../../packages/ui/src/index.js';
import { recordedActivityInstructions } from '../../../../packages/architecture/src/browser.js';
import { yamlValue, type YamlFields, type YamlPath } from './architecture-yaml-patch.js';

/** Read captured Markdown instructions and write a single Markdown scalar. */
export function ArchitectureInstructionsField({
  fields,
  path,
}: {
  fields: YamlFields;
  path: YamlPath;
}) {
  const value = yamlValue(fields.document, path);
  const { update } = fields;
  const instructions = recordedActivityInstructions.safeParse(value);
  if (!instructions.success)
    return h(
      'p',
      { role: 'status' },
      update
        ? 'Correct the instructions in Raw to use the Markdown editor.'
        : 'Read the instructions in Raw.',
    );
  return h(LongMarkdownField, {
    label: 'Instructions',
    body: instructions.data,
    edit:
      update &&
      ((text: string) => {
        if (text !== value) update(path, text);
      }),
  });
}
