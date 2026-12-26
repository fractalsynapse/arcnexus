import {
  requestActivity,
  requestAuthority,
} from '../../../architecture/tests/fixtures/request-authority.js';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { Agent } from '../../../agent/src/index.js';
import { Architecture, type TaskContext } from '../../../architecture/src/index.js';
import { Coordination } from '../../../coordination/src/index.js';
import { activities, type Milestone } from '../../../direction/src/index.js';
import { HostTask, steward } from '../../src/index.js';
import { StewardFixture } from './steward.js';

export const rewindMilestone: Milestone = {
  id: 'original',
  owner: 'owner',
  criteria: [{ id: 'fixed', description: 'Implement the behavior' }],
  steps: activities.map((activity) => ({ activity, checklist: [] })),
};
const command = 'npm test -- owner';
/** Exercise controlled command results through real structured steward replies and journals. */
export class TestingRewindFixture {
  readonly root = mkdtempSync(join(tmpdir(), 'arcnexus-testing-rewind-'));
  activity: 'testing' | 'implementation' = 'testing';

  /** Bind every controlled tool result to the actual caller selected for the scenario. */
  get scope() {
    return { owner: 'owner', activity: this.activity };
  }
  task: HostTask;
  red: string;
  green = '';
  status = 0;
  interrupted = false;

  /** Retain explicit generic fixture authority; no live result is simulated as qualification. */
  constructor(
    private readonly t: TestContext,
    completed = true,
    redStatus = 37,
    evidence: { red?: string | null; green?: string | null; unverified?: boolean } = {},
  ) {
    this.task = new StewardFixture(t, this.root).task;
    this.configureAuthority();
    this.task.note({ baseRevision: 'authority' });
    this.task.record({
      plan: {
        focus: { purpose: 'Fixture', objectives: [], constraints: [] },
        milestones: [rewindMilestone],
      },
    });
    this.red = this.observation(
      'testing',
      'fail',
      redStatus,
      evidence.red,
      evidence.unverified,
    ).log;
    if (completed) this.completeImplementation(evidence.green);
    this.mockCheck();
    t.after(() => this.task.close());
  }

  /** Declare only the generic fixture's single captured operation and activity. */
  private configureAuthority() {
    const activity = {
      ...requestActivity,
      shell: { commands: ['npm test', 'arc-edit'], optionalChecks: [command] },
    };
    const capture = requestAuthority({
      id: 'owner',
      owns: ['fixture.txt', 'tests'],
      activityFlow: { sequence: ['testing', 'implementation', 'review'], requested: [] },
      activities: { testing: activity, implementation: activity, review: requestActivity },
    });
    this.task.config.capture = this.task.capture = {
      ...capture,
      source: { ...this.task.capture.source, revision: 'authority' },
    };
  }

  /** Record genuine controlled red before completed Testing and Implementation, then a documentation rewind. */
  private completeImplementation(green?: string | null) {
    for (const [index, step] of ['testing', 'implementation'].entries()) {
      const log =
        step === 'testing'
          ? this.red
          : (this.green = this.observation('implementation', 'pass', 0, green).log);
      this.task.record({
        activation: {
          milestone: 'original',
          owner: 'owner',
          index: index + 1,
          step: step as 'testing' | 'implementation',
          outcome: { kind: 'completed', evidence: [log] },
        },
      });
    }
    this.task.record({ position: { completed: 0, activities: { original: 3 } } });
    this.task.record({
      position: { completed: 0, activities: { original: 0 } },
      repair: {
        milestone: 'original',
        activity: 'documentation',
        reason: 'Correct outdated documentation',
        evidence: [],
      },
    });
    this.task.record({ position: { completed: 0, activities: { original: 1 } } });
  }

  /** Exercise the authenticated caller outcome instead of adding prediction keys to the MCP surface. */
  async call(expected: 'pass' | 'fail') {
    const mock = this.t.mock.method(this.task, 'activate', async () => ({
      kind: 'completed',
      edits: [],
      checks: [{ id: command, expected }],
    }));
    try {
      const outcome = await steward(
        new Agent(new Architecture()),
        this.task,
        rewindMilestone,
        this.activity,
        this.t.signal,
      );
      return {
        isError: outcome.kind === 'blocked' && outcome.reason.includes('reply repair'),
        outcome,
      };
    } catch (error) {
      if (!this.interrupted) throw error;
      assert.match(String(error), /Controlled interruption/);
      return { isError: true };
    } finally {
      mock.mock.restore();
    }
  }

  /** Inspect exactly the public Steward's current context without invoking a provider. */
  async context() {
    let assignment: any;
    this.t.mock.method(
      this.task,
      'activate',
      async (_agent: Agent, _selection: unknown, input: TaskContext) => {
        assignment = input.assignment;
        return { kind: 'completed', edits: [], checks: [] };
      },
    );
    await steward(
      new Agent(new Architecture()),
      this.task,
      rewindMilestone,
      this.activity,
      new AbortController().signal,
    );
    return assignment;
  }

  /** Reopen the actual retained task journal after interruption, without editing its records. */
  async restart() {
    const { config, goal } = this.task;
    this.task.finish({ kind: 'blocked', reason: 'Controlled interruption', evidence: [] });
    this.task.close();
    const journal = new Coordination(this.root).admit(config.capture.source.remote, goal);
    assert('close' in journal);
    this.task = new HostTask(config, goal, journal);
    this.task.worktree = this.root;
    this.mockCheck();
  }

  /** Preserve each controlled result separately, including the erroneous request's actual passing result. */
  observation(
    activity: 'testing' | 'implementation',
    expected: 'pass' | 'fail',
    status: number,
    contents: string | null = status ? 'not ok 1 - original regression' : 'passed',
    unverified = false,
  ) {
    const log =
      contents === null
        ? this.task.artifact('fixture-check.log')
        : this.task.store('fixture-check.log', contents);
    const check = {
      ...(expected === 'fail' &&
        status > 0 &&
        !unverified && {
          regression: { intent: 'fixed', assertion: 'original regression', status },
        }),
      id: command,
      command: 'npm',
      args: ['test', '--', 'owner'],
      cwd: this.root,
      status,
      log,
      durationMs: 1,
    };
    this.task.note({ check, scope: { owner: 'owner', activity, expected } });
    return check;
  }

  /** Model command outcomes only; Steward expectation admission and durable recovery stay real. */
  private mockCheck() {
    this.t.mock.method(
      this.task,
      'check',
      async (_id: string, _signal: AbortSignal, scope?: { expected?: 'pass' | 'fail' }) => {
        if (this.interrupted) throw new Error('Controlled interruption before the recheck');
        return this.observation(this.activity, scope!.expected!, this.status);
      },
    );
  }
}
