import { checkDeliveries, dependencyPaths } from './graph.js';
export { dependencyReview, privateDeliveriesReady } from './graph.js';
import type { VerifiedGoalRun } from '../../execution/src/index.js';
import { team } from '../../team/src/index.js';
import { assertCatalogReview, type Capture } from '../../architecture/src/index.js';

export const activities = [
  'documentation',
  'testing',
  'implementation',
  'review',
  'release',
] as const;
export type PlanActivity = string;

export interface Criterion {
  id: string;
  description: string;
}

export interface Step {
  activity: PlanActivity;
  checklist: readonly { id: string; criteria: readonly string[]; expected: string }[];
  inapplicable?: string;
}

export interface Milestone {
  id: string;
  owner: string;
  criteria: readonly Criterion[];
  contract?: string;
  catalogPaths?: readonly string[];
  behavior?: {
    before: string;
    action: string;
    after: string;
    effects: readonly { capability: string; writer: string; criterion: string }[];
  };
  checkpointFrom?: string;
  contribution?: string;
  intent?: string;
  dependsOn?: readonly string[];
  steps: readonly Step[];
}

/** Catalog work runs through protected preparation only. Retained unbound release steps never execute. */
export function executesStep(node: Milestone, step: Step) {
  return (
    !node.catalogPaths &&
    !step.inapplicable &&
    (step.activity !== 'release' || Boolean(node.intent))
  );
}

export interface Assignment extends Omit<Milestone, 'steps'> {
  intent: string;
  dependsOn: readonly string[];
}

export interface Plan {
  focus: { purpose: string; objectives: readonly string[]; constraints: readonly string[] };
  milestones: readonly Milestone[];
}

export interface Rejection {
  criterion: string;
  owner: string;
  evidence: readonly string[];
  reason: string;
}

export interface StewardCheckFailure {
  owner?: string;
  diagnostic?: string;
  activity: PlanActivity;
  id: string;
  expected: 'pass' | 'fail';
  status: number;
  log: string;
}

export type RevisionFeedback =
  | { kind: 'rejection'; findings: readonly Rejection[] }
  | {
      kind: 'supplier';
      milestone: string;
      requester: string;
      owner: string;
      reason: string;
      question?: string;
      criterion?: string;
      evidence: readonly string[];
      failedCheck?: StewardCheckFailure;
    }
  | {
      kind: 'escalation';
      requester: string;
      activity?: string;
      reason: string;
      question: string;
      criteria?: readonly string[];
      evidence: readonly string[];
    }
  | { kind: 'answer'; question: string; answer: string; evidence: readonly string[] };

export type Feedback =
  RevisionFeedback | { kind: 'plan-repair'; diagnostic: string; original?: RevisionFeedback };

export interface StandingGoalEvidence {
  readonly revision: string;
  readonly source: Capture['source'];
  readonly recentChanges: readonly string[];
  readonly run?: VerifiedGoalRun;
  readonly requiresRun?: boolean;
}

export interface GoalAssessment {
  readonly kind: 'satisfied';
  readonly summary: string;
  readonly evidence: readonly string[];
}

export type DirectionResult =
  | { kind: 'plan'; plan: Plan }
  | GoalAssessment
  | { kind: 'question'; question: string; evidence: readonly string[] };

/** Select the captured sequence format for newly admitted assignments. */
export function assignmentPlanning(capture: Capture) {
  return Object.values(capture.components).some(({ activityFlow }) => activityFlow !== undefined);
}

/** Attach every activity and derive its checklist from the assignment's stable criteria. */
export function bindAssignmentSequence(capture: Capture, assignment: Assignment): Milestone {
  const { criteria } = assignment;
  const sequence = assignmentSequence(capture, assignment);
  return {
    ...assignment,
    steps: sequence.map((activity) => ({
      activity,
      checklist: [
        {
          id: activity,
          criteria: criteria.map(({ id }) => id),
          expected: `Record the ${activity} contribution and its evidence for the assignment, including why no change is needed when applicable.`,
        },
      ],
    })),
  };
}

function assignmentSequence(
  capture: Capture,
  { owner, contribution, contract }: Pick<Milestone, 'owner' | 'contribution' | 'contract'>,
) {
  if (!Object.hasOwn(capture.components, owner))
    throw new Error(`Unknown milestone owner: ${owner}`);
  const flow = capture.components[owner]?.activityFlow;
  if (!flow?.sequence.length)
    throw new Error(`Component ${owner} has no engineering assignment sequence`);
  if (contribution === undefined) return flow.sequence;
  if (!flow.sequences || !Object.hasOwn(flow.sequences, contribution))
    throw new Error(`Unknown contribution ${owner}/${contribution}`);
  const selected = flow.sequences[contribution]!;
  if (selected.contractOnly && !contract)
    throw Error('This contribution requires a registered contract');
  return selected.sequence;
}

