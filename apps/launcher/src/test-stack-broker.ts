import { WorkerBroker } from './worker-broker.js';
import {
  stackRequest,
  testStackSocketName,
} from '../../../packages/execution/src/test-stack-protocol.js';
import type { TestStackRuntime } from './test-stack-runtime.js';

/** Serialize Compose effects for one admitted worker. */
export class TestStackBroker extends WorkerBroker<ReturnType<typeof stackRequest.parse>> {
  /** Bind the Compose request schema to its socket. */
  constructor(
    private readonly runtime: TestStackRuntime,
    private readonly fixture?: () => import('./postgresql-broker.js').PostgreSQLBroker | undefined,
  ) {
    super(testStackSocketName, stackRequest);
  }

  /** Reserve provider resources before accepting calls. */
  protected prepare(signal: AbortSignal) {
    return this.runtime.admit(signal);
  }

  /** Treat uncertain cleanup as a provider failure. */
  protected async release() {
    const result = await this.runtime.stop();
    if (result.status !== 0) throw new Error('Compose cleanup failed:\n' + result.output);
  }

  /** A disconnected command may still be running in Docker. Stop its containers before reuse. */
  protected async apply(
    input: ReturnType<typeof stackRequest.parse>,
    signal: AbortSignal,
    progress: (frame: unknown) => void,
  ) {
    signal.throwIfAborted();
    try {
      return await this.runtime.apply(input, signal, progress, this.fixture?.());
    } catch (error) {
      if (signal.aborted) await this.release();
      return { status: null, output: '', diagnostic: String(error) };
    }
  }
}
