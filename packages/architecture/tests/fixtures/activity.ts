import { execFileSync } from 'node:child_process';
import type { TestContext } from 'node:test';
import { Architecture } from '../../src/index.js';
import { OwnershipProject } from '../integration/ownership-project.js';

interface Options {
  files?: Record<string, string>;
  assignedActivity?: string;
  paired?: boolean;
  research?: boolean;
  applicability?: import('../../src/index.js').ActivityAuthority['project']['capabilities']['applicability'];
  scripts?: Record<string, string>;
  commands: string[];
  resources?: string[];
  fixtures?: 'postgresql'[];
  verification?: (string | { command: string; fixture: 'postgresql' })[];
  bash?: string;
  services?: string[];
  diagnostics?: Record<string, string[]>;
  optionalChecks?: (
    string | { command: string; service: string } | { command: string; git: 'inventory' }
  )[];
  restartService?: string;
}

export const root = '.arc/architecture/';
export const mapping = {
  environment: 'host',
  shell: {},
  data: { resources: [] },
  verification: [],
};

/** Give native consumers real immutable Git authority with the installed Bash identity. */
export function nativeActivity(t: TestContext, options: Options, remote?: string) {
  const project = new OwnershipProject(t, 'unique', remote);
  const bash = fixtureBash();
  const revision = prepare(project, { ...options, bash });
  const authority = new Architecture().captureAuthority(project.root, revision);
  return { authority, component: 'beta', activity: options.assignedActivity ?? 'maintenance' };
}

export function prepare(
  project: OwnershipProject,
  options: Options = { commands: ['npm test'], verification: ['npm test -- {owner}'] },
) {
  const { commands, resources = [], optionalChecks, restartService } = options;

  for (const [path, text] of Object.entries(options.files ?? {})) project.write(path, text);
  const scripts = Object.keys(options.scripts ?? {});
  for (const [name, source] of Object.entries(options.scripts ?? {}))
    project.write(root + 'scripts/' + name + '.ts', source);
  project.yaml(root + 'project.yaml', {
    ...project.capture.project,
    architect: scripts.length ? project.capture.project.director : undefined,
    checks: { environment: 'host', acceptance: [] },
    capabilities: {
      applicability: options.applicability,
      environments: { host: testEnvironment(options, scripts) },
      groups: {},
      resources,
    },
  });
  writeComponents(project, options, {
    ...mapping,
    shell: { commands: [...commands, ...scripts], optionalChecks, restartService },
    data: { resources },
    service: options.diagnostics ? Object.keys(options.diagnostics) : undefined,
    verification: options.verification ?? [],
  });
  return commit(project);
}

function testEnvironment(
  { bash = '5.2.15(1)-release', commands, services, diagnostics, fixtures }: Options,
  scripts: string[],
) {
  return { bash, commands, scripts, services, diagnostics, fixtures };
}
function writeComponents(
  project: OwnershipProject,
  { paired, research, assignedActivity }: Options,
  grants: object,
) {
  for (const component of Object.values(project.capture.components)) {
    const [original, entry] = Object.entries(component.activities)[0]!;
    const { role, profile, standards, instructions } = entry;
    const model = { role, profile, standards, instructions, ...mapping };
    const assigned = component.id === 'beta';
    const name = assigned && assignedActivity ? assignedActivity : original;
    const conversation = assigned && paired ? 'work' : undefined;
    const task = assigned ? { ...model, ...grants, conversation } : model;
    const activityFlow = conversation
      ? { ...component.activityFlow, sequence: [name, 'documentation'] }
      : assigned && assignedActivity
        ? { ...component.activityFlow, sequence: [name] }
        : component.activityFlow;
    project.yaml(root + 'components/' + component.id + '.yaml', {
      ...component,
      activityFlow:
        assigned && research ? { ...activityFlow, requested: ['research'] } : activityFlow,
      activities: {
        [name]: task,
        ...(assigned && research && { research: { ...model, purpose: 'Investigate' } }),
        ...(conversation && { documentation: { ...model, conversation } }),
      },
    });
  }
}

export function commit(project: OwnershipProject) {
  project.git('add', '.');
  project.git('commit', '-qm', 'Captured authority');
  return project.git('rev-parse', 'HEAD').trim();
}

export function fixtureBash() {
  return execFileSync('/usr/bin/bash', ['-c', 'printf %s "$BASH_VERSION"'], {
    encoding: 'utf8',
  });
}
