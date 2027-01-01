import { writeFileSync } from 'node:fs';
import type { Broker } from '../../service/src/index.js';
import type { ServiceGrants } from '../../service/src/browser.js';
import { serviceScope } from './contribution-context.js';
import type { ComposeResult } from './development-compose.js';
import { ComposeServiceBroker, DevelopmentServices } from './development-services.js';
import type { HostConfig } from './host-config.js';
import type { HostTask } from './index.js';
import { snapshotDigest } from './snapshot.js';
import { textDigest } from '../../foundation/src/index.js';

type ProjectCapture = { project: { developmentCompose?: string } };

const serviceBuilds = new Map<string, { source: string; image: string }>();

function buildKey(project: string, service: string) {
  return project + '/' + service;
}

async function recordServiceBuilds(compose: DevelopmentServices['compose'], worktree: string) {
  const images = await compose.serviceImages();
  const source = snapshotDigest(worktree);
  for (const [service, image] of Object.entries(images)) {
    const key = buildKey(compose.project, service);
    const known = serviceBuilds.get(key);
    if (!known || known.image !== image) serviceBuilds.set(key, { source, image });
  }
}

function serviceSource(
  compose: DevelopmentServices['compose'],
  service: string,
  image: string | undefined,
  worktree: string,
) {
  return assertServiceSource(compose.project, service, image, snapshotDigest(worktree));
}

function assertServiceSource(
  project: string,
  service: string,
  image: string | undefined,
  source: string,
) {
  const key = buildKey(project, service);
  const known = serviceBuilds.get(key);
  if (known && image && known.image === image && known.source !== source)
    throw new Error('Development service image is stale for candidate source: ' + service);
  if (!known || known.image !== image) serviceBuilds.set(key, { source, image: image ?? '' });
  return source;
}

export interface DevelopmentStack {
  worktree?: string;
  branch?: string;
  config: Pick<HostConfig, 'composeRunner'>;
  capture?: ProjectCapture;
  artifact?: (name: string) => string;
  note?: HostTask['note'];
}

export interface DevelopmentCheckResult {
  id: string;
  command: string;
  args: readonly string[];
  cwd: string;
  log: string;
  durationMs: number;
  status: number | null;
  output: string;
  diagnostic?: string;
  source: string;
  images: Record<string, string>;
  serviceCwd: string;
}

function projectSpec(task: Pick<DevelopmentStack, 'capture'>, project = task.capture) {
  const spec = project?.project.developmentCompose;
  if (!spec) throw new Error('Missing developmentCompose specification for this project');
  return spec;
}

function requiredScope(task: Pick<DevelopmentStack, 'branch' | 'worktree'>) {
  const scope =
    serviceScope() ??
    (task.branch ? textDigest(task.branch) : task.worktree ? textDigest(task.worktree) : undefined);
  if (!scope) throw new Error('Missing milestone service scope');
  return scope;
}

function services(task: DevelopmentStack, signal: AbortSignal, project = task.capture) {
  if (!task.worktree) throw new Error('Missing milestone worktree for development Compose');
  return new DevelopmentServices({
    worktree: task.worktree,
    scope: requiredScope(task),
    spec: projectSpec(task, project),
    runner: task.config.composeRunner,
    signal,
  });
}

/** Bind the service broker to the current milestone workspace and project spec. */
export function developmentServiceBroker(
  task: DevelopmentStack | undefined,
  grants: ServiceGrants,
  lifetime: AbortSignal,
  project?: ProjectCapture,
): Broker | undefined {
  if (!serviceScope() && !task?.branch) return;
  if (!task || !task.worktree || !Object.keys(grants).length) return;
  const { compose } = services(task, lifetime, project ?? task.capture);
  return async (request) => new ComposeServiceBroker(compose, grants, lifetime).request(request);
}

/** Start or stop the milestone's single development Compose project. */
export async function manageDevelopmentServices(
  task: DevelopmentStack,
  signal: AbortSignal,
  action: 'up' | 'down',
) {
  const scoped = services(task, signal);
  const result = action === 'up' ? await scoped.up() : await scoped.down();
  if (action === 'up' && task.worktree) await recordServiceBuilds(scoped.compose, task.worktree);
  const evidence = { scope: scoped.compose.project, action, status: result.status };
  task.note?.(
    action === 'up' ? { developmentServices: evidence } : { developmentServicesStopped: evidence },
  );
  signal.throwIfAborted();
}

/** Verify that the current milestone's development Compose project is observable. */
export async function probeDevelopmentCompose(task: DevelopmentStack, signal: AbortSignal) {
  if (!task.worktree) throw new Error('Missing milestone worktree for development Compose');
  const scoped = services(task, signal);
  const [rows, images] = await Promise.all([
    scoped.compose.status(),
    scoped.compose.serviceImages(),
  ]);
  const source = snapshotDigest(task.worktree);
  return { status: 0, output: JSON.stringify(rows), source, images };
}

/** Run one granted check inside the current development Compose project. */
export async function runDevelopmentServiceCheck(
  task: DevelopmentStack,
  id: string,
  service: string,
  executable: string,
  args: readonly string[],
  log: string,
  signal: AbortSignal,
): Promise<DevelopmentCheckResult> {
  const scoped = services(task, signal);
  const start = performance.now();
  await scoped.compose.up([service]);
  const [serviceCwd, images] = await serviceIdentity(scoped.compose, service);
  const source = serviceSource(scoped.compose, service, images[service], task.worktree!);
  const result = await scoped.compose.exec(service, executable, args);
  return {
    id,
    command: executable,
    args,
    cwd: task.worktree!,
    log,
    durationMs: performance.now() - start,
    status: result.status,
    output: retainOutput(result, log),
    diagnostic: result.stderr || undefined,
    source,
    images,
    serviceCwd,
  };
}

async function serviceIdentity(compose: DevelopmentServices['compose'], service: string) {
  const [serviceCwd, images] = await Promise.all([
    compose.workingDirectory(service),
    compose.serviceImages(),
  ]);
  if (!images[service]) throw new Error(`Service ${service} has no resolved image`);
  return [serviceCwd, images] as const;
}

function retainOutput(result: ComposeResult, log: string) {
  const output = result.stdout + (result.stderr ? '\n' + result.stderr + '\n' : '');
  writeFileSync(log, output, { mode: 0o600 });
  return output;
}

export type { ComposeResult };
