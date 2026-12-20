import { z } from 'zod';

const text = z.string();
const list = z.array(text);
const citation = z.object({ path: text, quote: text });
const evidence = z.object({ path: text, key: text });
const criterion = z.object({ steward: text.optional(), criterion: text });
const check = z.object({
  check: text,
  result: z.enum([
    'Passed',
    'Failed',
    'Failed as expected',
    'Passed unexpectedly',
    'Unavailable',
    'Not applicable',
  ]),
  detail: text.optional(),
});
const goalChange = z.object({ id: text, category: text.optional(), content: text.nullable() });
const draft = z.object({ path: text, title: text, gap: text, sources: z.array(citation) });

export const outcomeResultSchema = z.object({
  summary: text.optional(),
  objectives: list.optional(),
  constraints: list.optional(),
  consequences: list.optional(),
  prerequisites: list.optional(),
  comparison: list.optional(),
  proposedFiles: list.optional(),
  filesChanged: list.optional(),
  assignments: z.array(z.object({ steward: text, purpose: text, files: list })).optional(),
  milestones: z
    .array(z.object({ title: text, steward: text, criteria: list, activities: list }))
    .optional(),
  criteria: z.array(criterion).optional(),
  checks: z.array(check).optional(),
  evidence: z.array(evidence).optional(),
  findings: z
    .union([text, z.array(criterion.extend({ reason: text, evidence: z.array(evidence) }))])
    .optional(),
  drafts: z.array(draft).optional(),
  changes: z.array(goalChange).optional(),
  links: list.optional(),
  ratings: z
    .array(
      z.object({
        id: text,
        alignment: z.enum(['strong', 'partial', 'unmapped']),
        evidence: z.enum(['demonstrated', 'partial', 'unverified']),
        reason: text,
        sources: z.array(citation),
        observations: z.array(citation),
      }),
    )
    .optional(),
  sources: z.array(z.union([citation, z.object({ url: text, note: text })])).optional(),
  sourceChanges: z.array(citation.extend({ revision: text })).optional(),
  applicability: text.optional(),
  unresolved: list.optional(),
  reusable: z.boolean().optional(),
  objectiveFile: z.object({ name: text, category: text }).optional(),
});

export type OutcomeResult = z.output<typeof outcomeResultSchema>;
export type OutcomeEvidence = z.output<typeof evidence>;
export const outcomeFile = z.strictObject({
  path: text,
  content: text.nullable(),
  note: text.optional(),
  diff: z
    .union([
      z.strictObject({ before: text.nullable() }),
      z.strictObject({ removed: z.literal(true) }),
    ])
    .optional(),
});
