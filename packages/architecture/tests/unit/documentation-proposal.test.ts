import assert from 'node:assert/strict';
import test from 'node:test';
import { projectCatalogPath, type Capture } from '../../src/index.js';
import { documentationProposal } from '../../src/documentation-proposal.js';

export const suite = { owner: 'architecture', level: 'unit', tags: ['regression'] } as const;

const revision = 'a'.repeat(40);
const remote = 'https://example.com/project.git';
const catalog = `id: project\nremote: ${remote}\ncontractRegistry: contracts.yaml\nchecks:\n  acceptance:\n  - existing-check\n`;
const component = '.arc/architecture/components/architecture.yaml';

function source(content: string, documentationDirectories?: string[]) {
  return {
    source: {
      revision,
      remote,
      paths: [projectCatalogPath, component, 'handbook/overview.md', 'contracts.yaml'],
      read: (path: string) => catalogFile(path, content),
    },
    project: {
      documentationDirectories,
      architect: { component: 'architecture', activity: 'assessment' },
      contractRegistry: 'contracts.yaml',
    },
    components: { architecture: { id: 'architecture', owns: [projectCatalogPath] } },
    contracts: [],
  } as unknown as Capture;
}

function catalogFile(path: string, project: string) {
  if (path === projectCatalogPath) return project;
  if (path === component)
    return 'id: architecture\npurpose: Test exact catalog changes\nowns: [.arc, handbook, contracts.yaml]\nactivities: {}\n';
  return 'contracts: []\n';
}

test('the exact documentation edit preserves unrelated YAML bytes and can clear the field', () => {
  const proposed = documentationProposal(source(catalog), { revision, directories: ['handbook'] });
  const updated = catalog + 'documentationDirectories:\n  - handbook\n';
  assert.deepEqual(proposed?.files, [
    { path: projectCatalogPath, before: catalog, content: updated },
  ]);
  const cleared = documentationProposal(source(updated, ['handbook']), {
    revision,
    directories: [],
  });
  assert.equal(cleared?.files[0]?.content, catalog);
});
