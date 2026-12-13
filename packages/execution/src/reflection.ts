import { z } from 'zod';
import type { Agent } from '../../agent/src/index.js';
import { improvementProposal } from '../../architecture/src/improvement.js';
import type { Plan } from '../../direction/src/index.js';
import { textDigest } from '../../foundation/src/index.js';
import type { HostTask } from './index.js';
import { reflectionAssessment, type Contribution } from './reflection-assessment.js';

const reflection = z.strictObject({
  summary: z.string().trim().min(1),
  proposals: z.array(improvementProposal),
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
  const { origin, activity } = input;
  const selection = { component: origin.component, activity };
  task.note({ reflectionPending: input });
  if (signal.aborted) return;
  try {
    const context = await reflectionContext(task, input);
    const reply = await task.activate(agent, selection, context, signal);
    const result = reflection.parse(reply);
    recordReflection(task, origin, result);
  } catch (error) {
    if (task.signal?.aborted) throw error;
    task.note({
      reflectionFailure: { origin, reason: error instanceof Error ? error.message : String(error) },
    });
  }
}

async function reflectionContext(
  task: HostTask,
  { contribution, origin, outcome, activity: reflector }: Input,
) {
  const { component, activity, milestone } = origin;
  const optimizationComparison = await reflectionAssessment(task, origin, reflector);
  return {
    goal: task.goal,
    readOnly: true,
    milestone: { component, activity, id: milestone },
    acceptance: originalCriteria(task, origin),
    outputSchema: z.toJSONSchema(reflection),
    assignment: {
      contribution,
      origin,
      outcome,
      execution: task.taskID,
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
  const verifier = task.capture.project.verifier;
  if (origin.component === verifier?.component && origin.activity === verifier.activity)
    return plan?.milestones.flatMap(({ criteria }) => criteria) ?? [];
  return plan?.milestones.find(({ id }) => id === origin.milestone)?.criteria ?? [];
}

function recordReflection(
  task: HostTask,
  origin: Contribution,
  result: z.output<typeof reflection>,
) {
  const events = new Set(task.journal.timeline().map(({ sequence }) => sequence));
  if (result.proposals.some(({ observations }) => observations.some((id) => !events.has(id))))
    throw new Error('Reflection must cite recorded event sequences from this execution');
  for (const component of result.proposals.flatMap(({ components }) => components))
    if (!Object.hasOwn(task.capture.components, component))
      throw new Error('Unknown affected component in Reflection: ' + component);
  task.note({
    reflectionCompleted: origin.activation,
    reflection: { summary: result.summary, origin },
    stewardProposals: result.proposals.map((proposal) => ({
      ...proposal,
      id: textDigest(JSON.stringify([task.taskID, origin.activation, proposal])),
      component: origin.component,
      activity: origin.activity,
      milestone: origin.milestone,
    })),
  });
}
