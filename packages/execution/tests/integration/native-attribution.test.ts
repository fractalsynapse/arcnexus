import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import { RoundConsumptionFixture } from '../fixtures/round-consumption.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

const input = 'repair café 🛠';

type StartEvent = {
  nativeStarted?: {
    request: string;
    inputBytes: number;
    model: string;
    component: string;
    activity: string;
    profile: string;
  };
};
/** Invoke the native boundary through an actual catalog before provider failure. */
async function scenario(t: TestContext, component: string, activity: string) {
  const { task, agent } = await new RoundConsumptionFixture(t).nativeSession(t);
  task.config.executable = '/usr/bin/false';
  await assert.rejects(
    task.activate(
      agent,
      { component, activity },
      {
        milestone: { id: 'native' },
        acceptance: [{ id: 'evidence', description: 'Retain native events' }],
        assignment: { localRepair: { reason: input } },
      },
      new AbortController().signal,
    ),
    /Codex activation failed/,
  );
  const records = task.observations<StartEvent>();
  const start = records.find((event) => event.nativeStarted)?.nativeStarted;
  assert(start);
  const request = JSON.parse(readFileSync(start.request, 'utf8')).input;
  assert(request.includes(input));
  assert(Buffer.byteLength(request, 'utf8') > request.length);
  assert.equal(start.inputBytes, Buffer.byteLength(request, 'utf8'));
  return start;
}

for (const [component, activity, model] of [
  ['direction', 'planning', 'gpt-6-luna'],
  ['work', 'implementation', 'gpt-6.2-sol'],
] as const) {
  test(`native invocation records ${component}/${activity} bytes before provider failure`, async (t) => {
    const start = await scenario(t, component, activity);
    assert.partialDeepStrictEqual(start, { component, activity, model, profile: component });
  });
}
