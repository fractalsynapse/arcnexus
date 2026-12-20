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
    await this.contributions.query(
      'SELECT arcnexus_coordination.required_check_release($1,$2,$3,$4::jsonb,$5::jsonb)',
      [owner.remote, owner.worker, owner.request, JSON.stringify(input), JSON.stringify(gate)],
    );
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
  ) {
    await this.contributions.query(
      'SELECT arcnexus_coordination.required_check_write($1,$2,$3,$4::jsonb,$5::jsonb)',
      [
        owner.remote,
        owner.worker,
        owner.request,
        JSON.stringify(assignment),
        result === undefined ? null : JSON.stringify(result),
      ],
    );
  }
}
