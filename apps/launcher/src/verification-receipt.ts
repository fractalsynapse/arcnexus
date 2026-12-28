import { randomUUID } from 'node:crypto';
import {
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
  mkdirSync,
  realpathSync,
  unlinkSync,
} from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { textDigest } from '../../../packages/foundation/src/index.js';
import type { StackRequest } from '../../../packages/execution/src/test-stack-protocol.js';

type Verification = Extract<StackRequest, { action: 'verify' }>;
type Result = { status: number; output: string };
export type Docker = (args: string[], signal: AbortSignal) => Promise<Result>;
const pending = z.strictObject({ key: z.hash('sha256'), token: z.uuid(), id: z.hash('sha256') });
const saved = z.strictObject({ status: z.int(), output: z.string(), digest: z.hash('sha256') });
type Guest = z.infer<typeof pending>;

/** Persist launcher-only evidence outside every source snapshot and guest mount. */
export class VerificationReceipt {
  private directory: string;
  private active: string;

  /** Scope interrupted guest lookup to the receipt's managed worker. */
  constructor(
    storage: string,
    label: string,
    private docker: Docker,
  ) {
    this.directory = join(storage, 'verification-receipts', textDigest(label));
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    if (realpathSync(this.directory) !== this.directory)
      throw Error('Unsafe verification receipts');
    this.active = join(this.directory, 'active');
  }

  /** Exclude the ephemeral checkout directory while binding its actual contents. */
  key(input: Verification, image: string) {
    return textDigest(
      JSON.stringify([
        input.attempt ?? randomUUID(),
        image,
        input.command,
        input.source.digest,
        input.dependencies,
        input.supervision,
        input.assignment,
      ]),
    );
  }

  /** Bind an exact immutable guest before starting it. */
  start(guest: Guest) {
    this.write(this.active, guest);
  }

  /** Ignore stale or damaged retained bytes. */
  read(key: string): Result | undefined {
    const path = join(this.directory, key);
    if (!existsSync(path)) return;
    let data: unknown;
    try {
      data = JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
      if (error instanceof SyntaxError) return;
      throw error;
    }
    const record = saved.safeParse(data);
    if (!record.success) return;
    const { status, output, digest } = record.data;
    if (textDigest(JSON.stringify([key, status, output])) === digest) return { status, output };
  }

  /** Reconcile the exact stopped guest, even if its original attach connection was lost. */
  async reconcile(signal: AbortSignal, key?: string) {
    if (!existsSync(this.active)) return;
    const guest = pending.parse(JSON.parse(readFileSync(this.active, 'utf8')));
    const state = await this.inspect(guest, signal, guest.key === key);
    if (!state) return;
    const logs = await this.docker(['logs', guest.id], signal);
    if (logs.status !== 0) return;
    return this.seal(guest, state.ExitCode, logs.output);
  }

  /** Discard the lease only after collecting any verifiable terminal output. */
  forget() {
    if (existsSync(this.active)) unlinkSync(this.active);
  }

  /** Validate complete output against the trusted supervisor and actual process exit. */
  seal({ key, token }: Guest, status: number, log: string) {
    const marker = '\n' + token + ' ' + status + ' ';
    const index = log.lastIndexOf(marker);
    const output = log.slice(0, index);
    if (index < 0 || log.slice(index) !== marker + textDigest(output) + '\n') return;
    const digest = textDigest(JSON.stringify([key, status, output]));
    this.write(join(this.directory, key), { status, output, digest });
    return { status, output };
  }

  /** Wait only for a running matching guest, never for an unstarted container. */
  private async inspect(
    { id }: Pick<Guest, 'id'>,
    signal: AbortSignal,
    wait: boolean,
  ): Promise<{ ExitCode: number } | undefined> {
    const r = await this.docker(['inspect', '--format', '{{json .State}}', id], signal);
    if (r.status !== 0) return;
    const state = JSON.parse(r.output);
    if (wait && state.Status === 'running') {
      await this.docker(['wait', id], signal);
      return this.inspect({ id }, signal, false);
    }
    if (
      state.Status === 'exited' &&
      !state.OOMKilled &&
      !state.Error &&
      Number.isInteger(state.ExitCode)
    )
      return state as { ExitCode: number };
  }

  /** Publish one complete receipt atomically. */
  private write(path: string, value: unknown) {
    const tmp = path + '.' + randomUUID();
    writeFileSync(tmp, JSON.stringify(value), { mode: 0o600, flag: 'wx', flush: true });
    renameSync(tmp, path);
  }
}
