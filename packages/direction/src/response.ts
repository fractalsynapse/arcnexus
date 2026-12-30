import { linkProfileDependencies, orderMilestones } from './graph.js';
import { citesVerifiedRun } from '../../execution/src/index.js';
import { InvalidAgentResponse } from '../../agent/src/index.js';
import { revisionCitation, type Capture } from '../../architecture/src/index.js';
import {
  activities,
  assignmentPlanning,
  bindAssignmentSequence,
  scheduledSupplier,
  validateCorrection,
  validatePlan,
  validateRevision,
  type Assignment,
  type DirectionResult,
  type Milestone,
  type Plan,
  type RevisionFeedback,
  type StandingGoalEvidence,
} from './index.js';

/** Carry a rejected Director proposal's diagnostic across the planning boundary. */
export class DirectorResponseError extends InvalidAgentResponse {}

/** Decode arbitrary model output before plan rules inspect its fields. */
export function decodeDirectorResponse(
  response: unknown,
  standing?: StandingGoalEvidence,
  capture?: Capture,
): DirectionResult {
  if (!capture || !assignmentPlanning(capture))
    return decodeAdmittedDirectorResponse(response, standing);
  return decodeResponse(response, standing, (plan) => bindGraph(capture, plan), true);
}

function bindGraph(capture: Capture, plan: Record<string, unknown>) {
  permittedFields(plan, 'plan', ['focus', 'milestones']);
  permittedFields(plan.focus as Record<string, unknown>, 'plan.focus', [
    'purpose',
    'objectives',
    'constraints',
  ]);
  const milestones: Milestone[] = [];
  list(plan.milestones, 'plan.milestones', (value, path) => {
    milestones.push(bindAssignment(capture, value, path));
  });
  return directorBoundary(() => {
    const linked = linkProfileDependencies(capture, {
      focus: plan.focus as Plan['focus'],
      milestones,
    });
    const bound = { ...linked, milestones: orderMilestones(linked.milestones) };
    validatePlan(capture, bound);
    return bound;
  });
}

/** Decode the Host-normalized response at the Workflow boundary. */
export function decodeAdmittedDirectorResponse(
  response: unknown,
  standing?: StandingGoalEvidence,
): DirectionResult {
  return decodeResponse(response, standing, admittedPlan);
}

function decodeResponse(
  response: unknown,
  standing: StandingGoalEvidence | undefined,
  decodePlan: (value: Record<string, unknown>) => Plan,
  assigned = false,
): DirectionResult {
  const value = mapping(response, 'response');
  if (value.kind === 'question') {
    string(value.question, 'question');
    if (!value.question.trim())
      throw new DirectorResponseError('question: expected a nonempty human question');
    list(value.evidence, 'evidence', string);
  } else if (value.kind === 'plan') {
    if (assigned) permittedFields(value, 'response', ['kind', 'plan']);
    const plan = mapping(value.plan, 'plan');
    const focus = mapping(plan.focus, 'plan.focus');
    string(focus.purpose, 'plan.focus.purpose');
    list(focus.objectives, 'plan.focus.objectives', string);
    list(focus.constraints, 'plan.focus.constraints', string);
    return { kind: 'plan', plan: decodePlan(plan) };
  } else if (standing && value.kind === 'satisfied') {
    return assessment(value, standing);
  } else {
    const expected = standing ? '"plan", "question", or "satisfied"' : '"plan" or "question"';
    throw new DirectorResponseError(`response.kind: expected ${expected}`);
  }
  return response as DirectionResult;
}

function admittedPlan(plan: Record<string, unknown>): Plan {
  list(plan.milestones, 'plan.milestones', milestone);
  return plan as unknown as Plan;
}

/** Admit inaction only with an explicit rationale and revision-applicable source evidence. */
function assessment(
  value: Record<string, unknown>,
  standing: StandingGoalEvidence,
): DirectionResult {
  string(value.summary, 'summary');
  if (!value.summary.trim())
    throw new DirectorResponseError('summary: explain why no engineering work is warranted');
  if (!Array.isArray(value.evidence) || !value.evidence.length)
    throw new DirectorResponseError('A standing goal assessment needs captured evidence');
  try {
    const run = standing.run;
    const hasRun = value.evidence.some((entry) => citesVerifiedRun(entry, run, standing.revision));
    if (standing.requiresRun && !hasRun)
      throw new Error(
        'A measure that requires an observed run needs an applicable verified run citation',
      );
    const evidence = value.evidence.map((entry) => {
      if (run && citesVerifiedRun(entry, run, standing.revision))
        return `${run.id} · ${run.revision} · ${run.pull ?? 'unchanged tree review'}`;
      const { path, quote } = revisionCitation(entry, standing.source);
      if (path.startsWith('.arc/goals/'))
        throw new Error('The authored goal alone is not satisfaction evidence');
      return `${standing.revision}:${path} · ${quote}`;
    });
    return { kind: 'satisfied', summary: value.summary, evidence };
  } catch (error) {
    throw new DirectorResponseError((error as Error).message, { cause: error });
  }
}

