import { delegations, delegationReviews, validateDelegations } from './delegations.js';
import { activityActor } from '../../architecture/src/index.js';
import { contributionHistory } from './reflection-repairs.js';
import { withResponseCorrections } from './correction-turns.js';
import { z } from 'zod';
import type { Agent } from '../../agent/src/index.js';
import {
  improvementProposal,
  findingReference,
  hasObservation,
} from '../../architecture/src/index.js';
import type { Plan } from '../../direction/src/index.js';
import { textDigest } from '../../foundation/src/index.js';
import type { HostTask } from './index.js';
import {
  reflectionAssessment,
  verifiedLanding,
  type Contribution,
} from './reflection-assessment.js';

const reflection = z.strictObject({
  summary: z.string().trim().min(1),
  proposals: z.array(improvementProposal),
  delegationReviews: delegationReviews.optional(),
});

/** Retain proposals for each concluded contribution without changing its result. */
export async function reflect(
  task: HostTask,
  agent: Agent,
  outcome: string,
  signal: AbortSignal,
  milestone?: string,
) {
  if (outcome === 'blocked' && awaitingDecision(task)) return;
  for (const [contribution, origin] of reflectionInputs(task, milestone)) {
    // A paused assignment has not reached its conclusion. Keep its entire evidence scope.
    if (outcome === 'blocked' && origin.milestone !== undefined) continue;
    const activity = task.capture.components[origin.component]?.activityFlow?.reflection;
    if (!activity) continue;
    await reflectContribution(task, agent, { contribution, origin, activity, outcome }, signal);
  }
}

function awaitingDecision(task: HostTask) {
  const gate = task
    .observations<{ clarification?: { answer?: string } }>()
    .findLast(({ clarification }) => clarification)?.clarification;
  return gate !== undefined && gate.answer === undefined;
}

function reflectionInputs(task: HostTask, milestone?: string) {
  const contributions = new Map<string, Contribution>();
  const observations = task.observations<{
    nativeStarted?: Contribution;
    reflectionCompleted?: string;
  }>();
  const completed = new Set(
    observations.flatMap(({ reflectionCompleted }) =>
      reflectionCompleted ? [reflectionCompleted] : [],
    ),
  );
  for (const { nativeStarted: origin } of observations) {
    if (!origin || (milestone !== undefined && origin.milestone !== milestone)) continue;
    const binding = task.capture.components[origin.component]?.activityFlow?.reflection;
    if (!binding || binding === origin.activity) continue;
    const key = JSON.stringify([origin.component, origin.milestone ?? null]);
    contributions.set(key, origin);
  }
  return [...contributions].filter(([, origin]) => !completed.has(origin.activation));
}

type Input = { contribution: string; origin: Contribution; activity: string; outcome: string };
async function reflectContribution(
  task: HostTask,
  agent: Agent,
  input: Input,
  signal: AbortSignal,
) {
  const { origin } = input;
  task.note({ reflectionPending: input });
  if (signal.aborted) return;
  try {
    await withResponseCorrections(() => collect(task, agent, input, signal));
  } catch (error) {
    if (task.signal?.aborted) throw error;
    task.note({
      reflectionFailure: { origin, reason: error instanceof Error ? error.message : String(error) },
    });
    if (input.outcome === 'completed' && origin.milestone) throw error;
  }
}

async function reflectionContext(
  task: HostTask,
  { contribution, origin, outcome, activity: reflector }: Input,
) {
  const { component, activity, milestone } = origin;
  const handoffs = delegations(task, origin);
  const optimizationComparison = await reflectionAssessment(task, origin, reflector, outcome);
  return {
    goal: task.goal,
    readOnly: true,
    milestone: { component, activity, id: milestone },
    acceptance: originalCriteria(task, origin),
    outputSchema: z.toJSONSchema(
      handoffs.length ? reflection.required() : reflection.omit({ delegationReviews: true }),
    ),
    assignment: {
      contribution,
      origin,
      outcome,
      execution: task.taskID,
      originalGoal: task.goal,
      delegations: handoffs,
      ...contributionHistory(task.journal.timeline(), origin, (ref) =>
        task.journal.readArtifact(ref),
      ),
      verifiedLanding: verifiedLanding(task, outcome),
      ...(optimizationComparison && { optimizationComparison }),
    },
  };
}

function originalCriteria(task: HostTask, origin: Contribution) {
  const observations = task.observations<{ plan?: Plan; nativeStarted?: Contribution }>();
  const start = observations.findIndex(
    ({ nativeStarted }) => nativeStarted?.activation === origin.activation,
  );
  const plan = observations.slice(0, start).findLast(({ plan }) => plan)?.plan;
  if (activityActor(task.capture.project, origin) === 'reviewer')
    return plan?.milestones.flatMap(({ criteria }) => criteria) ?? [];
  return plan?.milestones.find(({ id }) => id === origin.milestone)?.criteria ?? [];
}

function recordReflection(
  task: HostTask,
  origin: Contribution,
  result: z.output<typeof reflection>,
  assignment: Awaited<ReturnType<typeof reflectionContext>>['assignment'],
) {
  task.note({
    reflectionCompleted: origin.activation,
    reflection: {
      summary: result.summary,
      origin,
      verifiedLanding: assignment.verifiedLanding,
      ...(result.delegationReviews?.length && {
        delegationReviews: result.delegationReviews,
        delegations: assignment.delegations,
      }),
    },
    stewardProposals: result.proposals.map((proposal) => ({
      ...proposal,
      id: textDigest(JSON.stringify([task.taskID, origin.activation, proposal])),
      component: origin.component,
      activity: origin.activity,
      milestone: origin.milestone,
    })),
  });
}

