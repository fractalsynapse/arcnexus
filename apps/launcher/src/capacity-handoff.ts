import { isDeepStrictEqual } from 'node:util';
import type { AssignmentAdmission } from '../../../packages/platform/src/index.js';
import type { HostAssignment } from './host-assignment.js';

export interface CapacityOccupant {
  id: string;
  identity: AssignmentAdmission;
}

export interface CapacityObservation {
  identity: AssignmentAdmission;
  yielding?: CapacityObservation;
  state: 'unavailable' | 'available' | 'occupied';
  reason?: string;
  occupants: CapacityOccupant[];
}

export interface CapacityDecision {
  readonly observation: CapacityObservation;
  readonly signal: AbortSignal;
  commit<T>(effect: () => Promise<T>): Promise<T>;
}

/** Trusted collaborators must share the existing provider dispatch and reconciliation boundary. */
export interface CapacityComposition {
  identity: Pick<AssignmentAdmission, 'operator' | 'provider'>;
  signal: AbortSignal;
  admission(target: AssignmentAdmission): Promise<boolean>;
  assignment(target: AssignmentAdmission): Promise<HostAssignment | undefined>;
  runtime: {
    dispatch<T>(effect: () => Promise<T>): Promise<T>;
    inspect(target: AssignmentAdmission): Promise<{
      compatible: boolean;
      available: boolean;
      occupants: CapacityOccupant[];
    }>;
  };
}

/** Scope live pool evidence to one serialized durable consumer, without owning another pool. */
export class CapacityHandoff {
  private readonly lifetime = new AbortController();
  private readonly signal: AbortSignal;

  /** Capture authenticated composition independently of any submitted target. */
  constructor(private readonly options: CapacityComposition) {
    this.options = { ...options, identity: structuredClone(options.identity) };
    this.signal = AbortSignal.any([options.signal, this.lifetime.signal]);
  }

  /** Reconcile and validate inside the same dispatch used for provider allocation. */
  decide<T>(
    target: AssignmentAdmission,
    consumer: (scope: CapacityDecision) => Promise<T>,
    yielding?: AssignmentAdmission,
  ) {
    const identity = structuredClone(target);
    const occupant = yielding && structuredClone(yielding);
    return this.options.runtime.dispatch(async () => {
      const observation = await this.observeDecision(identity, occupant);
      const scope = new DecisionScope(observation, this.signal, () =>
        this.observeDecision(identity, occupant),
      );
      try {
        return await consumer(scope);
      } finally {
        scope.close();
      }
    });
  }

  /** Invalidate pending capabilities without stopping independently retained workers. */
  close(): void {
    this.lifetime.abort();
  }

  /** Validate both pinned identities in one dispatch and retain the complete conjunction baseline. */
  private async observeDecision(target: AssignmentAdmission, yielding?: AssignmentAdmission) {
    const focused = await this.observe(target, yielding);
    if (!yielding) return focused;
    const occupied = await this.observe(yielding);
    const valid =
      focused.state === 'occupied' &&
      occupied.state === 'occupied' &&
      isDeepStrictEqual(focused.occupants, occupied.occupants);
    return {
      ...focused,
      yielding: occupied,
      state: valid ? ('occupied' as const) : ('unavailable' as const),
      ...(!valid ? { reason: 'No compatible capacity attributable to the yielding receipt' } : {}),
    };
  }

  /** Refuse substituted identities before exposing any evidence to the consumer. */
  private async observe(
    target: AssignmentAdmission,
    yielding = target,
  ): Promise<CapacityObservation> {
    this.signal.throwIfAborted();
    const { identity, admission, assignment, runtime } = this.options;
    if (target.operator !== identity.operator || target.provider !== identity.provider)
      throw new Error('Capacity connection identity differs');
    const config = await assignment(structuredClone(target));
    if (!config || !matchesAssignment(target, config))
      throw new Error('Capacity assignment identity differs');
    const admitted = await admission(structuredClone(target));
    const actual = await runtime.inspect(structuredClone(target));
    this.signal.throwIfAborted();
    const occupants = structuredClone(actual.occupants);
    const state = capacityState(admitted, actual, yielding);
    return {
      identity: structuredClone(target),
      state,
      occupants,
      ...(state === 'unavailable'
        ? { reason: 'No admitted compatible capacity for this receipt' }
        : {}),
    };
  }
}

/** Keep the decision capability private, single-use and valid only during its consumer. */
class DecisionScope implements CapacityDecision {
  private active = true;
  private used = false;
  private readonly captured: CapacityObservation;
  readonly observation: CapacityObservation;

  /** Retain a private baseline so mutating a public snapshot cannot authorize a decision. */
  constructor(
    observation: CapacityObservation,
    readonly signal: AbortSignal,
    private readonly revalidate: () => Promise<CapacityObservation>,
  ) {
    this.captured = structuredClone(observation);
    this.observation = structuredClone(observation);
  }

  /** Revalidate immediately before entering the consumer's signal-aware durable transaction. */
  async commit<T>(effect: () => Promise<T>): Promise<T> {
    this.assertActive();
    if (this.used) throw new Error('Capacity decision already used');
    this.used = true;
    const current = await this.revalidate();
    this.assertActive();
    if (current.state === 'unavailable' || !isDeepStrictEqual(current, this.captured))
      throw new Error('Capacity observation invalidated');
    return effect();
  }

  /** Expire the capability after the consumer returns or throws. */
  close(): void {
    this.active = false;
  }

  /** Refuse expiration or connection invalidation before permitting effects. */
  private assertActive(): void {
    this.signal.throwIfAborted();
    if (!this.active) throw new Error('Capacity decision expired');
  }
}

function capacityState(
  admitted: boolean,
  actual: Awaited<ReturnType<CapacityComposition['runtime']['inspect']>>,
  occupant: AssignmentAdmission,
): CapacityObservation['state'] {
  if (!admitted || !actual.compatible) return 'unavailable';
  if (actual.available) return 'available';
  return actual.occupants.some((host) => isDeepStrictEqual(host.identity, occupant))
    ? 'occupied'
    : 'unavailable';
}

function matchesAssignment(target: AssignmentAdmission, config: HostAssignment) {
  return (
    target.project === config.project &&
    target.remote === config.remote &&
    target.receipt === config.request &&
    target.revision === config.revision &&
    target.runtime.image === config.image.approvedImage &&
    target.runtime.base === config.image.base
  );
}

/** Compose a public handoff with the existing pool's trusted runtime collaborators. */
export function capacity(options: CapacityComposition): CapacityHandoff {
  return new CapacityHandoff(options);
}
