import {
  names,
  commands,
  environment,
  checks,
  activityCapabilities,
  operationApplicability,
} from './catalog-schema.js';
import { z } from 'zod';
import { freeze } from './catalog.js';
import { commandPrefix, validateScriptGrants } from '../../shell/src/index.js';

export const capabilityCatalog = z.strictObject({
  environments: z.record(z.string(), environment),
  buildOutput: z
    .strictObject({
      command: z.string().trim().nonempty(),
      directory: z
        .string()
        .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/)
        .refine((name) => name !== 'node_modules'),
      consumers: z.array(z.string().trim().nonempty()).nonempty(),
    })
    .optional(),
  defaults: names.optional(),
  ownerProbes: z.record(z.string(), z.string()).optional(),
  hints: z
    .array(
      z.strictObject({
        commands: names.nonempty(),
        resources: names.optional(),
        text: z
          .string()
          .trim()
          .nonempty()
          .regex(/^[^\r\n]+$/),
      }),
    )
    .optional(),
  groups: z.record(z.string(), commands),
  resources: names,
  applicability: z
    .record(
      z.string().regex(/(?:^| )\{owner\}(?: |$)/, 'Expected owner argument'),
      z.enum(operationApplicability),
    )
    .optional(),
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

/** Validate group definitions even when no current activity uses them. */
export function validateGroups({
  groups,
  environments,
  defaults,
  hints,
  resources,
}: z.output<typeof capabilityCatalog>) {
  const available = new Set(
    Object.values(environments).flatMap(({ commands, scripts }) => [...commands, ...scripts]),
  );
  for (const hint of hints ?? []) {
    for (const command of hint.commands)
      if (!available.has(command)) throw new Error('Unknown hint command: ' + command);
    for (const relation of hint.resources ?? [])
      if (!resources.includes(relation)) throw new Error('Unknown hint relation: ' + relation);
  }
  if (defaults) expand({ include: defaults }, groups);
  for (const runtime of Object.values(environments))
    serviceGrants(runtime, Object.keys(runtime.diagnostics ?? {}));
  const all = expand({ include: Object.keys(groups) }, groups);
  for (const command of all)
    if (!available.has(command)) throw new Error('Unknown group command: ' + command);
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

function exactCommand(command: string, owner: string, prefixes: string[][], seen: Set<string>) {
  const words = contextualWords(command, owner);
  if (
    words.some((word) => !/^[-\w.:/@=+]+$/.test(word)) ||
    !prefixes.some((prefix) => prefix.every((word, i) => words[i] === word))
  )
    throw new Error('Unavailable verification command: ' + command);
  const exact = words.join(' ');
  if (seen.has(exact)) throw new Error('Duplicate verification command: ' + exact);
  seen.add(exact);
  return exact;
}

function restartBinding(grants: string[], services: string[], restartService?: string) {
  if (
    grants.includes('arc-stack restart') !== Boolean(restartService) ||
    (restartService && !services.includes(restartService))
  )
    throw new Error('Missing or unavailable restart service for arc-stack restart');
  return restartService ? { restartService } : {};
}

type Runtime = z.output<typeof environment>;
type Activity = z.infer<typeof activityCapabilities>;

export function checkTemplate(entry: z.infer<typeof checks>[number]) {
  const command = typeof entry === 'string' ? entry : entry.command;
  return command.split(/[ \t]+/).join(' ');
}

type Rules = z.output<typeof capabilityCatalog>['applicability'];
type Scope = { owner: string; applicability: (typeof operationApplicability)[number] };

/** Require each verification command to match a resolved prefix on whole words. */
function checkResolver(grants: string[], owner: string, runtime: Runtime, rules: Rules) {
  const scopes = new Map<string, Scope>();
  const prefixes = grants.map(commandPrefix);
  const seen = new Set<string>();
  const targets = new Map<string, string>();
  const bindings = checkBindings(runtime, targets);
  function resolve(entry: z.infer<typeof checks>[number]) {
    const template = checkTemplate(entry);
    const exact = exactCommand(template, owner, prefixes, seen);
    if (rules && Object.hasOwn(rules, template))
      scopes.set(exact, { owner, applicability: rules[template]! });
    if (typeof entry === 'string') return exact;
    bindings.bind(entry, exact);
    return exact;
  }
  return { resolve, scopes, targets, ...bindings.checks };
}

function checkBindings(runtime: Runtime, targets: Map<string, string>) {
  const postgresqlChecks: string[] = [];
  const supervisedChecks: string[] = [];
  const inventoryChecks: string[] = [];
  function bind(entry: Exclude<z.infer<typeof checks>[number], string>, exact: string) {
    if (runtime.scripts.includes(exact.split(' ')[0]!))
      throw new Error('Script checks require the local script environment: ' + exact);
    if ('supervised' in entry) supervisedChecks.push(exact);
    if ('fixture' in entry && entry.fixture) {
      if (!runtime.fixtures?.includes(entry.fixture))
        throw new Error('Unavailable verification fixture: ' + entry.fixture);
      postgresqlChecks.push(exact);
    } else if ('git' in entry) inventoryChecks.push(exact);
    if ('service' in entry && entry.service) {
      if (!runtime.services?.includes(entry.service))
        throw new Error('Unavailable check service: ' + entry.service);
      targets.set(exact, entry.service);
    }
  }
  return { bind, checks: { postgresqlChecks, supervisedChecks, inventoryChecks } };
}

function resolveChecks(
  activity: Activity,
  grants: string[],
  owner: string,
  runtime: Runtime,
  rules: Rules,
) {
  const { resolve, scopes, targets, inventoryChecks, postgresqlChecks, supervisedChecks } =
    checkResolver(grants, owner, runtime, rules);
  const verification = activity.verification.map(resolve);
  const optionalChecks = activity.shell.optionalChecks?.map(resolve);
  const parallel = parallelChecks(activity.verification, verification, targets);
  if (
    activity.shell.optionalChecks?.some(
      (entry) => typeof entry !== 'string' && 'parallelWith' in entry,
    )
  )
    throw new Error('parallelWith requires mandatory verification');
  return {
    verification,
    ...restartBinding(grants, runtime.services ?? [], activity.shell.restartService),
    ...(optionalChecks && { optionalChecks }),
    ...(scopes.size ? { checkScopes: Object.fromEntries(scopes) } : {}),
    ...(supervisedChecks.length ? { supervisedChecks } : {}),
    ...(postgresqlChecks.length ? { postgresqlChecks } : {}),
    ...(inventoryChecks.length ? { inventoryChecks } : {}),
    ...(parallel.size ? { parallelWith: Object.fromEntries(parallel) } : {}),
    ...(targets.size ? { checkServices: Object.fromEntries(targets) } : {}),
  };
}

/** Produce one immutable activity snapshot for inspection, admission and verification. */
export function resolveCapabilities(input: unknown, mapping: unknown, owner: string) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(owner)) throw new Error('Invalid owner');
  return resolveParsed(capabilityCatalog.parse(input), activityCapabilities.parse(mapping), owner);
}

