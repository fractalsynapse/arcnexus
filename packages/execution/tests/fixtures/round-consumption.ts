import { fixtureBash, mapping } from '../../../architecture/tests/fixtures/activity.js';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { stringify } from 'yaml';
import { Agent } from '../../../agent/src/index.js';
import { Architecture } from '../../../architecture/src/index.js';
import { Coordination } from '../../../coordination/src/index.js';
import { direct, track } from '../../../direction/src/index.js';
import { Planner } from '../../../planner/src/index.js';
import { Workflow } from '../../../workflow/src/index.js';
import { Execution, HostTask, hostTask, steward } from '../../src/index.js';
import { verify } from '../../../verification/src/index.js';
import { integrate, resume } from '../../../delivery/src/index.js';

const remote = 'https://github.com/example/round-consumption.git';
const catalog = '.arc/architecture';
const actorActivities: Readonly<Record<string, string>> = {
  architecture: 'assessment',
  reviewer: 'review',
  work: 'implementation',
};

/** Own a committed generic project, local Git transport and the production service composition. */
export class RoundConsumptionFixture {
  readonly directory = mkdtempSync(join(tmpdir(), 'execution-round-consumption-'));
  readonly root = join(this.directory, 'project');
  readonly storage = join(this.directory, 'state');
  readonly architecture = new Architecture();

  /** Supply every catalog binding explicitly without using developer provider configuration. */
  constructor(t: TestContext, repository = remote, resources: string[] = []) {
    t.after(() => this.cleanup());
    mkdirSync(this.root);
    this.git('init', '-b', 'staging');
    this.git('config', 'user.name', 'Fixture');
    this.git('config', 'user.email', 'fixture@example.invalid');
    this.git('remote', 'add', 'origin', repository);
    this.git('config', 'url.' + this.root + '.insteadOf', repository);
    for (const [path, body] of Object.entries(definitions(repository, resources))) {
      mkdirSync(dirname(join(this.root, path)), { recursive: true });
      writeFileSync(join(this.root, path), typeof body === 'string' ? body : stringify(body));
    }
    this.git('add', '.');
    this.git('commit', '-m', 'Explicit accepted refinement fixture');
    symlinkSync(
      fileURLToPath(new URL('../../../../../node_modules', import.meta.url)),
      join(this.root, '.git', 'node_modules'),
      'dir',
    );
    this.install('original');
  }

  /** Remove fixture state after subclasses release resources that still need the repository. */
  protected cleanup() {
    rmSync(this.directory, { recursive: true, force: true });
  }

  /** Admit controlled sessions with an explicit test process identity. */
  localExecution() {
    return new Execution(this.architecture, new Coordination(this.storage), this.storage, {
      image: 'fixture',
      base: 'test',
    });
  }

  /** Use production admission and request preparation for a controlled native executable. */
  async nativeSession(t: TestContext) {
    const task = await this.localExecution().admit(
      { directory: this.root, goal: 'Exercise native activation' },
      new AbortController().signal,
    );
    if (!(task instanceof HostTask)) throw new Error(JSON.stringify(task));
    t.after(() => task.close());
    const agent = new Agent(this.architecture);
    return { task, agent };
  }

  /** Resolve the same public plugin services afresh over the existing SQLite/Git state. */
  reopen() {
    const agent = new Agent(this.architecture);
    return new Workflow({
      execution: this.localExecution(),
      planner: new Planner(agent),
      architecture: {
        propose: (session, feedback, signal) =>
          this.architecture.propose(agent, hostTask(session), feedback, signal),
      },
      direction: {
        track,
        plan: (session, signal, standing) => direct(agent, session, signal, { standing }),
        revise: (session, plan, feedback, signal, standing) =>
          direct(agent, session, signal, { plan, feedback, standing }),
      },
      agent: {
        execute: (session, milestone, activity, signal) =>
          steward(agent, session, milestone, activity, signal),
      },
      verification: {
        assess: (session, plan, candidate, signal) =>
          verify(agent, session, plan, candidate, signal),
      },
      delivery: { integrate, resume },
    });
  }

