import { isDeepStrictEqual } from 'node:util';
import { team } from '../../team/src/index.js';
import { textDigest } from '../../foundation/src/index.js';
import { catalogRoot } from '../../architecture/src/index.js';
import type { HostTask } from '../../execution/src/index.js';
import { validateGraphHistory, type TaskEvent } from '../../workflow/src/index.js';
import { decodeDirectorResponse, DirectorResponseError } from './response.js';
import type { Plan } from './index.js';

export function capturedAssignments(task: HostTask) {
  const { source } = task.capture;
  const path = `${catalogRoot}/assignments/${textDigest(task.goal)}.json`;
  if (!source.files?.includes(path) || !source.changedSince) return;
  const owner = team.ownerFor(Object.values(task.capture.components), path);
  if (owner.kind !== 'owned' || owner.owner.id !== task.capture.project.architect?.component)
    throw new DirectorResponseError('Assignment graph lacks exclusive Architect ownership');
  const raw = source.read(path);
  const { baseline, plan } = JSON.parse(raw) as { baseline: unknown; plan: unknown };
  if (typeof baseline !== 'string' || !/^([\da-f]{40}|[\da-f]{64})$/.test(baseline))
    throw new DirectorResponseError('Assignment graph needs a full baseline revision');
  const identity = { path, baseline, revision: source.revision };
  let changes;
  try {
    changes = source.changedSince(baseline);
  } catch (error) {
    task.note({
      assignmentGraphUnavailable: { ...identity, reason: String(error) },
    });
    return;
  }
  if (changes.length !== 1 || changes[0]?.path !== path || changes[0].kind !== 'A') return;
  const result = decodeDirectorResponse({ kind: 'plan', plan }, undefined, task.capture);
  task.note({
    assignmentGraph: { ...identity, digest: textDigest(raw) },
  });
  return result;
}

type Accepted = Extract<TaskEvent, { plan: Plan }>;

/** Extract only the latest graph definition. Never attach its positions or prior effects. */
export function priorStrategy(task: HostTask) {
  const record = task.journal.priorGraph();
  if (!record) return;
  const history = record.records as Accepted[];
  validateGraphHistory(history);
  const { graph, plan } = history.at(-1)!;
  if (!graph || graph.cause.kind === 'planner' || !plan.milestones.every((m) => m.intent)) return;
  const invalidated = changes(task, graph.authority, plan);
  const identity = {
    task: record.task,
    receipt: record.receipt,
    version: graph.version,
    digest: graph.identity,
    baseline: graph.authority,
    revision: task.capture.source.revision,
  };
  if (!invalidated.length) {
    checkBinding(task, plan);
    task.note({ assignmentGraph: identity });
  } else task.note({ assignmentGraphInvalidated: { ...identity, invalidated } });
  return {
    plan,
    invalidated,
    instruction:
      'Preserve unchanged assignments and all original acceptance. Revise only affected work. No previous implementation, completion or checkpoint carries over.',
  };
}

function checkBinding(task: HostTask, plan: Plan) {
  const proposal = {
    focus: plan.focus,
    milestones: plan.milestones.map(({ steps, ...assignment }) => assignment),
  };
  const rebound = decodeDirectorResponse({ kind: 'plan', plan: proposal }, undefined, task.capture);
  if (rebound.kind !== 'plan' || !isDeepStrictEqual(rebound.plan, plan))
    throw Error('Accepted graph no longer binds the same sequences');
}

/** Determine the dependent closure of changed inputs, never infer execution edges from imports. */
function changes(task: HostTask, baseline: string, { milestones }: Plan) {
  const { source, components } = task.capture;
  const all = milestones.map((m) => m.id);
  const affected = new Set(milestones.filter((m) => m.checkpointFrom).map((m) => m.id));
  if (baseline !== source.revision) {
    if (!source.changedSince) return all;
    try {
      for (const { path } of source.changedSince(baseline)) {
        const match = team.ownerFor(Object.values(components), path);
        if (match.kind !== 'owned' || path.startsWith(catalogRoot + '/')) return all;
        for (const m of milestones) if (m.owner === match.owner.id) affected.add(m.id);
      }
    } catch {
      return all;
    }
  }
  for (const m of milestones) if (m.dependsOn?.some((id) => affected.has(id))) affected.add(m.id);
  return [...affected];
}

export function preserveIndependent(
  prior: NonNullable<ReturnType<typeof priorStrategy>>,
  response: unknown,
) {
  const { kind, plan } = response as { kind: string; plan?: Plan };
  if (kind !== 'plan' || !plan) return;
  if (!isDeepStrictEqual(plan.focus, prior.plan.focus))
    throw new DirectorResponseError('Preserve the original objective');
  for (const node of prior.plan.milestones) {
    const next = plan.milestones.find((m) => m.id === node.id);
    if (
      !next ||
      !isDeepStrictEqual(next.criteria, node.criteria) ||
      (!prior.invalidated.includes(node.id) && !isDeepStrictEqual(next, node))
    )
      throw new DirectorResponseError('Preserve accepted strategy and criteria for ' + node.id);
  }
}
