import type { MigrationContribution } from '../../database/src/index.js';
const capacityMigration = {
  id: 'capacity/registration',
  sql: `
    CREATE SCHEMA arcnexus_capacity;
    CREATE TABLE arcnexus_capacity.registration_codes (
      digest text PRIMARY KEY, operator text NOT NULL
    );
    CREATE TABLE arcnexus_capacity.providers (
      id uuid PRIMARY KEY, operator text NOT NULL, name text NOT NULL,
      platform text NOT NULL, digest text NOT NULL UNIQUE,
      state text NOT NULL CHECK (state IN ('pending', 'admitted', 'revoked'))
    );
  `,
};

/** Public schema contribution for trusted DB app composition. */
export const capacityMigrations: MigrationContribution = {
  owner: 'capacity',
  entries: [capacityMigration],
};
