import type { StagingIntegration } from './staging-integration.js';
import type { SQLOutputValue, SQLInputValue, StatementSync } from 'node:sqlite';

export type JournalValue = SQLInputValue;
export type JournalRow = Record<string, SQLOutputValue>;
export type JournalStatement = Pick<StatementSync, 'all' | 'get' | 'run'>;
export type JournalReader = { prepare(sql: string): JournalStatement };

/** Storage operations used by the single journal lifecycle. */
export interface JournalStore extends JournalReader {
  readonly key: string;
  readonly signal?: AbortSignal;
  readonly stagingReceipt?: string;
  holder(): string;
  canReclaim(lease: unknown): boolean;
  guard(run?: number): void;
  retainArtifact(execution: string, reference: string, digest: string, bytes: Buffer): void;
  readArtifact(reference: string): Buffer | undefined;
  hasArtifact(reference: string): boolean;
  projectHistory?(action: string, input: unknown): Promise<unknown>;
  stagingIntegration?<T>(
    run: number,
    integrate: (lease: StagingIntegration) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T>;
  exec(sql: string): void;
  close(): void;
}

export interface JournalBackend {
  independentHosted?: boolean;
  roundPrefix?: string;
  exclusiveReceipt?: string;
  key(remote: string): string;
  open(remote: string): JournalStore;
}