/** Check the Director's proposed work against captured ownership and the plan template. */
export function validatePlan(capture: Capture, plan: Plan, completed = 0) {
  if (!plan.focus.purpose.trim() || !plan.focus.objectives.length || !plan.focus.constraints.length)
    throw new Error('The Director plan needs a purpose, objectives and constraints');
  if (!plan.milestones.length) throw new Error('The Director plan has no milestones');
  const ids = new Set<string>();
  const acceptance = new Map<string, { owner: string; description: string }>();
  for (const [index, milestone] of plan.milestones.entries()) {
    if (!milestone.id.trim() || ids.has(milestone.id))
      throw new Error(`Duplicate or empty milestone id: ${milestone.id}`);
    validateDependencies(milestone, ids);
    validateBoundaries(capture, plan, milestone, index);
    ids.add(milestone.id);
    if (index >= completed) validateMilestone(capture, milestone);
    for (const { id, description } of milestone.criteria) {
      const existing = acceptance.get(id);
      if (
        !id.trim() ||
        !description.trim() ||
        (existing && (existing.owner !== milestone.owner || existing.description !== description))
      )
        throw new Error(`Conflicting acceptance criterion: ${id}`);
      acceptance.set(id, { owner: milestone.owner, description });
    }
  }
  checkDeliveries(capture, plan, completed);
  validateCatalogRequests(capture, plan);
  validateEngineeringCoverage(capture, plan, acceptance.keys(), completed);
}

function validateCatalogRequests(capture: Capture, plan: Plan) {
  const requested = new Set<string>();
  for (const { owner, contract, catalogPaths } of plan.milestones) {
    if (catalogPaths === undefined) continue;
    if (contract !== undefined || catalogPaths.some((path) => requested.has(path)))
      throw new Error('Catalog review requires its own distinct assignment');
    assertCatalogReview(capture, owner, catalogPaths);
    for (const path of catalogPaths) requested.add(path);
  }
}

/** A plan can request review or verification, never supply the authority or a commit. */
function validateBoundaries(capture: Capture, plan: Plan, milestone: Milestone, index: number) {
  const { contract, owner, checkpointFrom, id } = milestone;
  if (contract !== undefined) {
    const records = capture.contracts.filter((entry) => entry.file === contract);
    const resolved = team.ownerFor(Object.values(capture.components), contract);
    if (
      !contract ||
      records.length !== 1 ||
      records[0]?.owner !== owner ||
      resolved.kind !== 'owned' ||
      resolved.owner.id !== owner ||
      plan.milestones.slice(0, index).some((m) => m.contract === contract)
    )
      throw new Error('Contract review needs a unique registered owner path: ' + contract);
  }
  if (checkpointFrom !== undefined) {
    const requester = plan.milestones.find((m) => m.id === checkpointFrom);
    if (
      !requester ||
      requester.owner === owner ||
      requester.checkpointFrom === id ||
      dependencyPaths(plan, checkpointFrom).has(milestone.id)
    )
      throw new Error(
        'Checkpoint needs a distinct paused requester, not a completed dependency: ' + id,
      );
  }
}

/** Require every named prerequisite to be a distinct earlier assignment. */
function validateDependencies({ id, dependsOn }: Milestone, earlier: ReadonlySet<string>) {
  if (!dependsOn) return;
  const seen = new Set<string>();
  for (const dependency of dependsOn) {
    if (seen.has(dependency) || !earlier.has(dependency))
      throw new Error(
        `Invalid dependency for ${id}: ${dependency} must name a distinct earlier assignment`,
      );
    seen.add(dependency);
  }
}

/** Require every acceptance ID to be covered by steward engineering. */
function validateEngineeringCoverage(
  capture: Capture,
  plan: Plan,
  criteria: Iterable<string>,
  completed: number,
) {
  const covered = new Set<string>();
  for (const [index, milestone] of plan.milestones.entries()) {
    for (const step of milestone.steps) {
      if (!engineeringStep(index < completed ? undefined : capture, milestone, step)) continue;
      for (const { criteria } of step.checklist) {
        for (const id of criteria) covered.add(id);
      }
    }
  }
  for (const id of criteria) {
    if (!covered.has(id))
      throw new Error(
        `Acceptance criterion ${id} needs an applicable steward Step before delivery`,
      );
  }
}

