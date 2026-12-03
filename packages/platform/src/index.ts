import { agentPlugin } from '../../agent/src/index.js';
import type { ExecutionPhase } from '../../coordination/src/execution-resources.js';
import { architectureFileDataPlugin } from '../../architecture/src/file-data.js';
import { architecturePlugin } from '../../architecture/src/index.js';
import {
  commandInspectionPlugin,
  commandsPlugin,
  hostedCommandsDataPlugin,
} from '../../commands/src/index.js';
import { teamPlugin } from '../../team/src/index.js';
import { workflowPlugin } from '../../workflow/src/index.js';
import { timingSafeEqual } from 'node:crypto';
import { Context } from 'cordis';
import type { Client } from 'pg';
import { admittedProvider } from '../../capacity/src/index.js';
import { catalogDataPlugin, catalogPlugin } from '../../catalog/src/index.js';
import {
  WorkflowRequests,
  hasExecutionRevision,
  importedCoordinationDataPlugin,
  executionDataPlugin,
  operationEvidenceDataPlugin,
  postgresTimelineChanges,
  type TimelineChanges,
} from '../../coordination/src/index.js';
import { dataPlugin, type DataAccess, type DataScope } from '../../data/src/index.js';
import { textDigest } from '../../foundation/src/index.js';
import { plannerDataPlugin } from '../../planner/src/index.js';
import { uiPreferencesResource } from '../../ui/src/preferences/schema.js';
import { hostAssignments } from './host-assignments.js';
import { projectSettingsPlugin } from './project-settings.js';
import { bindings } from './bindings.js';
import { connectDatabase, readSecret, type LiveDatabases } from './database.js';

import { AdmissionBinding, type ResolveAssignment } from './admission.js';
export type {
  CapacitySelection,
  CapacityFacts,
  AssignmentAdmission,
  ResolveAssignment,
} from './admission.js';

export { connectDatabase, readSecret } from './database.js';

interface PlatformOptions {
  database: Client;
  live?: LiveDatabases;
  file: string;
  token: string;
  assignment?: ResolveAssignment;
}

function authenticateToken(token: string) {
  if (!token) throw new Error('An operator credential is required');
  const digest = Buffer.from(textDigest(token));
  return (request: Request) => {
    const credential = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
    return credential !== undefined && timingSafeEqual(digest, Buffer.from(textDigest(credential)));
  };
}

function platformPlugin(options: PlatformOptions, configuration: ReturnType<typeof bindings>) {
  return async (context: Context) => {
    await context.use(
      catalogPlugin(
        options.live?.control ?? options.database,
        ({ remote, credential }, _operator, currentRevision) =>
          configuration.verify(remote, credential, currentRevision),
      ),
    );
    await context.use(scopedResources(options, configuration));
  };
}

function scopedResources(options: PlatformOptions, configuration: Configuration) {
  return {
    inject: ['catalog'],
    /** Register resource owners against the trusted catalog service. */
    async apply(context: Context) {
      const catalog = context.catalog;
      const project = (scope: DataScope) => catalog.resolve(scope.principal, scope.project);
      await context.use(
        dataPlugin((access) =>
          authorized(access, configuration, project, options.live?.control ?? options.database),
        ),
      );
      await context.use(catalogDataPlugin);
      await context.use(readOnlyCommands);
      await projectResources(context, options, configuration, project);
    },
  };
}

async function readOnlyCommands(context: Context) {
  for (const plugin of [
    teamPlugin,
    architecturePlugin,
    agentPlugin,
    workflowPlugin(),
    commandsPlugin,
  ]) {
    await context.use(plugin);
  }
}

type Configuration = ReturnType<typeof bindings>;
type Project = (scope: DataScope) => ReturnType<Context['catalog']['resolve']>;

async function authorized(
  { scope, resource, operation }: DataAccess,
  configuration: Configuration,
  project: Project,
  database: Client,
) {
  if (scope.principal !== configuration.operator) return false;
  const platformResource = resource === 'projects' || resource === uiPreferencesResource;
  if (scope.project === 'platform' || platformResource)
    return scope.project === 'platform' && platformResource;
  if (resource !== 'workflow-requests' && resource !== 'operation-evidence') return true;
  const resolved = await project(scope);
  if (!resolved) return false;
  if (resource === 'workflow-requests') {
    if (!configuration.hosted(resolved.remote)) return false;
    if (operation !== 'create') return true;
    const provider = configuration.provider(resolved.remote);
    return provider ? admittedProvider(database, scope.principal, provider) : false;
  }
  return Boolean(configuration.evidence(resolved.remote));
}

async function projectResources(
  context: Context,
  { database, live }: PlatformOptions,
  configuration: Configuration,
  project: Project,
) {
  const journal = async (scope: DataScope) => (await project(scope))?.remote;
  await mountProjectReads(context, database, configuration, project);
  await context.use(importedCoordinationDataPlugin(live?.replay ?? database, journal));
  await context.use(
    executionDataPlugin(database, journal, executionFileReaders(configuration, journal)),
  );
  await context.use(operationEvidenceDataPlugin(database, evidenceBinding(configuration, journal)));
  await context.use(
    hostedCommandsDataPlugin(new WorkflowRequests(live?.control ?? database), async (scope) => {
      const target = await project(scope);
      if (!target || !configuration.hosted(target.remote)) return undefined;
      return {
        ...target,
        contributorMaintainer: configuration.contributorMaintainer(target.remote),
        stagingHead: (baseline) => configuration.stagingHead(target.remote, baseline),
        documentationDirectories: () =>
          context.catalog.documentationDirectories(scope.principal, target.id),
      };
    }),
  );
}

