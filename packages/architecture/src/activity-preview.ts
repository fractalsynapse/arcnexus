import { isDeepStrictEqual } from 'node:util';
import { textDigest, type ContentPatch } from '../../foundation/src/index.js';
import { validateScriptName } from '../../shell/src/index.js';
import { activityRequest } from './activity-request.js';
import { resolveAuthority, type ActivityAuthority } from './authority.js';
import { catalogDirectory } from './catalog-paths.js';
import { affectedActivities } from './guide-impact.js';
import { assertArchitectureOwner, guidePath } from './proposal.js';
import { overlay } from './proposal-catalog.js';

const scripts = catalogDirectory('scripts') + '/';

/** Proposals never determine their own owner or replace the source bytes under review. */
function original(authority: ActivityAuthority, { path, before, content }: ContentPatch) {
  const { source, project } = authority;
  assertArchitectureOwner(authority, project.architect?.component, path);
  const exists = source.paths.includes(path);
  if (exists && !source.files?.includes(path)) throw new Error('Not a regular file: ' + path);
  if ((exists ? source.read(path) : null) !== before)
    throw new Error('Proposal baseline mismatch: ' + path);
  if (content !== null && typeof content !== 'string')
    throw new Error('Invalid proposal content: ' + path);
  if (!path.startsWith(scripts)) {
    if (!guidePath(authority, path)) throw new Error('Implementation path: ' + path);
    return;
  }
  if (!path.endsWith('.ts')) throw new Error('Expected TypeScript script: ' + path);
  const name = path.slice(scripts.length, -3);
  validateScriptName(name);
  if (content !== null) return name;
}

/** Return only review material. The overlay is never an executable authority. */
export function previewAuthority(authority: ActivityAuthority, changes: readonly ContentPatch[]) {
  const files = changes.map(({ path, before, content }) => ({ path, before, content }));
  if (new Set(files.map((f) => f.path)).size !== files.length)
    throw new Error('Duplicate proposal path');
  const names = files.map((file) => original(authority, file));
  const next = resolveAuthority(overlay(authority, files));
  if (next.project.contractRegistry !== authority.project.contractRegistry)
    throw new Error('Changed contract registry');
  const environments = Object.values(next.project.capabilities.environments);
  for (const name of names)
    if (name && !environments.some((env) => env.scripts.includes(name)))
      throw new Error('Unprovisioned script: ' + name);
  return {
    baseline: authority.source.revision,
    files,
    ...affectedActivities(authority, next, inspect),
    stages: stageChanges(authority, next),
  };
}

function identities(bound: readonly { name: string; source: string }[]) {
  return bound.map(({ name, source }) => ({ name, digest: textDigest(source) }));
}

function inspect(authority: ActivityAuthority, component: string, activity: string) {
  const member = authority.components[component];
  const entry = member?.activities[activity];
  if (!member || !entry) return;
  const flow = member.activityFlow;
  if (entry.executor)
    return {
      input: entry.instructions,
      options: undefined,
      grants: entry.executor,
      checks: entry.verification,
      flow,
    };
  const { request } = activityRequest(authority, { component, activity });
  const { grants, scripts } = authority.inspect(component, activity);
  return {
    input: request.input,
    options: request.options,
    grants: { ...grants, scripts: identities(scripts) },
    checks: grants.shell.verification,
    flow,
  };
}

function stageChanges(before: ActivityAuthority, after: ActivityAuthority) {
  const read = (
    authority: ActivityAuthority,
    stage: Parameters<ActivityAuthority['inspectChecks']>[0],
  ) => {
    if (!Object.hasOwn(authority.project.checks, stage)) return;
    const { scripts, ...grants } = authority.inspectChecks(stage);
    return { ...grants, scripts: identities(scripts) };
  };
  const changes: Record<string, unknown> = {};
  for (const stage of ['guide', 'acceptance', 'staging', 'production'] as const) {
    const prior = read(before, stage);
    const next = read(after, stage);
    if (!isDeepStrictEqual(prior, next)) changes[stage] = { before: prior, after: next };
  }
  return changes;
}
