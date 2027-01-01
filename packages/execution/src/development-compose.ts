import { spawn } from 'node:child_process';
import { isAbsolute, resolve } from 'node:path';
import { textDigest } from '../../foundation/src/index.js';

export interface ComposeResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

export type ComposeRunner = (
  args: readonly string[],
  options: { cwd: string; signal?: AbortSignal },
) => Promise<ComposeResult>;

export interface DevelopmentComposeOptions {
  worktree: string;
  project: string;
  spec?: string;
  runner?: ComposeRunner;
  signal?: AbortSignal;
}

export interface ComposeService {
  Service?: string;
  Name?: string;
  State?: string;
  Health?: string;
  ExitCode?: number;
}

const projectPattern = /^[a-z0-9][a-z0-9_-]*$/;
const servicePattern = /^[a-z0-9][a-z0-9_.-]*$/;

function defaultRunner(
  args: readonly string[],
  { cwd, signal }: { cwd: string; signal?: AbortSignal },
): Promise<ComposeResult> {
  return new Promise((resolveResult, reject) => {
    const child = spawn('docker', args, { cwd, signal, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr?.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.once('error', reject);
    child.once('close', (status) => resolveResult({ status, stdout, stderr }));
  });
}

/** Recover the service name when Compose reports containers without a Service field. */
function rowService(
  row: { Service?: string; ContainerName?: string; Repository?: string },
  project: string,
) {
  if (row.Service) return row.Service;
  const name = row.ContainerName ?? row.Repository;
  if (!name?.startsWith(project + '-')) return;
  return name.slice(project.length + 1).replace(/-\d+$/, '');
}

function parseRows(output: string): ComposeService[] {
  const trimmed = output.trim();
  if (!trimmed) return [];
  try {
    const value = JSON.parse(trimmed) as unknown;
    if (Array.isArray(value)) return value as ComposeService[];
    if (value && typeof value === 'object') {
      const services = (value as { Services?: unknown }).Services;
      if (Array.isArray(services)) return services as ComposeService[];
      return [value as ComposeService];
    }
  } catch {
    return trimmed.split('\n').flatMap((line) => {
      try {
        return [JSON.parse(line) as ComposeService];
      } catch {
        return [];
      }
    });
  }
  return [];
}

function success(result: ComposeResult, operation: string) {
  if (result.status === 0) return result;
  const detail = result.stderr.trim() || result.stdout.trim() || 'no Compose output';
  throw new Error(`Compose ${operation} failed: ${detail}`);
}

/** One project-scoped Compose lifecycle; no operation accepts a Docker command or project. */
export class DevelopmentCompose {
  readonly worktree: string;
  readonly project: string;
  readonly spec: string;
  private readonly runner: ComposeRunner;
  private readonly signal?: AbortSignal;

  /** Derive the isolated Compose project name from a durable milestone scope. */
  static projectName(scope: string) {
    return 'arcnexus-development-' + textDigest(scope);
  }

  /** Bind one project specification inside the milestone worktree. */
  constructor({
    worktree,
    project,
    spec = '.arc/architecture/compose.yaml',
    runner,
    signal,
  }: DevelopmentComposeOptions) {
    if (!projectPattern.test(project)) throw new Error('Invalid Compose project: ' + project);
    this.worktree = resolve(worktree);
    this.project = project;
    const candidate = isAbsolute(spec) ? spec : resolve(this.worktree, spec);
    if (candidate !== this.worktree && !candidate.startsWith(this.worktree + '/'))
      throw new Error('Compose specification must be inside the milestone worktree');
    this.spec = candidate;
    this.runner = runner ?? defaultRunner;
    this.signal = signal;
  }

  /** Prepend the bound project and specification to every Compose operation. */
  private args(args: readonly string[]) {
    return ['compose', '-p', this.project, '-f', this.spec, ...args];
  }

  /** Run one checked operation against the bound project and specification. */
  private async run(args: readonly string[], operation: string) {
    return success(await this.invoke(args), operation);
  }

  /** Run one Compose operation and return its raw exit status for diagnostics. */
  private async invoke(args: readonly string[]) {
    this.signal?.throwIfAborted();
    const result = await this.runner(this.args(args), { cwd: this.worktree, signal: this.signal });
    this.signal?.throwIfAborted();
    return result;
  }

  /** Start the development project, wait for health, and clean it up if startup fails. */
  async up(services: readonly string[] = []) {
    try {
      return await this.run(['up', '-d', '--wait', '--remove-orphans', ...services], 'up');
    } catch (error) {
      await this.down().catch(() => undefined);
      throw error;
    }
  }

  /** Stop this project, remove its scoped volumes, and leave sibling projects untouched. */
  async down() {
    return this.run(['down', '--volumes', '--remove-orphans'], 'down');
  }

  /** Return current Compose service observations for the bound project. */
  async status(services: readonly string[] = []) {
    const result = await this.run(['ps', '--format', 'json', '--all', ...services], 'status');
    return parseRows(result.stdout);
  }

  /** Return service health observations for the bound project. */
  async health(services: readonly string[] = []) {
    return this.status(services);
  }

  /** Return logs for the selected granted service. */
  async logs(service?: string) {
    const result = await this.run(['logs', '--no-color', ...(service ? [service] : [])], 'logs');
    return result.stdout;
  }

  /** Resolve the dynamic loopback endpoints published by the selected service. */
  async endpoint(service: string) {
    if (!servicePattern.test(service)) throw new Error('Invalid Compose service: ' + service);
    const ports = (await this.configuration()).services?.[service]?.ports ?? [];
    if (!ports.length) throw new Error(`Service ${service} has no published endpoint`);
    return (
      await Promise.all(
        ports.map(async ({ target }) => {
          if (target === undefined) return '';
          const result = await this.run(['port', service, String(target)], 'endpoint');
          return `${target} -> ${result.stdout.trim()}`;
        }),
      )
    )
      .filter(Boolean)
      .join('\n');
  }

  /** Resolve the declared working directory for one granted service. */
  async workingDirectory(service: string) {
    if (!servicePattern.test(service)) throw new Error('Invalid Compose service: ' + service);
    const directory = (await this.configuration()).services?.[service]?.working_dir;
    if (!directory) throw new Error(`Service ${service} has no working directory`);
    return directory;
  }

  /** Resolve the immutable image identities for the bound Compose services. */
  async serviceImages(services: readonly string[] = []) {
    const rows = parseRows(
      (await this.run(['images', '--format', 'json', ...services], 'images')).stdout,
    ) as Array<{
      Service?: string;
      ContainerName?: string;
      Repository?: string;
      ID?: string;
      Id?: string;
    }>;
    const images = Object.fromEntries(
      rows.flatMap((row) => {
        const service = rowService(row, this.project);
        const image = row.ID ?? row.Id;
        return service && image ? [[service, image]] : [];
      }),
    );
    if (Object.keys(images).length) return images;
    const stopped = parseRows(
      (await this.run(['ps', '--format', 'json', '--all', ...services], 'images')).stdout,
    ) as Array<{ Service?: string; Image?: string; ContainerName?: string }>;
    return Object.fromEntries(
      stopped.flatMap((row) => {
        const service = rowService(row, this.project);
        return service && row.Image ? [[service, row.Image]] : [];
      }),
    );
  }

  /** Resolve the immutable image identity of one granted service. */
  async image(service: string) {
    if (!servicePattern.test(service)) throw new Error('Invalid Compose service: ' + service);
    const images = await this.serviceImages([service]);
    const image = images[service];
    if (!image) throw new Error(`Service ${service} has no resolved image`);
    return image;
  }

  /** Resolve the rendered Compose configuration for endpoint and service metadata. */
  private async configuration() {
    return JSON.parse((await this.run(['config', '--format', 'json'], 'config')).stdout) as {
      services?: Record<
        string,
        {
          ports?: { target?: number | string }[];
          working_dir?: string;
        }
      >;
    };
  }

  /** Run one exact command in the selected granted Compose service. */
  async exec(service: string, executable: string, args: readonly string[] = []) {
    if (!servicePattern.test(service)) throw new Error('Invalid Compose service: ' + service);
    if (!executable.trim()) throw new Error('Missing Compose executable');
    return this.invoke(['exec', '-T', service, executable, ...args]);
  }

  /** Restart one service and wait for its health, re-running its start migrations. */
  async restart(service: string) {
    if (!servicePattern.test(service)) throw new Error('Invalid Compose service: ' + service);
    await this.run(['restart', service], 'restart');
    return this.run(['up', '-d', '--wait', service], 'health');
  }

  /** Rebuild and recreate one service, then wait for health and migrations. */
  async rebuild(service: string) {
    if (!servicePattern.test(service)) throw new Error('Invalid Compose service: ' + service);
    return this.run(['up', '-d', '--build', '--force-recreate', '--wait', service], 'rebuild');
  }
}
