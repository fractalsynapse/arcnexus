import { diagnostics } from '../../service/src/browser.js';
import { z } from 'zod';
import { parseDocument } from 'yaml';
import type { ArchitectureFamily } from './file-draft.js';
import { modelCapability } from './profile-capabilities.js';

import { stackServiceName } from '../../foundation/src/runtime-image.js';
const name = z.string().trim().nonempty();
export const names = z.array(name);
export const serviceCheck = z.strictObject({
  command: name,
  service: stackServiceName,
  parallelWith: name.optional(),
});
const fixture = z.literal('postgresql');
export const checks = z.array(
  z.union([
    name,
    serviceCheck,
    z.strictObject({ command: name, supervised: z.literal(true), fixture: fixture.optional() }),
    z.strictObject({ command: name, fixture }),
    z.strictObject({
      command: name,
      git: z.literal('inventory'),
      service: stackServiceName.optional(),
    }),
  ]),
);
export const commands = z.strictObject({ commands: names.optional(), include: names.optional() });
export const environment = z.strictObject({
  bash: z.string().trim().nonempty(),
  commands: names,
  scripts: names,
  fixtures: z.array(fixture).optional(),
  services: z.array(stackServiceName).optional(),
  diagnostics: diagnostics.optional(),
});
export const activityCapabilities = z.strictObject({
  environment: z.string(),
  shell: commands.extend({
    optionalChecks: checks.optional(),
    restartService: stackServiceName.optional(),
  }),
  service: z
    .union([
      z.array(stackServiceName),
      z.strictObject({ observe: z.array(stackServiceName).nonempty() }),
    ])
    .optional(),
  data: z.strictObject({ resources: names }),
  verification: checks,
});

const text = z.string();
const rate = z.number().nonnegative();
/** Bind flat USD per million token rates to an approved source and model. */
export const profilePricing = z.strictObject({
  model: text.trim().min(1),
  basis: text.trim().min(1),
  input: rate,
  cachedInput: rate,
  output: rate,
});
const lines = z.array(text);
export const id = text.regex(/^[a-z0-9][a-z0-9-]*$/);
const definition = z.looseObject({ id });
const activity = z.strictObject({
  ...activityCapabilities.shape,
  purpose: text.optional(),
  role: id,
  profile: id.optional(),
  conversation: id.optional(),
  executor: z.literal('host').optional(),
  instructions: text,
  standards: z.array(id),
  assessmentReport: z.literal('optimization').optional(),
});
export const operationApplicability = [
  'owner-test-suites',
  'owner-format-files',
  'owner-lint-files',
] as const;
export const componentOwnership = definition.extend({ owns: lines });

const regression = z.literal('required').optional();

export const contributionFamilies = z.record(
  id,
  z.strictObject({
    regression,
    contractOnly: z.literal(true).optional(),
    purpose: text.trim().min(1),
    sequence: z.array(id).nonempty(),
  }),
);

/** One component owns both its ordered assignments and separately requested activities. */
export const componentActivityFlow = z.strictObject({
  verification: z
    .strictObject({
      after: id,
      commands: checks.nonempty(),
      regression,
      optionalDuring: z.array(id).optional(),
    })
    .optional(),
  sequence: z.array(id),
  include: z.array(id).optional(),
  sequences: contributionFamilies.optional(),
  requested: z.array(id),
  reflection: id.optional(),
});

export type ComponentActivityFlow = z.output<typeof componentActivityFlow>;

const unique = (items: string[]) => new Set(items).size === items.length;
const references = z.array(id).refine(unique, 'Duplicate dependency reference');
const dependencies = z.strictObject({
  provides: references.optional(),
  delivers: references.optional(),
  requires: z.array(z.strictObject({ capability: id, when: references.optional() })).optional(),
  services: z.array(stackServiceName).refine(unique, 'Duplicate service').optional(),
  build: references.optional(),
  validation: references.optional(),
  exclusive: references.optional(),
});

const component = componentOwnership.extend({
  dependencies: dependencies.optional(),
  purpose: text,
  summary: text.optional(),
  constraints: z.array(z.unknown()).optional(),
  activities: z.record(id, activity),
  operationParameters: z.never().optional(),
});