/** Require fresh work for each rejected criterion under its original accountable owner. */
export function validateCorrection(
  plan: Plan,
  completed: number,
  findings: readonly Rejection[],
  capture?: Capture,
) {
  const pending = plan.milestones.slice(completed);
  for (const { owner, criterion } of findings) {
    if (
      !pending.some(
        (milestone) =>
          milestone.owner === owner &&
          milestone.steps.some(
            (step) =>
              engineeringStep(capture, milestone, step) &&
              step.checklist.some(({ criteria }) => criteria.includes(criterion)),
          ),
      )
    )
      throw new Error(`The Director did not schedule a correction for ${criterion}`);
  }
}

/** Validate checklist references and forbid work the component cannot perform. */
function validateMilestone(capture: Capture, milestone: Milestone) {
  const owner = team.list(capture.components, { component: milestone.owner })[0];
  if (!owner) throw new Error(`Unknown milestone owner: ${milestone.owner}`);
  const criteria = new Set(milestone.criteria.map(({ id }) => id));
  if (!criteria.size || criteria.size !== milestone.criteria.length)
    throw new Error(`Missing or duplicate acceptance criteria in ${milestone.id}`);
  const assigned = milestone.intent !== undefined;
  validateSequence(capture, milestone, assigned);
  const checklist = new Set<string>();
  for (const step of milestone.steps) {
    if (
      (assigned || owner.activityFlow?.verification?.after === step.activity) &&
      step.inapplicable !== undefined
    )
      throw new Error(
        `Milestone ${milestone.id}/${step.activity} cannot skip an assigned activity`,
      );
    if (step.inapplicable?.trim() && !step.checklist.length) continue;
    if (step.inapplicable || !step.checklist.length)
      throw new Error(`Step ${milestone.id}/${step.activity} needs a checklist or a reason`);
    const activity = owner.activities[step.activity];
    const available = assigned
      ? activity?.executor === 'host' || Boolean(activity?.profile)
      : step.activity === 'release' || Boolean(activity?.profile);
    if (!available) throw new Error(`Unavailable activity: ${milestone.owner}/${step.activity}`);
    validateChecklist(milestone.id, step, criteria, checklist);
  }
}

function validateSequence(capture: Capture, milestone: Milestone, assigned: boolean) {
  if (assigned && (!milestone.intent?.trim() || milestone.dependsOn === undefined))
    throw new Error(`Milestone ${milestone.id} needs assignment intent and dependencies`);
  const sequence = assigned ? assignmentSequence(capture, milestone) : activities;
  if (
    milestone.steps.length !== sequence.length ||
    milestone.steps.some(({ activity }, index) => activity !== sequence[index])
  )
    throw new Error(
      assigned
        ? `Milestone ${milestone.id} must retain the captured assignment sequence`
        : `Milestone ${milestone.id} must include all five Steps in order`,
    );
}

function validateChecklist(
  milestone: string,
  step: Step,
  criteria: ReadonlySet<string>,
  checklist: Set<string>,
) {
  for (const item of step.checklist) {
    if (
      !item.id.trim() ||
      checklist.has(item.id) ||
      !item.expected.trim() ||
      !item.criteria.length ||
      item.criteria.some((id) => !criteria.has(id))
    )
      throw new Error(`Invalid checklist item: ${milestone}/${item.id}`);
    checklist.add(item.id);
  }
}

/** A host checkpoint cannot substitute for accountable steward engineering evidence. */
function engineeringStep(
  capture: Capture | undefined,
  milestone: Milestone,
  step: Step,
  failure?: StewardCheckFailure,
) {
  if (failure && step.activity !== failure.activity) return false;
  if (step.inapplicable) return false;
  if (milestone.intent === undefined || !capture) return step.activity !== 'release';
  return capture.components[milestone.owner]?.activities[step.activity]?.executor !== 'host';
}

/** Preserve completed work and original acceptance while admitting a Director revision. */
export function validateRevision(
  before: Plan,
  after: Plan,
  completed: number,
  positions: ReadonlyMap<string, number>,
) {
  const unchanged = (left: unknown, right: unknown) =>
    JSON.stringify(left) === JSON.stringify(right);
  if (!unchanged(before.focus, after.focus))
    throw new Error('A revised plan must preserve the accepted Focus');
  if (!unchanged(before.milestones.slice(0, completed), after.milestones.slice(0, completed)))
    throw new Error('A revised plan must preserve completed milestones');
  for (const milestone of before.milestones) {
    const current = after.milestones.find(({ id }) => id === milestone.id);
    validateRetainedScope(milestone, current);
    if (current?.owner !== milestone.owner || !unchanged(current.criteria, milestone.criteria))
      throw new Error(`A revised plan must preserve owner and acceptance for ${milestone.id}`);
    if (
      milestone.intent !== undefined &&
      (current.intent === undefined ||
        milestone.dependsOn?.some((id) => !current.dependsOn?.includes(id)))
    )
      throw new Error(`A revised plan must preserve accepted dependencies for ${milestone.id}`);
    const position = positions.get(milestone.id) ?? 0;
    if (!unchanged(milestone.steps.slice(0, position), current.steps.slice(0, position)))
      throw new Error(`A revised plan must preserve completed Steps for ${milestone.id}`);
  }
}

