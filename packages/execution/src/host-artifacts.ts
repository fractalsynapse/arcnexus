import type { TaskOutcome } from '../../workflow/src/index.js';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { digest } from './edits.js';
import { join, dirname } from 'node:path';
import type { HostTask } from './index.js';

type Check = { check?: { log?: unknown } };

/** Track scratch files until their authoritative bytes have reached the project database. */
export class HostArtifacts {
  private sequence = 0;
  private readonly pending = new Set<string>();
  private readonly retained = new Set<string>();

  /** Bind scratch locations and retention to the admitted writer. */
  constructor(
    private readonly task: HostTask,
    private readonly directory: string,
  ) {}

  /** Restore available evidence under this exact execution directory only. */
  restoreEvidence() {
    const prefix = this.directory + '/';
    const closeEvidence = this.task
      .observations<{ outcome?: TaskOutcome; artifact?: string }>()
      .flatMap(({ artifact, outcome }) => [
        ...(outcome?.evidence ?? []),
        ...(artifact ? [artifact] : []),
      ]);
    this.task.evidence.push(
      ...new Set(closeEvidence.filter((path) => path.startsWith(prefix) && this.available(path))),
    );
  }

  /** Create the private evidence directory and refuse aliased storage before writing. */
  private prepareDirectory() {
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    if (realpathSync(this.directory) !== this.directory)
      throw new Error('Evidence directory is an alias');
  }

  /** Allocate the scratch path before an operation starts producing its bytes. */
  allocate(name: string) {
    this.prepareDirectory();
    const file = name.replaceAll(/[^a-zA-Z0-9_.-]/g, '-');
    const path = join(this.directory, `${this.task.journal.run}-${++this.sequence}-${file}`);
    this.task.evidence.push(path);
    this.pending.add(path);
    this.task.note({ artifact: path });
    return path;
  }

  /** Resolve retained evidence without assuming that its worker cache survives. */
  available(reference: string) {
    return existsSync(reference) || this.task.journal.hasArtifact(reference);
  }

  /** Recover missing scratch bytes from the retained evidence, never from a caller path. */
  restore(reference: string, expected: string) {
    if (dirname(reference) !== this.directory) throw new Error('Foreign retained artifact');
    const bytes = this.task.journal.readArtifact(reference);
    if (!bytes || digest(bytes) !== expected) throw new Error('Invalid retained artifact');
    if (existsSync(reference)) {
      if (realpathSync(reference) !== reference || !bytes.equals(readFileSync(reference)))
        throw new Error('Changed retained artifact');
    } else {
      this.prepareDirectory();
      writeFileSync(reference, bytes, { mode: 0o600, flag: 'wx' });
    }
  }

  /** Persist already complete bytes before returning their reference. */
  store(name: string, contents: string) {
    const path = this.allocate(name);
    const bytes = Buffer.from(contents);
    writeFileSync(path, bytes, { mode: 0o600, flag: 'wx' });
    this.retain(path, bytes);
    return path;
  }

  /** Retain one immutable artifact and leave its scratch copy available to native tools. */
  retain(reference: string, bytes?: Buffer) {
    if (!this.pending.has(reference) || (!bytes && !existsSync(reference))) return;
    this.task.journal.retainArtifact(reference, bytes ?? readFileSync(reference));
    this.pending.delete(reference);
    this.retained.add(reference);
  }

  /** Persist check logs before their completion becomes visible on the timeline. */
  retainCheck(event: unknown) {
    const value = event as Check & {
      stagingCheck?: { observation?: Check };
      productionCheck?: { observation?: Check };
    };
    const log =
      value.check?.log ??
      value.stagingCheck?.observation?.check?.log ??
      value.productionCheck?.observation?.check?.log;
    if (typeof log === 'string') this.retain(log);
  }

  /** Capture remaining complete artifacts at the outcome boundary. The timeline comes from the journal. */
  finish() {
    for (const reference of this.pending) this.retain(reference);
  }

  /** A terminal delivery may discard disposable copies whose bytes are already committed. */
  discardScratch() {
    for (const reference of this.retained) {
      try {
        rmSync(reference, { force: true });
      } catch (error) {
        this.task.note({ scratchCleanup: { reference, reason: String(error) } });
      }
    }
  }
}
