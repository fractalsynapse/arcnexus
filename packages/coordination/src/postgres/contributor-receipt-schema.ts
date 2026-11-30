/** Reserve one durable receipt per authenticated maintainer's exact contributor request. */
export const contributorReceiptMigration = {
  id: 'coordination/contributor-receipts',
  sql: `
    CREATE UNIQUE INDEX contributor_receipt_identity
      ON arcnexus_coordination.workflow_requests(project, principal, (request->'contributor'))
      WHERE request->>'command'='task_run' AND jsonb_typeof(request->'contributor')='object';
  `,
};
