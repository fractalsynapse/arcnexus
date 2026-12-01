import type { Context } from 'cordis';
import { readObjectiveDecision } from '../../planner/src/objective-review.js';
import { parseArchitectureDecision } from '../../architecture/src/review.js';
import { z } from 'zod';
import { dataOperation, type Data, type DataScope } from '../../data/src/index.js';
import type { WorkflowRequests } from '../../coordination/src/index.js';
import { architectureResumeOperations } from './hosted-resume.js';
import {
  currentWorkflow,
  workflowAnswer,
  workflowReceipt,
  workflowReceipts,
  workflowRunLanes,
  workflowSelection,
  workflowSubmission,
} from './browser.js';

const resource = 'workflow-requests';

type Resolve = (scope: DataScope) => Promise<
  | {
      remote: string;
      revision: string;
      contributorMaintainer?: string;
      documentationDirectories?: () => Promise<string[] | undefined>;
      stagingHead?: (baseline: string) => Promise<string | undefined>;
    }
  | undefined
>;

async function caller(scope: DataScope, resolve: Resolve) {
  const project = await resolve(scope);
  if (!project) throw new Error('This project has no verified hosted assignment');
  return { ...project, principal: scope.principal };
}

function operations(data: Data, requests: WorkflowRequests, resolve: Resolve) {
  return {
    current: currentOperation(data, requests, resolve),
    create: submitOperation(requests, resolve),
    ...receiptReads(requests, resolve),
    retry: retryOperation(data, requests, resolve),
    cancel: dataOperation(workflowSelection, workflowReceipt, async (scope, { id }) =>
      workflowReceipt.parse(await requests.cancel(await caller(scope, resolve), id)),
    ),
    answer: answerOperation(requests, resolve),
    ...architectureResumeOperations(
      requests,
      (scope) => caller(scope, resolve),
      (scope) => data.allows(scope, resource, 'create'),
    ),
  };
}

function currentOperation(data: Data, requests: WorkflowRequests, resolve: Resolve) {
  return dataOperation(z.strictObject({}), currentWorkflow, async (scope) => {
    const binding = await caller(scope, resolve);
    const canSubmit = await data.allows(scope, resource, 'create');
    return currentWorkflow.parse({
      canSubmit,
      canSubmitTask: canSubmit && (await requests.acceptsIndependentTask(binding)),
      receipt: (await requests.current(binding)) ?? null,
    });
  });
}

function receiptReads(requests: WorkflowRequests, resolve: Resolve) {
  return {
    list: dataOperation(z.strictObject({}), workflowReceipts, async (scope) =>
      workflowReceipts.parse({ entries: await requests.list(await caller(scope, resolve)) }),
    ),
    'run-lanes': dataOperation(z.strictObject({}), workflowRunLanes, async (scope) => ({
      entries: await requests.runLanes(await caller(scope, resolve)),
    })),
    read: dataOperation(workflowSelection, workflowReceipt, async (scope, { id }) =>
      workflowReceipt.parse(await requests.read(await caller(scope, resolve), id)),
    ),
    execution: dataOperation(
      z.strictObject({ execution: z.string().min(1) }),
      workflowReceipt,
      async (scope, { execution }) =>
        workflowReceipt.parse(
          await requests.readExecution(await caller(scope, resolve), execution),
        ),
    ),
  };
}

function retryOperation(data: Data, requests: WorkflowRequests, resolve: Resolve) {
  return dataOperation(workflowSelection, workflowReceipt, async (scope, { id }) => {
    if (!(await data.allows(scope, resource, 'create')))
      throw new Error('Data operation not authorized');
    return workflowReceipt.parse(await requests.retryIntegration(await caller(scope, resolve), id));
  });
}

function answerOperation(requests: WorkflowRequests, resolve: Resolve) {
  return dataOperation(workflowAnswer, workflowReceipt, async (scope, input) => {
    const binding = await caller(scope, resolve);
    const receipt = await requests.read(binding, input.id);
    const review = receipt.gate?.id === input.gate ? receipt.gate.review : undefined;
    // The open gate carries the Host's exact proposal baseline and approval identity.
    if (review && 'kind' in review) parseArchitectureDecision(input.answer, review);
    else if (review) readObjectiveDecision(input.answer, review);
    return workflowReceipt.parse(
      await requests.answer(binding, input.id, input.gate, input.answer),
    );
  });
}

function submitOperation(requests: WorkflowRequests, resolve: Resolve) {
  return dataOperation(workflowSubmission, workflowReceipt, async (scope, input) => {
    const binding = await caller(scope, resolve);
    const { request, id } = input;
    const contributor = request.command === 'task_run' && request.contributor;
    if (contributor && binding.contributorMaintainer !== binding.principal)
      throw new Error('Contributor admission requires the bound repository maintainer grant');
    const retained = await requests.replay(binding, id, request);
    if (contributor && !retained) return submitContributor(requests, binding, id, request);
    if (retained) return workflowReceipt.parse(retained);
    const draft =
      request.command === 'task_plan'
        ? request.draft
        : request.command === 'architecture_update'
          ? (request.draft ?? request.documentation)
          : undefined;
    const revision = await submissionRevision(binding, request);
    if (draft && draft.revision !== revision)
      throw new Error('Refresh the project before submitting an edit from a different revision');
    const directories =
      request.command === 'task_plan' && request.mode
        ? await binding.documentationDirectories?.()
        : undefined;
    return workflowReceipt.parse(
      await requests.submit(binding, input.id, request, revision, directories),
    );
  });
}

/** Reuse the exact authorized head even when its receipt is retried with a different request ID. */
async function submitContributor(
  requests: WorkflowRequests,
  binding: NonNullable<Awaited<ReturnType<Resolve>>> & { principal: string },
  id: string,
  request: z.output<typeof workflowSubmission>['request'],
) {
  const replay = () => requests.replay(binding, undefined, request);
  const retained = await replay();
  if (retained) return workflowReceipt.parse(retained);
  if (!binding.stagingHead) throw new Error('Contributor admission requires verified staging');
  const revision = await submissionRevision(binding, request);
  try {
    return workflowReceipt.parse(await requests.submit(binding, id, request, revision));
  } catch (error) {
    const winner = await replay();
    if (!winner) throw error;
    return workflowReceipt.parse(winner);
  }
}

/** Capture the current verified staging head when starting fresh Plan, Architect, and independent task work. */
async function submissionRevision(
  binding: NonNullable<Awaited<ReturnType<Resolve>>>,
  request: z.output<typeof workflowSubmission>['request'],
) {
  const { command } = request;
  const needsHead =
    command === 'task_plan' ||
    command === 'architecture_update' ||
    (command === 'task_run' && request.goal !== undefined);
  if (!binding.stagingHead || !needsHead) return binding.revision;
  const revision = await binding.stagingHead(binding.revision);
  if (!revision) throw new Error('Unable to verify the project staging revision');
  return revision;
}

/** Publish the lifecycle shared by the operator's REST and MCP adapters. */
export function hostedCommandsDataPlugin(requests: WorkflowRequests, resolve: Resolve) {
  return {
    inject: ['data'],
    /** Route all durable commands through the same authorized project binding. */
    apply(context: Context) {
      const data = context.data;
      context.effect(() =>
        data.register({
          id: resource,
          operations: operations(data, requests, resolve),
        }),
      );
    },
  };
}
