import type { TimelineChanges } from '../../../packages/coordination/src/index.js';
import type { Context } from 'cordis';
import { ZodError } from 'zod';
import { InvalidDocumentationDirectories } from '../../../packages/architecture/src/index.js';
import { InvalidObjectiveEdits } from '../../../packages/planner/src/objective-review.js';
import { ArchitectureResumeUnavailable } from '../../../packages/commands/src/index.js';
import type { Data, DataScope, ResolveDataScope } from '../../../packages/data/src/index.js';
import { matchPlatform, platformRequest } from './platform-routes.js';
import { openApi } from './openapi.js';
import { matchRoute, routeInput } from './routes.js';
import { scopedEventStream, acceptsEvents } from './scoped-event-stream.js';
import { streamTimeline } from './timeline-stream.js';
import { executionNotice } from '../../../packages/coordination/src/execution-resources.js';
import { eventTrace, eventTraceHeader } from '../../../packages/foundation/src/server-event-log.js';
import {
  projectFeedHeader,
  projectFeedPath,
} from '../../../packages/foundation/src/project-events.js';
import { commandFrame, projectFeed, receiptStream } from './project-feed.js';

export type AuthenticateRequest = ResolveDataScope<Request>;

declare module 'cordis' {
  interface Context {
    api: (request: Request) => Promise<Response>;
  }
}

function problem(status: number, message: string) {
  return Response.json({ error: message }, { status });
}

function apiError(error: unknown) {
  if (
    error instanceof InvalidDocumentationDirectories ||
    error instanceof InvalidObjectiveEdits ||
    error instanceof ArchitectureResumeUnavailable
  )
    return problem(422, error.message);
  if (error instanceof URIError || error instanceof SyntaxError || error instanceof ZodError)
    return problem(400, 'Invalid resource request');
  if (error instanceof Error && error.message === 'Data operation not authorized')
    return problem(403, 'Operation unavailable');
  return problem(409, 'Requested project data is unavailable');
}

type LiveResources = { timeline?: TimelineChanges; commands?: TimelineChanges };

function handler(data: Data, authenticate: AuthenticateRequest, live: LiveResources) {
  return async (request: Request) => {
    const url = new URL(request.url);
    const projectRoute = /^\/projects\/([^/]+)(\/.*)$/.exec(url.pathname);
    const platform = matchPlatform(request.method, url.pathname);
    if (!platform && !projectRoute) return problem(404, 'Resource unavailable');
    try {
      const project = platform ? 'platform' : decodeURIComponent(projectRoute![1]!);
      const scope = await authenticate(request, project);
      if (!scope || scope.project !== project) return problem(401, 'Project access unavailable');
      if (platform) {
        const response = await platformRequest(data, scope, request, platform);
        if (url.pathname === '/projects' && live.commands && live.timeline)
          response.headers.set(projectFeedHeader, 'true');
        return response;
      }
      return await projectResource(data, request, scope, projectRoute![2]!, url, live);
    } catch (error) {
      const response = apiError(error);
      if (acceptsEvents(request))
        eventTrace('api', url.pathname, request.headers.get(eventTraceHeader)).record(
          'request-failed',
          error,
          response.status,
        );
      return response;
    }
  };
}

async function projectResource(
  data: Data,
  request: Request,
  scope: DataScope,
  path: string,
  url: URL,
  live: LiveResources,
) {
  if (path === '/openapi.json' && request.method === 'GET')
    return Response.json(await openApi(data, scope));
  if (path === projectFeedPath && request.method === 'GET' && acceptsEvents(request)) {
    if (!live.commands || !live.timeline) return problem(406, 'Live resource unavailable');
    return projectFeed(data, scope, request, live.commands, live.timeline);
  }
  const match = matchRoute(path, request.method);
  if (!match)
    return matchRoute(path)
      ? problem(405, 'Method unavailable')
      : problem(404, 'Resource unavailable');
  const input = routeInput(match, url);
  if (match.route.stream && acceptsEvents(request))
    return projectStream(data, scope, request, match.route, input, live);
  return invokeResource(data, scope, request, match.route, input);
}

async function projectStream(
  data: Data,
  scope: DataScope,
  request: Request,
  { stream, resource, phase }: NonNullable<ReturnType<typeof matchRoute>>['route'],
  input: Record<string, unknown>,
  live: LiveResources,
) {
  const changes = stream === 'commands' || stream === 'receipt' ? live.commands : live.timeline;
  if (!changes) return problem(406, 'Live resource unavailable');
  if (stream === 'receipt') return receiptStream(data, scope, input, request, changes);
  if (stream === 'timeline')
    return streamTimeline(data, scope, input, request, (selected, signal) =>
      changes(selected, signal, { execution: String(input.execution) }),
    );
  if (stream === 'execution-changes' && phase) {
    if (!(await data.allows(scope, resource, 'list'))) return problem(403, 'Operation unavailable');
    return scopedEventStream(
      request,
      scope,
      changes,
      async () => 'event: ' + executionNotice(phase) + '\ndata: null\n\n',
    );
  }
  return scopedEventStream(request, scope, changes, () => commandFrame(data, scope));
}

async function invokeResource(
  data: Data,
  scope: DataScope,
  request: Request,
  route: NonNullable<ReturnType<typeof matchRoute>>['route'],
  input: Record<string, unknown>,
) {
  const { resource, operation } = route;
  const content = route.method ? await request.text() : '';
  const body: unknown = content ? JSON.parse(content) : {};
  const value =
    typeof body === 'object' && body !== null && !Array.isArray(body)
      ? { ...body, ...input }
      : body;
  const result = await data.invoke(scope, resource, operation, value);
  return Response.json(result, { status: route.method === 'POST' ? 202 : 200 });
}

export function apiPlugin(
  authenticate: AuthenticateRequest,
  timeline?: TimelineChanges,
  commands?: TimelineChanges,
) {
  return {
    inject: ['data'],
    /** Provide the API transport to a trusted composition. */
    apply(context: Context) {
      context.provide('api', handler(context.data, authenticate, { timeline, commands }));
    },
  };
}

export { serveApi } from './serve.js';
export { capacityApiPlugin } from './capacity.js';
