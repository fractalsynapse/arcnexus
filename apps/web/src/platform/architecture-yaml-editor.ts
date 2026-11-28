import { patchYamlField, patchYamlList, type YamlFields } from './architecture-yaml-patch.js';
import { createElement as h, type ReactElement } from 'react';
import { isMap, parseDocument, type Document } from 'yaml';
import { Tabs, YamlEditor } from '../../../../packages/ui/src/index.js';
import { definitionIssues } from '../../../../packages/architecture/src/catalog-schema.js';
import type { ArchitectureFamily } from '../../../../packages/architecture/src/file-draft.js';
import { ArchitectureYamlFields } from './architecture-yaml-fields.js';

/** Keep Form and Raw on the one revision-bound file draft. */
export function ArchitectureYamlEditor({
  content,
  write,
  family,
  id,
}: {
  content: string;
  write?(content: string): void;
  family: ArchitectureFamily;
  id?: string;
}): ReactElement {
  const document = parseDocument(content);
  const issues = write && id ? definitionIssues(family, id, content) : [];
  return h(
    'div',
    { className: 'arc-platform-stack' },
    h(Tabs, {
      label: 'Architecture content',
      sections: [
        { title: 'Form', content: formView(document, content, family, write) },
        { title: 'Raw', content: h(YamlEditor, { content, change: write }) },
      ],
    }),
    h(DraftDiagnostics, { issues }),
  );
}

function formView(
  document: Document.Parsed,
  source: string,
  family: ArchitectureFamily,
  write?: (text: string) => void,
) {
  if (document.errors.length || !isMap(document.contents))
    return h(
      'p',
      { role: 'status' },
      write
        ? 'Correct the YAML in Raw to continue with the form.'
        : 'Read the complete file in Raw.',
    );
  const fields: YamlFields = {
    document,
    update: write && ((key, value) => write(patchYamlField(document, source, key, value))),
    editList: write && ((key, edit) => write(patchYamlList(document, source, key, edit))),
  };
  return h(ArchitectureYamlFields, { ...fields, family });
}

function DraftDiagnostics({ issues }: { issues: string[] }) {
  return (
    !!issues.length &&
    h(
      'ul',
      { role: 'alert' },
      issues.map((issue, index) => h('li', { key: index }, issue)),
    )
  );
}
