import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { journalPath } from './journal-path.js';
import type { JournalBackend, JournalStore } from './journal-store.js';
import { departed, identity } from './lease.js';
import { initializeSqlite, requireNative } from './sqlite-schema.js';

/** Bind native SQLite to the verified filesystem and kernel lease. */
class NativeStore extends DatabaseSync implements JournalStore {
  /** Use the already resolved native journal path. */
  constructor(readonly key: string) {
    super(key);
  }

  /** Identify this process at the time of admission. */
  holder() {
    const lease = identity(process.pid);
    if (!lease) throw new Error('Cannot identify the project lane writer');
    return lease;
  }

  /** Verify that a previously admitted native process has exited. */
  canReclaim(lease: unknown) {
    return departed(lease);
  }

  /** Refuse effects and writes once this project has crossed the cutover fence. */
  guard() {
    requireNative(this);
  }

  /** Publish immutable bytes under their recorded artifact reference. */
  retainArtifact(execution: string, reference: string, digest: string, bytes: Buffer) {
    this.prepare(
      'INSERT OR IGNORE INTO artifacts (execution,reference,digest,contents) VALUES (?,?,?,?)',
    ).run(execution, reference, digest, bytes);
    const retained = this.prepare('SELECT digest FROM artifacts WHERE reference=?').get(reference);
    if (retained?.digest !== digest) throw new Error('Retained artifact bytes changed');
  }

  /** Resolve the original bytes independently of their scratch file. */
  readArtifact(reference: string) {
    const contents = this.readEvidence((database) =>
      database.prepare('SELECT contents FROM artifacts WHERE reference=?').get(reference),
    );
    if (contents?.contents instanceof Uint8Array) return Buffer.from(contents.contents);
  }

  /** Find committed content without loading the BLOB. */
  hasArtifact(reference: string) {
    return this.readEvidence((database) =>
      Boolean(database.prepare('SELECT 1 FROM artifacts WHERE reference=?').get(reference)),
    );
  }

  /** Open a read-only connection when the admitted writer has already closed. */
  private readEvidence<T>(read: (database: DatabaseSync) => T): T {
    if (this.isOpen) return read(this);
    const reader = new DatabaseSync(this.key, { readOnly: true });
    try {
      return read(reader);
    } finally {
      reader.close();
    }
  }
}

export function sqliteBackend(storage: string): JournalBackend {
  const key = (remote: string) => resolve(journalPath(storage, remote));
  return {
    key,
    open(remote) {
      const path = key(remote);
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      const database = new NativeStore(path);
      try {
        initializeSqlite(database);
        return database;
      } catch (error) {
        database.close();
        throw error;
      }
    },
  };
}
