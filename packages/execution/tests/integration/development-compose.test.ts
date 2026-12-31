import assert from 'node:assert/strict';
import { Context } from 'cordis';
import test from 'node:test';
import { servicePlugin } from '../../../service/src/index.js';
import type { ComposeRunner } from '../../src/development-compose.js';
import { DevelopmentServices } from '../../src/development-services.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

interface ServiceState {
  builds: number;
  migrations: number;
  restarts: number;
}
interface ProjectState {
  services: Map<string, ServiceState>;
  ports: Map<string, number>;
  volumes: Set<string>;
}
type Call = { args: readonly string[]; cwd: string };

/** Deterministic per-project Compose state for lifecycle, migration and isolation assertions. */
class ComposeSimulator {
  readonly calls: Call[] = [];
  readonly projects = new Map<string, ProjectState>();
  failUp = false;
  private nextPort = 49152;
  readonly runner: ComposeRunner = async (args, { cwd }) => {
    this.calls.push({ args, cwd });
    return this.handle(args);
  };

  /** Return or create one project's isolated simulated state. */
  private state(project: string) {
    const current = this.projects.get(project) ?? {
      services: new Map<string, ServiceState>(),
      ports: new Map<string, number>(),
      volumes: new Set<string>(),
    };
    this.projects.set(project, current);
    return current;
  }

  /** Dispatch one checked Compose invocation to the simulated project state. */
  private handle(args: readonly string[]) {
    const project = args[args.indexOf('-p') + 1]!;
    const rest = args.slice(args.indexOf('-f') + 2);
    const command = rest[0];
    if (command === 'up') return this.up(project, rest);
    if (command === 'down') {
      this.projects.delete(project);
      return ok();
    }
    if (command === 'restart') return this.restart(project, rest[1]!);
    if (command === 'ps') return { ...ok(), stdout: JSON.stringify(this.rows(project, rest)) };
    if (command === 'images')
      return { ...ok(), stdout: JSON.stringify(this.images(project, rest)) };
    if (command === 'config') return { ...ok(), stdout: JSON.stringify(this.configuration()) };
    if (command === 'port') return { ...ok(), stdout: this.port(project, rest[1]!) };
    return ok();
  }

  /** Start services, run their migrations and record builds without touching siblings. */
  private up(project: string, rest: readonly string[]) {
    if (this.failUp) return { status: 1, stdout: '', stderr: 'migration failed' };
    const state = this.state(project);
    const services = rest.slice(1).filter((arg) => !arg.startsWith('-'));
    for (const service of services.length ? services : ['postgres', 'tests']) {
      const current = state.services.get(service) ?? { builds: 0, migrations: 0, restarts: 0 };
      if (rest.includes('--build')) current.builds += 1;
      if (service === 'tests') current.migrations += 1;
      state.services.set(service, current);
      if (service === 'postgres') {
        state.volumes.add(`${project}_postgres_data`);
        if (!state.ports.has(service)) state.ports.set(service, this.nextPort++);
      }
    }
    return ok();
  }

  /** Restart one service and rerun its start-time migrations. */
  private restart(project: string, service: string) {
    const state = this.state(project);
    const current = state.services.get(service);
    if (current) {
      current.restarts += 1;
      current.migrations += 1;
    }
    return ok();
  }

  /** Return service status rows scoped to the bound project. */
  private rows(project: string, rest: readonly string[]) {
    const state = this.state(project);
    const requested = rest.slice(1).filter((arg) => !arg.startsWith('-') && arg !== 'json');
    return [...state.services.entries()]
      .filter(([service]) => !requested.length || requested.includes(service))
      .map(([service]) => ({
        ID: `${project}:${service}`,
        Service: service,
        State: 'running',
        Health: 'healthy',
      }));
  }

  /** Return image identities scoped to the bound project. */
  private images(project: string, rest: readonly string[]) {
    const state = this.state(project);
    const requested = rest.slice(1).filter((arg) => !arg.startsWith('-') && arg !== 'json');
    return [...state.services.entries()]
      .filter(([service]) => !requested.length || requested.includes(service))
      .map(([service, current]) => ({
        Service: service,
        ID: `image-${project}-${service}-${current.builds}`,
      }));
  }

  /** Return the resolved port and working-directory metadata. */
  private configuration() {
    return {
      services: {
        postgres: { ports: [{ target: 5432 }], working_dir: '/tmp' },
        tests: { ports: [{ target: 3000 }], working_dir: '/workspace' },
      },
    };
  }

