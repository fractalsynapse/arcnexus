import assert from 'node:assert/strict';
import test from 'node:test';
import { Agent } from '../../../agent/src/index.js';
import type { AgentInspection, TaskContext } from '../../../architecture/src/index.js';
import { refreshArchitecture } from '../../src/architecture-edits.js';
import { NativeObservation } from '../../src/native-observation.js';
import { AdoptionFixture } from '../fixtures/architecture-adoption.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

test('adoption preserves the admitted request and authority observation', async (t) => {
  const fixture = new AdoptionFixture(t);
  fixture.controlAvailability(t);
  const { task } = fixture;
  const agent = new Agent(fixture.architecture);
  const selection = { component: 'service', activity: 'implementation' };
  const input = {
    goal: task.goal,
    assignment: {},
    milestone: {},
    acceptance: [],
    evidence: [],
    worktree: task.worktree,
  };
  await fixture.approve();
  await agent.activate(
    { capture: task.capture, selection, task: input },
    (view) => assertAdoption(fixture, view, input),
    new AbortController().signal,
  );
});

/** Preserve the actual admitted view and journal attribution while the next capture changes. */
async function assertAdoption(f: AdoptionFixture, view: AgentInspection, input: TaskContext) {
  const { task } = f;
  const original = task.capture;
  const before = structuredClone(view);
  const observation = new NativeObservation(task, view, input);
  const history = task.observations<any>().filter(({ nativeStarted }) => nativeStarted);
  assert.equal(history.at(-1).nativeStarted.revision, original.source.revision);
  assert.equal(history.at(-1).nativeStarted.activation, observation.activation);
  const adopted = await refreshArchitecture(task, f.proposal.id, new AbortController().signal);
  assert.equal(adopted, true);
  assert.deepEqual(view, before);
  const retained = task.observations<any>().filter(({ nativeStarted }) => nativeStarted);
  assert.deepEqual(retained, history);
  assert.deepEqual(view.request.options.tools, []);
  const selection = { component: view.component, activity: view.activity };
  const next = new Agent(f.architecture).prepareRequest(task.capture, selection, input);
  const tools = next.request.options.tools.map(({ name }) => name);
  assert.deepEqual(tools, ['service-check']);
  assert.notEqual(task.capture.source.revision, original.source.revision);
  assert.equal(task.config.capture, original);
}
