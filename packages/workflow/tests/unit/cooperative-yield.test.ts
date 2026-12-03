import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { consumer } from '../fixtures/cooperative-yield.js';

export const suite = { owner: 'workflow', level: 'unit', tags: ['regression'] } as const;

test('the public yield declarations accept retained consumers and reject terminal confusion', () => {
  const path = resolve('packages/workflow/tests/fixtures/yield-consumer.ts');
  const config = ts.readConfigFile('tsconfig.json', ts.sys.readFile);
  assert.equal(config.error, undefined);
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, process.cwd());
  assert.deepEqual(parsed.errors, []);
  const options = { ...parsed.options, noEmit: true };
  const host = ts.createCompilerHost(options);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (file, language, onError, fresh) =>
    file === path
      ? ts.createSourceFile(file, consumer, language, true)
      : read(file, language, onError, fresh);
  const program = ts.createProgram([path], options, host);
  const diagnostics = ts.getPreEmitDiagnostics(program);
  assert.deepEqual(
    diagnostics.map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')),
    [],
    'Coordination must be able to consume the historical Workflow boundary through its public entry',
  );
});
