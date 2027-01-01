import type { Context } from 'cordis';
import { readObjectiveDecision } from '../../planner/src/objective-review.js';
import { readArchitectureDecision } from '../../architecture/src/review.js';
import { z } from 'zod';
import { dataOperation, type Data, type DataScope } from '../../data/src/index.js';
import type { RecoveryDeployment, WorkflowRequests } from '../../coordination/src/index.js';
import { HostedRetry } from './hosted-retry.js';
import { assertExperimentDScope } from '../../execution/src/experiment-d.js';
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
      stagingRecovery?: RecoveryDeployment;
      experimentDApproval?: { paths: string[] };
      scriptAuthorship?: { owner: string; paths: string[] };
    }
  | undefined
>;

async function caller(scope: DataScope, resolve: Resolve) {
  const project = await resolve(scope);
  if (!project) throw new Error('This project has no verified hosted assignment');
  return { ...project, principal: scope.principal };
}

function operations(data: Data, requests: WorkflowRequests, resolve: Resolve) {
  const retry = new HostedRetry(
    requests,
    (scope) => caller(scope, resolve),
    (scope) => data.allows(scope, resource, 'create'),
  );
  return {
    current: currentOperation(data, requests, resolve),
    create: submitOperation(requests, resolve),
    ...receiptReads(requests, resolve, retry),
    cancel: dataOperation(
      workflowSelection.extend({ reason: z.string().trim().min(1).optional() }),
      workflowReceipt,
      async (scope, { id, reason }) =>
        workflowReceipt.parse(await requests.cancel(await caller(scope, resolve), id, reason)),
    ),
    answer: answerOperation(requests, resolve),
    ...retry.operations(),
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

function receiptReads(requests: WorkflowRequests, resolve: Resolve, retry: HostedRetry) {
  return {
    list: dataOperation(z.strictObject({}), workflowReceipts, async (scope) =>
      workflowReceipts.parse({ entries: await requests.list(await caller(scope, resolve)) }),
    ),
    'run-lanes': dataOperation(z.strictObject({}), workflowRunLanes, async (scope) => ({
      entries: await requests.runLanes(await caller(scope, resolve)),
    })),
    read: dataOperation(workflowSelection, workflowReceipt, async (scope, { id }) => {
      const binding = await caller(scope, resolve);
      return retry.present(scope, binding, await requests.read(binding, id));
    }),
    execution: dataOperation(
      z.strictObject({ execution: z.string().min(1) }),
      workflowReceipt,
      async (scope, { execution }) => {
        const binding = await caller(scope, resolve);
        return retry.present(scope, binding, await requests.readExecution(binding, execution));
      },
    ),
  };
}

function answerOperation(requests: WorkflowRequests, resolve: Resolve) {
  return dataOperation(workflowAnswer, workflowReceipt, async (scope, input) => {
    const binding = await caller(scope, resolve);
    const receipt = await requests.read(binding, input.id);
    const review = receipt.gate?.id === input.gate ? receipt.gate.review : undefined;
    // The open gate carries the Host's exact proposal baseline and approval identity.
    if (review && 'kind' in review) readArchitectureDecision(input.answer, review);
    else if (review) readObjectiveDecision(input.answer, review);
    return workflowReceipt.parse(
      await requests.answer(binding, input.id, input.gate, input.answer),
    );
  });
}

function submitOperation(requests: WorkflowRequests, resolve: Resolve) {
  return dataOperation(workflowSubmission, workflowReceipt, async (scope, input) => {
    const binding = await caller(scope, resolve);
    const { request, id, dependsOn } = input;
    const contributor = request.command === 'task_run' && request.contributor;
    if (contributor && binding.contributorMaintainer !== binding.principal)
      throw new Error('Contributor admission requires the bound repository maintainer grant');
    if (contributor && dependsOn?.length)
      throw new Error('Contributor review uses the retained pull request identity');
    const retained = await requests.replay(binding, id, request, dependsOn);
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
      await requests.submit(binding, input.id, request, revision, directories, dependsOn),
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
  assertExperimentDSubmission(binding, request);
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

/** Refuse timed Experiment D changes outside the recorded architect pre-approval. */
export function experimentDChangedPaths(request: z.output<typeof workflowSubmission>['request']) {
  const changed = new Set<string>();
  if (request.command === 'task_run' && request.goal)
    for (const match of request.goal.matchAll(/\.arc\/architecture\/[A-Za-z0-9._/-]+/g))
      changed.add(match[0].replace(/[.,;:]+$/, ''));
  if (request.command === 'architecture_update' && request.draft && 'family' in request.draft)
    changed.add(`.arc/architecture/${request.draft.family}/${request.draft.id}.yaml`);
  return [...changed];
}

export function assertExperimentDSubmission(
  binding: {
    experimentDApproval?: { paths: string[] };
    scriptAuthorship?: { owner: string; paths: string[] };
  },
  request: z.output<typeof workflowSubmission>['request'],
) {
  const paths = experimentDChangedPaths(request);
  const scriptAuthors = Object.fromEntries(
    paths
      .filter((path) => path.startsWith('.arc/architecture/scripts/'))
      .map((path) => [
        path,
        binding.scriptAuthorship?.paths.includes(path)
          ? binding.scriptAuthorship.owner
          : 'non-architecture',
      ]),
  );
  assertExperimentDScope({
    approvedContracts: binding.experimentDApproval?.paths ?? [],
    changedPaths: paths,
    scriptAuthors,
    architectureOwner: binding.scriptAuthorship?.owner ?? 'architecture',
  });
}
