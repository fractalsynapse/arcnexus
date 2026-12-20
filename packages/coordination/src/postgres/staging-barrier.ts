import type { Client } from 'pg';
import {
  StagingIntegrationUnavailable,
  type StagingAttempt,
  type StagingBarrier,
  type StagingLanding,
} from '../staging-integration.js';

export const stagingBarriers = 'arcnexus_coordination.staging_barriers';
export const pendingStaging = 'arcnexus_coordination.pending_staging';

type Owner = readonly [project: string, receipt: string, task: string];

const exact =
  'project=$1 AND target=$4 AND receipt=$2 AND task=$3 AND landing=$5 AND parent=$6 AND tree=$7 AND issue=$8 AND review=$9 AND policy=$10';
const retainedObservation = (parameter: string) => `EXISTS (
  SELECT 1 FROM arcnexus_coordination.events AS event
  JOIN arcnexus_coordination.runs AS owner ON owner.project=event.project AND owner.id=event.run
  WHERE owner.project=$1 AND owner.request_id=$2 AND owner.task_id=$3 AND event.content::jsonb @> ${parameter}::jsonb
)`;

/** Keep verification and correction authority under the same repository fence as the write. */
export class StagingBarriers {
  /** Bind mutations to the currently admitted publication task. */
  constructor(
    private readonly client: Client,
    private readonly owner: Owner,
    private readonly guard: () => void,
  ) {}

  /** Read the live target barrier, including when another receipt owns it. */
  async barrier(target: string) {
    this.guard();
    const {
      rows: [held],
    } = await this.client.query<StagingBarrier>(
      `SELECT target,landing AS commit,parent,tree,issue,review,policy,receipt,task,failure
       FROM ${stagingBarriers} WHERE project=$1 AND target=$2`,
      [this.owner[0], target],
    );
    return held;
  }

  /** Admit publication only on clear staging or a linked correction owned by this task. */
  async authorize(attempt: StagingAttempt) {
    const held = await this.barrier(attempt.target);
    if (!held && !attempt.correction) return;
    if (held && this.owns(held) && eligibleCorrection(held, attempt)) return;
    if (held && this.owns(held) && held.failure)
      throw new StagingIntegrationUnavailable(
        'Publish the linked correction against the held staging landing',
      );
    throw new StagingIntegrationUnavailable(
      'Required staging checks are unresolved for this target',
    );
  }

  /** Record a confirmed landing and release the short uncertain-effect marker atomically. */
  async confirmed(landing: StagingLanding & Pick<StagingAttempt, 'correction'>) {
    this.guard();
    const held = await this.barrier(landing.target);
    if (held?.policy === 'legacy' && held.commit === landing.commit && this.owns(held)) {
      await this.adoptLegacy(landing);
      return;
    }
    if (held && (!this.owns(held) || !eligibleCorrection(held, landing)))
      throw new StagingIntegrationUnavailable(
        'The confirmed effect does not match the held staging landing',
      );
    const { rowCount } = await this.client.query(
      `WITH released AS (DELETE FROM ${pendingStaging} WHERE project=$1 AND request_id=$2 AND publication_task=$3
          AND ${retainedObservation('$11')} RETURNING 1)
       INSERT INTO ${stagingBarriers} (project,receipt,task,target,landing,parent,tree,issue,review,policy)
       SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10 FROM released
       ON CONFLICT (project,target) DO UPDATE SET landing=EXCLUDED.landing,parent=EXCLUDED.parent,
         tree=EXCLUDED.tree,review=EXCLUDED.review,policy=EXCLUDED.policy,failure=NULL`,
      [...this.values(landing), JSON.stringify({ gitLandingConfirmed: landing.commit })],
    );
    if (rowCount !== 1)
      throw new StagingIntegrationUnavailable('No exact staging effect was open to confirm');
  }

  /** Upgrade a migrated barrier only after reobserving its exact original Git effect. */
  private async adoptLegacy(landing: StagingLanding) {
    const { rowCount } = await this.client.query(
      `UPDATE ${stagingBarriers} SET policy=$11 WHERE ${exact} AND failure IS NULL`,
      [...this.values({ ...landing, policy: 'legacy' }), landing.policy],
    );
    if (rowCount !== 1) throw unmatched();
  }

  /** Keep a definitive check failure and authorize only its future corrective candidate. */
  async failed(landing: StagingLanding, failure: string) {
    this.guard();
    const { rowCount } = await this.client.query(
      `UPDATE ${stagingBarriers} SET failure=$11 WHERE ${exact} AND (failure IS NULL OR failure=$11)
       AND ${retainedObservation('$12')}`,
      [
        ...this.values(landing),
        failure,
        JSON.stringify({ stagingCheckFailure: { landing, identity: failure } }),
      ],
    );
    if (rowCount !== 1) throw unmatched();
  }

  /** Release only the successfully checked current landing owned by this task. */
  async verified(landing: StagingLanding) {
    this.guard();
    const { rowCount } = await this.client.query(
      `DELETE FROM ${stagingBarriers} WHERE ${exact} AND failure IS NULL AND ${retainedObservation('$11')}`,
      [...this.values(landing), JSON.stringify({ protectedStagingVerified: landing })],
    );
    if (rowCount !== 1) throw unmatched();
  }

  /** Confirm the original receipt and publishing logical child after a restart. */
  private owns(held: StagingBarrier) {
    return held.receipt === this.owner[1] && held.task === this.owner[2];
  }

  /** Bind every mutable query to the full immutable landing identity. */
  private values({ target, commit, parent, tree, issue, review, policy }: StagingLanding) {
    return [...this.owner, target, commit, parent, tree, issue, review, policy];
  }
}

function eligibleCorrection(held: StagingBarrier, attempt: StagingAttempt) {
  const { correction } = attempt;
  return Boolean(
    held.failure &&
    correction?.failure === held.failure &&
    correction.landing === held.commit &&
    correction.base === attempt.parent &&
    attempt.issue === held.issue,
  );
}

function unmatched() {
  return new StagingIntegrationUnavailable(
    'The check result does not match the held staging landing',
  );
}
