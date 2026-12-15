export const capacityMigration = {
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

export const catalogMigration = {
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

export const projectDocumentationMigration = {
  id: 'catalog/documentation-directories',
  sql: `ALTER TABLE arcnexus_catalog.projects ADD COLUMN documentation_directories jsonb;`,
};

export const uiPreferencesMigration = {
  id: 'ui/preferences',
  sql: `
    CREATE TABLE arcnexus_platform.ui_preferences (
      operator text NOT NULL, key text NOT NULL, setting jsonb NOT NULL,
      PRIMARY KEY (operator, key)
    );
  `,
};
