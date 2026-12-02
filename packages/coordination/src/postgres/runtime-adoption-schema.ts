/** Keep the original runtime identity and approval when a stopped Plan is re-pinned. */
export const runtimeAdoptionMigration = {
  id: 'coordination/plan-runtime-adoptions',
  sql: `
    CREATE TABLE arcnexus_coordination.runtime_adoptions (
      receipt uuid NOT NULL REFERENCES arcnexus_coordination.workflow_requests(id),
      prior_version bigint NOT NULL,
      approval jsonb NOT NULL,
      recorded_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
      PRIMARY KEY (receipt, prior_version)
    )
  `,
};