type Proposal = z.output<typeof improvementProposal>;
type Repair = {
  activation: string;
  accepted: Proposal[];
  rejected: { proposal: unknown; diagnostic: string }[];
};

const previousReference = z.object({ assessment: findingReference.strip() });

/** Normalize legacy citations, including a previous assessment supplied by the Host. */
function proposalValidator(
  task: HostTask,
  { origin, activity }: Input,
  comparison: Awaited<ReturnType<typeof reflectionAssessment>>,
) {
  const local = new Set(task.journal.timeline().map(({ sequence }) => sequence));
  const prior = previousReference.safeParse(comparison?.previous).data?.assessment;
  const component = task.capture.components[origin.component];
  const history = component?.activities[activity]?.data.resources.includes('observations');
  return async (proposal: Proposal) => {
    const unknown = proposal.components.find(
      (name) => !Object.hasOwn(task.capture.components, name),
    );
    if (unknown) return 'Unknown affected component: ' + unknown;
    const observations = proposal.observations.map((ref) => {
      if (typeof ref !== 'string') return ref;
      if (!local.has(ref) && prior?.sequence === ref) return prior;
      return { execution: task.taskID, sequence: ref };
    });
    const found = async (ref: z.output<typeof findingReference>) =>
      ref.execution === task.taskID
        ? local.has(ref.sequence)
        : history && (await hasObservation(task, ref));
    for (const ref of observations)
      if (!(await found(ref)))
        return 'Unavailable observation: ' + ref.execution + '/' + ref.sequence;
    return { ...proposal, observations };
  };
}

async function validateBatch(
  proposals: unknown[],
  accepted: Map<string, Proposal>,
  validate: ReturnType<typeof proposalValidator>,
) {
  const rejected: Repair['rejected'] = [];
  for (const proposal of proposals) {
    const parsed = improvementProposal.safeParse(proposal);
    const result = parsed.success ? await validate(parsed.data) : parsed.error.message;
    if (typeof result === 'string') rejected.push({ proposal, diagnostic: result });
    else if (!accepted.has(result.key)) accepted.set(result.key, result);
  }
  return rejected;
}

type Progress = {
  reflectionRepair?: Repair;
  reflectionResponse?: { activation: string; reply: unknown };
};

/** A retained response newer than the last repair still needs validation after worker loss. */
function pendingReflection(task: HostTask, activation: string) {
  const progress = task.observations<Progress>();
  const index = progress.findLastIndex(
    (event) => event.reflectionRepair?.activation === activation,
  );
  const repair = progress[index]?.reflectionRepair;
  const pending = progress
    .slice(index + 1)
    .findLast((event) => event.reflectionResponse?.activation === activation)?.reflectionResponse;
  return { repair, pending };
}

const envelope = reflection.extend({ proposals: z.array(z.unknown()) });

/** Validate available proposals even if the response envelope needs repair. */
async function validateReply(
  reply: unknown,
  context: { execution: string; delegations: ReturnType<typeof delegations> },
  accepted: Map<string, Proposal>,
  validate: ReturnType<typeof proposalValidator>,
): Promise<z.output<typeof reflection> | Pick<Repair, 'rejected'>> {
  const parsed = envelope.safeParse(reply);
  const proposals = parsed.success
    ? parsed.data.proposals
    : (envelope.shape.proposals.safeParse((reply as { proposals?: unknown } | null)?.proposals)
        .data ?? []);
  const rejected = await validateBatch(proposals, accepted, validate);
  if (!parsed.success) rejected.push({ proposal: reply, diagnostic: parsed.error.message });
  else if (!rejected.length) {
    const diagnostic = validateDelegations(
      context.delegations,
      parsed.data.delegationReviews ?? [],
      accepted,
      context.execution,
    );
    if (!diagnostic) return { ...parsed.data, proposals: [...accepted.values()] };
    rejected.push({ proposal: parsed.data.delegationReviews, diagnostic });
  }
  return { rejected };
}

async function collect(task: HostTask, agent: Agent, input: Input, signal: AbortSignal) {
  const { origin, activity } = input;
  const selection = { component: origin.component, activity };
  const context = await task.measure('reflection-context', () => reflectionContext(task, input));
  let { repair, pending } = pendingReflection(task, origin.activation);
  const accepted = new Map(repair?.accepted.map((proposal) => [proposal.key, proposal]));
  const seen = new Set<string>();
  while (true) {
    const assignment = { ...context.assignment, responseRepair: repair };
    const reply = pending
      ? pending.reply
      : await task.activate(agent, selection, { ...context, assignment }, signal);
    if (!pending) task.note({ reflectionResponse: { activation: origin.activation, reply } });
    pending = undefined;
    const validate = proposalValidator(task, input, context.assignment.optimizationComparison);
    const result = await validateReply(reply, context.assignment, accepted, validate);
    if ('summary' in result) return recordReflection(task, origin, result, context.assignment);
    const { rejected } = result;
    repair = { activation: origin.activation, accepted: [...accepted.values()], rejected };
    task.note({ reflectionRepair: repair });
    const identity = JSON.stringify(rejected);
    if (seen.has(identity)) throw Error(rejected.map((item) => item.diagnostic).join('\n'));
    seen.add(identity);
  }
}