function validateRetainedScope(milestone: Milestone, current: Milestone | undefined) {
  if (
    JSON.stringify(current?.catalogPaths) !== JSON.stringify(milestone.catalogPaths) ||
    current?.contract !== milestone.contract ||
    current?.checkpointFrom !== milestone.checkpointFrom
  )
    throw new Error('A revision must retain the contract and checkpoint for ' + milestone.id);
  if (JSON.stringify(current?.behavior) !== JSON.stringify(milestone.behavior))
    throw new Error('A revision must retain the accepted behavior for ' + milestone.id);
  if (current?.contribution !== milestone.contribution)
    throw new Error('A revision must retain the captured contribution for ' + milestone.id);
}

// A caller's failed command is evidence for a foreign supplier, never its assignment.
function supplierFailure({ failedCheck, owner }: Extract<Feedback, { kind: 'supplier' }>) {
  if (!failedCheck?.owner || failedCheck.owner === owner) return failedCheck;
}

function supplierIndex(plan: Plan, request: Extract<Feedback, { kind: 'supplier' }>) {
  return plan.milestones.findIndex(
    ({ id }) => id === request.milestone && id !== request.requester,
  );
}

/** Confirm a linked contribution is complete or runnable work is ahead of the paused milestone. */
export function scheduledSupplier(
  before: Plan,
  after: Plan,
  feedback: Extract<Feedback, { kind: 'supplier' }>,
  completed: number,
  positions: ReadonlyMap<string, number>,
  capture?: Capture,
  accepted?: ReadonlySet<string>,
) {
  const linked = supplierIndex(before, feedback);
  if (supplierLinkDiagnostic(before, feedback)) return;
  if (linked >= 0 && (linked < completed || accepted?.has(before.milestones[linked]!.id)))
    return before.milestones[linked]?.id;

  const requester = after.milestones.findIndex(({ id }) => id === feedback.requester);
  if (requester < completed) return;
  const localFailure = supplierFailure(feedback);
  return after.milestones.slice(completed, requester).find((milestone) => {
    const { id, owner, steps } = milestone;
    if (owner !== feedback.owner || (linked >= 0 && id !== feedback.milestone)) return false;
    if (
      (localFailure || (linked < 0 && milestone.intent !== undefined)) &&
      before.milestones.some((milestone) => milestone.id === id)
    )
      return false;
    const pending = steps.slice(positions.get(id) ?? 0);
    return pending.some((step) => engineeringStep(capture, milestone, step, localFailure));
  })?.id;
}

/** Validate the recorded scope of a supplier link before it can stand in for new work. */
export function supplierLinkDiagnostic(
  plan: Plan | undefined,
  request: {
    kind: string;
    milestone?: unknown;
    owner?: unknown;
    requester?: string;
    criterion?: unknown;
  },
) {
  if (request.kind !== 'supplier' || request.milestone === request.requester) return;
  const linked = plan?.milestones.find(({ id }) => id === request.milestone);
  if (!linked) return;
  if (linked.owner !== request.owner)
    return `Supplier milestone ${linked.id} belongs to ${linked.owner}, but the request names ${String(request.owner)}. Link accepted work owned by the requested supplier, or name a distinct new contribution. Preserve the accepted milestone's owner and criteria.`;
  const requester = plan?.milestones.find(({ id }) => id === request.requester);
  const path = plan && requester && dependencyPaths(plan, requester.id).get(linked.id);
  if (path)
    return `Cannot request downstream work as a prerequisite (${path.join(' -> ')}). Preserve that assignment and request a distinct independent prerequisite with its own outcome and evidence.`;
  if (
    (linked.intent !== undefined ||
      requester?.intent !== undefined ||
      request.criterion !== undefined) &&
    !linked.criteria.some(({ id }) => id === request.criterion)
  )
    return `Supplier milestone ${linked.id} needs an accepted criterion covering the requested public contract change. Supply its criterion ID or request a distinct assignment.`;
}

export { direct, track } from './native.js';
export {
  decodeAdmittedDirectorResponse,
  decodeDirectorResponse,
  decodeRevisionResponse,
  DirectorResponseError,
} from './response.js';
export type { RevisionRequest } from './response.js';
