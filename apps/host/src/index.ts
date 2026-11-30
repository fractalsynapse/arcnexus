import type { RuntimeImage } from '../../../packages/foundation/src/runtime-image.js';
import type { Context } from 'cordis';
import type { GitHubCredential } from '../../../packages/collaboration/src/index.js';
export { runHostedRequest } from './request-worker.js';
export { serveHostedRequests } from './request-loop.js';
import {
  coordinationPlugin,
  hostedProjectCoordination,
  type HostedProject,
} from '../../../packages/coordination/src/index.js';
import { direct, track } from '../../../packages/direction/src/index.js';
import {
  integrate,
  resume,
  type HostedStagingPublisher,
} from '../../../packages/delivery/src/index.js';
import {
  applicationStorage,
  approveStewardBatch,
  hostTask,
  executionPluginFor,
  steward,
} from '../../../packages/execution/src/index.js';
import { plannerPlugin } from '../../../packages/planner/src/index.js';
import { verify } from '../../../packages/verification/src/index.js';
import { workflowPlugin, type WorkflowServices } from '../../../packages/workflow/src/index.js';

/** Compose the native Host using the selected application storage. */
export function hostPlugin(storage = applicationStorage()) {
  return mountHost(storage, coordinationPlugin(storage));
}

/** Use a PostgreSQL writer with the same Execution and Workflow plugins. */
export function hostedHostPlugin(
  storage: string,
  assignment: HostedProject & {
    runtime?: RuntimeImage;
    harness?: 'app-server';
    github?: GitHubCredential;
    stagingPublisher?: HostedStagingPublisher;
  },
) {
  return mountHost(
    storage,
    (context) => context.provide('coordination', hostedProjectCoordination(assignment)),
    assignment.runtime,
    assignment.github,
    assignment.stagingPublisher,
    assignment.harness,
  );
}

function mountHost(
  storage: string,
  coordination: (context: Context) => unknown,
  runtime?: RuntimeImage,
  github?: GitHubCredential,
  stagingPublisher?: HostedStagingPublisher,
  harness?: 'app-server',
) {
  return async (context: Context) => {
    await context.use(coordination);
    await context.use(executionPluginFor(storage, runtime, github, harness));
    await context.use(plannerPlugin);
    await context.use(nativeWorkflow(stagingPublisher));
  };
}

function nativeWorkflow(stagingPublisher?: HostedStagingPublisher) {
  return {
    inject: ['agent', 'architecture', 'execution', 'planner'],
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
    architecture: {
      propose: (session, feedback, signal, documentation) =>
        architecture.propose(agent, hostTask(session), feedback, signal, documentation),
    },
    planner: context.planner,
    direction: {
      track,
      plan: (session, signal, standing) => direct(context.agent, session, signal, { standing }),
      revise: (session, plan, feedback, signal, standing) =>
        direct(context.agent, session, signal, { plan, feedback, standing }),
    },
    agent: {
      approveProtectedChanges: (session, milestone, signal) =>
        approveStewardBatch(hostTask(session), agent, milestone, signal),
      execute: (session, milestone, activity, signal) =>
        steward(context.agent, session, milestone, activity, signal),
    },
    verification: {
      assess: (session, plan, candidate, signal) =>
        verify(context.agent, session, plan, candidate, signal),
    },
    delivery: deliveryService(publisher),
  };
}

/** Bind the optional publisher to the canonical Delivery calls. */
function deliveryService(publisher?: HostedStagingPublisher): WorkflowServices['delivery'] {
  return {
    integrate: (session, candidate, verdict, signal) =>
      integrate(session, candidate, verdict, signal, publisher),
    resume: (session, signal, progress) => resume(session, signal, progress, publisher),
  };
}
