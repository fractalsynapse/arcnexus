import type { MigrationContribution } from '../../database/src/index.js';
const uiPreferencesMigration = {
  id: 'ui/preferences',
  sql: `
    CREATE TABLE arcnexus_platform.ui_preferences (
      operator text NOT NULL, key text NOT NULL, setting jsonb NOT NULL,
      PRIMARY KEY (operator, key)
    );
  `,
};

/** Public schema contribution for trusted DB app composition. */
export const uiMigrations: MigrationContribution = {
  owner: 'ui',
  entries: [uiPreferencesMigration],
};
