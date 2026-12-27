import { fixtureBash } from '../../../architecture/tests/fixtures/activity.js';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import {
  requestAuthority,
  requestActivity,
} from '../../../architecture/tests/fixtures/request-authority.js';
import { Coordination } from '../../../coordination/src/index.js';

import { git } from '../../src/git.js';
import { HostTask } from '../../src/index.js';

export const fixtureCommand = 'node probe.cjs';
export const fixtureRegression = 'node --test-reporter=tap probe.cjs';

/** Model actual clean task worktrees and durable, controlled check observations across admission. */
export class CheckCacheFixture {
  readonly base = mkdtempSync(join(tmpdir(), 'arcnexus-check-input-'));
  readonly source = join(this.base, 'source');
  readonly scope = { owner: 'owner', activity: 'implementation', expected: 'pass' } as const;
  task: HostTask;
  private generation = 0;

  /** Keep source, worktree and journal storage separate, as production does. */
  constructor(
    t: TestContext,
    probe?: string,
    private readonly variants: string[] = [],
    private readonly replay = false,
  ) {
    mkdirSync(this.source);
    git(this.source, 'init', '-q');
    writeFileSync(join(this.source, 'fixture.txt'), 'original');
    writeFileSync(join(this.source, '.gitignore'), 'node_modules/\n');
    if (probe !== undefined) writeFileSync(join(this.source, 'probe.cjs'), probe);
    this.commit(this.source);
    this.task = this.open(git(this.source, 'rev-parse', 'HEAD'));
    t.after(() => {
      this.task.close();
      rmSync(this.base, { recursive: true, force: true });
    });
  }

  /** Reconstruct the same checkpoint at a different path through a new journal admission. */
  restart() {
    const head = git(this.task.worktree!, 'rev-parse', 'HEAD');
    this.task.finish({ kind: 'blocked', reason: 'Controlled restart', evidence: [] });
    this.task.close();
    git(this.source, 'worktree', 'remove', '--force', this.task.worktree!);
    this.task = this.open(head);
  }

  /** Change a real checkpoint instead of pretending a journal label changes its inputs. */
  change() {
    writeFileSync(join(this.task.worktree!, 'fixture.txt'), 'changed');
    this.commit(this.task.worktree!);
  }

  /** Create a new execution session with explicit generic fixture authority. */
  private open(head: string) {
    const worktree = join(this.base, `worktree-${this.generation++}`);
    git(this.source, 'worktree', 'add', '--detach', worktree, head);
    const capture = this.capture();
    const storage = join(this.base, 'state');
    const journal = new Coordination(storage).admit(capture.source.remote, 'Verify check inputs');
    assert('close' in journal);
    const task = new HostTask(
      {
        capture,
        storage,
        common: join(this.source, '.git'),
        executable: '',
        base: 'staging',
        fresh: true,
        runtime: { image: 'fixture', base: 'test' },
      },
      'Verify check inputs',
      journal,
    );
    task.worktree = worktree;
    return task;
  }

  /** Capture explicit fixture authority separately from writer and worktree lifecycle. */
  private capture() {
    const authority = requestAuthority(
      {
        id: 'owner',
        owns: ['fixture.txt', 'probe.cjs', 'tests', 'src', 'packages/example'],
        activityFlow: this.replay
          ? {
              sequence: ['testing', 'implementation', 'review'],
              requested: [],
              verification: { after: 'review', commands: [fixtureRegression] },
            }
          : activityFlow,
        activities: this.checkActivities(),
      },
      {},
      { bash: fixtureBash(), ownerProbes: { 'npm run probe': 'npm run probe -- {owner}' } },
    );
    return {
      ...authority,
      source: {
        ...authority.source,
        root: this.source,
        revision: git(this.source, 'rev-parse', 'HEAD'),
      },
    };
  }

  /** Give both check phases their captured commands and the distinct optional tool. */
  private checkActivities() {
    const activity = {
      ...requestActivity,
      shell: { commands: ['node', 'arc-edit'] },
      verification: this.replay ? [] : [fixtureCommand],
    };
    return {
      implementation: {
        ...activity,
        shell: { commands: [...activity.shell.commands, 'npm run probe'] },
        verification: this.replay ? [] : [fixtureCommand, ...this.variants],
      },
      ...(this.replay && { review: requestActivity }),
      testing: {
        ...activity,
        shell: {
          optionalChecks: this.variants.length ? this.variants : [fixtureRegression],
          commands: [...activity.shell.commands, 'arc-expect'],
        },
      },
    };
  }

  /** Commit fixture inputs with a fixed local identity and no global Git configuration. */
  commit(directory: string) {
    git(directory, 'add', '-A');
    git(
      directory,
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.com',
      'commit',
      '-qm',
      'Fixture checkpoint',
    );
  }
}

const activityFlow = {
  sequence: ['testing', 'implementation'],
  requested: [],
  sequences: {
    review: {
      contractOnly: true,
      purpose: 'Verify a protected proposal',
      sequence: ['implementation'],
    },
  },
};
