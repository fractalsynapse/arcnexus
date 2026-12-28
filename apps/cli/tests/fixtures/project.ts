import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { stringify } from 'yaml';

const architecture = '.arc/architecture';
const remote = 'https://example.invalid/fixture/target.git';

const activity = (role: string, commands: string[] = []) => ({
  role,
  profile: 'fixture',
  instructions: 'Component activity instruction',
  environment: 'host',
  shell: { commands },
  data: { resources: [] },
  verification: commands,
  standards: ['fixture'],
});

/** Create a generic target project with committed guidance and distinct actors. */
export function projectFixture(repository = remote): string {
  const root = mkdtempSync(join(tmpdir(), 'arcnexus-inspect-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
  git('init');
  git('remote', 'add', 'origin', repository);
  for (const [path, value] of Object.entries(definitions(repository))) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof value === 'string' ? value : stringify(value));
  }
  git('add', '.');
  git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit',
    '-m',
    'fixture',
  );
  git('branch', 'staging');
  git('update-ref', 'refs/remotes/origin/staging', 'HEAD');
  git('config', `url.file://${root}/.insteadOf`, repository);
  return root;
}

/** Describe a self-contained project whose bindings are independent of ArcNexus. */
function definitions(repository: string) {
  return {
    ...policy(repository),
    ...actors(),
    ...resources(),
    [`${architecture}/plan-template.md`]: 'Fixture plan template\n',
    'AGENTS.md': 'Fixture root directive\n# Fixture heading\n',
    'work/AGENTS.md': 'Fixture owner directive\n',
    'other/AGENTS.md': 'Unrelated directive\n',
    '.agents/skills/fixture/SKILL.md':
      '---\nname: fixture\ndescription: Fixture\n---\nFixture skill body\n',
    'standard.md': 'Fixture standard body\n',
    'work/contract.md': 'Fixture contract body\n',
    'contracts.yaml': { contracts: [contract()] },
  };
}

/** Declare the fixture's proposed public interface. */
function contract() {
  return { id: 'fixture/work', owner: 'work', stage: 'proposed', file: 'work/contract.md' };
}

/** Provide a staging configuration for the isolated Git fixture. */
function delivery() {
  return {
    baseBranch: 'staging',
    protectedBranch: 'main',
    workBranch: '<issue>-<description>',
    provider: 'collaboration',
    owner: 'work',
    requiredGates: ['CI'],
  };
}

/** Declare one steward and two distinct bound actors with their roles. */
function actors() {
  const components = [
    component('work', 'Fixture steward', 'work', 'testing', activity('engineer', ['npm test'])),
    component('plan', 'Fixture director', '.arc', 'planning', activity('director')),
    component('review', 'Fixture reviewer', 'review', 'assessment', activity('reviewer')),
  ];
  return {
    ...family('components', components),
    ...family(
      'roles',
      ['engineer', 'director', 'reviewer'].map((id) => ({
        id,
        instructions: [`Fixture ${id} instruction`],
      })),
    ),
  };
}

/** Model a component with one eligible activity for the fixture. */
function component(
  id: string,
  purpose: string,
  path: string,
  phase: string,
  binding: ReturnType<typeof activity>,
) {
  return {
    id,
    purpose,
    owns:
      id === 'plan'
        ? [path, 'AGENTS.md', '.agents', 'standard.md', 'contracts.yaml', 'other']
        : [path],
    activityFlow: { sequence: id === 'work' ? [phase] : [], requested: ['research'] },
    activities: {
      [phase]: { ...binding, conversation: phase },
      research: {
        ...binding,
        purpose: 'Supply scoped fixture evidence.',
        instructions: 'Inactive activity instructions',
        shell: {},
        verification: [],
      },
    },
  };
}

/** Give the fixture activity a profile, a command, and an applicable standard. */
function resources() {
  return {
    ...family('execution-profiles', [
      {
        id: 'fixture',
        model: 'gpt-6.2-sol',
        reasoning: 'medium',
        webSearch: 'disabled',
      },
    ]),
    ...family('standards', [{ id: 'fixture', document: 'standard.md' }]),
  };
}

/** Derive definition filenames from IDs just as the catalog expects. */
function family(name: string, entries: readonly { id: string; [key: string]: unknown }[]) {
  return Object.fromEntries(
    entries.map((entry) => [`${architecture}/${name}/${entry.id}.yaml`, entry]),
  );
}

function policy(repository: string) {
  return {
    [`${architecture}/project.yaml`]: {
      id: 'fixture',
      remote: repository,
      knowledgeRoot: '.arc',
      contractRegistry: 'contracts.yaml',
      planTemplate: `${architecture}/plan-template.md`,
      application: 'work',
      checks: { environment: 'host', acceptance: [] },
      capabilities: {
        environments: { host: { bash: '5.2.15(1)-release', commands: ['npm test'], scripts: [] } },
        groups: {},
        resources: [],
      },
      delivery: delivery(),
      bindings: '.git/bindings.yaml',
      director: { component: 'plan', activity: 'planning' },
      council: [{ component: 'review', activity: 'assessment' }],
    },
  };
}
