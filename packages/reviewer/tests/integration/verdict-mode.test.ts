import assert from 'node:assert/strict';
import test from 'node:test';
import { Architecture, reportSchema } from '../../../architecture/src/index.js';
import { verdictResponseSchema } from '../../../verification/src/index.js';

export const suite = { owner: 'reviewer', level: 'integration', tags: ['regression'] } as const;

test('RVR-1 captured reviewer assessments keep the report envelope except at the verdict gate', () => {
  const architecture = new Architecture();
  const capture = architecture.capture(process.cwd());
  const reviewer = capture.components.reviewer;
  const council = capture.project.council.find(
    ({ component, activity }) => component === 'reviewer' && activity === 'security',
  );
  assert.ok(reviewer && council);
  assert.ok(reviewer.activityFlow.requested.includes('security'));

  const report = architecture.request(capture, council);
  assert.deepEqual(report.request.options.outputSchema, reportSchema());

  const gate = architecture.request(capture, council, {
    outputSchema: verdictResponseSchema(false),
  });
  assert.deepEqual(gate.request.options.outputSchema, verdictResponseSchema(false));
  assert.notDeepEqual(gate.request.options.outputSchema, reportSchema());
  assert.doesNotMatch(JSON.stringify(gate.request.options.outputSchema), /research-report/);
});
