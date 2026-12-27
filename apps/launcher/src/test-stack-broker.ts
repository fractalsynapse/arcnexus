import { WorkerBroker } from './worker-broker.js';
import {
  stackEnvelope,
  testStackSocketName,
} from '../../../packages/execution/src/test-stack-protocol.js';
import type { TestStackRuntime } from './test-stack-runtime.js';

type Request = ReturnType<typeof stackEnvelope.parse>;
/** Serialize effects per project, allowing sibling projects to progress concurrently. */
export class TestStackBroker extends WorkerBroker<Request> {
  /** Bind the Compose request schema to its socket. */
  constructor(
    private readonly runtime: TestStackRuntime,
    private readonly fixture?: () => import('./postgresql-broker.js').PostgreSQLBroker | undefined,
  ) {
    super(testStackSocketName, stackEnvelope);
  }

  /** The routing identity is supplied by the Host, outside the public MCP operation. */
  protected partition(input: Request) {
    return 'milestone' in input ? input.milestone : '';
  }

  /** Resolve a proof service from the same authenticated worker and running project. */
  proof(milestone: string, image: string) {
    return this.runtime.milestone(milestone).proof(image);
  }

  /** Reserve provider resources before accepting calls. */
  protected prepare(signal: AbortSignal) {
    return this.runtime.admit(signal);
  }

  /** Treat uncertain cleanup as a provider failure. */
  protected async release() {
    for (const runtime of [...this.runtime.retained(), this.runtime]) await this.cleanup(runtime);
  }

  /** Refuse reuse of a project whose cleanup cannot be confirmed. */
  private async cleanup(runtime: TestStackRuntime) {
    const result = await runtime.stop();
    if (result.status !== 0) throw new Error('Compose cleanup failed:\n' + result.output);
  }

  /** A disconnected command may still be running in Docker. Stop its containers before reuse. */
  protected async apply(input: Request, signal: AbortSignal, progress: (frame: unknown) => void) {
    signal.throwIfAborted();
    const scoped = 'milestone' in input;
    const runtime = scoped ? this.runtime.milestone(input.milestone) : this.runtime;
    const provider = this.fixture?.();
    const milestone = scoped ? input.milestone : undefined;
    try {
      return await runtime.apply(
        scoped ? input.operation : input,
        signal,
        progress,
        provider && { socketFor: (assignment) => provider.socketFor(assignment, milestone) },
      );
    } catch (error) {
      if (signal.aborted) await this.cleanup(runtime);
      return { status: null, output: '', diagnostic: String(error) };
    }
  }
}
