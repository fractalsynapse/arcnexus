import { z } from 'zod';
import { parseDocument } from 'yaml';
import type { ArchitectureFamily } from './file-draft.js';
import { modelCapability } from './profile-capabilities.js';

const text = z.string();
const lines = z.array(text);
const id = text.regex(/^[a-z0-9][a-z0-9-]*$/);
export const projectChecks = z.looseObject({
  acceptance: z.array(id),
  staging: z.array(id).optional(),
  production: z.array(id).optional(),
});
const parameterValue = z.union([text, z.number(), z.boolean(), lines]);
const parameters = z.record(text, parameterValue);
const operationBinding = z.strictObject({ operation: id, parameters: parameters.optional() });
const definition = z.looseObject({ id });
const activity = z.looseObject({
  role: id,
  profile: id.optional(),
  executor: z.literal('host').optional(),
  instructions: lines,
  operations: z.array(z.union([id, operationBinding])),
  standards: z.array(id),
  verification: z.array(id).optional(),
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

export const definitionSchemas = {
  components: componentOwnership.extend({
    purpose: text,
    summary: text.optional(),
    constraints: z.array(z.unknown()).optional(),
    activities: z.record(id, activity),
    operationParameters: z.record(id, parameters).optional(),
  }),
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
  }),
  standards: definition.extend({ document: text }),
  'execution-profiles': definition
    .extend({
      model: text,
      reasoning: text,
      webSearch: text,
      operationCategories: lines,
    })
    .superRefine(({ model, reasoning, webSearch }, refinement) => {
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
    }),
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
