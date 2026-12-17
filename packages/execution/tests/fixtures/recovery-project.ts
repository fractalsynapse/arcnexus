import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse, stringify } from 'yaml';
import { mapping } from '../../../architecture/tests/fixtures/activity.js';
import { RoundConsumptionFixture } from './round-consumption.js';

const catalog = '.arc/architecture';

/** Share the committed recovery project and its real local relay across publication and recovery. */
export class RecoveryProject extends RoundConsumptionFixture {
  private additional = 'node --help';

  /** Commit the initial steward grant and any required native verification. */
  protected configure(check?: { script: string; owner: boolean | 'staging' }) {
    const work = this.definition('components/work');
    work.owns = ['baseline', 'checked.txt', 'staging.txt'];
    if (check) {
      work.owns.push('recovery-check.mjs', 'after-merge.txt', 'later.txt');
      this.write('recovery-check.mjs', check.script);
      const project = this.definition('project');
      project.checks.acceptance = ['node recovery-check.mjs original'];
      this.write(catalog + '/project.yaml', project);
      this.additional = 'node recovery-check.mjs current';
    }
    const verification = check?.owner
      ? ['node recovery-check.mjs ' + (check.owner === 'staging' ? 'staging' : 'original')]
      : [];
    work.activities.implementation = {
      ...work.activities.implementation,
      ...mapping,
      instructions: 'Preserve original acceptance',
      shell: { commands: ['arc-edit', 'arc-question', ...(verification.length ? ['node'] : [])] },
      verification,
    };
    this.write(catalog + '/components/work.yaml', work);
    this.git('add', '.');
    this.git('commit', '-m', 'Explicit prepared recovery activity');
    this.installRecovery();
  }

  /** Bind the compiled provider outside the controlled source tree. */
  private installRecovery() {
    const source = readFileSync(
      new URL('./prepared-recovery-provider.js', import.meta.url),
      'utf8',
    );
    const executable = join(this.root, '.git', 'prepared-provider.mjs');
    writeFileSync(executable, source.replace(/^#![^\n]*/, '#!' + process.execPath), {
      mode: 0o700,
    });
    this.write('.git/bindings.yaml', { schemaVersion: 1, tools: { codex: executable } });
  }

  /** Advance staging with an additional command grant and a new required check. */
  advance(path = 'staging.txt', content = 'independent staging contribution\n') {
    const oldBase = this.git('rev-parse', 'HEAD');
    const checkpoint = this.git('rev-parse', '7-task');
    this.write(path, content);
    const owner = this.definition('components/work');
    const commands = owner.activities.implementation.shell.commands;
    const grant = path === 'later.txt' ? 'cat' : 'ls';
    if (!commands.includes(grant)) commands.push(grant);
    this.write(catalog + '/components/work.yaml', owner);
    const project = this.definition('project');
    if (!project.checks.acceptance.includes(this.additional))
      project.checks.acceptance.push(this.additional);
    this.write(catalog + '/project.yaml', project);
    this.git('add', '.');
    this.git('commit', '-m', 'Advance accepted staging capture');
    return { oldBase, checkpoint, staging: this.git('rev-parse', 'HEAD') };
  }

  /** Read a catalog entry before committing a staging adjustment. */
  protected definition(path: string) {
    return parse(readFileSync(join(this.root, catalog, path + '.yaml'), 'utf8'));
  }

  /** Write only within the disposable fixture repository. */
  protected write(path: string, data: unknown) {
    mkdirSync(dirname(join(this.root, path)), { recursive: true });
    writeFileSync(join(this.root, path), typeof data === 'string' ? data : stringify(data));
  }
}
