import { z } from 'zod';
import { parseDocument } from 'yaml';
import type { ArchitectureFamily } from './file-draft.js';
import { modelCapability } from './profile-capabilities.js';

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
export const projectChecks = z.looseObject({
  acceptance: z.array(id),
  guide: z.array(id).nonempty().optional(),
  staging: z.array(id).optional(),
  production: z.array(id).optional(),
});
const parameterValue = z.union([text, z.number(), z.boolean(), lines]);
export const operationParameters = z.record(text, parameterValue);
const operationBinding = z.strictObject({
  operation: id,
  parameters: operationParameters.optional(),
});
const definition = z.looseObject({ id });
const activity = z.looseObject({
  purpose: text.optional(),
  role: id,
  profile: id.optional(),
  conversation: id.optional(),
  executor: z.literal('host').optional(),
  instructions: text,
  operations: z.array(z.union([id, operationBinding])),
  standards: z.array(id),
  verification: z.array(id).optional(),
  assessmentReport: z.literal('optimization').optional(),
});
export const operationApplicability = [
  'owner-test-suites',
  'owner-format-files',
  'owner-lint-files',
] as const;
const operationArgument = z.union([
  text,
  z.strictObject({ context: z.literal('owner') }),
  z.strictObject({ parameter: id }),
]);
const operationParameter = z.looseObject({
  type: z.enum(['string', 'number', 'boolean', 'array']),
  items: z.strictObject({ type: z.literal('string') }).optional(),
  default: parameterValue.optional(),
});

export type ParameterValue = z.infer<typeof parameterValue>;
export type OperationBinding = z.infer<typeof operationBinding>;
export type OperationParameter = z.infer<typeof operationParameter>;

export const componentOwnership = definition.extend({ owns: lines });

/** One component owns both its ordered assignments and separately requested activities. */
export const componentActivityFlow = z.strictObject({
  sequence: z.array(id),
  sequences: z
    .record(id, z.strictObject({ purpose: text.trim().min(1), sequence: z.array(id).nonempty() }))
    .optional(),
  requested: z.array(id),
  reflection: id.optional(),
});

export type ComponentActivityFlow = z.output<typeof componentActivityFlow>;

const component = componentOwnership.extend({
  purpose: text,
  summary: text.optional(),
  constraints: z.array(z.unknown()).optional(),
  activities: z.record(id, activity),
  operationParameters: z.record(id, operationParameters).optional(),
});

/** Read older committed instructions while leaving their original source bytes intact. */
export const recordedActivityInstructions = z.union([
  text,
  lines.transform((parts) => parts.join('\n\n')),
]);

/** Read older committed component revisions without granting current authority. */
export const historicalComponent = component.extend({
  activityFlow: z.undefined().optional(),
  activities: z.record(
    id,
    activity.extend({
      instructions: recordedActivityInstructions,
    }),
  ),
});

export const modelActivity = activity.omit({ operations: true, verification: true });
export const componentBase = component
  .omit({ activities: true, operationParameters: true })
  .extend({ activityFlow: componentActivityFlow });

export function validateModel(
  { executor, profile, conversation }: z.output<typeof modelActivity>,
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
  activities: Record<string, { purpose?: string }>;
}

export function validateFlow({ activityFlow, activities }: Flow, context: z.RefinementCtx) {
  const seen = new Set<string>();
  validateContributions(activityFlow, activities, context);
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
  .superRefine(validateFlow);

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
  operations: definition.extend({
    category: text,
    tool: text.optional(),
    command: text.optional(),
    args: z.array(operationArgument).optional(),
    parameters: z.record(id, operationParameter).optional(),
    cwd: text.optional(),
    network: z.boolean().optional(),
    applicability: z.enum(operationApplicability).optional(),
    parallelWith: id.optional(),
    reuseOwnerBuild: z.boolean().optional(),
    testStack: z
      .union([
        z.strictObject({ action: z.enum(['up', 'status', 'logs', 'down']) }),
        z.strictObject({ action: z.enum(['exec', 'restart']), serviceParameter: id }),
      ])
      .optional(),
  }),
  standards: definition.extend({ document: text }),
  'execution-profiles': profile.extend({ operationCategories: lines }).superRefine(validateProfile),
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
  activities: object,
  context: z.RefinementCtx,
) {
  for (const [type, flow] of Object.entries(activityFlow.sequences ?? {})) {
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
