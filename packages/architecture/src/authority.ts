import { validateScripts } from './script-types.js';
import { activityActor } from './activity.js';
import { workflowNames } from './tools.js';
import { team } from '../../team/src/index.js';
import { validateScriptGrants } from '../../shell/src/index.js';
import { z } from 'zod';
import { openProject, type ProjectSource } from './source.js';
import { load, freeze, readProjectIdentity, readLocks } from './catalog.js';
import { catalogDirectory } from './catalog-paths.js';
import { actorBindings, validateMembership, validateOwnership } from './validation.js';
import {
  id,
  definitionSchemas,
  activityCapabilities,
  contributionFamilies,
} from './catalog-schema.js';
import { validateGroups, checkTemplate, capabilityCatalog, resolveParsed } from './capabilities.js';
const component = definitionSchemas.components;
const commands = activityCapabilities.shape.verification;
const policies = z.strictObject({
  environment: id,
  acceptance: commands,
  guide: commands.nonempty().optional(),
  amendment: commands.nonempty().optional(),
  staging: commands.optional(),
  production: commands.optional(),
});
type Catalog = z.output<typeof capabilityCatalog>;
type Mapping = z.output<typeof component.shape.activities.valueType>;
type Authority = ReturnType<typeof definitions>;
export type ActivityAuthority = ReturnType<typeof captureAuthority>;

/** Read approved bytes from the authority revision, never from the candidate workspace. */
function projectScripts(names: readonly string[], capture: Authority) {
  return names.map((name) => {
    const path = '.arc/architecture/scripts/' + name + '.ts';
    if (!capture.source.files?.includes(path))
      throw new Error('Unprovisioned project script: ' + name);
    const ownership = team.ownerFor(Object.values(capture.components), path);
    if (ownership.kind !== 'owned' || ownership.owner.id !== capture.project.architect?.component)
      throw new Error('Project script lacks exclusive Architect ownership: ' + name);
    return { name, source: capture.source.read(path) };
  });
}

function scriptCatalog(authority: Authority) {
  const catalog = authority.project.capabilities;
  validateGroups(catalog);
  const names = new Set<string>();
  for (const runtime of Object.values(catalog.environments)) {
    validateScriptGrants(runtime.scripts, runtime.commands);
    for (const name of runtime.scripts) names.add(name);
  }
  const scripts = projectScripts([...names], authority);
  validateScripts(scripts);
  return new Map(scripts.map((script) => [script.name, script]));
}

const timing = z
  .strictObject({ targetMinutes: z.int().positive(), hardMinutes: z.int().positive() })
  .refine(
    (value) => value.targetMinutes <= value.hardMinutes,
    'The milestone target must be within its deadline',
  );
const projectSchema = z.object({
  capabilities: capabilityCatalog,
  checks: policies,
  requireBehavior: z.boolean().optional(),
  milestoneTiming: timing.optional(),
  contributionFamilies: contributionFamilies.optional(),
});

function definitions(source: ProjectSource) {
  const identity = readProjectIdentity(source, source.remote);
  const contracts = readLocks(source, identity);
  const project = freeze({ ...identity, ...projectSchema.parse(identity) });
  function family<T extends { id: string }>(name: string, schema: z.ZodType<T>) {
    return load<T>(source, name, (value) => {
      try {
        return freeze(schema.parse(value));
      } catch (cause) {
        throw new Error(name + '/' + value.id + ': ' + String(cause), { cause });
      }
    });
  }
  const components = family(
    'components',
    component.transform((entry) => withFamilies(entry, project.contributionFamilies)),
  );
  const roles = family('roles', definitionSchemas.roles);
  const profiles = family('execution-profiles', definitionSchemas['execution-profiles']);
  const standards = family('standards', definitionSchemas.standards);
  return Object.freeze({ source, contracts, project, components, roles, profiles, standards });
}

function withFamilies(
  entry: z.output<typeof component>,
  families?: z.output<typeof contributionFamilies>,
) {
  const { activityFlow } = entry;
  if (!activityFlow.include?.length) return entry;
  const sequences = { ...activityFlow.sequences };
  for (const name of activityFlow.include) {
    const declared = families && Object.hasOwn(families, name) && families[name];
    if (!declared) throw Error('Unknown contribution family ' + name);
    if (name === 'default' || Object.hasOwn(sequences, name))
      throw Error('Duplicate contribution ' + name);
    sequences[name] = declared;
  }
  return component.parse({ ...entry, activityFlow: { ...activityFlow, sequences } });
}

