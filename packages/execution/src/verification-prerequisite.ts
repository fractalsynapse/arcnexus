import { team } from '../../team/src/index.js';
import { isDeepStrictEqual } from 'node:util';
import { parse } from 'yaml';
import { definitionPath, type Capture } from '../../architecture/src/index.js';
import type { Milestone } from '../../direction/src/index.js';
import { textDigest } from '../../foundation/src/index.js';
import { deployedSupervision } from './test-stack-protocol.js';

type Bindings = ReturnType<typeof deployedSupervision>;
type Declaration =
  string | { command: string; fixture?: string; service?: string; git?: string; supervised?: true };
interface ComponentSource {
  activityFlow?: { verification?: { after: string; commands: Declaration[] } };
  activities: Record<
    string,
    { verification?: Declaration[]; shell?: { optionalChecks?: Declaration[] } }
  >;
}

/** Separate only deployed routes for existing checks from a later, independently owed catalog review. */
export function verificationPrerequisite(
  capture: Capture,
  consumer: Milestone,
  pending: readonly Milestone[],
  bindings: Bindings = deployedSupervision(),
) {
  const { owner } = consumer;
  const path = definitionPath('components', owner);
  const provider = pending.find((m) => m.catalogPaths?.includes(path));
  if (!provider || !bindings.some((b) => b.owner === owner)) return;
  const source = parse(capture.source.read(path)) as ComponentSource;
  const { changes, index } = requiredRoutes(capture, consumer, source, bindings);
  if (index === undefined) return;
  const stage: Milestone = {
    id: 'verification-' + textDigest(JSON.stringify([consumer.id, provider.id, path])),
    owner: provider.owner,
    catalogPaths: [path],
    steps: [],
    intent:
      'Only add supervised: true to the existing checks listed here, preserving command templates, order and all other declarations. Use {command: <original>, supervised: true} for string entries. Leave additional checks and all other changes for the later catalog assignment ' +
      provider.id +
      '. ' +
      changes.join('; '),
    criteria: provider.criteria,
  };
  return { index, stage, expected: source };
}

function requiredRoutes(
  capture: Capture,
  consumer: Milestone,
  source: ComponentSource,
  bindings: Bindings,
) {
  const { owner } = consumer;
  const changes: string[] = [];
  let index: number | undefined;
  for (const [i, { activity, inapplicable }] of consumer.steps.entries()) {
    if (inapplicable) continue;
    const entry = source.activities[activity];
    if (!entry) continue;
    const { shell } = capture.inspectVerification(owner, activity).grants;
    const scope = bindings.filter((b) => b.owner === owner && b.activity === activity);
    const before = changes.length;
    const gate = source.activityFlow?.verification;
    const required = gate?.after === activity ? gate.commands : entry.verification;
    supervise(required, shell.verification, scope, 'required', changes);
    supervise(
      entry.shell?.optionalChecks,
      shell.optionalChecks ?? [],
      scope,
      'regression',
      changes,
    );
    if (changes.length !== before) index ??= i;
  }
  return { changes, index };
}

/** Compare resolved commands and provider scopes, retaining the original template in the proposal. */
function supervise(
  entries: Declaration[] | undefined,
  commands: readonly string[],
  bindings: Bindings,
  mode: 'required' | 'regression',
  changes: string[],
) {
  if (!entries) return;
  for (const [i, entry] of entries.entries()) {
    const item = typeof entry === 'string' ? { command: entry } : entry;
    if (item.git || item.service || item.supervised) continue;
    const match = bindings.find(
      (b) => b.mode === mode && b.command === commands[i] && b.fixture === item.fixture,
    );
    if (!match) continue;
    entries[i] = { ...item, supervised: true };
    changes.push(match.activity + ' ' + mode + ' ' + item.command);
  }
}

/** A completed contract does not attest commands added for a later engineering assignment.
 * Keep all original grants and require each addition in the remaining owner sequence. */
export function prospectiveChecks(
  before: Capture,
  after: Capture,
  owner: string,
  activity: string,
  pending: readonly Milestone[],
) {
  if (!after.components[owner]?.activities[activity]) return false;
  const prior = before.inspectVerification(owner, activity);
  const next = after.inspectVerification(owner, activity);
  const shell = next.grants.shell;
  const old = prior.grants.shell;
  const added = [...shell.verification, ...(shell.optionalChecks ?? [])].filter(
    (command) => !old.verification.includes(command) && !old.optionalChecks?.includes(command),
  );
  if (!added.length || !added.every((command) => shell.supervisedChecks?.includes(command)))
    return false;
  if (!pending.some((m) => hasRequiredChecks(after, m, owner, activity, added))) return false;
  const projected = retainedShell(shell, old, added);
  return (
    isDeepStrictEqual({ ...next.grants, shell: projected }, prior.grants) &&
    isDeepStrictEqual(next.scripts, prior.scripts) &&
    before.components[owner]?.activities[activity]?.executor ===
      after.components[owner]?.activities[activity]?.executor
  );
}

type CheckShell = ReturnType<Capture['inspectVerification']>['grants']['shell'];

function retainedShell(shell: CheckShell, old: CheckShell, added: string[]) {
  const projected = { ...shell };
  for (const field of [
    'verification',
    'optionalChecks',
    'supervisedChecks',
    'postgresqlChecks',
  ] as const) {
    const remaining = shell[field]?.filter((command) => !added.includes(command));
    if (remaining?.length || old[field]) Object.assign(projected, { [field]: remaining });
    else Reflect.deleteProperty(projected, field);
  }
  return projected;
}

function hasRequiredChecks(
  capture: Capture,
  m: Milestone,
  owner: string,
  activity: string,
  added: string[],
) {
  if (m.owner !== owner || m.contract || m.catalogPaths || !m.intent) return false;
  const steps = m.steps.filter((s) => !s.inapplicable);
  if (!steps.some((s) => s.activity === activity)) return false;
  const required = steps.flatMap(
    (s) => capture.inspectVerification(m.owner, s.activity).grants.shell.verification,
  );
  return added.every((c) => required.includes(c));
}

/** Give planning evidence of consumers and missing bindings. Neither fact grants a route. */
export function integrationInputs(capture: Capture, bindings: Bindings = deployedSupervision()) {
  const members = Object.values(capture.components);
  function resolve(path: string) {
    const result = team.ownerFor(members, path);
    if (result.kind === 'owned') return result.owner.id;
  }
  const consumers = capture.source.relativeImports?.().flatMap(({ file, target }) => {
    const owner = resolve(target),
      consumer = resolve(file);
    return owner && consumer && owner !== consumer ? [{ owner, consumer, file, target }] : [];
  });
  const unbound = bindings.filter(({ owner, activity, mode, command, fixture }) => {
    if (mode === 'project' || !capture.components[owner]?.activities[activity]) return false;
    const { shell } = capture.inspectVerification(owner, activity).grants;
    const commands = mode === 'required' ? shell.verification : shell.optionalChecks;
    return (
      commands?.includes(command) &&
      !shell.supervisedChecks?.includes(command) &&
      !shell.checkServices?.[command] &&
      !shell.inventoryChecks?.includes(command) &&
      Boolean(shell.postgresqlChecks?.includes(command)) === Boolean(fixture)
    );
  });
  return { revision: capture.source.revision, consumers, unbound };
}
export { verifyOwnerEnvironments } from './owner-environments.js';
