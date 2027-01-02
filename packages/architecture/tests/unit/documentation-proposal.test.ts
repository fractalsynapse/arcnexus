import assert from 'node:assert/strict';
import test from 'node:test';
import { stringify } from 'yaml';
import { projectCatalogPath, type Capture } from '../../src/index.js';
import { documentationProposal } from '../../src/documentation-proposal.js';

export const suite = { owner: 'architecture', level: 'unit', tags: ['regression'] } as const;

const revision = 'a'.repeat(40);
const remote = 'https://example.com/project.git';
const catalog = `id: project\nremote: ${remote}\ncontractRegistry: contracts.yaml\nplanTemplate: handbook/overview.md\ndirector: {component: architecture, activity: plan}\ncouncil: [{component: architecture, activity: review}]\ncapabilities: {environments: {host: {bash: '5.2.15(1)-release', commands: [existing-check], scripts: []}}, groups: {}, resources: []}\nchecks:\n  environment: host\n  acceptance:\n  - existing-check\n`;
const component = '.arc/architecture/components/architecture.yaml';
const role = '.arc/architecture/roles/steward.yaml';
const profile = '.arc/architecture/execution-profiles/model.yaml';
const activity = {
  role: 'steward',
  profile: 'model',
  instructions: 'Read the accepted guide.',
  environment: 'host',
  shell: {},
  data: { resources: [] },
  verification: [],
  standards: [],
};

function source(content: string, documentationDirectories?: string[]) {
  return {
    source: {
      revision,
      remote,
      paths: [
        projectCatalogPath,
        component,
        role,
        profile,
        'handbook/overview.md',
        'contracts.yaml',
      ],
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
    return stringify({
      id: 'architecture',
      purpose: 'Test exact catalog changes',
      owns: ['.arc', 'handbook', 'contracts.yaml'],
      activityFlow: { sequence: [], requested: [] },
      activities: { plan: activity, review: activity },
    });
  if (path === role) return 'id: steward\n';
  if (path === profile)
    return 'id: model\nmodel: gpt-6.2-sol\nreasoning: high\nwebSearch: disabled\n';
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
