export { hostedPrivateCheck } from './private-check.js';
export { hostedToolsPlugin } from './project-tools.js';
import type { RuntimeImage } from '../../../packages/foundation/src/runtime-image.js';
import type { Context } from 'cordis';
import {
  githubGitEnvironment,
  collaborationServicesPlugin,
  projectCollaborationServices,
  type CollaborationServices,
  type WorkCheckpointPublisher,
  gitRepositoryPlugin,
  type GitHubCredential,
} from '../../../packages/collaboration/src/index.js';
export { runHostedRequest } from './request-worker.js';
export { serveHostedRequests } from './request-loop.js';
import {
  coordinationPlugin,
  hostedProjectCoordination,
  type HostedProject,
} from '../../../packages/coordination/src/index.js';
import { direct, track } from '../../../packages/direction/src/index.js';
import {
  hostContribution,
  integrate,
  resume,
  type HostedStagingPublisher,
  type HostedGitDelivery,
  gitDeliveryWithMerge,
} from '../../../packages/delivery/src/index.js';
import {
  applicationStorage,
  approveStewardBatch,
  verificationPrerequisite,
  hostTask,
  executionPluginFor,
  reflect,
  steward,
} from '../../../packages/execution/src/index.js';
import { plannerPlugin } from '../../../packages/planner/src/index.js';
import { verify } from '../../../packages/verification/src/index.js';
import { workflowPlugin, type WorkflowServices } from '../../../packages/workflow/src/index.js';
import { hostProductionPlugin, type HostProductionBinding } from './production.js';

export type { HostProductionBinding } from './production.js';

type StagingMerge = Parameters<typeof gitDeliveryWithMerge>[0];

/** Compose the native Host using the selected application storage. */
export function hostPlugin(storage = applicationStorage(), production?: HostProductionBinding) {
  return async (context: Context) => {
    await context.use(mountHost(storage, coordinationPlugin(storage)));
    if (production) await context.use(hostProductionPlugin(production));
  };
}

type HostedAssignment = HostedProject & {
  runtime?: RuntimeImage;
  harness?: 'app-server';
  github?: GitHubCredential;
  stagingPublisher?: HostedStagingPublisher;
  stagingMerge?: StagingMerge;
  collaboration?: CollaborationServices;
  workCheckpoint?: WorkCheckpointPublisher;
  assignedReceipt?: string;
  testStackSocket?: string;
  postgresql?: import('../../../packages/execution/src/index.js').PostgreSQLBinding;
};
/** Use a PostgreSQL writer with the same Execution and Workflow plugins. */
export function hostedHostPlugin(storage: string, assignment: HostedAssignment) {
  const binding = assignment.postgresql;
  if (
    binding &&
    (binding.admission?.project !== assignment.project ||
      binding.admission.receipt !== (assignment.request ?? assignment.assignedReceipt))
  )
    throw new Error('Foreign PostgreSQL receipt');
  return mountHost(
    storage,
    (context) => context.provide('coordination', hostedProjectCoordination(assignment)),
    assignment.runtime,
    assignment.github,
    assignment.stagingPublisher && {
      remote: assignment.project,
      dispatch: assignment.stagingPublisher,
      merge: assignment.stagingMerge,
    },
    assignment.harness,
    assignment.collaboration,
    assignment.workCheckpoint,
    assignment,
  );
}

function mountHost(
  storage: string,
  coordination: (context: Context) => unknown,
  runtime?: RuntimeImage,
  github?: GitHubCredential,
  publisher?: { remote: string; dispatch: HostedStagingPublisher; merge?: StagingMerge },
  harness?: 'app-server',
  collaboration = projectCollaborationServices(github),
  workCheckpoint?: WorkCheckpointPublisher,
  checks?: Pick<HostedAssignment, 'testStackSocket' | 'postgresql'>,
) {
  return async (context: Context) => {
    await context.use(coordination);
    await context.use(collaborationServicesPlugin(collaboration));
    const execution = executionPluginFor(
      storage,
      runtime,
      github,
      harness,
      workCheckpoint,
      true,
      checks?.testStackSocket,
      checks?.postgresql,
    );
    await context.use(execution);
    await context.use(plannerPlugin);
    if (publisher) await installGitDelivery(context, publisher.remote, github, publisher.merge);
    await context.use(nativeWorkflow(publisher?.dispatch));
  };
}

async function installGitDelivery(
  context: Context,
  remote: string,
  github?: GitHubCredential,
  merge?: StagingMerge,
) {
  await context.use(
    gitRepositoryPlugin({
      remote,
      staging: 'staging',
      protectedBranch: 'main',
      kind: 'push',
      directBranches: true,
      environment: github ? async () => githubGitEnvironment(await github(remote)) : undefined,
    }),
  );
  await context.use(gitDeliveryWithMerge(merge));
}

function nativeWorkflow(stagingPublisher?: HostedStagingPublisher) {
  return {
    inject: [
      'agent',
      'architecture',
      'execution',
      'planner',
      'workTracker',
      'reviewProvider',
      'checksProvider',
      ...(stagingPublisher ? ['gitDelivery'] : []),
    ],
    /** Bind the workflow after Cordis has activated its native dependencies. */
    async apply(context: Context) {
      await context.use(workflowPlugin(services(context, stagingPublisher)));
    },
  };
}

/** Map the workflow ports directly to their native owning services. */
function services(context: Context, publisher?: HostedStagingPublisher): WorkflowServices {
  const { architecture, agent } = context;
  return {
    execution: context.execution,
    reflect: (session, outcome, signal, milestone) =>
      reflect(hostTask(session), agent, outcome, signal, milestone),
    architecture: {
      propose: (session, feedback, signal, documentation) =>
        architecture.propose(agent, hostTask(session), feedback, signal, documentation),
    },
    planner: context.planner,
    direction: {
      track: (session, signal) => track(session, signal, context.workTracker),
      plan: (session, signal, standing) => direct(context.agent, session, signal, { standing }),
      revise: (session, plan, feedback, signal, standing) =>
        direct(context.agent, session, signal, { plan, feedback, standing }),
    },
    agent: agentServices(context),
    verification: {
      assess: (session, plan, candidate, signal) =>
        verify(context.agent, session, plan, candidate, signal),
    },
    delivery: deliveryService(context, publisher),
  };
}

/** Keep guarded review separate from ordinary actor execution. */
function agentServices(context: Context): WorkflowServices['agent'] {
  const { agent } = context;
  return {
    verificationPrerequisite: (session, consumer, pending) =>
      hostTask(session).guide
        ? undefined
        : verificationPrerequisite(session.capture, consumer, pending),
    approveProtectedChanges: (session, milestone, signal) =>
      approveStewardBatch(hostTask(session), agent, milestone, signal),
    execute: (session, milestone, activity, signal) =>
      steward(context.agent, session, milestone, activity, signal),
  };
}

/** Bind the optional publisher to the canonical Delivery calls. */
function deliveryService(
  context: Context,
  dispatch?: HostedStagingPublisher,
): WorkflowServices['delivery'] {
  const publisher: HostedGitDelivery | undefined = dispatch && {
    git: context.gitDelivery,
    dispatch,
    review: context.reviewProvider,
    checks: context.checksProvider,
  };
  return {
    contribution: hostContribution,
    integrate: (session, candidate, verdict, signal) =>
      integrate(session, candidate, verdict, signal, publisher),
    resume: (session, signal, progress) => resume(session, signal, progress, publisher),
  };
}