/** Check the fields consumed by milestone admission and scope validation. */
function milestone(value: unknown, path: string): void {
  const entry = mapping(value, path);
  ownership(entry, path);
  if (entry.intent !== undefined) assignmentFields(entry, path);
  list(entry.steps, `${path}.steps`, (value, path) =>
    step(value, path, entry.intent === undefined),
  );
}

function ownership(entry: Record<string, unknown>, path: string, assigned = false): void {
  string(entry.id, `${path}.id`);
  string(entry.owner, `${path}.owner`);
  list(entry.criteria, `${path}.criteria`, (value, path) => {
    const criterion = mapping(value, path);
    if (assigned) permittedFields(criterion, path, ['id', 'description']);
    string(criterion.id, `${path}.id`);
    string(criterion.description, `${path}.description`);
  });
}

/** Check activity data and include the full field path for repair feedback. */
function step(value: unknown, path: string, historical = true): void {
  const entry = mapping(value, path);
  string(entry.activity, `${path}.activity`);
  if (historical && !activities.some((activity) => activity === entry.activity))
    throw new DirectorResponseError(`${path}.activity: expected one of ${activities.join(', ')}`);
  if (entry.inapplicable !== undefined) string(entry.inapplicable, `${path}.inapplicable`);
  list(entry.checklist, `${path}.checklist`, (value, path) => {
    const item = mapping(value, path);
    string(item.id, `${path}.id`);
    list(item.criteria, `${path}.criteria`, string);
    string(item.expected, `${path}.expected`);
  });
}

function bindAssignment(capture: Capture, value: unknown, path: string) {
  const entry = mapping(value, path);
  permittedFields(entry, path, [
    'id',
    'owner',
    'intent',
    'criteria',
    'dependsOn',
    'sequence',
    'contribution',
    'contract',
    'catalogPaths',
    'checkpointFrom',
    'behavior',
  ]);
  ownership(entry, path, true);
  if (entry.sequence !== undefined) string(entry.sequence, path + '.sequence');
  if (capture.project.requireBehavior && entry.behavior === undefined)
    throw new DirectorResponseError(
      path + '.behavior: describe the observable transition and accountable effects',
    );
  assignmentFields(entry, path);
  return directorBoundary(() => bindAssignmentSequence(capture, entry as unknown as Assignment));
}

function assignmentFields(entry: Record<string, unknown>, path: string) {
  if (entry.behavior !== undefined) {
    const scope = path + '.behavior';
    const behavior = mapping(entry.behavior, scope);
    permittedFields(behavior, scope, ['before', 'action', 'after', 'effects']);
    for (const key of ['before', 'action', 'after']) {
      const value = behavior[key];
      string(value, scope + '.' + key);
      if (!value.trim()) throw new DirectorResponseError(scope + '.' + key + ': empty behavior');
    }
    list(behavior.effects, scope + '.effects', (value, location) => {
      const effect = mapping(value, location);
      const keys = ['capability', 'writer', 'criterion'];
      permittedFields(effect, location, keys);
      for (const key of keys) string(effect[key], location + '.' + key);
    });
  }
  if (entry.catalogPaths !== undefined) list(entry.catalogPaths, path + '.catalogPaths', string);
  for (const key of ['contract', 'checkpointFrom'])
    if (entry[key] !== undefined) string(entry[key], path + '.' + key);
  if (entry.contribution !== undefined) string(entry.contribution, `${path}.contribution`);
  string(entry.intent, `${path}.intent`);
  list(entry.dependsOn, `${path}.dependsOn`, string);
}

function permittedFields(entry: Record<string, unknown>, path: string, fields: readonly string[]) {
  for (const key of Object.keys(entry))
    if (!fields.includes(key))
      throw new DirectorResponseError(`${path}.${key}: not permitted in an assignment response`);
}

/** Host-owned immutable references and committed cursor for a revision activation. */
export interface RevisionRequest {
  acceptedPlan: string;
  retainedEvidence: string;
  position: {
    completed: number;
    accepted?: readonly string[];
    activities: Readonly<Record<string, number>>;
  };
  finding: RevisionFeedback;
}

