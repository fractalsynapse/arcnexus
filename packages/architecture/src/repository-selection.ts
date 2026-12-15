import { z } from 'zod';
const name = z.string().min(1);
const alternatives = z.array(name).nonempty();
export const excerpts = z
  .strictObject({
    paths: alternatives,
    terms: alternatives,
    excerpts: z.enum(['lines', 'paragraphs']),
  })
  .describe('Group literal matches by captured path and starting line');
export const replacement = z.strictObject({ before: z.string().min(1), after: z.string() });
export const bindingSelection = z.strictObject({
  component: name.optional(),
  activity: name.optional(),
  operations: alternatives.optional(),
});
export const repositorySelection = z.union([
  z
    .strictObject({ impact: z.array(replacement.extend({ path: name })).nonempty() })
    .describe(
      'Preview exact guide replacements and compare effective activations without writing files',
    ),
  z
    .strictObject({ bindings: bindingSelection })
    .describe(
      'Sequence membership, grants, missing requested operations and verification by activity',
    ),
  z
    .strictObject({ structure: z.literal(true) })
    .describe('Purpose and activity bytes, shared roles and recurring paragraphs by location'),
  excerpts,
  z.strictObject({ searches: z.array(excerpts).nonempty() }),
  z
    .strictObject({ activities: z.literal(true) })
    .describe('Grouped activity bindings and sequences across the capture'),
  z
    .strictObject({ path: name.optional(), terms: alternatives })
    .describe('Lines containing any literal term'),
  z
    .strictObject({ path: name.optional(), text: name.optional() })
    .refine((value) => value.path || value.text, 'Supply path or text'),
  z.strictObject({
    since: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
    path: name.optional(),
  }),
  z.strictObject({ component: name, activity: name.optional() }),
  z.strictObject({ operation: name }),
  z.strictObject({ role: name }),
  z.strictObject({ standard: name }),
  z.strictObject({ file: name, revision: name }),
]);