  /** Bind an explicit installed executable; changing it never edits the captured project. */
  install(identity: string) {
    const executable = join(this.root, '.git', identity + '-provider.mjs');
    const source = readFileSync(
      fileURLToPath(new URL('./round-consumption-provider.js', import.meta.url)),
      'utf8',
    );
    writeFileSync(executable, source.replace(/^#![^\n]*/, '#!' + process.execPath), {
      mode: 0o700,
    });
    writeFileSync(
      join(this.root, '.git', 'bindings.yaml'),
      stringify({ schemaVersion: 1, tools: { codex: executable } }),
    );
    return executable;
  }

  /** Execute only isolated fixture repository operations with argv data. */
  git(...args: string[]) {
    return execFileSync('git', args, { cwd: this.root, encoding: 'utf8' }).trim();
  }
}

/** Declare real actor assignments and read/question tools with disjoint captured ownership. */
function definitions(repository: string, resources: string[]): Record<string, unknown> {
  return {
    [catalog + '/project.yaml']: projectDefinition(repository, resources),
    'contracts.yaml': { contracts: [] },
    [catalog + '/plan-template.md']: 'Run the complete captured component sequence.\n',
    '.arc/goals/baseline.md':
      '---\npriority: 1\n---\nPreserve the baseline.\n\n## Success measures\nThe baseline contains durable evidence.\n',
    baseline: 'durable evidence\n',
    ...actorDefinitions(resources),
    [catalog + '/roles/assessor.yaml']: {
      id: 'assessor',
      instructions: ['Assess the supplied assignment.'],
    },
  };
}

/** Give each actual actor a distinguishable profile while keeping the catalog fully owned. */
function actorDefinitions(resources: string[]) {
  const definitions: Record<string, unknown> = {};
  const owners = {
    planner: ['.arc/goals', '.arc/objectives'],
    architecture: [catalog, 'contracts.yaml'],
    direction: ['.arc/plans'],
    reviewer: ['review'],
    work: ['baseline'],
  };
  for (const [id, owns] of Object.entries(owners)) {
    definitions[catalog + '/components/' + id + '.yaml'] = actorDefinition(id, owns, resources);
    definitions[catalog + '/execution-profiles/' + id + '.yaml'] = {
      id,
      model: id === 'direction' ? 'gpt-6-luna' : 'gpt-6.2-sol',
      reasoning: 'medium',
      webSearch: 'disabled',
    };
  }
  return definitions;
}

/** Bind foreground assessment roles and the existing staging lifecycle in the committed catalog. */
function projectDefinition(repository: string, resources: string[]) {
  return {
    id: 'round-consumption',
    remote: repository,
    knowledgeRoot: '.arc',
    contractRegistry: 'contracts.yaml',
    planTemplate: catalog + '/plan-template.md',
    bindings: '.git/bindings.yaml',
    director: { component: 'direction', activity: 'planning' },
    council: [{ component: 'reviewer', activity: 'review', requiresResults: true }],
    architect: { component: 'architecture', activity: 'assessment' },
    planner: { component: 'planner', activity: 'planning' },
    delivery: { baseBranch: 'staging', protectedBranch: 'main', requiredGates: [] },
    checks: { environment: 'host', acceptance: ['node --version'] },
    capabilities: {
      groups: {},
      resources,
      environments: {
        host: {
          bash: fixtureBash(),
          commands: ['cat', 'ls', 'arc-edit', 'arc-question', 'node'],
          scripts: [],
        },
      },
    },
  };
}

/** Describe the activity that the normal request builder resolves for each actor. */
function actorDefinition(id: string, owns: string[], resources: string[]) {
  const activity = actorActivities[id] ?? 'planning';
  return {
    id,
    purpose: 'Assess ' + id + ' using complete retained findings',
    owns,
    activityFlow: { sequence: id === 'work' ? [activity] : [], requested: [] },
    activities: {
      [activity]: {
        role: 'assessor',
        profile: id,
        instructions: 'Use the real assignment and cite prior evidence.',
        ...mapping,
        data: { resources },
        shell: { commands: ['cat', 'arc-question'] },
        standards: [],
      },
    },
  };
}
