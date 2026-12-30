import assert from 'node:assert/strict';
import test from 'node:test';
import type { Capture } from '../../src/index.js';
import { activityGuidance } from '../../src/activity-guidance.js';

export const suite = { owner: 'architecture', level: 'unit', tags: ['regression'] } as const;

function localWork(actor: string, role: string) {
  const guide = {
    capture: {} as Capture,
    requester: 'team',
    actor,
    role,
    requestedActivity: () => undefined,
  };
  return activityGuidance(guide, []).localWork;
}

test('local work guidance matches the actor and role instead of inviting read-only edits', () => {
  assert.equal(
    localWork('steward', 'systems-engineer'),
    'Correct local defects in this assignment.',
  );
  assert.equal(localWork('steward', 'designer'), 'Correct local defects in this assignment.');
  assert.equal(
    localWork('steward', 'technical-writer'),
    'Correct local defects in this assignment.',
  );
  assert.match(localWork('director', 'director') ?? '', /Plan the assigned goal/);
  assert.match(localWork('reviewer', 'reviewer') ?? '', /Assess the assigned specialty/);
  assert.match(localWork('steward', 'self-reviewer') ?? '', /self-review is read-only/);
  assert.match(localWork('steward', 'researcher') ?? '', /do not edit project files/);
  assert.match(localWork('steward', 'reflector') ?? '', /do not change files/);
  assert.match(localWork('steward', 'architect') ?? '', /do not change files/);
  assert.match(localWork('steward', 'planner') ?? '', /Refine the assigned goal inventory/);
});