/** Read older committed instructions while leaving their original source bytes intact. */
export const recordedActivityInstructions = z.union([
  text,
  lines.transform((parts) => parts.join('\n\n')),
]);

export function validateModel(
  { executor, profile, conversation }: z.output<typeof activity>,
  context: z.RefinementCtx,
) {
  if (executor === 'host' && conversation)
    context.addIssue({
      code: 'custom',
      path: ['conversation'],
      message: 'Host activities do not use conversations',
    });
  if (executor === 'host' ? profile !== undefined : profile === undefined)
    context.addIssue({
      code: 'custom',
      path: ['profile'],
      message:
        executor === 'host'
          ? 'A Host activity has no model profile'
          : 'A model activity needs a profile',
    });
}

interface Flow {
  activityFlow: ComponentActivityFlow;
  activities: Record<
    string,
    { purpose?: string; environment: string; verification: z.output<typeof checks> }
  >;
}

export function validateFlow({ activityFlow, activities }: Flow, context: z.RefinementCtx) {
  const seen = new Set<string>();
  validateContributions(activityFlow, activities, context);
  validateSequenceChecks(activityFlow, activities, context);
  for (const field of ['sequence', 'requested'] as const) {
    for (const [index, name] of activityFlow[field].entries()) {
      const entry = Object.hasOwn(activities, name) ? activities[name] : undefined;
      const path = ['activityFlow', field, index];
      if (!entry) context.addIssue({ code: 'custom', path, message: `Unknown activity ${name}` });
      if (seen.has(name))
        context.addIssue({ code: 'custom', path, message: `Activity ${name} is already listed` });
      if (field === 'requested' && entry && !entry.purpose?.trim())
        context.addIssue({
          code: 'custom',
          path: ['activities', name, 'purpose'],
          message: 'A requested activity needs a purpose',
        });
      seen.add(name);
    }
  }
  const reflection = activityFlow.reflection;
  if (reflection && (!Object.hasOwn(activities, reflection) || seen.has(reflection)))
    context.addIssue({
      code: 'custom',
      path: ['activityFlow', 'reflection'],
      message:
        'Reflection needs its own declared activity outside the assignment and request sequences',
    });
}

const currentComponent = component
  .extend({
    activityFlow: componentActivityFlow,
    activities: z.record(id, activity.superRefine(validateModel)),
  })
  .superRefine(validateFlow)
  .superRefine(({ activityFlow, dependencies }, context) => {
    const sequences = new Set([
      'default',
      ...(activityFlow.include ?? []),
      ...Object.keys(activityFlow.sequences ?? {}),
    ]);
    const capabilities = new Set<string>();
    for (const { capability, when } of dependencies?.requires ?? []) {
      if (
        capabilities.has(capability) ||
        (when && (!when.length || when.some((name) => !sequences.has(name))))
      )
        context.addIssue({
          code: 'custom',
          path: ['dependencies', 'requires'],
          message: 'Duplicate requirement or unavailable sequence for ' + capability,
        });
      capabilities.add(capability);
    }
  });

const profile = definition.extend({
  model: text,
  reasoning: text,
  webSearch: text,
  pricing: profilePricing.optional(),
});
function validateProfile(entry: z.output<typeof profile>, refinement: z.RefinementCtx) {
  const { model, reasoning, webSearch, pricing } = entry;
  if (pricing && pricing.model !== model)
    refinement.addIssue({
      code: 'custom',
      path: ['pricing', 'model'],
      message: 'Pricing must match the selected model',
    });
  const capability = modelCapability(model);
  if (!capability) {
    refinement.addIssue({
      code: 'custom',
      path: ['model'],
      message: 'Select a supported harness and model pair',
    });
    return;
  }
  for (const [field, options, value] of [
    ['reasoning', capability.reasoning, reasoning],
    ['webSearch', capability.webSearch, webSearch],
  ] as const) {
    if (!(options as readonly string[]).includes(value))
      refinement.addIssue({
        code: 'custom',
        path: [field],
        message: 'Select a value supported by ' + model,
      });
  }
}
export const modelProfile = profile
  .extend({ operationCategories: z.never().optional() })
  .superRefine(validateProfile);

