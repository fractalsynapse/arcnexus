import { supplierEpisodes } from '../../coordination/src/index.js';
import { z } from 'zod';
import { findingReference, improvementProposal } from '../../architecture/src/index.js';
import type { Feedback } from '../../direction/src/index.js';
import type { HostTask } from './index.js';
import type { Contribution } from './reflection-assessment.js';

interface Frame {
  feedback?: Feedback;
  supplier?: { milestone: string; request: Extract<Feedback, { kind: 'supplier' }> };
  nativeStarted?: Contribution & { orderedActivity?: boolean };
  repair?: { milestone: string };
}
type Proposal = z.output<typeof improvementProposal>;
const review = z.strictObject({
  request: findingReference.shape.sequence,
  foreseeable: z.boolean(),
  disposition: z.enum(['ownership', 'interface', 'provisioning', 'dependency', 'separation']),
  proposal: improvementProposal.shape.key,
});
export const delegationReviews = z.array(review);

function requests(task: HostTask) {
  const timeline = task.journal.timeline().filter((f) => f.taskID === task.taskID && f.observation);
  const episodes = supplierEpisodes(timeline);
  return timeline.flatMap((frame) => {
    const event = frame.observation as Frame;
    const at = Date.parse(frame.timestamp ?? '');
    return [{ ...event, sequence: frame.sequence, at, observations: episodes.get(frame.sequence) }];
  });
}

function handoff(next: ReturnType<typeof requests>, origin: Contribution, owner: string) {
  const resumed = next.findIndex(
    ({ nativeStarted: n }) =>
      n?.orderedActivity && n.milestone === origin.milestone && n.component === origin.component,
  );
  const pending = resumed < 0 ? next : next.slice(0, resumed);
  const link = pending.find(
    (e) =>
      e.supplier?.request.requester === origin.milestone && e.supplier?.request.owner === owner,
  )?.supplier;
  const end = next[resumed]?.at;
  return { pending, link, end, resumed };
}

/** Retain the original request even if the graph inserted a different supplying milestone. */
export function delegations(task: HostTask, origin: Contribution) {
  if (!origin.milestone) return [];
  const events = requests(task);
  return events.flatMap(({ feedback, sequence, at, observations }, index) => {
    if (!observations || feedback?.kind !== 'supplier' || feedback.requester !== origin.milestone)
      return [];
    const next = events.slice(index + 1);
    const { pending, link, end, resumed } = handoff(next, origin, feedback.owner);
    const supplier = link?.milestone ?? feedback.milestone;
    return [
      {
        request: sequence,
        observations,
        requester: origin.component,
        supplyingComponent: feedback.owner,
        supplier,
        reason: feedback.reason,
        capability: feedback.question ?? feedback.criterion ?? feedback.reason,
        evidence: feedback.evidence,
        waitMs: end !== undefined && end >= at ? end - at : null,
        corrections: pending.filter((e) => e.repair?.milestone === supplier).map((e) => e.sequence),
        returnSequence: next[resumed]?.sequence ?? null,
      },
    ];
  });
}

/** Require a distinct disposition and a checkable proposal for every observed handoff. */
export function validateDelegations(
  requests: ReturnType<typeof delegations>,
  votes: z.output<typeof delegationReviews>,
  accepted: ReadonlyMap<string, Proposal>,
  execution: string,
) {
  if (votes.length !== requests.length) return 'Supply one delegation review per recorded request';
  for (const record of requests) {
    const matches = votes.filter((vote) => vote.request === record.request);
    if (matches.length !== 1) return 'Missing or duplicate review for request ' + record.request;
    const proposal = accepted.get(matches[0]!.proposal);
    if (
      !proposal?.components.includes(record.requester) ||
      !proposal.components.includes(record.supplyingComponent) ||
      !proposal.observations.some(
        (ref) =>
          typeof ref !== 'string' && ref.execution === execution && ref.sequence === record.request,
      )
    )
      return 'Cite request ' + record.request + ' in a proposal naming both affected components';
  }
}
