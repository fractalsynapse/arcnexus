import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import { CheckCacheFixture, fixtureCommand } from '../fixtures/check-cache.js';

export const suite = {
  owner: 'execution',
  level: 'integration',
  tags: ['native', 'regression'],
} as const;
const native = { skip: process.env.ARCNEXUS_NATIVE_TESTS !== '1' };
const consume = fixtureCommand + ' consume';
const foreign = fixtureCommand + ' other';
const probe = `
const fs=require('node:fs');
if(!process.argv[2]) {
 fs.mkdirSync('out',{recursive:true});
 fs.writeFileSync('out/value',fs.readFileSync('fixture.txt'));
} else if(fs.existsSync('out/value')){
 require('node:assert/strict').throws(()=>fs.writeFileSync('out/value','edited'));
 console.log(fs.readFileSync('out/value','utf8'));
} else console.log('cold');
`;

function setup(t: TestContext, extra = '') {
  const f = new CheckCacheFixture(t, probe + extra, [consume, foreign]);
  const { capture } = f.task;
  const buildOutput = { command: fixtureCommand, directory: 'out', consumers: [consume] };
  const capabilities = { ...capture.project.capabilities, buildOutput };
  f.task.capture = { ...capture, project: { ...capture.project, capabilities } };
  const run = (id: string) => f.task.check(id, t.signal, f.scope);
  const read = async (id: string) => {
    const result = await run(id);
    const log = readFileSync(result.log, 'utf8').trim();
    assert.equal(result.status, 0, log);
    return log;
  };
  return { f, run, read };
}

test(
  'VI-6 independent sandbox checks share only declared, matching immutable build outputs',
  native,
  async (t) => {
    const { f, run, read } = setup(t);
    assert.equal((await run(fixtureCommand)).status, 0);
    assert.equal(await read(foreign), 'cold');
    assert.equal(await read(consume), 'original');
    f.change();
    assert.equal(await read(consume), 'cold');
  },
);

for (const effect of ['process.exitCode=1', "fs.symlinkSync('/etc/passwd','out/link')"]) {
  test('VI-6 no output survives a failed or unsafe producer ' + effect, native, async (t) => {
    const { run, read } = setup(t, 'if(!process.argv[2]) ' + effect);
    await run(fixtureCommand);
    assert.equal(await read(consume), 'cold');
  });
}
