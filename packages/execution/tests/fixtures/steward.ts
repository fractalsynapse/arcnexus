import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import type { TestContext } from 'node:test';
import {
  requestAuthority,
  requestActivity,
} from '../../../architecture/tests/fixtures/request-authority.js';
import { Coordination } from '../../../coordination/src/index.js';
import { HostTask } from '../../src/index.js';

const implementation = {
  ...requestActivity,
  shell: {
    commands: ['arc-edit', 'arc-question', 'arc-research request', 'npm test'],
    optionalChecks: ['npm test -- owner'],
  },
};

export function stewardCapture(
  root: string,
  owns = ['fixture.txt', 'earlier.txt'],
  foreign = ['other.txt'],
  resources: string[] = [],
  verification?: { after: string; commands: string[] },
): ReturnType<typeof requestAuthority> {
  const owner = {
    id: 'owner',
    owns,
    activityFlow: {
      sequence: ['documentation', 'testing', 'implementation', 'review'],
      requested: ['research'],
      verification,
    },
    activities: {
      documentation: requestActivity,
      testing: implementation,
      implementation: { ...implementation, data: { resources } },
      review: requestActivity,
      research: { ...requestActivity, purpose: 'Investigate evidence' },
    },
  };
  const authority = requestAuthority(owner, supplier(foreign), { resources });
  return { ...authority, source: { ...authority.source, root } };
}

function supplier(foreign: string[]) {
  return {
    activityFlow: { sequence: ['implementation'], requested: [] },
    activities: {
      direct: requestActivity,
      implementation: { ...requestActivity, shell: { commands: ['arc-edit'] } },
    },
    owns: [...foreign, '.arc', 'contracts.yaml'],
  };
}

/** Share an isolated real task journal and write scope across steward boundary scenarios. */
export class StewardFixture {
  readonly task: HostTask;

  /** Bind a private fixture worktree; each consumer closes its task before fixture removal. */
  constructor(
    t: TestContext,
    root: string,
    resources: string[] = [],
    verification?: Parameters<typeof stewardCapture>[4],
  ) {
    const capture = stewardCapture(root, undefined, undefined, resources, verification);
    const goal = 'Exercise failed steward check correction';
    const journal = new Coordination(root).admit(capture.source.remote, goal);
    assert('close' in journal);
    this.task = new HostTask(
      { capture, common: root, executable: '', base: 'staging', fresh: true, storage: root },
      goal,
      journal,
    );
    this.task.worktree = root;
    t.mock.method(this.task, 'cleanup', () => {});
    t.after(() => rmSync(root, { recursive: true, force: true }));
  }
}

/** Invoke the checked CLI service with the same serialized input used by the Bash client. */
export async function checkedEdit(
  tools: import('../../src/activation-tools.js').ActivationTools,
  fields: object,
) {
  const command = tools.commands().get('arc-edit');
  assert(command);
  const result = await command([JSON.stringify(fields)]);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout) as unknown;
}
