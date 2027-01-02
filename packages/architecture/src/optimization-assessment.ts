import { architectInvocation } from './architect-binding.js';
import type { HostTask } from '../../execution/src/index.js';
import { textDigest } from '../../foundation/src/index.js';
import {
  improvementAssessment,
  requiredImprovementAssessment,
  requiresOptimization,
  type EffectComparison,
  type FindingReference,
  type ImprovementAssessment,
  type ImprovementRecord,
} from './improvement.js';
import { ArchitectureResponseError, type ArchitectureProposal } from './proposal.js';
import { revisionCitation } from './revision-citation.js';

/** Keep assessment claims distinct from the reviewed bytes and verify follow-up citations. */
export async function checkedOptimization(
  task: HostTask,
  value: unknown,
  feedback?: string,
  proposal?: ArchitectureProposal,
): Promise<ImprovementRecord | undefined> {
  if (value === undefined) return;
  const schema = requiresOptimization(task, feedback)
    ? requiredImprovementAssessment
    : improvementAssessment;
  const parsed = schema.safeParse(value);
  if (!parsed.success)
    throw new ArchitectureResponseError('Invalid optimization assessment: ' + parsed.error.message);
  await validateOptimizationScope(task, parsed.data);
  const paths = proposal?.files.map(({ path }) => path) ?? [];
  const implementationInputs = await validateFindings(task, parsed.data.findings, paths);
  return {
    ...parsed.data,
    dispositions: dispositions(task, parsed.data),
    mode: architectInvocation(task, feedback).mode,
    revision: task.capture.source.revision,
    componentCount: Object.keys(task.capture.components).length,
    ...(proposal && { proposal: { id: proposal.id, paths } }),
    ...(Object.keys(implementationInputs).length > 0 && { implementationInputs }),
  };
}

async function validateFindings(
  task: HostTask,
  findings: ImprovementAssessment['findings'],
  paths: readonly string[],
) {
  const inputs: NonNullable<ImprovementRecord['implementationInputs']> = {};
  for (const finding of findings) {
    if (finding.decision === 'address' && !finding.paths.every((path) => paths.includes(path)))
      throw new ArchitectureResponseError(
        'Addressed findings must cite paths in the exact guide proposal',
      );
    if (finding.decision === 'observe') await checkComparison(task, finding.comparison);
    if (finding.decision === 'implementation')
      inputs[finding.key] = implementationSource(task, finding);
  }
  return inputs;
}

function implementationSource(
  { capture }: HostTask,
  {
    owner,
    source,
    watchPaths,
  }: Extract<ImprovementAssessment['findings'][number], { decision: 'implementation' }>,
) {
  if (!Object.hasOwn(capture.components, owner))
    throw new ArchitectureResponseError('Unknown implementation owner: ' + owner);
  try {
    for (const entry of source) revisionCitation(entry, capture.source);
    return Object.fromEntries(
      watchPaths.map((path) => {
        if (!capture.source.paths.includes(path))
          throw new Error('Unknown watched source: ' + path);
        return [path, textDigest(capture.source.read(path))];
      }),
    );
  } catch (error) {
    throw new ArchitectureResponseError((error as Error).message);
  }
}

async function validateOptimizationScope(
  task: HostTask,
  { coverage, findings }: ImprovementAssessment,
) {
  for (const [index, entry] of coverage.entries()) {
    try {
      for (const source of entry.source ?? []) revisionCitation(source, task.capture.source);
      for (const ref of entry.observations ?? [])
        if (!(await hasObservation(task, ref)))
          throw new Error('Observation unavailable: ' + ref.execution + '/' + ref.sequence);
    } catch (error) {
      throw new ArchitectureResponseError('coverage[' + index + ']: ' + (error as Error).message);
    }
  }
  validateComponents(task, coverage, findings);
  if (
    new Set(coverage.map(({ component }) => component)).size !== coverage.length ||
    new Set(findings.map(({ key }) => key)).size !== findings.length
  )
    throw new ArchitectureResponseError('Record each assessed component and finding once');
}

/** Resolve report identifiers against the original captured registry. */
function validateComponents(
  task: HostTask,
  coverage: ImprovementAssessment['coverage'],
  findings: ImprovementAssessment['findings'],
) {
  const components = [
    ...coverage.map(({ component }) => component),
    ...findings.flatMap(({ components }) => components),
  ];
  for (const component of components)
    if (!Object.hasOwn(task.capture.components, component))
      throw new ArchitectureResponseError(
        'Unknown optimization component: ' +
          component +
          '. Keep grouping labels in assessment text. Use a registered component ID from ' +
          JSON.stringify(Object.keys(task.capture.components)),
      );
}

async function checkComparison(task: HostTask, { baseline, followUp }: EffectComparison) {
  if (BigInt(baseline.sequence) >= BigInt(followUp.sequence))
    throw new ArchitectureResponseError(
      'An effect requires an earlier baseline and a later observation',
    );
  for (const reference of [baseline, followUp])
    if (!(await hasObservation(task, reference)))
      throw new ArchitectureResponseError(
        'Effect observation unavailable: ' + reference.execution + '/' + reference.sequence,
      );
}

/** Resolve a reference only through this project journal. */
export async function hasObservation(task: HostTask, { execution, sequence }: FindingReference) {
  const history = task.journal.projectHistory;
  if (!history)
    return task.journal
      .timeline()
      .some((event) => event.taskID === execution && event.sequence === sequence);
  try {
    await history('observation', { execution, sequence });
    return true;
  } catch (error) {
    if (error instanceof Error && error.message === 'Project observation is unavailable')
      return false;
    throw error;
  }
}

/** Derive scope from validated decisions. Reading a file or listing a component earns no credit. */
function dispositions(
  task: HostTask,
  { coverage, findings }: ImprovementAssessment,
): NonNullable<ImprovementRecord['dispositions']> {
  const meaning = {
    address: 'improve',
    open: 'investigate',
    implementation: 'escalate',
    observe: 'observe',
  } as const;
  const rows = new Map(coverage.map((row) => [row.component, row]));
  return Object.fromEntries(
    Object.keys(task.capture.components).map((component) => {
      const actions = findings
        .filter((f) => f.components.includes(component))
        .map((f) => meaning[f.decision]);
      const row = rows.get(component);
      if (actions.length) return [component, [...new Set(actions)]];
      if (!row) return [component, ['unassessed']];
      return [
        component,
        [row.source?.length || row.observations?.length ? 'retain' : 'investigate'],
      ];
    }),
  );
}
