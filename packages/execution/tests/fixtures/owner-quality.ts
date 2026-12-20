import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { TestContext } from 'node:test';
import { resolveCapabilities, type Capture } from '../../../architecture/src/index.js';
import { commandChecks, type CommandObservation } from '../../src/index.js';
import { writeSnapshot } from '../../src/test-stack.js';
import assert from 'node:assert/strict';

/** Run the actual shared quality implementation inside the production Bubblewrap check boundary. */
export class OwnerQualityScenario {
  readonly directory = mkdtempSync(join(tmpdir(), 'arcnexus-owner-quality-'));
  readonly root = join(this.directory, 'project');
  private sequence = 0;
  readonly capture: Capture;
  private readonly members = {
    alpha: { id: 'alpha', owns: ['packages/alpha'], activities: {} },
    beta: { id: 'beta', owns: ['packages/beta'], activities: {} },
    tooling: {
      id: 'tooling',
      owns: [
        'packages/foundation',
        'packages/team',
        '.arc',
        'runner.mjs',
        'package.json',
        'eslint.config.mjs',
        '.gitignore',
      ],
      activities: {},
    },
  };

  /** Install real built selector code with isolated source/configuration and shared read-only dependencies. */
  constructor(context: TestContext) {
    context.after(() => rmSync(this.directory, { recursive: true, force: true }));
    mkdirSync(this.root);
    this.git('init');
    for (const member of Object.values(this.members))
      this.write(`.arc/architecture/components/${member.id}.yaml`, JSON.stringify(member));
    this.write('packages/alpha/main.ts', 'export const alpha = 1;\n');
    this.write('packages/beta/main.ts', 'export const beta = 1;\n');
    this.write('package.json', '{"type":"module"}\n');
    this.write('.gitignore', 'node_modules/\n');
    this.installRunner();
    this.git('add', '.');
    this.git(
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.com',
      'commit',
      '-qm',
      'Quality',
    );
    this.capture = {
      source: { root: this.root },
      project: { remote: 'https://example.org/quality.git' },
      components: this.members,
      contracts: [],
    } as unknown as Capture;
  }

  /** Write an isolated candidate/configuration input; no live project files are modified. */
  write(path: string, content: string) {
    mkdirSync(dirname(join(this.root, path)), { recursive: true });
    writeFileSync(join(this.root, path), content);
  }

  /** Read the complete actual log retained by Execution. */
  read(path: string) {
    return readFileSync(path, 'utf8');
  }

  /** Invoke a declared owner check with real installed dependencies and the captured Team. */
  run(operation: 'format:check' | 'lint') {
    const workspace = mkdtempSync(join(this.directory, 'export-'));
    writeSnapshot(this.root, workspace);
    return scopedCheck(
      this.capture,
      workspace,
      join(this.directory, `check-${++this.sequence}.log`),
      {
        owner: 'alpha',
        template: 'node runner.mjs ' + operation + ' {owner}',
        applicability: operation === 'lint' ? 'owner-lint-files' : 'owner-format-files',
        dependencies: join(process.cwd(), 'node_modules'),
      },
    );
  }

  /** Copy real compiled modules instead of replacing selector behavior with an echo/fake operation. */
  private installRunner() {
    for (const path of [
      'packages/foundation/src/quality.js',
      'packages/foundation/src/git-tree.js',
      'packages/team/src/index.js',
    ]) {
      mkdirSync(dirname(join(this.root, path)), { recursive: true });
      copyFileSync(join(process.cwd(), 'dist', path), join(this.root, path));
    }
    this.write(
      'runner.mjs',
      `import { Quality } from './packages/foundation/src/quality.js';\nprocess.exitCode = await new Quality(process.cwd()).run(...process.argv.slice(2));\n`,
    );
    this.write(
      'eslint.config.mjs',
      "export default [{ files: ['**/*.ts'], rules: { 'max-lines': ['error', 500] } }];\n",
    );
  }

  /** Use real Git discovery and nested ignore semantics in the confined project. */
  private git(...args: string[]) {
    return execFileSync('git', args, { cwd: this.root, encoding: 'utf8', stdio: 'pipe' });
  }
}

type Scope = NonNullable<CommandObservation['inputs']['scope']>;

/** Invoke a real verification client and preserve failed scope observations for inspection. */
export async function scopedCheck(
  authority: Capture,
  workspace: string,
  log: string,
  options: Partial<Scope> & { owner: string; template: string; dependencies?: string },
) {
  const grants = scopeGrants(options);
  const { dependencies } = options;
  let event: CommandObservation | undefined;
  const clients = commandChecks(grants, {
    workspace,
    signal: new AbortController().signal,
    dependencies,
    inputs: () => identities(dependencies),
    repository: { worktree: authority.source.root, authority },
    log: () => log,
    retain: (observed) => {
      event = observed;
    },
  });
  const command = grants.shell.verification[0]!;
  const service = clients.get('node');
  assert(service);
  await service(command.split(' ').slice(1)).catch((error) => {
    if (!event?.diagnostic || event.diagnostic !== error.message) throw error;
  });
  assert(event);
  const status = event.notApplicable ? 'not-applicable' : event.status;
  return { ...event, id: event.command, status };
}
function scopeGrants(options: Parameters<typeof scopedCheck>[3]) {
  const { owner, template, applicability, dependencies } = options;
  const commands = ['node'];
  return resolveCapabilities(
    {
      environments: { host: { commands, bash: '5.2.15(1)-release', scripts: [] } },
      groups: {},
      resources: [],
      applicability: applicability ? { [template]: applicability } : undefined,
    },
    {
      environment: 'host',
      shell: { commands },
      data: { resources: [] },
      verification: [dependencies ? { command: template, git: 'inventory' } : template],
    },
    owner,
  );
}
function identities(dependencies?: string) {
  return {
    source: 'fixture',
    authority: 'captured',
    runtime: 'fixture',
    parser: 'bash',
    scripts: 'none',
    dependencies: dependencies ?? 'none',
    services: 'none',
  };
}