type Policies = z.output<typeof policies>;
type Stage = Exclude<keyof Policies, 'environment'>;

type Scripts = ReturnType<typeof scriptCatalog>;

function boundScripts(grants: ReturnType<typeof resolveParsed>, catalog: Scripts) {
  return grants.shell.scripts.map((name) => catalog.get(name)!);
}

function stageGrants(grants: ReturnType<typeof resolveParsed>, catalog: Scripts, stage: string) {
  const { parallelWith } = grants.shell;
  return freeze({
    ...grants,
    scripts: boundScripts(grants, catalog),
    ...(grants.shell.supervisedChecks ? { supervisedStage: stage } : {}),
    ...(parallelWith ? { parallelWith } : {}),
  });
}

function checkPrefixes(runtime: Catalog['environments'][string], exact: string[]) {
  const commands = [...runtime.commands, ...runtime.scripts].filter((cmd) =>
    exact.some((check) => check === cmd || check.startsWith(cmd + ' ')),
  );
  if (commands.some((cmd) => runtime.scripts.includes(cmd)) && !commands.includes('node'))
    commands.push('node');
  return commands;
}

/** Resolve only the declared verification requirements for a noninteractive checkpoint. */
function hostMapping(catalog: Catalog, entry: Mapping) {
  const { environment, shell, data, verification } = entry;
  if (
    shell.commands?.length ||
    shell.include?.length ||
    shell.optionalChecks?.length ||
    shell.restartService ||
    entry.service ||
    data.resources.length
  )
    throw new Error('Host activity cannot grant model tools');
  if (!Object.hasOwn(catalog.environments, environment))
    throw new Error('Unknown environment: ' + environment);
  const commands = checkPrefixes(
    catalog.environments[environment]!,
    verification.map(checkTemplate),
  );
  return { ...entry, shell: { commands } };
}

/** Bind every stage before returning the captured catalog. A missing stage grants no checks. */
function bindPolicies(catalog: Catalog, { environment, ...stages }: Policies, scripts: Scripts) {
  if (!Object.hasOwn(catalog.environments, environment))
    throw new Error('checks.environment: unknown check environment ' + environment);
  const runtime = catalog.environments[environment]!;
  const index = new Map<string, ReturnType<typeof stageGrants>>();
  for (const [stage, verification] of Object.entries(stages)) {
    try {
      const exact = verification.map(checkTemplate);
      if (exact.some((command) => /[{}]/.test(command))) throw new Error('Unbound project check');
      const commands = checkPrefixes(runtime, exact);
      const mapping = { environment, shell: { commands }, data: { resources: [] }, verification };
      index.set(stage, stageGrants(resolveParsed(catalog, mapping, stage, false), scripts, stage));
    } catch (cause) {
      throw new Error('checks.' + stage + ': ' + String(cause), { cause });
    }
  }
  return (stage: Stage) => {
    const grants = index.get(stage);
    if (!grants) throw new Error('Missing checks.' + stage);
    return grants;
  };
}

const documentCommands = new Set(['cat', 'ls', 'rg']);
const investigativeCommands = new Set([
  ...documentCommands,
  'pwd',
  'sed',
  'head',
  'tail',
  'nl',
  'wc',
  'sort',
  'uniq',
  'cut',
  'jq',
  'bash',
  'printf',
  'echo',
  'grep',
  'tr',
  'paste',
  'comm',
  'cmp',
  'diff',
  'basename',
  'dirname',
  'realpath',
  'readlink',
  'stat',
  'du',
  'date',
  'test',
  'true',
  'false',
  'seq',
  'tac',
  'rev',
  'fold',
]);

const inquiries = [workflowNames.question, workflowNames.research];
export function readOnlyShell(
  { commands, scripts, verification, optionalChecks }: ReturnType<typeof resolveParsed>['shell'],
  assessment = false,
) {
  return (
    !scripts.length &&
    !verification.length &&
    !optionalChecks?.length &&
    commands.every(
      (command) =>
        investigativeCommands.has(command) ||
        command === 'git log' ||
        command === 'arc-sql' ||
        (assessment && inquiries.includes(command)),
    )
  );
}