function serviceGrants(runtime: z.infer<typeof environment>, grant: Activity['service']) {
  const control = Array.isArray(grant);
  const names = control ? grant : grant?.observe;
  if (!names?.length) return {};
  if (new Set(names).size !== names.length) throw Error('Duplicate service grant');
  const services = Object.fromEntries(
    names.map((name) => {
      if (!runtime.services?.includes(name)) throw Error('Unknown service: ' + name);
      return [
        name,
        !control
          ? null
          : Object.hasOwn(runtime.diagnostics ?? {}, name)
            ? runtime.diagnostics![name]!
            : [],
      ];
    }),
  );
  return { services };
}

function resolvedCommands(commands: string[], scripts: string[]) {
  const resolved = [...commands, ...scripts];
  if (new Set(resolved).size !== resolved.length) throw new Error('Duplicate resolved command');
  return resolved;
}
export function resolveParsed(
  catalog: z.output<typeof capabilityCatalog>,
  activity: Activity,
  owner: string,
  inherit = true,
) {
  const { environments, applicability } = catalog;
  const { environment: name, data } = activity;
  if (!Object.hasOwn(environments, name)) throw new Error('Unknown environment: ' + name);
  const runtime = environments[name]!;
  const commands: string[] = [],
    scripts: string[] = [];
  for (const grant of activityCommands(catalog, activity, inherit)) {
    const script = runtime.scripts.includes(grant);
    if (script === runtime.commands.includes(grant))
      throw new Error('Unknown or ambiguous shell command: ' + grant);
    if (script) scripts.push(grant);
    else commands.push(contextualWords(grant, owner).join(' '));
  }
  validateScriptGrants(scripts, commands);
  const resolved = resolvedCommands(commands, scripts);
  const checklist = resolveChecks(activity, resolved, owner, runtime, applicability);
  const diagnostics = inherit ? diagnosticCommands(catalog, commands, owner, checklist) : undefined;
  return freeze({
    ...serviceGrants(runtime, activity.service),
    bash: runtime.bash,
    shell: { environment: name, commands, scripts, ...checklist, ...diagnostics },
    resources: data.resources,
  });
}

/** An exact diagnostic needs its own granted prefix and cannot stand in for a required check. */
function diagnosticCommands(
  catalog: z.output<typeof capabilityCatalog>,
  commands: string[],
  owner: string,
  checklist: ReturnType<typeof resolveChecks>,
) {
  const seen = new Set<string>();
  for (const [prefix, command] of Object.entries(catalog.ownerProbes ?? {})) {
    if (!commands.includes(prefix)) continue;
    if (
      [...checklist.verification, ...(checklist.optionalChecks ?? [])].some(
        (id) => id === prefix || id.startsWith(prefix + ' '),
      )
    )
      throw Error('A diagnostic cannot be a verification command');
    exactCommand(command, owner, [commandPrefix(prefix)], seen);
  }
  if (seen.size) return { diagnostics: [...seen], diagnosticOwner: owner };
}

function activityCommands(
  { groups, defaults, resources }: z.output<typeof capabilityCatalog>,
  activity: Activity,
  inherit: boolean,
) {
  for (const relation of activity.data.resources)
    if (!resources.includes(relation)) throw new Error('Unknown data.resources: ' + relation);
  const explicit = expand(activity.shell, groups);
  const data = activity.data.resources.length;
  if (!data && explicit.includes('arc-sql')) throw new Error('arc-sql requires data.resources');
  if (!inherit || !defaults || !explicit.length) return explicit;
  const basic = expand({ include: defaults }, groups).filter(
    (command) => data || command !== 'arc-sql',
  );
  return [...new Set([...basic, ...explicit])];
}

/** Resolve overlap against the previous template and retain only its bound identity. */
function parallelChecks(
  entries: z.infer<typeof checks>,
  commands: string[],
  services: Map<string, string>,
) {
  const pairs = new Map<string, string>();
  for (const [index, entry] of entries.entries()) {
    if (typeof entry === 'string' || !('parallelWith' in entry) || entry.parallelWith === undefined)
      continue;
    const previous = entries[index - 1];
    const command = commands[index - 1];
    if (
      !previous ||
      !command ||
      checkTemplate(previous) !== entry.parallelWith ||
      services.has(command)
    )
      throw new Error('parallelWith requires the preceding local command: ' + entry.parallelWith);
    pairs.set(commands[index]!, command);
  }
  return pairs;
}
