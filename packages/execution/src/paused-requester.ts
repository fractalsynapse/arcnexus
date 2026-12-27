import type { Milestone } from '../../direction/src/index.js';
type Link = Pick<Milestone, 'id' | 'owner' | 'checkpointFrom'>;
export interface RequestEvent {
  checkpoint?: { head: string };
  activation?: { milestone: string; outcome: NonNullable<RequestEvent['feedback']> };
  feedback?: { kind: string; requester?: string; milestone?: string; owner?: string };
  supplier?: { milestone: string; request: NonNullable<RequestEvent['feedback']> };
  confirmed?: string;
}
export function linkedProducer(milestone: Link, events: RequestEvent[]) {
  const { id, owner, checkpointFrom } = milestone;
  const link = events.findLastIndex((e) => e.supplier?.milestone === id);
  const request = events[link]?.supplier?.request;
  if (
    request?.kind !== 'supplier' ||
    request.requester !== checkpointFrom ||
    request.owner !== owner ||
    request.milestone !== id
  )
    throw new Error('Missing linked paused requester for ' + id);
  return confirmedRequest(events.slice(0, link), milestone);
}

function confirmedRequest(prior: RequestEvent[], { id, owner, checkpointFrom }: Link) {
  const feedback = prior.findLastIndex(
    (e) =>
      e.feedback?.kind === 'supplier' &&
      e.feedback.requester === checkpointFrom &&
      e.feedback.milestone === id &&
      e.feedback.owner === owner,
  );
  const prefix = prior.slice(0, feedback);
  const head = prefix.findLast((e) => e.checkpoint)?.checkpoint?.head;
  if (feedback < 0 || !head || prefix.findLast((e) => e.confirmed)?.confirmed !== head)
    throw new Error('Paused requester has no confirmed producer checkpoint: ' + checkpointFrom);
  const activation = prefix.findLast((e) => e.activation)?.activation;
  if (
    activation?.milestone !== checkpointFrom ||
    activation?.outcome.kind !== 'supplier' ||
    activation.outcome.owner !== owner ||
    activation.outcome.milestone !== id
  )
    throw new Error('Missing matching requesting activation for ' + id);
  return head;
}
