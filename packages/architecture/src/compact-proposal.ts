import { z } from 'zod';
import { replacement } from './repository-selection.js';
import {
  findingKey,
  findingReference,
  improvementAssessment,
  type ImprovementAssessment,
} from './improvement.js';
import { ArchitectureResponseError } from './proposal.js';

const text = z.string().trim().min(1);
const scopedEdit = replacement.extend({ component: text, path: text });
const fix = z.strictObject({
  key: findingKey,
  assessment: text,
  test: text,
  edits: z.array(scopedEdit).nonempty(),
  observations: z.array(findingReference).nonempty().optional(),
});
export const fixes = z.array(fix).nonempty();
type Fix = z.output<typeof fix>;
type Entry = ImprovementAssessment['coverage'][number];

/** Retain the actor's explicit component scope and exact cited preimages. */
function evidence(items: Fix[], entries: Entry[] = []) {
  const coverage = new Map(entries.map((entry) => [entry.component, entry]));
  for (const { assessment, edits, observations } of items) {
    for (const { component, path, before } of edits) {
      let entry = coverage.get(component);
      if (!entry) {
        entry = { component, assessment };
        entries.push(entry);
        coverage.set(component, entry);
      }
      if (entry.assessment !== assessment && !entry.assessment.split('\n').includes(assessment))
        entry.assessment += '\n' + assessment;
      const source = (entry.source ??= []);
      if (!source.some((s) => s.path === path && s.quote === before))
        source.push({ path, quote: before });
      if (observations)
        for (const ref of observations) {
          const refs = (entry.observations ??= []);
          if (!refs.some((r) => r.execution === ref.execution && r.sequence === ref.sequence))
            refs.push(ref);
        }
    }
  }
  return entries;
}

/** Group disjoint replacements once per file for the existing checked transformer. */
/** Share checked transformation grouping with the prospective impact query. */
export function guideChanges(edits: { path: string; before: string; after: string }[]) {
  const files = new Map<string, { before: string; after: string }[]>();
  for (const { path, before, after } of edits) {
    const list = files.get(path) ?? [];
    list.push({ before, after });
    files.set(path, list);
  }
  return Array.from(files, ([path, replace]) => ({
    path,
    expected: 'baseline',
    transform: { replace },
  }));
}

function addressed({ key, assessment, test, edits }: Fix) {
  return {
    key,
    decision: 'address' as const,
    reason: assessment + ' ' + test,
    components: [...new Set(edits.map((e) => e.component))],
    paths: [...new Set(edits.map((e) => e.path))],
  };
}

/** Expand only for validation. Field repairs always address the retained original response. */
export function expandProposal(value: Record<string, unknown>) {
  if (!Object.hasOwn(value, 'fixes')) return value;
  if (value.kind !== 'proposal' || Object.hasOwn(value, 'changes'))
    throw new ArchitectureResponseError('fixes requires a proposal without changes');
  const parsed = z
    .strictObject({ fixes, optimization: improvementAssessment.optional() })
    .safeParse({ fixes: value.fixes, optimization: value.optimization });
  if (!parsed.success) throw new ArchitectureResponseError(parsed.error.message);
  const { fixes: items, optimization } = parsed.data;
  const { fixes: _fixes, ...rest } = value;
  return {
    ...rest,
    changes: guideChanges(items.flatMap((item) => item.edits)),
    optimization: {
      coverage: evidence(items, optimization?.coverage),
      findings: [...(optimization?.findings ?? []), ...items.map(addressed)],
    },
  };
}
