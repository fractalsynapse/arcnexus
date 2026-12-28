import type { TestContext } from 'node:test';
import type { HostTask } from '../../src/index.js';

/** Pair observed provisioning with the deployed binding and a foreign owner. */
export function probeFixture(task: HostTask, t: TestContext, owner: string, missing = false) {
  const image = 'sha256:' + '1'.repeat(64);
  task.config.runtime = { image, base: image };
  task.config.testStackSocket = '/private/runner';
  const binding = {
    owner,
    activity: 'testing',
    mode: 'regression',
    command: 'npm test -- ' + owner,
  };
  const unrelated = { ...binding, owner: 'other' };
  const old = process.env.ARC_HOST_SUPERVISED_CHECKS;
  t.after(() => {
    if (old === undefined) delete process.env.ARC_HOST_SUPERVISED_CHECKS;
    else process.env.ARC_HOST_SUPERVISED_CHECKS = old;
  });
  process.env.ARC_HOST_SUPERVISED_CHECKS = JSON.stringify(missing ? [] : [binding, unrelated]);
  const observed = {
    revision: task.capture.source.revision,
    execution: task.taskID,
    receipt: 'receipt',
    image,
    bindings: [binding, unrelated],
  };
  Object.defineProperty(task.journal, 'stagingReceipt', { value: 'receipt' });
  return { observed, binding };
}