function resolve(
  authority: Authority,
  owner: string,
  entry: Mapping,
  readOnly: boolean | 'assessment',
  documents: boolean,
) {
  const { roles, profiles, standards, project } = authority;
  if (!Object.hasOwn(roles, entry.role)) throw new Error('Unknown role: ' + entry.role);
  if (entry.profile && !Object.hasOwn(profiles, entry.profile))
    throw new Error('Unknown profile: ' + entry.profile);
  for (const name of entry.standards)
    if (!Object.hasOwn(standards, name)) throw new Error('Unknown standard: ' + name);
  const mapping = entry.executor ? hostMapping(project.capabilities, entry) : entry;
  const grants = resolveParsed(project.capabilities, mapping, owner, !documents && !entry.executor);
  if (
    (documents && grants.services) ||
    (readOnly &&
      (entry.executor ||
        grants.services ||
        !readOnlyShell(grants.shell, readOnly === 'assessment')))
  )
    throw new Error('Requested and Reflection activities require read-only access');
  return freeze({ entry, grants });
}

/** Bind assessment restrictions to the exact project actor, independently of role labels. */
function validateAssessment({ shell, services }: ReturnType<typeof resolveParsed>) {
  if (services) throw Error('Assessment cannot control development services');
  const clients = new Set(Object.values(workflowNames).map((name) => name.split(' ')[0]));
  clients.add('arc-stack');
  for (const command of shell.commands) {
    if (clients.has(command.split(' ')[0]) && !inquiries.includes(command))
      throw new Error('Unavailable assessment command: ' + command);
  }
  if (shell.checkServices || shell.postgresqlChecks || shell.supervisedChecks)
    throw new Error('Managed services unavailable for assessment');
}

function selection(
  authority: Authority,
  scripts: Scripts,
  owner: string,
  name: string,
  entry: Mapping,
  documents = false,
) {
  const flow = authority.components[owner]!.activityFlow;
  const actor = activityActor(authority.project, { component: owner, activity: name });
  const readOnly =
    flow.requested.includes(name) && actor === 'reviewer'
      ? 'assessment'
      : flow.requested.includes(name) || flow.reflection === name;
  try {
    const result = resolve(authority, owner, entry, readOnly, documents);
    const shared = flow.reflection === name && authority.roles[entry.role]?.instructions;
    if (!entry.instructions.trim() && !(shared && shared.some((line) => line.trim())))
      throw new Error('Missing activity instructions');
    if (actor !== 'steward') validateAssessment(result.grants);
    return freeze({
      ...result,
      actor,
      scripts: boundScripts(result.grants, scripts),
    } as const);
  } catch (cause) {
    throw new Error(owner + '/' + name + ': ' + String(cause), { cause });
  }
}

function activities(authority: Authority, scripts: Scripts) {
  const bound = actorBindings(authority);
  const unused = new Set(Object.keys(authority.project.capabilities.applicability ?? {}));
  const index = new Map<string, ReturnType<typeof selection>>();
  const gates = new Map<string, ReturnType<typeof selection>>();
  for (const { id, activities, activityFlow, purpose } of Object.values(authority.components)) {
    if (!Object.keys(activities).length) throw new Error('Missing activities: ' + id);
    if (!purpose.trim()) throw new Error('Missing purpose: ' + id);
    validateMembership(id, activityFlow, activities, bound, authority.project.council);
    const gate = activityFlow.verification;
    if (gate) {
      const { after, commands } = gate;
      for (const check of commands) unused.delete(checkTemplate(check));
      const host = sequenceGate(activities[after]!, commands);
      gates.set(id + '/' + after, selection(authority, scripts, id, after, host));
    }
    for (const [name, entry] of Object.entries(activities)) {
      for (const check of [...entry.verification, ...(entry.shell.optionalChecks ?? [])])
        unused.delete(checkTemplate(check));
      const key = id + '/' + name;
      const optional = gate?.optionalDuring?.includes(name)
        ? optionalChecks(entry, gate.commands)
        : entry;
      index.set(key, selection(authority, scripts, id, name, optional));
    }
  }
  if (unused.size) throw new Error('Unknown applicability commands: ' + [...unused].join(', '));
  return lookups(authority, scripts, index, gates);
}

