import { createRequire } from 'node:module';
import { Context } from 'cordis';
import type { Client } from 'pg';
import { z } from 'zod';

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const provenance = z.strictObject({
  revision: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
  sha256: digest,
  lockSha256: digest,
  entry: z.literal('/arc/predecessor/dist/apps/db/src/index.js'),
});

declare module 'cordis' {
  interface Context {
    databasePredecessor: {
      build: z.output<typeof provenance>;
      ledger: readonly { id: string; digest: string }[];
    };
  }
}

/** Consume the Launcher's immutable setup entry on a caller-owned isolated connection. */
export function databasePredecessorPlugin(database: Client) {
  return {
    /** Keep the predecessor's Cordis dependencies and candidate services separate. */
    async apply(context: Context) {
      const manifest = process.env.ARC_TEST_PREDECESSOR;
      if (!manifest) throw new Error('Missing ARC_TEST_PREDECESSOR');
      const build = provenance.parse(JSON.parse(manifest));
      const { rows } = await database.query(
        "SELECT to_regclass('arcnexus_platform.migrations') AS ledger",
      );
      if (rows[0].ledger) throw new Error('Predecessor setup needs an empty migration ledger');
      const load = createRequire(build.entry);
      const prior = load(build.entry) as typeof import('./index.js');
      const runtime = load('cordis') as typeof import('cordis');
      const setup = new runtime.Context();
      await setup.use(prior.databaseSetupPlugin(database));
      await setup.databaseSetup.migrate();
      await prior.verifyPlatformDatabase(database);
      const ledger = await database.query<{ id: string; digest: string }>(
        'SELECT id,digest FROM arcnexus_platform.migrations ORDER BY id',
      );
      context.provide('databasePredecessor', { build, ledger: ledger.rows });
    },
  };
}