type RevisionMilestone = Pick<Milestone, 'id' | 'steps' | 'intent' | 'dependsOn' | 'sequence'>;

/** Advance the exact predeclared supplier only when its complete assignment is runnable now. */
export function linkedRevision(
  capture: Capture,
  accepted: Plan,
  request: RevisionRequest,
): DirectionResult | undefined {
  const {
    finding,
    position: { completed, activities },
  } = request;
  if (finding.kind !== 'supplier' || accepted.milestones[completed]?.id !== finding.requester)
    return;
  const milestones = [...accepted.milestones];
  const index = milestones.findIndex(
    (m) => m.id === finding.milestone && m.checkpointFrom === finding.requester,
  );
  const supplier = milestones[index];
  if (!supplier || index <= completed || !supplier.intent || activities[supplier.id]) return;
  milestones.splice(index, 1);
  milestones.splice(completed, 0, supplier);
  const plan = { ...accepted, milestones };
  try {
    validateRevisionPlan(capture, accepted, plan, request, completed, activities);
    return { kind: 'plan', plan };
  } catch (error) {
    if (!(error instanceof DirectorResponseError)) throw error;
    return;
  }
}

/** Reconstruct and validate a pending-only proposal without mutating accepted inputs. */
export function decodeRevisionResponse(
  response: unknown,
  capture: Capture,
  accepted: Plan,
  request: RevisionRequest,
): DirectionResult {
  const value = mapping(response, 'response');
  if (value.kind === 'question') return decodeDirectorResponse(response);
  if (value.kind !== 'plan') throw new DirectorResponseError('response.kind: expected "plan"');
  if (assignmentPlanning(capture)) permittedFields(value, 'response', ['kind', 'plan']);
  const proposed = pendingMilestones(value.plan, accepted, capture);
  const { completed, activities: positions } = request.position;
  const proposedPlan = reconstructPlan(accepted, proposed, request.position);
  const linked = linkProfileDependencies(capture, proposedPlan, completed);
  const plan = directorBoundary(() => ({
    ...linked,
    milestones: orderMilestones(linked.milestones),
  }));
  validateRevisionPlan(capture, accepted, plan, request, completed, positions);
  return { kind: 'plan', plan };
}

/** Decode only the pending milestone array and report malformed revision fields. */
function pendingMilestones(value: unknown, accepted: Plan, capture: Capture): RevisionMilestone[] {
  const proposedPlan = mapping(value, 'plan');
  if ('focus' in proposedPlan)
    throw new DirectorResponseError('plan.focus: revisions cannot replace Focus');
  const assigned = assignmentPlanning(capture);
  if (assigned) permittedFields(proposedPlan, 'plan', ['milestones']);
  const proposed: RevisionMilestone[] = [];
  list(proposedPlan.milestones, 'plan.milestones', (value, path) => {
    const entry = mapping(value, path);
    string(entry.id, `${path}.id`);
    const original = accepted.milestones.find(({ id }) => id === entry.id);
    if (original?.intent !== undefined) {
      proposed.push(reviseAssignment(entry, path, original));
      return;
    }
    if (!original && assigned) {
      proposed.push(bindAssignment(capture, entry, path));
      return;
    }
    if (original) {
      if ('owner' in entry || 'criteria' in entry)
        throw new DirectorResponseError(
          `${path}: the host retains accepted ownership and acceptance; omit owner and criteria for ${entry.id}`,
        );
      list(entry.steps, `${path}.steps`, step);
    } else milestone(value, path);
    proposed.push(entry as unknown as RevisionMilestone);
  });
  return proposed;
}

function reviseAssignment(
  entry: Record<string, unknown>,
  path: string,
  original: Milestone,
): RevisionMilestone {
  permittedFields(entry, path, ['id', 'intent', 'dependsOn', 'sequence']);
  const intent = entry.intent === undefined ? original.intent : entry.intent;
  const dependsOn = entry.dependsOn === undefined ? original.dependsOn : entry.dependsOn;
  const sequence = entry.sequence === undefined ? original.sequence : entry.sequence;
  if (sequence !== undefined) string(sequence, path + '.sequence');
  assignmentFields({ intent, dependsOn }, path);
  return {
    id: original.id,
    steps: original.steps,
    intent: intent as string,
    dependsOn: dependsOn as string[],
    sequence: sequence as string | undefined,
  };
}

function closedNodes(plan: Plan, completed: number, accepted?: readonly string[]) {
  const prefix = plan.milestones.slice(0, completed);
  if (!accepted) return prefix;
  const done = plan.milestones.filter((node) => accepted.includes(node.id));
  if (done.length !== accepted.length || prefix.some((n) => !done.includes(n)))
    throw new DirectorResponseError('Inconsistent completed milestone identities');
  return done;
}

