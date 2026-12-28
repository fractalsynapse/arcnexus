import { readSync, writeSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import type { JournalRow } from '../journal-store.js';

// Keep project inventories distinct from every independent hosted receipt.
export const receiptRounds = 'hosted-receipt:';

export type SessionRequest =
  | {
      kind: 'open';
      connectionString: string;
      project: string;
      worker: string;
      request?: string;
    }
  | { kind: 'query'; sql: string; values: Array<string | number | null> }
  | { kind: 'close' };

export type SessionResult = { rows: JournalRow[]; changes: number; databaseMs?: number };
export type SessionReply = { ok: true; result: SessionResult } | { ok: false; error: string };

export function sendFrame(fd: number, value: SessionRequest | SessionReply) {
  const bytes = Buffer.from(JSON.stringify(value) + '\n');
  let offset = 0;
  while (offset < bytes.length) offset += writeSync(fd, bytes, offset, bytes.length - offset);
}

/** Read one complete reply from the private pipe, or observe peer loss as EOF. */
export function readReply(fd: number): SessionReply {
  const bytes = Buffer.allocUnsafe(64 * 1024);
  const decoder = new StringDecoder('utf8');
  const chunks: string[] = [];
  for (;;) {
    const received = readSync(fd, bytes, 0, bytes.length, null);
    if (!received) throw new Error('PostgreSQL writer session disconnected');
    const chunk = decoder.write(bytes.subarray(0, received));
    chunks.push(chunk);
    if (chunk.endsWith('\n')) return JSON.parse(chunks.join('')) as SessionReply;
  }
}
