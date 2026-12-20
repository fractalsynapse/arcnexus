import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import type { RoundConsumptionFixture } from '../../../../packages/execution/tests/fixtures/round-consumption.js';

export type Variant = 'clean' | 'protected' | 'moved' | 'binding' | 'prepared' | 'profile';
export const issue = '17';
export const branch = issue + '-task';

/** Bind the original completed step to a real command distinct from assembled checks. */
function requireActivityCheck(project: RoundConsumptionFixture) {
  const file = join(project.root, '.arc/architecture/components/work.yaml');
  const component = parse(readFileSync(file, 'utf8')) as {
    activities: { implementation: { verification: string[] } };
  };
  component.activities.implementation.verification = ['cat baseline'];
  writeFileSync(file, stringify(component));
  project.git('commit', '-am', 'Require scoped verification of retained work');
}

/** Retain an unpublished issue branch and a newer staging policy. */
export function initializeGit(project: RoundConsumptionFixture, variant: Variant) {
  project.git('config', '--unset', 'url.' + project.root + '.insteadOf');
  requireActivityCheck(project);
  const prior = project.git('rev-parse', 'HEAD');
  project.git('push', 'origin', 'HEAD:refs/heads/staging', 'HEAD:refs/heads/main');
  project.git('switch', '-c', branch);
  writeFileSync(join(project.root, 'baseline'), 'retained contribution\n');
  project.git('commit', '-am', 'Checked checkpoint');
  const head = project.git('rev-parse', 'HEAD');
  const candidate = project.git('rev-parse', 'HEAD^{tree}');
  project.git('push', 'origin', branch);
  project.git('switch', 'staging');
  project.git('branch', '-D', branch);
  enableStagingChecks(project, variant === 'protected');
  if (variant === 'profile') {
    const path = join(project.root, '.arc/architecture/execution-profiles/work.yaml');
    const profile = parse(readFileSync(path, 'utf8')) as { reasoning: string };
    profile.reasoning = 'high';
    writeFileSync(path, stringify(profile));
  }
  project.git('commit', '-am', 'Approve the staging check policy');
  project.git('push', 'origin', 'staging');
  return { prior, head, candidate, revision: project.git('rev-parse', 'HEAD') };
}

/** Give staging its check only in the newly trusted fixture catalog. */
export function enableStagingChecks(project: RoundConsumptionFixture, protectedPath: boolean) {
  const file = join(project.root, '.arc/architecture/project.yaml');
  const updated = parse(readFileSync(file, 'utf8')) as {
    checks: { staging?: string[] };
    capabilities: { environments: { host: { commands: string[] } } };
  };
  if (protectedPath) Object.assign(updated, { planTemplate: 'baseline' });
  if (!updated.checks.staging?.length) updated.capabilities.environments.host.commands.push('grep');
  updated.checks.staging = [
    updated.checks.staging?.length ? 'grep -q contribution baseline' : 'grep -q retained baseline',
  ];
  writeFileSync(file, stringify(updated));
}