function sequenceGate(entry: Mapping, verification: Mapping['verification']): Mapping {
  if (entry.executor || entry.shell.optionalChecks?.length)
    throw Error('Separate sequence self-review and check authority');
  return {
    ...entry,
    executor: 'host',
    shell: {},
    service: undefined,
    data: { resources: [] },
    verification,
  };
}

function optionalChecks(entry: Mapping, commands: Mapping['verification']) {
  const optionalChecks = commands.map((c) => {
    if (typeof c === 'string' || !('parallelWith' in c)) return c;
    const { parallelWith: _pair, ...check } = c;
    return check;
  });
  return {
    ...entry,
    shell: {
      ...entry.shell,
      optionalChecks: [...(entry.shell.optionalChecks ?? []), ...optionalChecks],
    },
  };
}

function lookups(
  authority: Authority,
  scripts: Scripts,
  index: Map<string, ReturnType<typeof selection>>,
  gates: Map<string, ReturnType<typeof selection>>,
) {
  const inspectVerification = (owner: string, name: string) =>
    gates.get(owner + '/' + name) ?? model(owner, name);
  return { inspect, inspectVerification };
  function model(owner: string, name: string) {
    const selected = index.get(owner + '/' + name);
    if (!selected) throw new Error('Unknown activity: ' + owner + '/' + name);
    return selected;
  }
  function inspect(owner: string, name: string, documents = false) {
    const selected = model(owner, name);
    if (selected.entry.executor) throw new Error('Host-only activity: ' + owner + '/' + name);
    if (!documents) return selected;
    const commands = selected.grants.shell.commands.filter((c) => documentCommands.has(c));
    const { service, ...draft } = selected.entry;
    const entry = {
      ...draft,
      shell: { commands },
      data: { resources: [] },
      verification: [],
    };
    return selection(authority, scripts, owner, name, entry, true);
  }
}

/** Reject missing services, build inputs, consumers and providers at capture and preview. */
function validateDependencies({ components, project }: Authority) {
  const providers = team.providers(components);
  for (const { id, dependencies: profile, activities, activityFlow } of Object.values(components)) {
    if (!profile) continue;
    for (const name of [...(profile.build ?? []), ...(profile.validation ?? [])]) {
      if (!Object.hasOwn(components, name))
        throw Error(id + ': unknown dependency component ' + name);
      if (profile.validation?.includes(name) && !components[name]!.activityFlow.verification)
        throw Error('Missing consumer verification for ' + name);
    }
    for (const { capability } of profile.requires ?? []) {
      const provider = providers.get(capability);
      if (!provider || (!provider.available && provider.owner === id))
        throw Error(id + ': unavailable capability ' + capability);
    }
    const assignments = [
      activityFlow.sequence,
      ...Object.values(activityFlow.sequences ?? {}).map((s) => s.sequence),
    ];
    for (const service of profile.services ?? []) {
      for (const name of new Set(assignments.flat())) {
        const environment = activities[name]!.environment;
        if (!project.capabilities.environments[environment]?.services?.includes(service))
          throw Error(id + ': unavailable service ' + service + ' in ' + environment);
      }
    }
  }
}

/** Eagerly reject inconsistent authority before a single model can inspect or activate it. */
export function captureAuthority(directory: string, revision: string) {
  const source = openProject(directory, revision);
  if (source.revision !== revision) throw new Error('Expected a fixed authority revision');
  return resolveAuthority(source);
}

/** Validate a full set of definitions together, including disposable proposal overlays. */
export function resolveAuthority(source: ProjectSource) {
  if (source.paths.some((path) => path.startsWith(catalogDirectory('operations') + '/')))
    throw new Error('Legacy operations directory in capability catalog');
  const authority = definitions(source);
  validateOwnership(authority);
  validateDependencies(authority);
  for (const { document } of Object.values(authority.standards))
    if (!source.files?.includes(document)) throw new Error('Unavailable standard: ' + document);
  const scripts = scriptCatalog(authority);
  const inspectChecks = bindPolicies(
    authority.project.capabilities,
    authority.project.checks,
    scripts,
  );
  return Object.freeze({ ...authority, inspectChecks, ...activities(authority, scripts) });
}