/** Rebuild the trusted plan while preserving completed milestones and Step prefixes. */
function reconstructPlan(
  accepted: Plan,
  proposed: readonly RevisionMilestone[],
  { completed, activities: positions, accepted: done }: RevisionRequest['position'],
): Plan {
  if (!Number.isInteger(completed) || completed < 0 || completed > accepted.milestones.length)
    throw new DirectorResponseError('position.completed: outside accepted milestone sequence');
  validatePositions(positions, accepted);
  const prefix = closedNodes(accepted, completed, done);
  const ids = new Set<string>();
  const milestones = [...prefix];
  for (const candidate of proposed) {
    if (ids.has(candidate.id) || prefix.some(({ id }) => id === candidate.id))
      throw new DirectorResponseError(
        `plan.milestones: duplicate or completed milestone ${candidate.id}`,
      );
    ids.add(candidate.id);
    const original = accepted.milestones.find(({ id }) => id === candidate.id);
    milestones.push(
      original ? reconstructMilestone(candidate, original, positions) : (candidate as Milestone),
    );
  }
  for (const original of accepted.milestones.slice(completed))
    if (!done?.includes(original.id) && !ids.has(original.id))
      throw new DirectorResponseError(
        `plan.milestones: missing pending accepted milestone ${original.id}`,
      );
  return { focus: accepted.focus, milestones };
}

/** Restore an existing milestone's accepted identity and completed Step prefix. */
function reconstructMilestone(
  candidate: RevisionMilestone,
  original: Milestone,
  positions: Readonly<Record<string, number>>,
): Milestone {
  const offset = positions[candidate.id] ?? 0;
  if (original.intent !== undefined)
    return {
      ...original,
      intent: candidate.intent,
      dependsOn: candidate.dependsOn,
      ...(candidate.sequence !== undefined && { sequence: candidate.sequence }),
    };
  return { ...original, steps: [...original.steps.slice(0, offset), ...candidate.steps] };
}

/** Apply captured authority and finding-specific rules to the reconstructed candidate. */
function validateRevisionPlan(
  capture: Capture,
  accepted: Plan,
  plan: Plan,
  request: RevisionRequest,
  completed: number,
  positions: Readonly<Record<string, number>>,
): void {
  directorBoundary(() => {
    validatePlan(capture, plan, completed);
    validateRevision(accepted, plan, completed, new Map(Object.entries(positions)));
    if (request.finding.kind === 'rejection')
      validateCorrection(plan, completed, request.finding.findings, capture);
    if (
      request.finding.kind === 'supplier' &&
      !scheduledSupplier(
        accepted,
        plan,
        request.finding,
        completed,
        new Map(Object.entries(positions)),
        capture,
        new Set(request.position.accepted),
      )
    )
      throw new Error(
        `The Director did not schedule supplier work for ${request.finding.requester}`,
      );
  });
}

function directorBoundary<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (!(error instanceof Error) || error instanceof DirectorResponseError) throw error;
    throw new DirectorResponseError(error.message, { cause: error });
  }
}

/** Reject cursor entries that do not refer to an accepted milestone or valid Step. */
function validatePositions(positions: Readonly<Record<string, number>>, accepted: Plan): void {
  for (const [id, offset] of Object.entries(positions)) {
    const milestone = accepted.milestones.find((entry) => entry.id === id);
    if (!milestone)
      throw new DirectorResponseError(`position.activities.${id}: not an accepted milestone`);
    if (!Number.isInteger(offset) || offset < 0 || offset > milestone.steps.length)
      throw new DirectorResponseError(`position.activities.${id}: outside accepted Steps`);
  }
}

/** Require an object before reading its named fields. */
function mapping(value: unknown, path: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    return invalid(path, 'object', value);
  return value as Record<string, unknown>;
}

/** Require a string rather than coercing model data into text. */
function string(value: unknown, path: string): asserts value is string {
  if (typeof value !== 'string') invalid(path, 'string', value);
}

/** Check every item with its indexed field path. */
function list(value: unknown, path: string, check: (value: unknown, path: string) => void): void {
  if (!Array.isArray(value)) invalid(path, 'array', value);
  value.forEach((entry, index) => check(entry, `${path}[${index}]`));
}

/** Describe both shapes without copying raw proposal data into a diagnostic. */
function invalid(path: string, expected: string, value: unknown): never {
  const received = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  throw new DirectorResponseError(`${path}: expected ${expected}, received ${received}`);
}
