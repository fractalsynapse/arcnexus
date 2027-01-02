import assert from 'node:assert/strict';
import test from 'node:test';
import { hostAssignments } from '../../src/host-assignments.js';
import { notifyProjectSettingsChanged } from '../../src/settings-events.js';

export const suite = { owner: 'platform', level: 'unit', tags: ['regression'] } as const;

const notice = {
  id: '891c6289-dbe8-4b85-87c0-0193fa2dc0d1',
  project: '092ecb3e-0782-4afd-80d4-1b03ff1fab83',
  revision: '58d1237a3121a082023b6b14f831bc4dba73d356',
  state: 'queued',
  priority: 'focused',
  ordinal: '1',
  yieldable: false,
  parallel: false,
};

function fixture() {
  const limit = { value: 1 };
  const controller = new AbortController();
  const catalog = {
    list: async () => [{ id: notice.project, remote: 'r' }],
    agentConcurrency: async () => ({ agentConcurrency: limit.value }),
  };
  const requests = {
    watch: async () => ({
      next: () => new Promise<IteratorResult<never>>(() => {}),
      return: async () => ({ done: true as const, value: undefined as never }),
    }),
    loadAssignments: async () => [notice],
  };
  const binding = { operator: 'op', assigned: () => ['r'] };
  const assignments = hostAssignments(
    catalog as never,
    requests as never,
    binding as never,
  )('provider', controller.signal);
  return { assignments, limit, controller };
}

test('project concurrency changes re-yield queued assignments with the new limit', async (t) => {
  const { assignments, limit, controller } = fixture();
  t.after(() => controller.abort());
  const first = await assignments.next();
  assert.equal((first.value as { agentConcurrency: number }).agentConcurrency, 1);
  limit.value = 4;
  notifyProjectSettingsChanged();
  const next = await assignments.next();
  assert.equal((next.value as { agentConcurrency: number }).agentConcurrency, 4);
});
