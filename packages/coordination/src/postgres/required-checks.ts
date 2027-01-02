import { workflowReceiptChannel } from './workflow-receipts-schema.js';
import { textDigest } from '../../../foundation/src/index.js';
import type { Client } from 'pg';
import {
  requiredCheckAssignment,
  requiredCheckResult,
  type RequiredCheckAssignment,
  type RequiredCheckResult,
} from '../required-check.js';

type Owner = { remote: string; worker: string; request: string };
type Caller = { remote: string; principal: string };

/** Retain check facts in the canonical event stream through atomic database calls. */
export class RequiredCheckContributions {
  /** Bind the same authoritative database used by receipt admission. */
  constructor(private readonly contributions: Client) {}

  /** Capture immutable context and the actual current receipt/run ownership fence. */
  async assignRequiredCheck(owner: Owner, assignment: RequiredCheckAssignment) {
    const input = requiredCheckAssignment.parse(assignment);
    await this.writeContribution(owner, input);
    return input;
  }

  /** Deliberately release the Host claim while retaining this exact pending check fence. */
  async releaseRequiredCheck(
    owner: Owner,
    assignment: RequiredCheckAssignment,
    gate: { id: string; question: string },
  ) {
    const input = requiredCheckAssignment.parse(assignment);
    await this.writeContribution(owner, input, undefined, { id: gate.id, question: gate.question });
  }

  /** Refuse a second completion and commit the accepted result with its observation. */
  async completeRequiredCheck(owner: Owner, result: RequiredCheckResult) {
    const input = requiredCheckResult.parse(result);
    await this.writeContribution(owner, input.assignment, input);
    return input;
  }

  /** Expose only validated committed results belonging to the initiating principal. */
  async requiredChecks(caller: Caller, receipt: string): Promise<RequiredCheckResult[]> {
    const history = await this.requiredCheckHistory(caller, receipt);
    return history.flatMap(({ result }) => (result ? [result] : []));
  }

  /** Read original assignments, releases and outcomes without exposing writer leases. */
  async requiredCheckHistory(caller: Caller, receipt: string) {
    const authorized = await this.contributions.query(
      'SELECT id FROM arcnexus_coordination.workflow_requests WHERE project=$1 AND principal=$2 AND id=$3',
      [caller.remote, caller.principal, receipt],
    );
    if (!authorized.rowCount) throw new Error('Workflow request unavailable');
    return this.history(caller.remote, receipt);
  }

  /** Reconcile only checks of the current live worker on its own receipt. */
  async claimedRequiredChecks(owner: Owner) {
    const authorized = await this.contributions.query(
      "SELECT id FROM arcnexus_coordination.workflow_requests WHERE project=$1 AND worker=$2 AND id=$3 AND state='running' AND NOT cancellation",
      [owner.remote, owner.worker, owner.request],
    );
    if (!authorized.rowCount) throw new Error('Required-check receipt ownership was lost');
    return this.history(owner.remote, owner.request);
  }

  /** Only a replacement writer may retire an unfinished attempt after exact provider cleanup. */
  async reconcileRequiredChecks(
    owner: Owner,
    journal: import('../index.js').Journal,
    provider: { provider: string; dispose(input: RequiredCheckAssignment): Promise<void> },
    milestone?: string,
  ) {
    const history = (await this.claimedRequiredChecks(owner)).filter(
      (entry) => entry.assignment.milestone === milestone,
    );
    if (!journal.retained) return history;
    const latest = new Map(history.map((saved) => [saved.assignment.id, saved]));
    for (const saved of latest.values()) {
      const { assignment, result, released } = saved;
      if (result || released) continue;
      if (
        !journal.retainsRun(assignment.run) ||
        assignment.execution !== journal.taskID ||
        assignment.provider !== provider.provider
      )
        continue;
      journal.assertWriter();
      await provider.dispose(assignment);
      await this.confirmPending(owner, assignment.id);
      journal.record({
        requiredCheck: { assignment, release: { reason: 'interrupted', replacement: journal.run } },
      });
      saved.released = true;
    }
    return history;
  }

  /** Re-read the fence after asynchronous disposal before retiring the old attempt. */
  private async confirmPending(owner: Owner, id: string) {
    const history = await this.claimedRequiredChecks(owner);
    const confirmed = history.findLast((item) => item.assignment.id === id);
    if (!confirmed || confirmed.released || confirmed.result)
      throw new Error('PostgreSQL attempt changed during recovery');
  }

  /** Decode both views from the same committed stream. */
  private async history(remote: string, receipt: string) {
    const { rows } = await this.contributions.query<{
      assignment: unknown;
      released: boolean;
      result: unknown;
    }>(
      `SELECT content::jsonb->'requiredCheck'->'assignment' AS assignment,
         content::jsonb->'requiredCheck' ? 'release' AS released,
         content::jsonb->'requiredCheck'->'result' AS result
       FROM arcnexus_coordination.events
       WHERE project=$1 AND content::jsonb->'requiredCheck'->'assignment'->>'receipt'=$2
         ORDER BY id`,
      [remote, receipt],
    );
    return rows.map(({ assignment, released, result }) => ({
      assignment: requiredCheckAssignment.parse(assignment),
      released,
      result: result === null ? null : requiredCheckResult.parse(result),
    }));
  }

  /** A single database function owns locking and commit, avoiding client transaction interleaving. */
  private async writeContribution(
    owner: Owner,
    assignment: RequiredCheckAssignment,
    result?: RequiredCheckResult,
    gate?: { id: string; question: string },
  ) {
    await this.contributions.query(
      'SELECT arcnexus_coordination.required_check_write($1,$2,$3,$4::jsonb,$5::jsonb,$6::jsonb),pg_notify($7,$8),pg_notify($7,$9)',
      [
        owner.remote,
        owner.worker,
        owner.request,
        JSON.stringify(assignment),
        result === undefined ? null : JSON.stringify(result),
        gate === undefined ? null : JSON.stringify(gate),
        workflowReceiptChannel,
        textDigest(owner.remote),
        textDigest(owner.remote + '/' + owner.request),
      ],
    );
  }
}
