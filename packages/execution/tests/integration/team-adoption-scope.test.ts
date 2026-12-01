import assert from 'node:assert/strict';
import test from 'node:test';
import { Agent } from '../../../agent/src/index.js';
import { refreshArchitecture } from '../../src/architecture-edits.js';
import { NativeObservation } from '../../src/native-observation.js';
import { AdoptionFixture } from '../fixtures/architecture-adoption.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

test('an admitted request and its original authority observation survive approved adoption', async (t) => {
  const fixture = new AdoptionFixture(t);
  fixture.controlAvailability(t);
  const { task } = fixture;
  const original = task.capture;
  const agent = new Agent(fixture.architecture);
  const selection = { component: 'service', activity: 'implementation' };
  const input = { goal: task.goal, assignment: {}, milestone: {}, acceptance: [], evidence: [], worktree: task.worktree };
  await fixture.approve();
  await agent.activate({ capture: original, selection, task: input }, async (view) => {
    const before = structuredClone(view);
    const observation = new NativeObservation(task, view, input);
    const history = task.observations<any>().filter(({ nativeStarted }) => nativeStarted);
    assert.equal(history.at(-1).nativeStarted.revision, original.source.revision);
    assert.equal(history.at(-1).nativeStarted.activation, observation.activation);
    assert.equal(await refreshArchitecture(task, fixture.proposal.id, new AbortController().signal), true);
    assert.deepEqual(view, before);
    assert.deepEqual(task.observations<any>().filter(({ nativeStarted }) => nativeStarted), history);
    assert.deepEqual(view.request.options.tools, []);
    const next = agent.prepareRequest(task.capture, selection, input);
    assert.deepEqual(next.request.options.tools.map(({ name }) => name), ['service-check']);
    assert.notEqual(task.capture.source.revision, original.source.revision);
    assert.equal(task.config.capture, original);
  }, new AbortController().signal);
});
