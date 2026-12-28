import { isDeepStrictEqual } from 'node:util';
import { textDigest, type ContentPatch } from '../../foundation/src/index.js';
import { activityRequest } from './activity-request.js';
import { resolveAuthority, type ActivityAuthority } from './authority.js';
import { affectedActivities } from './guide-impact.js';
import { assertProposalPath, validateScriptChanges } from './proposal.js';
import { overlay } from './proposal-catalog.js';

/** Proposals never determine their own owner or replace the source bytes under review. */
function original(authority: ActivityAuthority, { path, before, content }: ContentPatch) {
  const { source } = authority;
  assertProposalPath(authority, path);
  const exists = source.paths.includes(path);
  if (exists && !source.files?.includes(path)) throw new Error('Not a regular file: ' + path);
  if ((exists ? source.read(path) : null) !== before)
    throw new Error('Proposal baseline mismatch: ' + path);
  if (content !== null && typeof content !== 'string')
    throw new Error('Invalid proposal content: ' + path);
}

/** Return only review material. The overlay is never an executable authority. */
export function previewAuthority(authority: ActivityAuthority, changes: readonly ContentPatch[]) {
  const files = changes.map(({ path, before, content }) => ({ path, before, content }));
  if (new Set(files.map((f) => f.path)).size !== files.length)
    throw new Error('Duplicate proposal path');
  for (const file of files) original(authority, file);
  const next = resolveAuthority(overlay(authority, files));
  if (next.project.contractRegistry !== authority.project.contractRegistry)
    throw new Error('Changed contract registry');
  validateScriptChanges(next, files);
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

export function inspect(authority: ActivityAuthority, component: string, activity: string) {
  const member = authority.components[component];
  const entry = member?.activities[activity];
  if (!member || !entry) return;
  const flow = member.activityFlow;
  const host = authority.inspectVerification(component, activity);
  const { grants, scripts } = entry.executor ? host : authority.inspect(component, activity);
  const request = entry.executor
    ? undefined
    : activityRequest(authority, { component, activity }).request;
  return {
    input: request?.input ?? entry.instructions,
    options: request?.options,
    grants: { ...grants, executor: entry.executor, scripts: identities(scripts) },
    checks: host.grants.shell.verification,
    flow,
    dependencies: member.dependencies,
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
