export {
  roleLock,
  restrictReaders,
  lockRuntimeRoles,
  grantAnalystHost,
  restrictRestoredReaders,
} from './analyst-lease.js';
import type { Context } from 'cordis';
import type { Client } from 'pg';
import { textDigest } from '../../foundation/src/index.js';
import { assembleMigrations, type MigrationContribution, type Migration } from './series.js';
export type { MigrationContribution } from './series.js';
export { migrationFingerprints, bootstrapFingerprint } from './history.js';

export { isolatedPostgresPlugin, isolatedPostgresUrl } from './isolated-postgres.js';

const sessions = new WeakMap<Client, Promise<void>>();

/** One PostgreSQL connection owns one transaction at a time, including rollback after failure. */
export function withDatabaseSession<T>(client: Client, work: () => Promise<T>) {
  const previous = sessions.get(client) ?? Promise.resolve();
  const result = previous.then(work);
  sessions.set(
    client,
    result.then(
      () => undefined,
      () => undefined,
    ),
  );
  return result;
}

declare module 'cordis' {
  interface Context {
    database: DatabaseMigrations;
    databaseMigrationFixture: DatabaseMigrationFixture;
  }
}

/** Applies migration entries and their ledger records in one PostgreSQL transaction. */
class MigrationEngine {
  /** Keep connection lifecycle and deployment privileges with the caller. */
  constructor(protected readonly connection: Client) {}

  /** Lock setup and commit the entire series and ledger together. */
  async apply(entries: readonly Migration[]): Promise<void> {
    await this.connection.query('BEGIN');
    try {
      await this.connection.query(
        "SELECT pg_advisory_xact_lock(hashtext('arcnexus/schema')::bigint)",
      );
      await this.connection.query(`
      CREATE SCHEMA IF NOT EXISTS arcnexus_platform;
      CREATE TABLE IF NOT EXISTS arcnexus_platform.migrations (
        id text PRIMARY KEY, digest text NOT NULL
      );
    `);
      for (const migration of entries) await this.applyEntry(migration);
      await this.connection.query('COMMIT');
    } catch (error) {
      await this.connection.query('ROLLBACK');
      throw error;
    }
  }

  /** Check the existing identity before applying SQL and recording it in the current transaction. */
  private async applyEntry({ id, sql }: Migration): Promise<void> {
    const digest = textDigest(sql);
    const { rows } = await this.connection.query<{ digest: string }>(
      'SELECT digest FROM arcnexus_platform.migrations WHERE id = $1',
      [id],
    );
    if (rows[0]) {
      if (rows[0].digest !== digest) throw new Error('Previously applied migration changed: ' + id);
      return;
    }
    await this.connection.query(sql);
    await this.connection.query(
      'INSERT INTO arcnexus_platform.migrations (id, digest) VALUES ($1, $2)',
      [id, digest],
    );
  }
}

/** Applies and verifies the full canonical PostgreSQL series for setup and readiness. */
class DatabaseMigrations extends MigrationEngine {
  /** Use one validated snapshot for both setup and readiness. */
  constructor(
    connection: Client,
    readonly migrations: readonly Migration[],
  ) {
    super(connection);
  }

  /** Apply the complete canonical series, including all pending entries. */
  override apply(): Promise<void> {
    return super.apply(this.migrations);
  }

  /** Fail readiness for a missing or divergent ledger entry without writing. */
  async verify(): Promise<void> {
    const { rows } = await this.connection.query<{ id: string; digest: string }>(
      'SELECT id, digest FROM arcnexus_platform.migrations',
    );
    const applied = new Map(rows.map(({ id, digest }) => [id, digest]));
    for (const { id, sql } of this.migrations) {
      if (applied.get(id) !== textDigest(sql))
        throw new Error('Platform migration unavailable: ' + id);
    }
  }
}

/** Installs historical migration states on a caller-managed test database. */
class DatabaseMigrationFixture extends MigrationEngine {
  /** Use the exact composition under test, including the deployed prefix. */
  constructor(
    connection: Client,
    readonly migrations: readonly Migration[],
  ) {
    super(connection);
  }

  /** Isolate this historical checkpoint for native-receipt upgrade coverage. */
  get nativeMergeReceiptMigration() {
    return this.migrations.find((entry) => entry.id === 'coordination/native-merge-receipt')!;
  }

  /** Apply the canonical prefix ending just before the named migration. */
  async applyBefore(id: string): Promise<void> {
    const stop = this.migrations.findIndex((entry) => entry.id === id);
    if (stop < 0) throw new Error('Unknown upgrade migration: ' + id);
    await this.apply(this.migrations.slice(0, stop));
  }
}

/** Bind the migration service to a caller-managed PostgreSQL connection. */
export function databasePlugin(connection: Client, domains: readonly MigrationContribution[]) {
  const migrations = assembleMigrations(domains);
  return {
    /** Publish the canonical apply and verify operations. */
    apply(context: Context) {
      context.provide('database', new DatabaseMigrations(connection, migrations));
    },
  };
}

/** Bind historical fixture operations to a test PostgreSQL connection. */
export function databaseMigrationFixturePlugin(connection: Client) {
  return {
    inject: ['database'],
    /** Publish prefix and explicit-entry apply for historical tests. */
    apply(context: Context) {
      context.provide(
        'databaseMigrationFixture',
        new DatabaseMigrationFixture(connection, context.database.migrations),
      );
    },
  };
}
