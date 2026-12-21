import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const resultMount = '/arc-results';

/** Private copies last only for the caller's activation. The journal retains the response. */
export class ResultEvidence {
  private readonly files = new Map<string, string>();
  private directory?: string;

  /** Create outside the exported source and mount read-only in the activation's Bash. */
  storage() {
    return (this.directory ??= mkdtempSync(join(tmpdir(), 'arc-results-')));
  }

  /** Put the complete locator before any untrusted or potentially long output. */
  retain(call: string, text: string, mounted: boolean) {
    const uri = 'arcnexus-result://activation/' + call;
    const file = join(this.storage(), call);
    writeFileSync(file, text, { flag: 'wx', mode: 0o400 });
    this.files.set(uri, file);
    const reference = {
      uri,
      ...(mounted && { readOnlyBashPath: resultMount + '/' + call }),
      bytes: Buffer.byteLength(text),
      sha256: createHash('sha256').update(text).digest('hex'),
    };
    return { type: 'text' as const, text: JSON.stringify(reference) };
  }

  /** Never interpret a submitted URI as a path or follow a reference across activations. */
  read(uri: string) {
    const file = this.files.get(uri);
    if (!file) throw new Error('Result unavailable in this activation');
    return { contents: [{ uri, text: readFileSync(file, 'utf8') }] };
  }

  /** Remove scratch copies after the last accepted request drains. */
  close() {
    this.files.clear();
    if (this.directory) rmSync(this.directory, { recursive: true, force: true });
  }
}
