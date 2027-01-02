import { coordinationMigrations } from '../../../packages/coordination/src/migrations.js';
import { dataMigrations } from '../../../packages/data/src/migrations.js';
import { capacityMigrations } from '../../../packages/capacity/src/migrations.js';
import { catalogMigrations } from '../../../packages/catalog/src/migrations.js';
import { uiMigrations } from '../../../packages/ui/src/migrations.js';
import { workflowMigrations } from '../../../packages/workflow/src/migrations.js';
export { hostedAnalystPlugin } from './hosted-analyst.js';
import { openAnalyst, provisionAnalyst, retireAnalyst } from './runtime-roles.js';
import { Context } from 'cordis';
export { databasePredecessorPlugin } from './predecessor.js';
import type { Client } from 'pg';
import {
  adoptTaskRuntime,
  adoptPlanRuntime,
  adoptArchitectRuntime,
  importHostedArtifacts,
  cutoverSqliteJournal,
  importSqliteJournal,
} from '../../../packages/coordination/src/index.js';
import { grantAnalystHost, databasePlugin } from '../../../packages/database/src/index.js';

/** Both deployment and readiness use these domain registrations. */
export const platformMigrations = Object.freeze([
  coordinationMigrations,
  dataMigrations,
  capacityMigrations,
  catalogMigrations,
  uiMigrations,
  workflowMigrations,
]);

/** Refuse runtime schema mismatches before admitting requests. */
export async function verifyPlatformDatabase(database: Client) {
  const context = new Context();
  await context.use(databasePlugin(database, platformMigrations));
  await context.database.verify();
}

declare module 'cordis' {
  interface Context {
    databaseSetup: {
      migrate(): Promise<void>;
      grantAnalystHost(role: string): Promise<void>;
      retireAnalyst(user: string): Promise<void>;
      openAnalyst(
        project: string,
        relations: readonly string[],
        execution?: string,
      ): ReturnType<typeof openAnalyst>;
      analyst(
        project: string,
        relations: readonly string[],
        execution?: string,
      ): ReturnType<typeof provisionAnalyst>;
      cutover(storage: string, remote: string): ReturnType<typeof cutoverSqliteJournal>;
      importEvidence(storage: string, remote: string): ReturnType<typeof importHostedArtifacts>;
      adoptTaskRuntime: Context['databaseSetup']['adoptPlanRuntime'];
      adoptArchitectRuntime: Context['databaseSetup']['adoptPlanRuntime'];
      rehearseImport(storage: string, remote: string): ReturnType<typeof importSqliteJournal>;
      adoptPlanRuntime(
        remote: string,
        staging: string,
        approved: unknown,
      ): ReturnType<typeof adoptPlanRuntime>;
    };
  }
}

export function databaseSetupPlugin(database: Client) {
  return {
    /** Bind Database to the setup connection and expose the maintenance operations. */
    async apply(context: Context) {
      await context.use(databasePlugin(database, platformMigrations));
      await context.use({
        inject: ['database'],
        /** Publish maintenance with access to the injected migration service. */
        apply(scope: Context) {
          scope.provide('databaseSetup', {
            migrate: () => scope.database.apply(),
            grantAnalystHost: (role) => grantAnalystHost(database, role),
            retireAnalyst: (user) => retireAnalyst(database, user),
            openAnalyst: (project, relations, execution) =>
              openAnalyst(database, project, relations, execution),
            analyst: (project, relations, execution) =>
              provisionAnalyst(database, project, relations, execution),
            cutover: (storage, remote) => cutoverSqliteJournal(database, storage, remote),
            importEvidence: (storage, remote) => importHostedArtifacts(database, storage, remote),
            adoptTaskRuntime: adoptTaskRuntime.bind(null, database),
            adoptArchitectRuntime: adoptArchitectRuntime.bind(null, database),
            rehearseImport: (storage, remote) => importSqliteJournal(database, storage, remote),
            adoptPlanRuntime: adoptPlanRuntime.bind(null, database),
          });
        },
      });
    },
  };
}
