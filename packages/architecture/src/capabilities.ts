import { z } from 'zod';
import { freeze } from './catalog.js';
import { commandPrefix } from '../../shell/src/index.js';

const names = z.array(z.string().trim().nonempty());
const commands = z.strictObject({ commands: names.optional(), include: names.optional() });
const environment = z.strictObject({
  bash: z.string().trim().nonempty(),
  commands: names,
  scripts: names,
});
export const capabilityCatalog = z.strictObject({
  environments: z.record(z.string(), environment),
  groups: z.record(z.string(), commands),
  resources: names,
});
export const activityCapabilities = z.strictObject({
  environment: z.string(),
  shell: commands,
  data: z.strictObject({ resources: names }),
  verification: names,
});

type Commands = z.infer<typeof commands>;

/** Resolve group membership without treating inherited object properties as declarations. */
function expand(root: Commands, groups: Record<string, Commands>) {
  const stack = new Set<string>(),
    resolved = new Set<string>(),
    grants = new Set<string>();
  function visit(group: Commands) {
    for (const name of group.include ?? []) {
      if (stack.has(name)) throw new Error('shell.include cycle: ' + [...stack, name].join(' -> '));
      if (resolved.has(name)) continue;
      if (!Object.hasOwn(groups, name)) throw new Error('Unknown shell.include: ' + name);
      stack.add(name);
      visit(groups[name]!);
      stack.delete(name);
      resolved.add(name);
    }
    for (const command of group.commands ?? []) grants.add(command);
  }
  visit(root);
  return [...grants];
}

/** Both confined runners start in the workspace. Never substitute a path on the Host. */
function contextualWords(command: string, owner: string) {
  return command.split(/[ \t]+/).map((word, index) => {
    if (index && word === '{owner}') return owner;
    if (index && word === '{workspace}') return '.';
    if (/[{}]/.test(word)) throw new Error('Invalid command argument: ' + word);
    return word;
  });
}

/** Require each verification command to match a resolved prefix on whole words. */
function resolveChecks(checks: string[], grants: string[], owner: string) {
  const prefixes = grants.map(commandPrefix);
  const resolved = checks.map((command) => {
    const words = contextualWords(command, owner);
    if (
      words.some((word) => !/^[-\w.:/@=+]+$/.test(word)) ||
      !prefixes.some((prefix) => prefix.every((word, i) => words[i] === word))
    )
      throw new Error('Unavailable verification command: ' + command);
    return words.join(' ');
  });
  if (new Set(resolved).size !== resolved.length) throw new Error('Duplicate verification command');
  return resolved;
}

/** Produce one immutable activity snapshot for inspection, admission and verification. */
export function resolveCapabilities(input: unknown, mapping: unknown, owner: string) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(owner)) throw new Error('Invalid owner');
  const { environments, groups, resources } = capabilityCatalog.parse(input);
  const activity = activityCapabilities.parse(mapping);
  const name = activity.environment;
  if (!Object.hasOwn(environments, name)) throw new Error('Unknown environment: ' + name);
  const runtime = environments[name]!;
  const grants = expand(activity.shell, groups);
  const allowed = activity.data.resources;
  for (const relation of allowed)
    if (!resources.includes(relation)) throw new Error('Unknown data.resources: ' + relation);
  const commands: string[] = [],
    scripts: string[] = [];
  for (const grant of grants) {
    const script = runtime.scripts.includes(grant);
    if (script === runtime.commands.includes(grant))
      throw new Error('Unknown or ambiguous shell command: ' + grant);
    if (script) scripts.push(grant);
    else commands.push(contextualWords(grant, owner).join(' '));
  }
  const resolved = [...commands, ...scripts];
  if (new Set(resolved).size !== resolved.length) throw new Error('Duplicate resolved command');
  const verification = resolveChecks(activity.verification, resolved, owner);
  return freeze({
    bash: runtime.bash,
    shell: { environment: name, commands, scripts, verification },
    resources: allowed,
  });
}
