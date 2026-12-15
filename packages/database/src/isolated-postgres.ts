import { randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';
import type { Context } from 'cordis';
import { Client } from 'pg';

export const isolatedPostgresUrl = process.env.ARC_TEST_DATABASE_URL;

declare module 'cordis' {
  interface Context {
    isolatedPostgres: IsolatedPostgres;
  }
}

/** Owns an empty PostgreSQL test database and the connections registered against it. */
class IsolatedPostgres {
  private readonly closers: (() => void | Promise<void>)[] = [];
  private dropping = false;

  /** Retains the allocation identity and tracks the primary connection through teardown. */
  private constructor(
    private readonly admin: Client,
    private readonly identifier: string,
    readonly url: string,
    readonly database: Client,
  ) {
    this.beforeDrop(() => this.database.end());
  }

  /** Allocates a provider database and registers teardown before connecting to it. */
  static async create(t: TestContext): Promise<IsolatedPostgres> {
    if (!isolatedPostgresUrl)
      throw new Error('ARC_TEST_DATABASE_URL must identify a test PostgreSQL service');
    const admin = new Client({ connectionString: isolatedPostgresUrl });
    const name = 'arc_migration_' + randomUUID();
    const identifier = admin.escapeIdentifier(name);
    const target = new URL(isolatedPostgresUrl);
    target.pathname = '/' + name;
    const database = new Client({ connectionString: target.href });

    try {
      await admin.connect();
      await admin.query('CREATE DATABASE ' + identifier);
    } catch (error) {
      await admin.end();
      throw error;
    }

    const fixture = new IsolatedPostgres(admin, identifier, target.href, database);
    t.after(() => fixture.drop());
    await database.connect();
    return fixture;
  }

  /** Opens another session and tracks its connection attempt so teardown can close it. */
  async connectPeer(): Promise<Client> {
    const peer = new Client({ connectionString: this.url });
    this.beforeDrop(async () => {
      await connected.catch(() => undefined);
      await peer.end();
    });
    const connected = peer.connect();
    await connected;
    return peer;
  }

  /** Registers a caller-owned connection closer while the database is available. */
  beforeDrop(close: () => void | Promise<void>): void {
    if (this.dropping) throw new Error('Isolated PostgreSQL teardown has started');
    this.closers.push(close);
  }

  /** Waits for all closers before dropping the database and releasing the admin session. */
  private async drop(): Promise<void> {
    this.dropping = true;
    const results = await Promise.allSettled(this.closers.map(async (close) => close()));
    try {
      await this.admin.query('DROP DATABASE ' + this.identifier);
    } finally {
      await this.admin.end();
    }
    const failures = results.flatMap((result) =>
      result.status === 'rejected' ? [result.reason] : [],
    );
    if (failures.length) throw new AggregateError(failures, 'Isolated PostgreSQL cleanup failed');
  }
}

/** Provides the isolated PostgreSQL lifecycle in the caller's test scope. */
export function isolatedPostgresPlugin(t: TestContext) {
  return {
    /** Publishes the empty database and leaves migration selection to the caller. */
    async apply(context: Context) {
      context.provide('isolatedPostgres', await IsolatedPostgres.create(t));
    },
  };
}
