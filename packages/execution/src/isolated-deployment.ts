import { execFileSync } from 'node:child_process';
import type { Client } from 'pg';
import {
  validateIsolatedDeploymentApproval,
  type IsolatedDeploymentApproval,
} from '../../architecture/src/catalog.js';

type Queryable = Pick<Client, 'query'>;

export interface IsolatedDeploymentAuthority {
  project: string;
  directory: string;
  revision: string;
  request: string;
  approval: IsolatedDeploymentApproval | undefined;
  database: Queryable;
}

/** Verify the recorded approval, deployment identity and independent engineering-delivery verdict. */
export async function verifyIsolatedDeploymentAuthority(input: {
  project: string;
  directory: string;
  revision: string;
  approval: IsolatedDeploymentApproval | undefined;
  database: Queryable;
}) {
  const record = input.approval;
  if (!record)
    throw new Error(
      'Isolated deployment approval is required for focused work alongside background Refine',
    );
  validateIsolatedDeploymentApproval(record);
  const deployment = await input.database.query<{ identity: string }>(
    'SELECT identity FROM arcnexus_coordination.hosted_deployment',
  );
  if (!deployment.rows[0] || deployment.rows[0].identity !== record.deployment)
    throw new Error('Isolated deployment approval does not match the hosted deployment');
  assertBaselineAncestor(input.directory, record.baseline, input.revision);
  const delivery = await input.database.query<{ accepted: boolean }>(
    `SELECT true AS accepted
       FROM arcnexus_coordination.runs AS run
       JOIN arcnexus_coordination.events AS event ON event.run = run.id
      WHERE run.project = $1
        AND run.task_id = $2
        AND event.content::jsonb #>> '{verdict,kind}' = 'accepted'
        AND event.content::jsonb #>> '{verdict,candidate}' = $3
      LIMIT 1`,
    [input.project, record.engineeringDelivery.execution, record.engineeringDelivery.candidate],
  );
  if (!delivery.rows[0])
    throw new Error('Isolated deployment approval engineering delivery has no accepted verdict');
  return { deployment: record.deployment, execution: record.engineeringDelivery.execution };
}

/** Refuse the focused-over-background Refine exception unless its deployment approval is verified. */
export async function assertFocusedOverlapAuthority(input: IsolatedDeploymentAuthority) {
  const overlap = await input.database.query<{ id: string }>(
    `SELECT id
       FROM arcnexus_coordination.workflow_requests
      WHERE project = $1
        AND id <> $2
        AND state <> 'finished'
        AND request->>'command' = 'refine'
      LIMIT 1`,
    [input.project, input.request],
  );
  if (!overlap.rows[0]) return { status: 'not-required' as const };
  const verified = await verifyIsolatedDeploymentAuthority(input);
  return { status: 'approved' as const, ...verified };
}

function assertBaselineAncestor(directory: string, baseline: string, revision: string) {
  if (baseline === revision) return;
  try {
    execFileSync('git', ['-C', directory, 'merge-base', '--is-ancestor', baseline, revision], {
      stdio: 'ignore',
    });
  } catch {
    throw new Error('Isolated deployment approval baseline is not an ancestor of this revision');
  }
}