  /** Assign a distinct dynamic loopback port per project and service. */
  private port(project: string, service: string) {
    const state = this.state(project);
    if (!state.ports.has(service)) state.ports.set(service, this.nextPort++);
    return `127.0.0.1:${state.ports.get(service)}`;
  }
}

function ok() {
  return { status: 0, stdout: '', stderr: '' };
}

function services(scope: string, simulator: ComposeSimulator) {
  return new DevelopmentServices({
    worktree: process.cwd(),
    scope,
    spec: '.arc/architecture/compose.yaml',
    runner: simulator.runner,
  });
}

test('W3b concurrent milestones keep isolated projects, volumes and dynamic endpoints', async () => {
  const sim = new ComposeSimulator();
  const first = services('milestone-a', sim);
  const second = services('milestone-b', sim);
  await first.up();
  await second.up();
  assert.notEqual(first.compose.project, second.compose.project);
  assert.equal(sim.projects.get(first.compose.project)?.services.get('tests')?.migrations, 1);
  assert.equal(sim.projects.get(second.compose.project)?.services.get('tests')?.migrations, 1);
  const firstVolumes = sim.projects.get(first.compose.project)!.volumes;
  const secondVolumes = sim.projects.get(second.compose.project)!.volumes;
  assert.ok([...firstVolumes].every((volume) => !secondVolumes.has(volume)));
  const firstPort = await first.compose.endpoint('postgres');
  const secondPort = await second.compose.endpoint('postgres');
  assert.notEqual(firstPort, secondPort);
  await first.down();
  assert.equal(sim.projects.has(first.compose.project), false);
  assert.equal(sim.projects.has(second.compose.project), true);
  assert.equal(
    (await second.compose.status()).every((row) => row.State === 'running'),
    true,
  );
});

test('W3b restart and rebuild rerun migrations and wait for health', async () => {
  const sim = new ComposeSimulator();
  const service = services('migration', sim);
  await service.up();
  const state = sim.projects.get(service.compose.project)!;
  const start = state.services.get('tests')!.migrations;
  await service.compose.restart('tests');
  await service.compose.rebuild('tests');
  const after = state.services.get('tests')!;
  assert.equal(after.restarts, 1);
  assert.equal(after.builds, 1);
  assert.ok(after.migrations > start);
  const commands = sim.calls.map(({ args }) => args.slice(args.indexOf('-f') + 2).join(' '));
  assert.ok(commands.includes('up -d --wait --remove-orphans'));
  assert.ok(commands.includes('up -d --wait tests'));
  assert.ok(commands.includes('up -d --build --force-recreate --wait tests'));
  assert.equal((await service.compose.health(['tests']))[0]?.Health, 'healthy');
});

test('W3b failed startup cleans only its project and stale resources recover', async () => {
  const sim = new ComposeSimulator();
  const healthy = services('healthy', sim);
  const failing = services('failing', sim);
  await healthy.up();
  sim.failUp = true;
  await assert.rejects(failing.up(), /migration failed/);
  assert.equal(sim.projects.has(failing.compose.project), false);
  assert.equal(sim.projects.has(healthy.compose.project), true);
  sim.failUp = false;
  await failing.up();
  await failing.down();
  assert.equal((await healthy.compose.status())[0]?.State, 'running');
});

test('W3b Service MCP exposes only granted service operations for the bound project', async () => {
  const sim = new ComposeSimulator();
  const instance = services('mcp', sim);
  await instance.up();
  const context = new Context();
  await context.use(servicePlugin);
  const grant = { postgres: ['pg_isready'], tests: [] as string[] };
  const call = context.service.bind(grant, instance.broker(grant));
  await call({ action: 'docker', exec: 'ps' });
  await call({ action: 'docker', exec: 'logs postgres' });
  await call({ action: 'docker', exec: 'exec postgres pg_isready' });
  await call({ action: 'docker', exec: 'restart tests' });
  for (const exec of [
    'exec tests sh',
    'exec postgres sh',
    'logs other',
    '--project-name other ps',
    'up',
    'restart ../tests',
  ])
    await assert.rejects(call({ action: 'docker', exec }));
  const commands = sim.calls.map(({ args }) => args.slice(args.indexOf('-f') + 2).join(' '));
  assert.ok(commands.every((command) => !command.includes('other')));
  assert.ok(commands.some((command) => command.startsWith('ps')));
});