function evidenceBinding(
  configuration: Configuration,
  journal: (scope: DataScope) => Promise<string | undefined>,
) {
  return async (scope: DataScope) => {
    const remote = await journal(scope);
    const roots = remote && configuration.evidence(remote);
    return roots && remote ? { remote, roots } : undefined;
  };
}

function executionFileReaders(
  configuration: Configuration,
  journal: (scope: DataScope) => Promise<string | undefined>,
) {
  const evidence = evidenceBinding(configuration, journal);
  return {
    async source(scope: DataScope, revision: string) {
      const remote = await journal(scope);
      if (remote) return (await configuration.capture(remote, revision))?.source;
    },
    async evidence(scope: DataScope) {
      return (await evidence(scope))?.roots;
    },
  };
}

async function mountProjectReads(
  context: Context,
  database: Client,
  configuration: Configuration,
  project: Project,
) {
  await context.use(
    projectSettingsPlugin(async (scope) => {
      const resolved = await project(scope);
      return resolved ? configuration.capture(resolved.remote, resolved.revision) : undefined;
    }),
  );
  const capture = (phase: ExecutionPhase) => async (scope: DataScope, expected?: string) => {
    const resolved = await project(scope);
    if (!resolved || !(await allowsRevision(database, resolved, phase, expected))) return;
    return configuration.capture(resolved.remote, expected ?? resolved.revision);
  };
  await context.use(plannerDataPlugin(capture('plan')));
  await context.use(architectureFileDataPlugin(capture('architect')));
  await context.use(
    commandInspectionPlugin(async (scope) => {
      const resolved = await project(scope);
      if (!resolved) return;
      const capture = await configuration.capture(resolved.remote, resolved.revision);
      return capture
        ? { directory: capture.source.root, revision: capture.source.revision }
        : undefined;
    }),
  );
}

async function allowsRevision(
  database: Client,
  project: { remote: string; revision: string },
  phase: ExecutionPhase,
  expected?: string,
) {
  if (!expected || project.revision === expected) return true;
  return (
    /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(expected) &&
    (await hasExecutionRevision(database, project.remote, phase, expected))
  );
}

/** Compose the shared operator and project scope for isolated gateway deployments. */
export async function openPlatform(options: PlatformOptions) {
  const configuration = bindings(options.file);
  const accepts = authenticateToken(options.token);
  const context = new Context();
  await context.use(platformPlugin(options, configuration));
  const notifications = options.live?.notifications ?? options.database;
  const requests = new WorkflowRequests(options.live?.control ?? options.database, notifications);
  const admission = new AdmissionBinding(
    context.catalog,
    requests,
    options.live?.control ?? options.database,
    configuration,
    accepts,
    options.assignment,
  );
  return {
    context,
    resolveCapacity: admission.resolveCapacity.bind(admission),
    resolveAdmission: admission.resolve.bind(admission),
    validateAdmission: admission.validate.bind(admission),
    hostAssignments: hostAssignments(context.catalog, requests, configuration),
    ...platformSubscriptions(context, requests, notifications),
    authenticate: platformAuthentication(context, configuration.operator, accepts),
  };
}

/** Bind receipt and journal subscriptions to the same verified Catalog project. */
function platformSubscriptions(context: Context, requests: WorkflowRequests, database: Client) {
  const journalProject = async (scope: DataScope) =>
    (await context.catalog.resolve(scope.principal, scope.project))?.remote;
  const followCommands: TimelineChanges = async (scope, signal, selection) => {
    const remote = await journalProject(scope);
    if (!remote) throw new Error('Project unavailable');
    return requests.watchReceipts(remote, signal, selection?.receipt);
  };
  return { followCommands, followTimeline: postgresTimelineChanges(database, journalProject) };
}

function platformAuthentication(
  context: Context,
  principal: string,
  accepts: (request: Request) => boolean,
) {
  return async (request: Request, project: string) => {
    if (!accepts(request)) return undefined;
    if (
      project === 'platform' ||
      (isProjectID(project) && (await context.catalog.resolve(principal, project)))
    )
      return { principal, project };
  };
}

function isProjectID(project: string) {
  return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(project);
}

/** Read the explicitly enabled review deployment's trust configuration. */
export async function reviewPlatform({ live = false } = {}) {
  const file = process.env.ARC_PLATFORM_BINDINGS;
  const secret = process.env.ARC_OPERATOR_TOKEN_FILE;
  if (process.env.ARC_ISOLATED_REVIEW !== '1' || !file || !secret)
    throw new Error('An isolated review and trusted bindings are required');
  const token = readSecret(secret);
  const opened: Client[] = [];
  const connect = async (name?: string) => {
    const database = await connectDatabase(name);
    opened.push(database);
    return database;
  };
  try {
    const database = await connect(live ? 'arc-api-panels' : undefined);
    const streams = live ? await connectLive(connect) : undefined;
    const platform = await openPlatform({ database, file, token, live: streams });
    return {
      ...platform,
      database,
      control: streams ? streams.control : database,
      connections: opened,
    };
  } catch (error) {
    await Promise.allSettled(opened.map((database) => database.end()));
    throw error;
  }
}

async function connectLive(connect: typeof connectDatabase): Promise<LiveDatabases> {
  return {
    control: await connect('arc-api-control'),
    replay: await connect('arc-api-replay'),
    notifications: await connect('arc-api-notifications'),
  };
}

export { bindings } from './bindings.js';
