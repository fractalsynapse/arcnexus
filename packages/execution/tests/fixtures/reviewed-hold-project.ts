import { fixtureBash, mapping } from '../../../architecture/tests/fixtures/activity.js';
const commands = ['node', 'arc-edit', 'cat', 'arc-question'];
const activityFlow = { sequence: ['implementation'], requested: [] };

const remote = 'https://github.com/example/reviewed-hold.git';

const project = {
  id: 'hold-fixture',
  remote,
  contractRegistry: 'registry.yaml',
  planTemplate: 'plan.md',
  director: { component: 'director', activity: 'planning' },
  council: [{ component: 'reviewer', activity: 'review' }],
  checks: { environment: 'host', acceptance: [] },
  capabilities: {
    environments: { host: { bash: fixtureBash(), commands, scripts: [] } },
    groups: {},
    resources: [],
  },
};
const activity = {
  role: 'steward',
  profile: 'controlled',
  ...mapping,
  instructions: 'Correct reviewed work',
  shell: { commands },
  standards: [],
};
export function holdFiles(
  source: string,
  command: string,
  external = false,
): Record<string, string> {
  const owner = {
    id: 'owner',
    purpose: 'Own reviewed inputs',
    owns: ['fixture.txt', 'unrelated.txt'],
    activityFlow,
    activities: { implementation: { ...activity, shell: { commands, optionalChecks: [command] } } },
  };
  const files = baseFiles(source, owner);
  return addActors(files, external);
}

function addActors(files: Record<string, string>, external: boolean) {
  for (const [id, name] of [
    ['director', 'planning'],
    ['reviewer', 'review'],
  ] as const) {
    const owns =
      id === 'director'
        ? [
            '.arc',
            'plan.md',
            'registry.yaml',
            'reviewed.mjs',
            ...(external ? ['package.json'] : []),
          ]
        : [];
    files['.arc/architecture/components/' + id + '.yaml'] = JSON.stringify({
      id,
      owns,
      purpose: 'Assess reviewed work',
      activityFlow: { sequence: [], requested: [] },
      activities: { [name]: { ...activity, shell: { commands: ['cat'] } } },
    });
  }
  return files;
}

function baseFiles(source: string, owner: object) {
  const files: Record<string, string> = {
    'reviewed.mjs': source,
    'fixture.txt': 'original',
    'unrelated.txt': 'unrelated',
    'plan.md': '# Plan\n',
    'registry.yaml': 'contracts: []\n',
    '.arc/architecture/project.yaml': JSON.stringify(project),
    '.arc/architecture/components/owner.yaml': JSON.stringify(owner),
    '.arc/architecture/components/other.yaml': JSON.stringify({
      id: 'other',
      purpose: 'Own the external schema',
      owns: ['schema.txt'],
      activityFlow,
      activities: { implementation: activity },
    }),
    '.arc/architecture/roles/steward.yaml': '{"id":"steward","purpose":"Correct owned work"}',
    '.arc/architecture/execution-profiles/controlled.yaml': JSON.stringify({
      id: 'controlled',
      model: 'gpt-6.2-sol',
      reasoning: 'high',
      webSearch: 'disabled',
    }),
  };
  return files;
}
