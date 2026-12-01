import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { team } from '../../../team/src/index.js';
import { ActivationTools } from '../../src/activation-tools.js';
import { ForeignHandoffScenario, requester, supplier } from '../fixtures/foreign-handoff.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

/**
 * Real capture, SQLite, Git checkpoints and mapped MCP handoff establish authority.
 * Controlled model/check replies prove host behavior, not live model compliance.
 * A supplier-grants-scope defect must fail the foreign-write rejection, while
 * receipt equality and exact caller identity reject rollback or authority transfer.
 */
test('captured Team supplier requests preserve requester edit authority and acknowledged work', async (t) => {
  const scenario = new ForeignHandoffScenario(t);
  const members = Object.values(scenario.task.capture.components);
  const owner = team.ownerFor(members, 'fixture.txt');
  const foreign = team.ownerFor(members, 'other.txt');
  assert.equal(owner.kind, 'owned');
  assert.equal(owner.owner?.id, requester.owner);
  assert.equal(foreign.kind, 'owned');
  assert.equal(foreign.owner?.id, supplier.owner);
  assert.deepEqual(team.ownerFor(members, 'other.txt'), foreign);
  assert.equal((await scenario.run()).kind, 'repair');
  scenario.mode = 'handoff';
  const outcome = await scenario.run();
  assert(outcome.kind === 'supplier');
  assert.equal(outcome.owner, foreign.owner?.id);
  scenario.schedule(outcome);
  await refuseForeignEdit(scenario);
});

/** Resume the original requester after recorded handoff without borrowing supplier scope. */
async function refuseForeignEdit(scenario: ForeignHandoffScenario) {
  const input = scenario.contexts.at(-1)!;
  const selection = { component: requester.owner, activity: 'implementation' };
  const actions = new ActivationTools(scenario.task, selection, input, scenario.signal);
  const receipt = scenario.receipt;
  const history = scenario.task.history();
  await assert.rejects(
    actions.invoke(
      { name: 'checked-edit', handler: 'edit' },
      { path: 'other.txt', expected: null, content: 'Unauthorized supplier change\n' },
    ),
    /other.txt/,
  );
  assert(!existsSync(join(scenario.workspace, 'other.txt')));
  assert.equal(scenario.receipt, receipt);
  scenario.assertRetained();
  assert.deepEqual(scenario.task.history(), history);
  assert.deepEqual(input.acceptance, requester.criteria);
  assert.equal((input.milestone as { id: string }).id, requester.id);
  assert.deepEqual(actions.finish({ kind: 'completed' }), {
    kind: 'completed',
    edits: [],
    checks: [],
  });
}
