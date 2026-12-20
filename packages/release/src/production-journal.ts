import type { HostTask } from '../../execution/src/index.js';
import { textDigest } from '../../foundation/src/index.js';
import {
  authorizationIdentity,
  publicationChanged,
  publicationConflict,
  type FailedProductionCheck,
  type ProductionObservation,
} from './production-observation.js';

export interface ProductionIncident {
  id: string;
  release: string;
  checks: readonly FailedProductionCheck[];
  task?: string;
  recoveredBy?: string;
}

export type ProductionResult =
  | {
      kind: 'delivered';
      release: string;
      commit: string;
      evidence: readonly string[];
      recovered: readonly string[];
    }
  | {
      kind: 'blocked';
      release: string;
      reason: string;
      evidence: readonly string[];
      incident?: ProductionIncident;
    };

export type IncidentRecord = Omit<ProductionIncident, 'task' | 'recoveredBy'> & {
  priority: 'production-outage';
  goal: string;
  instruction: string;
  scope: string;
  evidence: readonly string[];
};

type ReleaseEvent = {
  productionObservation?: { release: ProductionObservation; evidence: string };
  productionResult?: ProductionResult;
  productionIncident?: IncidentRecord;
};

/** Project the target-wide release barrier from the same durable Host journal. */
export class ProductionHistory {
  private readonly events: readonly ReleaseEvent[];
  readonly incidents = new Map<string, IncidentRecord>();

  /** Recover releases and the latest observations for each incident from all attempts. */
  constructor(task: HostTask) {
    this.events = task.observations<ReleaseEvent>();
    for (const { productionIncident } of this.events)
      if (productionIncident) this.incidents.set(productionIncident.release, productionIncident);
  }

  /** Read the previously recorded verification outcome for an exact release. */
  result(id: string) {
    return this.events.findLast(({ productionResult }) => productionResult?.release === id)
      ?.productionResult;
  }

  /** Locate the newest authorized provider evidence for the exact release. */
  lastObservation(id: string) {
    return this.events.findLast(
      ({ productionObservation }) => productionObservation?.release.id === id,
    )?.productionObservation;
  }

  /** Preserve historical publication identities when later observations become unavailable. */
  observations(id: string) {
    return this.events.flatMap(({ productionObservation }) =>
      productionObservation?.release.id === id ? [productionObservation.release] : [],
    );
  }

  /** Resolve the corrective release that finished this incident. */
  recovery(incident: string) {
    return this.events.find(
      ({ productionResult }) =>
        productionResult?.kind === 'delivered' && productionResult.recovered.includes(incident),
    )?.productionResult?.release;
  }

  /** Refuse changed authorization and protect the target while an incident is unresolved. */
  authorityHold(release: ProductionObservation) {
    for (const { productionObservation } of this.events) {
      const prior = productionObservation?.release;
      if (!prior) continue;
      if (prior.id !== release.id && prior.authorization === release.authorization)
        return 'A production authorization cannot identify more than one release.';
      if (prior.id !== release.id) continue;
      if (authorizationIdentity(prior) !== authorizationIdentity(release))
        return 'The exact retained release authorization changed.';
      const conflict = publicationConflict(prior, release);
      if (conflict) return conflict;
    }
    const pending = [...this.incidents.values()].findLast(({ id }) => !this.recovery(id));
    if (pending && pending.release !== release.id && pending.release !== release.corrects)
      return `Production incident ${pending.id} is unresolved. Ordinary promotion is held.`;
    if (!release.corrects) return;
    if (
      (!this.incidents.has(release.id) && pending?.release !== release.corrects) ||
      !publicationChanged(this.observations(release.corrects), release)
    )
      return 'A corrective production release needs a distinct authorized publication for the unresolved incident.';
  }

  /** Link verified correction through the retained chain of failed release attempts. */
  correctedIncidents(release: ProductionObservation) {
    const recovered = new Set<string>();
    let predecessor = release.corrects;
    while (predecessor) {
      const incident = this.incidents.get(predecessor);
      if (!incident || recovered.has(incident.id) || this.recovery(incident.id)) break;
      recovered.add(incident.id);
      predecessor = this.lastObservation(predecessor)?.release.corrects;
    }
    return [...recovered];
  }
}

/** Register exact provider evidence without repeating identical observations. */
export function retainObservation(
  task: HostTask,
  history: ProductionHistory,
  release: ProductionObservation,
) {
  const prior = history.lastObservation(release.id);
  const bytes = JSON.stringify(release);
  if (prior && JSON.stringify(prior.release) === bytes) return [prior.evidence];
  const evidence = task.store('production-observation.json', bytes + '\n');
  task.note({ productionObservation: { release, evidence } });
  return [evidence];
}

/** Retain all confirmed failures before any child task can begin. */
export function openIncident(
  task: HostTask,
  release: ProductionObservation,
  checks: readonly FailedProductionCheck[],
  evidence: readonly string[],
) {
  const id = textDigest(authorizationIdentity(release));
  const record = task.store(
    'production-incident.json',
    JSON.stringify({ release, checks, evidence }, null, 2) + '\n',
  );
  const incident: IncidentRecord = {
    id,
    release: release.id,
    priority: 'production-outage',
    goal: release.goal,
    instruction: [
      `Production outage for ${release.target} at ${release.commit}.`,
      'Investigate and prepare an independently verified correction through ordinary staging.',
      ...checks.map(({ id, subject }) => `Failed production check ${id} for ${subject}.`),
      `Trusted release and failure evidence: ${record}`,
      `Original goal:\n${release.goal}`,
    ].join('\n\n'),
    scope: `production:incident:${id}`,
    checks,
    evidence: [...evidence, record],
  };
  task.note({ productionIncident: incident });
  return incident;
}

/** Keep every confirmed result under the incident's stable authority and existing task identity. */
export function retainFailures(
  task: HostTask,
  incident: IncidentRecord,
  failed: readonly FailedProductionCheck[],
  evidence: readonly string[],
) {
  const checks = [...incident.checks];
  for (const failure of failed)
    if (!checks.some(({ id, subject }) => id === failure.id && subject === failure.subject))
      checks.push(failure);
  const combined = [...new Set([...incident.evidence, ...evidence])];
  if (checks.length === incident.checks.length && combined.length === incident.evidence.length)
    return incident;
  const updated = { ...incident, checks, evidence: combined };
  task.note({ productionIncident: updated });
  return updated;
}

export function incidentView(
  task: HostTask,
  { id, release, scope, instruction, checks }: IncidentRecord,
): ProductionIncident {
  const child = task.journal.childTimeline(instruction, scope)[0]?.taskID;
  return { id, release, checks, ...(child && { task: child }) };
}

export function blocked(
  release: string,
  reason: string,
  evidence: readonly string[] = [],
  incident?: ProductionIncident,
) {
  return { kind: 'blocked', release, reason, evidence, ...(incident && { incident }) } as const;
}
