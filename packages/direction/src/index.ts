import type { VerifiedGoalRun } from '../../execution/src/index.js';
import { team } from '../../team/src/index.js';
import type { ArchitectureHandoff, Capture } from '../../architecture/src/index.js';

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
  intent?: string;
  dependsOn?: readonly string[];
  handoff?: ArchitectureHandoff;
  checkpoint?: string;
  steps: readonly Step[];
}

export interface Assignment extends Pick<
  Milestone,
  'id' | 'owner' | 'criteria' | 'handoff' | 'checkpoint'
> {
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

function assignmentSequence(capture: Capture, { owner, handoff }: Assignment | Milestone) {
  if (!Object.hasOwn(capture.components, owner))
    throw new Error(`Unknown milestone owner: ${owner}`);
  const flow = capture.components[owner]?.activityFlow;
  const sequence = handoff ? flow?.compatibility : flow?.sequence;
  if (!sequence?.length)
    throw new Error(
      `Component ${owner} has no ${handoff ? 'compatibility' : 'engineering'} assignment sequence`,
    );
  return sequence;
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
  validateCheckpointOrder(plan);
  validateEngineeringCoverage(capture, plan, acceptance.keys(), completed);
}

/** Require every named prerequisite to be a distinct earlier assignment. */
function validateDependencies(
  { id, dependsOn, checkpoint, handoff }: Milestone,
  earlier: ReadonlySet<string>,
) {
  if (!dependsOn) return;
  const seen = new Set<string>();
  for (const dependency of dependsOn) {
    if (
      seen.has(dependency) ||
      (!earlier.has(dependency) && !(checkpoint && handoff?.from === dependency))
    )
      throw new Error(
        `Invalid dependency for ${id}: ${dependency} must name a distinct earlier assignment`,
      );
    seen.add(dependency);
  }
}

/** A reversed dependency must retain the producer assignment and its original owner. */
function validateCheckpointOrder(plan: Plan) {
  for (const milestone of plan.milestones) {
    const { id, handoff, checkpoint, dependsOn } = milestone;
    if (!handoff && !checkpoint) continue;
    const producer = plan.milestones.find(({ id }) => id === handoff?.from);
    if (
      !handoff ||
      !producer ||
      producer.owner === milestone.owner ||
      !dependsOn?.includes(producer.id)
    )
      throw new Error(`Invalid producer checkpoint for ${id}`);
    if (!producer.steps.some(({ activity }) => activity === handoff.activity))
      throw new Error(`Missing producer activity for ${id}: ${handoff.activity}`);
    if (checkpoint && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(checkpoint))
      throw new Error(`Invalid checkpoint revision for ${id}`);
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
    if (assigned && step.inapplicable !== undefined)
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
function engineeringStep(capture: Capture | undefined, milestone: Milestone, step: Step) {
  if (step.inapplicable) return false;
  if (milestone.intent === undefined || !capture) return step.activity !== 'release';
  return capture.components[milestone.owner]?.activities[step.activity]?.executor !== 'host';
}

export interface ConfirmedCheckpointAdvance {
  id: string;
  previous: string;
  revision: string;
}

/** Preserve completed work and original acceptance while admitting a Director revision. */
export function validateRevision(
  before: Plan,
  after: Plan,
  completed: number,
  positions: ReadonlyMap<string, number>,
  advance?: ConfirmedCheckpointAdvance,
) {
  const unchanged = (left: unknown, right: unknown) =>
    JSON.stringify(left) === JSON.stringify(right);
  if (!unchanged(before.focus, after.focus))
    throw new Error('A revised plan must preserve the accepted Focus');
  if (!unchanged(before.milestones.slice(0, completed), after.milestones.slice(0, completed)))
    throw new Error('A revised plan must preserve completed milestones');
  for (const milestone of before.milestones) {
    const current = after.milestones.find(({ id }) => id === milestone.id);
    if (current?.owner !== milestone.owner || !unchanged(current.criteria, milestone.criteria))
      throw new Error(`A revised plan must preserve owner and acceptance for ${milestone.id}`);
    if (
      milestone.intent !== undefined &&
      (current.intent === undefined ||
        milestone.dependsOn?.some((id) => !current.dependsOn?.includes(id)))
    )
      throw new Error(`A revised plan must preserve accepted dependencies for ${milestone.id}`);
    preserveCheckpoint(milestone, current, advance);
    const position = positions.get(milestone.id) ?? 0;
    if (!unchanged(milestone.steps.slice(0, position), current.steps.slice(0, position)))
      throw new Error(`A revised plan must preserve completed Steps for ${milestone.id}`);
  }
}

function preserveCheckpoint(
  before: Milestone,
  after: Milestone,
  advance: ConfirmedCheckpointAdvance | undefined,
) {
  const confirmed =
    advance?.id === before.id &&
    advance.previous === before.checkpoint &&
    advance.revision === after.checkpoint;
  if (
    JSON.stringify(before.handoff) !== JSON.stringify(after.handoff) ||
    (before.checkpoint && before.checkpoint !== after.checkpoint && !confirmed)
  )
    throw new Error(`A revised plan must preserve the checkpoint for ${before.id}`);
}

/** Confirm a linked contribution is complete or runnable work is ahead of the paused milestone. */
export function scheduledSupplier(
  before: Plan,
  after: Plan,
  feedback: Extract<Feedback, { kind: 'supplier' }>,
  completed: number,
  positions: ReadonlyMap<string, number>,
  capture?: Capture,
) {
  const linked = before.milestones.findIndex(
    ({ id }) => id === feedback.milestone && id !== feedback.requester,
  );
  if (supplierLinkDiagnostic(before, feedback)) return;
  if (linked >= 0 && linked < completed) return before.milestones[linked]?.id;

  const requester = after.milestones.findIndex(({ id }) => id === feedback.requester);
  if (requester < completed) return;
  return after.milestones.slice(completed, requester).find((milestone) => {
    if (milestone.owner !== feedback.owner || (linked >= 0 && milestone.id !== feedback.milestone))
      return false;
    const planned = before.milestones.some(({ id }) => id === milestone.id);
    const start = positions.get(milestone.id) ?? 0;
    return runnableSupplier(milestone, start, feedback.failedCheck, linked < 0, planned, capture);
  })?.id;
}

/** Existing work can cover an exact handoff, but ordinary corrections need a fresh assignment. */
function runnableSupplier(
  milestone: Milestone,
  start: number,
  failedCheck: StewardCheckFailure | undefined,
  unlinked: boolean,
  planned: boolean,
  capture?: Capture,
) {
  const assembled = milestone.checkpoint !== undefined;
  if (!assembled && planned && (failedCheck || (unlinked && milestone.intent !== undefined)))
    return false;
  return milestone.steps
    .slice(start)
    .some(
      (step) =>
        engineeringStep(capture, milestone, step) &&
        (assembled || !failedCheck || step.activity === failedCheck.activity),
    );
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
  const planned = plan?.milestones.filter(
    ({ owner, handoff }) => owner === request.owner && handoff?.from === request.requester,
  );
  if (planned?.length && !planned.some(({ id }) => id === request.milestone))
    return `Use the approved supplier assignment ${planned.map(({ id }) => id).join(', ')} with its accepted criterion.`;
  const linked = plan?.milestones.find(({ id }) => id === request.milestone);
  if (!linked) return;
  if (linked.owner !== request.owner)
    return `Supplier milestone ${linked.id} belongs to ${linked.owner}, but the request names ${String(request.owner)}. Link accepted work owned by the requested supplier, or name a distinct new contribution. Preserve the accepted milestone's owner and criteria.`;
  const requester = plan?.milestones.find(({ id }) => id === request.requester);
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
