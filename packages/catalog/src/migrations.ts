import type { MigrationContribution } from '../../database/src/index.js';
const catalogMigration = {
  id: 'catalog/projects',
  sql: `
    CREATE SCHEMA arcnexus_catalog;
    CREATE TABLE arcnexus_catalog.projects (
      id uuid PRIMARY KEY, operator text NOT NULL, remote text NOT NULL,
      credential text, revision text NOT NULL, retired boolean NOT NULL DEFAULT false,
      UNIQUE (operator, remote)
    );
  `,
};
const projectDocumentationMigration = {
  id: 'catalog/documentation-directories',
  sql: `ALTER TABLE arcnexus_catalog.projects ADD COLUMN documentation_directories jsonb;`,
};

/** Public schema contribution for trusted DB app composition. */
export const catalogMigrations: MigrationContribution = {
  owner: 'catalog',
  entries: [catalogMigration, projectDocumentationMigration],
};
