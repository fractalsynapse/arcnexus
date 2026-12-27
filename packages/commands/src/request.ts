import type { Context } from 'cordis';
import { z } from 'zod';
import type { TaskObserver } from '../../workflow/src/index.js';
import { recordID } from '../../planner/src/guide-data.js';
import { guideDraft, type GuideDraft } from '../../planner/src/guide-draft.js';
import { architectureFileDraft } from '../../architecture/src/file-draft.js';
import { documentationSettings } from '../../architecture/src/documentation-settings.js';
import type { StagingRecovery } from '../../coordination/src/index.js';
import type { ArchitectureContinuation } from '../../coordination/src/architecture-continuation.js';

const text = z
  .string()
  .refine((value) => Boolean(value.trim()), { message: 'Supply nonblank command input' });

const contributor = z.strictObject({
  pr: z.string().regex(/^[1-9][0-9]*$/),
  head: z.string().regex(/^[a-f0-9]{40}$/),
});

const plan = z
  .strictObject({
    command: z.literal('task_plan'),
    objective: text.optional(),
    mode: z.literal('recommend-objectives').optional(),
    focus: text.optional(),
    draft: guideDraft.optional(),
  })
  .refine(
    ({ objective, draft, mode, focus }) =>
      mode ? !objective && !draft : !focus && (!objective || !draft),
    'Submit a recommendation focus, objective, or exact guide edit',
  );

const run = z
  .strictObject({
    command: z.literal('task_run'),
    goal: text.optional(),
    standingGoal: z.string().regex(recordID).optional(),
    contributor: contributor.optional(),
  })
  .refine(
    ({ contributor, goal, standingGoal }) =>
      contributor
        ? !standingGoal && goal === 'Review contributor pull request #' + contributor.pr
        : !standingGoal || goal !== undefined,
    'Supply a standing goal body or use the contributor pull request as the task identity',
  );

const architect = z
  .strictObject({
    command: z.literal('architecture_update'),
    activity: z
      .string()
      .regex(/^[a-z][a-z0-9-]*$/)
      .optional(),
    feedback: text.optional(),
    documentation: documentationSettings.optional(),
    draft: architectureFileDraft.optional(),
  })
  .refine(
    ({ activity, feedback, documentation, draft }) =>
      !((activity || feedback) && (documentation || draft)) && !(documentation && draft),
    'Submit feedback or one exact architecture draft',
  );

const refinement = z.strictObject({
  command: z.literal('refine'),
  rounds: z.string().regex(/^[0-9]*[1-9][0-9]*$/),
});

export const workflowRequest = z.discriminatedUnion('command', [plan, run, architect, refinement]);

/** Keep earlier journal formats readable without extending command admission. */
export const recordedRequest = z.discriminatedUnion('command', [
  plan,
  run.safeExtend({ strategy: z.literal(true).optional() }),
  architect.safeExtend({
    evidence: z
      .strictObject({ receipt: z.uuid(), execution: z.string().regex(/^[a-f0-9]{64}$/) })
      .optional(),
  }),
  refinement,
]);

export type WorkflowRequest = z.input<typeof workflowRequest>;
type PlanRequest = Extract<WorkflowRequest, { command: 'task_plan' }>;
type RetainedWorkflow = {
  invocation: string;
  parallel?: boolean;
  contributorPrincipal?: string;
  documentationDirectories?: string[];
  continuation?: ArchitectureContinuation;
  stagingRecovery?: StagingRecovery;
};

/** Dispatch the same structured request for local CLI and trusted Host consumers. */
export async function dispatchWorkflow(
  commands: Context['commands'],
  directory: string,
  input: WorkflowRequest,
  observer: TaskObserver,
  signal: AbortSignal,
  retained?: RetainedWorkflow,
) {
  const selection = workflowRequest.parse(input);
  switch (selection.command) {
    case 'task_plan':
      return dispatchPlan(commands, directory, selection, observer, signal, retained);
    case 'task_run':
      return dispatchTask(commands, directory, selection, observer, signal, retained);
    case 'architecture_update':
      return commands.updateArchitecture(
        directory,
        selection.draft ?? selection.documentation ?? selection.feedback,
        observer,
        signal,
        retained?.continuation,
        selection.activity,
      );
    case 'refine':
      return commands.refine(directory, selection.rounds, observer, signal);
  }
}

function dispatchTask(
  commands: Context['commands'],
  directory: string,
  { goal, standingGoal, contributor }: Extract<WorkflowRequest, { command: 'task_run' }>,
  observer: TaskObserver,
  signal: AbortSignal,
  retained?: RetainedWorkflow,
) {
  if (goal === undefined) return commands.runRound(directory, observer, signal);
  const scope = retained?.parallel ? 'hosted:' + retained.invocation : undefined;
  const principal = retained?.contributorPrincipal;
  if (contributor && (!scope || !principal))
    return {
      kind: 'invalid' as const,
      reason: 'Contributor admission requires a protected Host receipt',
      evidence: [],
    };
  return commands.runTask(
    {
      directory,
      goal,
      scope,
      ...(retained?.stagingRecovery && { stagingRecovery: retained.stagingRecovery }),
      ...(standingGoal && { standing: true, goalRecord: standingGoal }),
      ...(contributor && principal && { contributor: { ...contributor, principal } }),
    },
    observer,
    signal,
  );
}

function dispatchPlan(
  commands: Context['commands'],
  directory: string,
  request: PlanRequest,
  observer: TaskObserver,
  signal: AbortSignal,
  retained?: RetainedWorkflow,
) {
  if (request.draft)
    return dispatchGuideDraft(commands, directory, request.draft, observer, signal);
  if (!request.mode) return commands.planTask(directory, request.objective, observer, signal);
  return commands.runTask(
    {
      directory,
      goal: request.focus ?? 'Find objectives in project documentation',
      scope: ['plan:recommendation', retained?.invocation].filter(Boolean).join(':'),
      planning: 'recommendation',
      focusedRecommendation: request.focus !== undefined,
      documentationDirectories: retained?.documentationDirectories,
    },
    observer,
    signal,
  );
}

async function dispatchGuideDraft(
  commands: Context['commands'],
  directory: string,
  draft: GuideDraft,
  observer: TaskObserver,
  signal: AbortSignal,
) {
  const bytes = new TextEncoder().encode(JSON.stringify(draft));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const identity = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const kind = draft.kind === 'objectives' ? 'objective' : 'goal';
  return commands.runTask(
    {
      directory,
      goal: `Edit ${kind} ${draft.id}`,
      scope: `plan:${kind}-edit:${identity}`,
      planning: 'objective',
      guideDraft: draft,
    },
    observer,
    signal,
  );
}
