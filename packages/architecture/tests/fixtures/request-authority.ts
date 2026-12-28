import { Architecture } from '../../src/index.js';
import { mapping, root } from './activity.js';
const remote = 'https://example.com/generic.git';
const commands = [
  'cat',
  'ls',
  'rg',
  'echo',
  'test',
  'grep',
  'tr',
  'diff',
  'stat',
  'xargs',
  'git log',
  'arc-edit',
  'arc-expect',
  'arc-question',
  'arc-supplier',
  'arc-research request',
  'arc-escalate',
  'npm test',
  'npm run probe',
  'node',
];
export const requestActivity = {
  ...mapping,
  role: 'designer',
  profile: 'standard',
  instructions: 'Read captured evidence.',
  standards: [],
  shell: { commands: ['cat'] },
};
const project = {
  id: 'generic',
  remote,
  contractRegistry: 'contracts.yaml',
  planTemplate: 'plan.md',
  director: { component: 'other', activity: 'direct' },
  council: [{ component: 'plain', activity: 'review' }],
  capabilities: {
    environments: { host: { bash: '5.2.15(1)-release', commands, scripts: [] } },
    groups: {},
    resources: [],
  },
  checks: { environment: 'host', acceptance: [] },
};
const unassigned = { sequence: [], requested: [] };

/** Exercise the actual authority decoder with arbitrary user-authored activity content. */
interface Options {
  bash?: string;
  hints?: object[];
  ownerProbes?: Record<string, string>;
  resources?: string[];
  applicability?: Record<string, string>;
  live?: boolean;
  plain?: typeof requestActivity;
  checks?: object;
  director?: typeof project.director;
  council?: import('../../src/index.js').Capture['project']['council'];
  extra?: Record<string, object>;
}
export function requestAuthority(acting: object, other: object = {}, options: Options = {}) {
  return resolveFixture(requestDefinitions(acting, other, options));
}

/** Materialize the same project for consumers reading a Git repository. */
export function requestDefinitions(acting: object, other: object = {}, options: Options = {}) {
  const { live, plain = requestActivity, checks, director, extra } = options;
  const host = project.capabilities.environments.host;
  return {
    'contracts.yaml': { contracts: [] },
    [root + 'project.yaml']: {
      ...project,
      capabilities: {
        ...project.capabilities,
        environments: { host: { ...host, bash: options.bash ?? host.bash } },
        hints: options.hints,
        ownerProbes: options.ownerProbes,
        resources: options.resources ?? project.capabilities.resources,
        applicability: options.applicability,
      },
      checks: checks ?? project.checks,
      director: director ?? project.director,
      council: options.council ?? project.council,
    },
    ...extra,
    ...components(acting, other, plain, !!options.council),
    [root + 'roles/designer.yaml']: { id: 'designer', purpose: 'Design' },
    [root + 'execution-profiles/standard.yaml']: {
      id: 'standard',
      model: 'gpt-6.2-sol',
      reasoning: 'high',
      webSearch: live ? 'live' : 'disabled',
    },
  };
}

function resolveFixture(definitions: Record<string, object>) {
  const files = Object.keys(definitions);
  return new Architecture().resolve({
    root: '/generic',
    revision: 'generic-revision',
    remote,
    paths: files,
    files,
    read: (path) => JSON.stringify(definitions[path as keyof typeof definitions]),
  });
}

function components(
  acting: object,
  other: object,
  plain: typeof requestActivity,
  assigned: boolean,
) {
  return {
    [root + 'components/' + ('id' in acting ? String(acting.id) : 'acting') + '.yaml']: {
      id: 'acting',
      purpose: 'Act',
      owns: ['acting'],
      ...acting,
    },
    [root + 'components/other.yaml']: {
      id: 'other',
      purpose: 'Direct',
      owns: ['other', '.arc', 'contracts.yaml'],
      activityFlow: unassigned,
      activities: { direct: requestActivity },
      ...other,
    },
    [root + 'components/plain.yaml']: {
      id: 'plain',
      purpose: 'Another private purpose.',
      owns: ['plain'],
      activityFlow: assigned ? { sequence: ['review'], requested: [] } : unassigned,
      activities: { review: plain },
    },
  };
}

/** Resolve every declared stage through the real catalog decoder. */
export function stagePolicy(stages: object) {
  const actor = {
    activityFlow: { sequence: ['implement'], requested: [] },
    activities: { implement: requestActivity },
  };
  const { inspectChecks, project } = requestAuthority(
    actor,
    {},
    {
      checks: {
        environment: 'host',
        ...stages,
      },
    },
  );
  return { inspectChecks, checks: project.checks };
}
