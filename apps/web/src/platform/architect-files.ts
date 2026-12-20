import { createElement as h } from 'react';
import {
  architectureFamily,
  architectureFamilies,
  standardDocumentsResource,
  type ArchitectureFamily,
} from '../../../../packages/architecture/src/file-draft.js';
import { definitionIssues } from '../../../../packages/architecture/src/catalog-schema.js';
import { catalogRoot } from '../../../../packages/architecture/src/catalog-paths.js';
import { ArchitectureYamlEditor } from './architecture-yaml-editor.js';
import type { FileFamily, FileView } from './guide.js';

export function architectureFileView(family: ArchitectureFamily, document = false): FileView {
  return {
    resource: document ? standardDocumentsResource : family,
    format: document ? 'markdown' : 'yaml',
    editor: document
      ? undefined
      : ({ entry, content, write }) =>
          h(ArchitectureYamlEditor, { id: entry.id, family, content, write }),
    editable: document ? (entry) => entry.editable === true : undefined,
    returnToRun: true,
    submission: (binding, draft) =>
      binding.submitWorkflow &&
      (document || !definitionIssues(family, draft.id, draft.content).length)
        ? () =>
            binding.submitWorkflow!({
              command: 'architecture_update',
              draft: { ...draft, family, ...(document && { document: true }) },
            })
        : undefined,
  };
}

function architectFamily(id: ArchitectureFamily): FileFamily {
  return {
    id,
    label: architectureFamilies[id],
    root: catalogRoot + '/' + id,
    definition: architectureFileView(id),
    document: id === 'standards' ? architectureFileView(id, true) : undefined,
  };
}

const [first, ...others] = architectureFamily.options;
export const architectFiles = [architectFamily(first!), ...others.map(architectFamily)] as const;