export const definitionSchemas = {
  components: currentComponent,
  roles: definition.extend({
    purpose: text.optional(),
    responsibilities: lines.optional(),
    instructions: lines.optional(),
  }),
  standards: definition.extend({ document: text }),
  'execution-profiles': modelProfile,
};

/** Preserve exact YAML bytes and share errors between draft preview and host admission. */
export function definitionIssues(family: ArchitectureFamily, expected: string, content: string) {
  const source = parseDocument(content);
  if (source.errors.length) return source.errors.map(({ message }) => message);
  let value: unknown;
  try {
    value = source.toJS();
  } catch (error) {
    return [(error as Error).message];
  }
  const result = definitionSchemas[family].safeParse(value);
  if (!result.success)
    return result.error.issues.map(({ path, message }) => path.join('.') + ': ' + message);
  return result.data.id === expected ? [] : ['id: expected ' + expected];
}

/** Check membership separately for each named contribution, allowing shared activities. */
function validateContributions(
  activityFlow: ComponentActivityFlow,
  activities: Flow['activities'],
  context: z.RefinementCtx,
) {
  for (const [type, flow] of Object.entries(activityFlow.sequences ?? {})) {
    if (flow.contractOnly)
      validateCoverage(activityFlow.sequence, flow.sequence, activities, context, type);
    const members = new Set(activityFlow.requested);
    if (activityFlow.reflection) members.add(activityFlow.reflection);
    for (const [index, name] of flow.sequence.entries()) {
      const path = ['activityFlow', 'sequences', type, 'sequence', index];
      if (!activityFlow.sequence.length || !Object.hasOwn(activities, name) || members.has(name))
        context.addIssue({
          code: 'custom',
          path,
          message: 'Unavailable or repeated contribution activity ' + name,
        });
      members.add(name);
    }
  }
}

/** Omitting an agent turn cannot drop or rebind a required check. */
function validateCoverage(
  original: string[],
  selected: string[],
  activities: Flow['activities'],
  context: z.RefinementCtx,
  type: string,
) {
  const inputs = (sequence: string[]) =>
    sequence.flatMap((name) => {
      const activity = activities[name];
      return (
        activity?.verification.map((check) => JSON.stringify([activity.environment, check])) ?? []
      );
    });
  const kept = new Set(inputs(selected));
  for (const required of new Set(inputs(original)))
    if (!kept.has(required))
      context.addIssue({
        code: 'custom',
        path: ['activityFlow', 'sequences', type],
        message: 'Contract-only work must retain required verification ' + required,
      });
}

/** A shorter contribution cannot omit final review or introduce hidden intermediate checks. */
function validateSequenceChecks(
  flow: ComponentActivityFlow,
  activities: Flow['activities'],
  context: z.RefinementCtx,
) {
  const gate = flow.verification;
  if (!gate) return;
  const sequences = [flow.sequence, ...Object.values(flow.sequences ?? {}).map((s) => s.sequence)];
  const issue = (message: string) =>
    context.addIssue({ code: 'custom', path: ['activityFlow', 'verification'], message });
  if (sequences.some((s) => s.at(-1) !== gate.after))
    issue('All contributions require terminal self-review ' + gate.after);
  for (const definition of [
    { sequence: flow.sequence, regression: gate.regression },
    ...Object.values(flow.sequences ?? {}),
  ]) {
    if (
      definition.regression &&
      (!definition.sequence.includes('testing') ||
        definition.sequence.indexOf('testing') >= definition.sequence.indexOf('implementation'))
    )
      issue('Behavioral development requires Testing before Implementation');
  }
  const members = new Set(sequences.flat());
  for (const name of gate.optionalDuring ?? [])
    if (!members.has(name)) issue('Invalid optional check activity ' + name);
  for (const name of members)
    if (activities[name]?.verification.length)
      issue('Move mandatory checks from ' + name + ' to sequence verification');
}
