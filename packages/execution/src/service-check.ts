import { readFileSync } from 'node:fs';
import { runDevelopmentServiceCheck } from './development-stack.js';

export interface ManagedCheckResult {
  source?: string;
  images?: Record<string, string>;
  status: number | null | 'not-applicable';
  durationMs: number;
  diagnostic?: string;
  serviceCwd?: string;
  providerFailure?: 'test-stack';
  log: string;
}

/** A confirmed service exit needs the provider's workdir and immutable image evidence. */
export function managedExit(result: ManagedCheckResult, service: string) {
  const { source, images, status, durationMs, diagnostic, serviceCwd, log } = result;
  const stdout = readFileSync(log, 'utf8');
  const environment =
    serviceCwd && source && images?.[service]
      ? { cwd: serviceCwd, stack: { service, source, images } }
      : undefined;
  if (typeof status !== 'number' || !environment || result.providerFailure)
    return {
      stdout,
      stderr: '',
      status: null,
      durationMs,
      ...environment,
      providerFailure: result.providerFailure,
      diagnostic: diagnostic ?? 'Incomplete Compose evidence',
    };
  return { stdout, stderr: '', status, durationMs, diagnostic, ...environment };
}

/** Execute one service check through the milestone's development Compose project. */
export async function runServiceCheck(
  task: Parameters<typeof runDevelopmentServiceCheck>[0],
  request: {
    executable: string;
    args: readonly string[];
    log: string;
    signal: AbortSignal;
  },
  service: string,
  id: string,
) {
  const result = await runDevelopmentServiceCheck(
    task,
    id,
    service,
    request.executable,
    request.args,
    request.log,
    request.signal,
  );
  return managedExit(result, service);
}

/** Resolve whether the managed check provider is a development Compose or legacy test stack. */
export function providerAvailable(
  runtime: {
    stack?: {
      worktree?: string;
      config: { testStackSocket?: string };
      capture?: { project: { developmentCompose?: string } };
    };
  },
  routed: string | undefined,
) {
  if (!runtime.stack?.worktree) return false;
  return routed
    ? Boolean(
        runtime.stack.capture?.project.developmentCompose || runtime.stack.config.testStackSocket,
      )
    : Boolean(runtime.stack.config.testStackSocket);
}
