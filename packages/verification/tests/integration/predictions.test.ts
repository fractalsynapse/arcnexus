import * as verification from '../../src/index.js';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { textDigest } from '../../../foundation/src/index.js';
import type { CommandObservation } from '../../../execution/src/index.js';
import { confirmedRegression, reconciledRegression } from '../../src/index.js';

export const suite = { owner: 'verification', level: 'integration', tags: ['regression'] } as const;
const expected = { intent: 'ordering', assertion: 'wrong order', status: 1 };

function report(names: string[]) {
  const points = names.map(
    (name, index) => `not ok ${index + 1} - ${name}
  ---
  location: '/tests/${name}.js:1:1'
  failureType: testCodeFailure
  code: ERR_ASSERTION
  error: wrong order
  expected: true
  actual: false
  operator: strictEqual
  ...`,
  );
  return [
    'TAP version 13',
    ...points,
    '1..' + names.length,
    '# tests ' + names.length,
    '# suites 0',
    '# pass 0',
    '# fail ' + names.length,
    '# cancelled 0',
    '# skipped 0',
    '# todo 0',
    '# duration_ms 1',
    '',
  ].join('\n');
}

function evidence(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'predictions-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const observation = writer(root);
  const combined = report(['first', 'second']);
  const pending = { ...observation('pending', combined), expected: undefined };
  const first = observation('one', report(['first']), 'suite', 'before');
  const second = observation('two', report(['second']), 'subset');
  return { pending, first, second, combined, observation };
}

test('VI-9 only a fresh observation of the exact union can confirm a repaired prediction', (t) => {
  const { pending, first, second, observation } = evidence(t);
  const prior = [first, second];
  const fresh = observation('fresh', report(['second', 'first']).replaceAll(':1:1', ':3:2'));
  assert.equal(confirmedRegression(fresh, expected, [...prior, pending]), undefined);
  assert.deepEqual(reconciledRegression(pending, prior), expected);
  assert.deepEqual(reconciledRegression(pending, prior, fresh), expected);
  assert.equal(reconciledRegression(pending, prior, { ...pending, expected }), undefined);
  assert.equal(pending.expected, undefined);
});

test('VI-9 refuse incomplete, unrelated or weakened prediction evidence', (t) => {
  const { pending, first, second, combined, observation } = evidence(t);
  for (const other of [
    first,
    { ...second, digest: 'changed' },
    { ...second, status: null },
    { ...second, expected: { ...expected, intent: 'different' } },
    { ...second, inputs: { ...second.inputs, authority: 'different' } },
  ])
    assert.equal(reconciledRegression(pending, [first, other]), undefined);
  for (const text of [
    report(['first']),
    report(['first', 'first']),
    report(['first', 'second', 'third']),
    combined.replace('actual: false', 'actual: true'),
    combined.replace('skipped 0', 'skipped 1'),
    combined.replace('fail 2', 'fail 1'),
    combined.replace('ERR_ASSERTION', 'ERR_OTHER'),
    combined.replace('1..2', '1..3'),
  ])
    assert.equal(
      reconciledRegression(pending, [first, second], observation('fresh', text)),
      undefined,
    );
  rmSync(first.log);
  assert.equal(reconciledRegression(pending, [first, second]), undefined);
});

function writer(root: string) {
  return function observation(
    logName: string,
    text: string,
    command = 'suite',
    source = 'current',
  ): CommandObservation {
    const log = join(root, logName);
    writeFileSync(log, text);
    return {
      command,
      cwd: '/tests',
      inputs: {
        source,
        authority: 'catalog',
        runtime: 'host',
        dependencies: 'installed',
        scripts: 'none',
        parser: 'bash',
        services: 'none',
      },
      expected,
      status: 1,
      durationMs: 1,
      log,
      digest: textDigest(text),
    };
  };
}

function rebuiltRunner(t: TestContext) {
  const { pending, first, second, combined, observation } = evidence(t);
  const image = (hex: string) => 'sha256:' + hex.repeat(64);
  const stack = {
    service: 'runner',
    source: 'current',
    images: { runner: image('a'), store: image('b') },
  };
  const original = { ...pending, stack };
  const prior = [{ ...first, stack: { ...stack, source: 'before' } }, second];
  const text = (body: string) =>
    body + '\nArcNexus command exit 0badfeef-7247-463d-8da2-0ef320c9c601 1\n';
  for (const e of [original, prior[0]!]) {
    const raw = text(e === original ? combined : report(['first']));
    writeFileSync(e.log, raw);
    e.digest = textDigest(raw);
  }
  const admitted = { base: image('c'), image: image('c') };
  const rerun = observation('rerun', text(combined));
  const updated = { ...stack, images: { ...stack.images, runner: image('d') } };
  const fresh = {
    ...rerun,
    inputs: { ...rerun.inputs, runtime: JSON.stringify(admitted) },
    stack: updated,
  };
  return { original, prior, fresh, admitted, image, updated };
}

test('VI-9 a new admitted Host may rebuild its runner but cannot substitute a supporting service', (t) => {
  const { original, prior, fresh, admitted, image, updated } = rebuiltRunner(t);
  assert.deepEqual(reconciledRegression(original, prior, fresh, admitted), expected);
  assert.equal(reconciledRegression(original, prior, fresh), undefined);
  assert.equal(
    reconciledRegression(original, prior, fresh, { ...admitted, image: image('e') }),
    undefined,
  );
  for (const images of [
    { ...updated.images, store: image('e') },
    { runner: image('d') },
    { ...updated.images, runner: 'unverified' },
  ])
    assert.equal(
      reconciledRegression(original, prior, { ...fresh, stack: { ...updated, images } }, admitted),
      undefined,
    );
});

test('VI-9 combined proof preserves distinct accepted criteria and diagnoses a changed case', (t) => {
  const { first, observation } = evidence(t);
  const other = { ...expected, intent: 'retention', assertion: 'lost value' };
  const alternate = report(['retained']).replace('wrong order', other.assertion);
  const second = { ...observation('second', alternate, 'subset'), expected: other };
  const text = report(['retained', 'first']).replace('wrong order', other.assertion);
  const pending = { ...observation('whole', text), expected: undefined };
  const fresh = observation('new', text);
  const prior = [second, first];
  const decide = (candidate: CommandObservation, criteria = ['ordering', 'retention']) =>
    verification.reviewPredictions(pending, prior, candidate, undefined, criteria);
  const result = decide(fresh);
  assert.deepEqual(result.prediction, expected);
  assert.deepEqual(result.cases.map((c) => c.intent).sort(), ['ordering', 'retention']);
  assert.equal(decide(fresh, ['ordering']).reason, 'criterion');
  const changed = decide(observation('changed', text.replace('actual: false', 'actual: true')));
  assert.equal(changed.reason, 'assertion');
  assert.match(JSON.stringify(changed.actual), /retained/);
  assert.equal(changed.prediction, undefined);
  assert.equal(
    decide({ ...fresh, inputs: { ...fresh.inputs, authority: 'other' } }).reason,
    'authority',
  );
  assert.equal(decide({ ...fresh, status: null }).reason, 'status');
});
