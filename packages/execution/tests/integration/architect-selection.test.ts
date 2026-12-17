import assert from 'node:assert/strict';
import test from 'node:test';
import { AssessmentFixture } from '../fixtures/assessment.js';
import type { HostTask } from '../../src/index.js';
import { architectInvocation, architectBinding } from '../../../architecture/src/index.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

const signal = new AbortController().signal;

test('ARC-20 directs feedback to its bound activity and preserves general mode on correction', async (t) => {
  const fixture = new AssessmentFixture(t);
  const task = fixture.parent;
  const binding = task.capture.project.architect!;
  Object.assign(binding, { feedbackActivity: 'focused' });
  const selected: string[] = [];
  t.mock.method(task, 'activate', async (...[, actor]: Parameters<HostTask['activate']>) => {
    selected.push(actor.activity);
    return fixture.noChange();
  });
  await fixture.architecture.propose(fixture.agent, task, 'new feedback', signal);
  assert.deepEqual(selected, ['focused']);
  const initial = architectInvocation(task, '   ');
  assert.deepEqual(initial.architect, { component: 'architecture', activity: 'updating' });
  assert.deepEqual(architectBinding(task.capture.project, 'focus'), {
    component: 'architecture',
    activity: 'focused',
  });
  task.note({ architectureExecution: { revision: task.capture.source.revision, ...initial } });
  assert.deepEqual(architectInvocation(task, 'review correction'), initial);
  await fixture.architecture.propose(fixture.agent, task, 'review correction', signal);
  assert.deepEqual(selected, ['focused', 'updating']);
});

test('ARC-20 selects only approved Architect entries and keeps the original through repair', async (t) => {
  const fixture = new AssessmentFixture(t);
  const task = fixture.parent;
  Object.assign(task.capture.project.architect!, {
    feedbackActivity: 'focused',
    selections: { survey: 'updating', revise: 'focused' },
  });
  for (const key of ['toString', '__proto__', 'implementation'])
    assert.throws(() => architectInvocation(task, undefined, key), /Unknown Architect/);
  assert.equal(architectInvocation(task, undefined, 'revise').mode, 'focused');
  const selected = architectInvocation(task, 'compare', 'survey');
  assert.deepEqual(selected, {
    selection: 'survey',
    mode: 'general',
    architect: { component: 'architecture', activity: 'updating' },
  });
  task.note({ architectureExecution: { revision: task.capture.source.revision, ...selected } });
  t.mock.method(task, 'activate', async (...[, actor]: Parameters<HostTask['activate']>) => {
    assert.equal(actor.activity, 'updating');
    return fixture.noChange();
  });
  assert.deepEqual(architectInvocation(task, 'correction'), selected);
  await fixture.architecture.propose(fixture.agent, task, 'correction', signal);
});
