import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { ActivationTools } from '../../src/activation-tools.js';
import { CheckDependencies } from '../../src/dependencies.js';
import { git } from '../../src/git.js';
import { CheckCacheFixture } from './check-cache.js';

/** Exercise the production checked transform with an explicitly packaged real Prettier. */
export class CheckedFormatterFixture extends CheckCacheFixture {
  readonly original = 'const n={count:1};';
  readonly signal = new AbortController().signal;
  readonly tools: ActivationTools;

  /** Keep the captured checkout empty of dependencies and commit candidate formatter inputs. */
  constructor(t: TestContext) {
    super(t);
    this.packageFormatter();
    writeFileSync(join(this.task.worktree!, 'fixture.txt'), this.original);
    git(this.task.worktree!, 'add', '-A');
    git(
      this.task.worktree!,
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.com',
      'commit',
      '-qm',
      'Formatter candidate',
    );
    this.task.branch = 'formatter-fixture';
    this.tools = new ActivationTools(
      this.task,
      { component: 'owner', activity: 'implementation' },
      { goal: 'Format checked source', assignment: {}, acceptance: [] },
      this.signal,
    );
  }

  /** Package the installed real formatter into a locked local candidate dependency. */
  private packageFormatter() {
    const root = this.task.worktree!;
    const installed = realpathSync(join(process.cwd(), 'node_modules/prettier'));
    const data = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8'));
    execFileSync('tar', ['-czf', join(root, 'prettier.tgz'), '-C', installed, '.']);
    const manifest = {
      name: 'formatter-candidate',
      version: '1.0.0',
      dependencies: { prettier: 'file:prettier.tgz' },
    };
    const integrity =
      'sha512-' +
      createHash('sha512')
        .update(readFileSync(join(root, 'prettier.tgz')))
        .digest('base64');
    writeFileSync(join(root, 'package.json'), JSON.stringify(manifest));
    writeFileSync(
      join(root, 'package-lock.json'),
      JSON.stringify({
        name: manifest.name,
        lockfileVersion: 3,
        packages: {
          '': manifest,
          'node_modules/prettier': {
            version: data.version,
            resolved: 'file:prettier.tgz',
            integrity,
            bin: data.bin,
            engines: data.engines,
          },
        },
      }),
    );
  }

  /** Establish a real successful installation before asking the public checked-edit dispatcher. */
  async prepare() {
    const dependencies = new CheckDependencies(this.task);
    const failure = await dependencies.prepare(this.signal);
    assert.equal(failure, undefined, failure && readFileSync(failure.log, 'utf8'));
    assert(existsSync(join(dependencies.directory, 'prettier/bin/prettier.cjs')));
    assert(!existsSync(join(this.source, 'node_modules')));
    return dependencies.directory;
  }

  /** Invoke the same public mapped handler used by local MCP, without a model provider. */
  format(path = 'fixture.txt', expected = this.digest()) {
    return this.tools.invoke(
      { name: 'checked-edit', handler: 'edit' },
      { path, expected, transform: { format: true } },
    );
  }

  /** Identify the original bytes independently from the checked writer. */
  digest(text = this.original) {
    return createHash('sha256').update(text).digest('hex');
  }

  /** Inspect maintained source independently of formatter stdout and tool receipts. */
  sourceText() {
    return readFileSync(join(this.task.worktree!, 'fixture.txt'), 'utf8');
  }
}
