import assert from 'node:assert/strict';
import { Context } from 'cordis';
import { launcherPlugin } from '../../src/index.js';
import type { AssignmentAdmission } from '../../../../packages/platform/src/index.js';
import { assignment } from './host-assignment.js';

export const identity: AssignmentAdmission = {
  operator: 'operator-a',
  provider: 'provider-a',
  project: assignment.project,
  remote: assignment.remote,
  receipt: assignment.request,
  revision: assignment.revision,
  runtime: { image: assignment.image.approvedImage, base: assignment.image.base },
};

export const boundary: import('../../../../packages/workflow/src/index.js').RefinementYieldBoundary =
  {
    invocation: 'refine-invocation-a',
    admission: 'admission-a',
    completed: { kind: 'phase', round: '1', phase: 'Plan' },
    child: {
      identity: 'completed-plan-child',
      outcome: {
        kind: 'planned',
        commit: assignment.revision,
        summary: 'Plan retained',
        evidence: ['plan-report'],
      },
    },
    continuation: {
      total: '2',
      round: '1',
      position: { phase: 'Architect' },
      inventory: { kind: 'captured', identity: 'inventory-a', goals: [] },
    },
    reconciliation: ['child-effects-reconciled'],
  };

export interface Occupant {
  id: string;
  identity: AssignmentAdmission;
}

export interface Observation {
  identity: AssignmentAdmission;
  state: 'unavailable' | 'available' | 'occupied';
  reason?: string;
  occupants: Occupant[];
}

export interface Decision {
  observation: Observation;
  signal: AbortSignal;
  commit<T>(effect: () => Promise<T>): Promise<T>;
}

export interface Handoff {
  decide<T>(target: AssignmentAdmission, consumer: (scope: Decision) => Promise<T>): Promise<T>;
  close(): void;
}

/** Proposed public factory shape pending production exports. */
interface Composition {
  identity: { operator: string; provider: string };
  signal: AbortSignal;
  admission(target: AssignmentAdmission): Promise<boolean>;
  assignment(target: AssignmentAdmission): Promise<typeof assignment | undefined>;
  runtime: {
    dispatch<T>(effect: () => Promise<T>): Promise<T>;
    inspect(target: AssignmentAdmission): Promise<{
      compatible: boolean;
      available: boolean;
      occupants: Occupant[];
    }>;
  };
}

/** Control authorities and runtime without implementing the tested handoff. */
export class CapacityFixture {
  readonly connection = new AbortController();
  admitted = true;
  configured = structuredClone(assignment);
  compatible = true;
  available = true;
  occupants: Occupant[] = [];
  serial = Promise.resolve();
  readonly events: string[] = [];

  /** Install the real public plugin before obtaining its proposed factory. */
  async open() {
    const context = new Context();
    await context.use(launcherPlugin);
    const factory: unknown = Reflect.get(context.launcher, 'capacity');
    assert.equal(typeof factory, 'function', 'Launcher must expose the trusted capacity handoff');
    const create = factory as (options: Composition) => Handoff;
    return create(this.composition());
  }

  /** Bind authenticated identity separately from target selection. */
  private composition(): Composition {
    return {
      identity: { operator: identity.operator, provider: identity.provider },
      signal: this.connection.signal,
      admission: async () => this.admitted,
      assignment: async () => this.configured,
      runtime: {
        dispatch: (effect) => this.dispatch(effect),
        inspect: async () => ({
          compatible: this.compatible,
          available: this.available,
          occupants: structuredClone(this.occupants),
        }),
      },
    };
  }

  /** Observe the existing provider serialization boundary. */
  private dispatch<T>(effect: () => Promise<T>): Promise<T> {
    const result = this.serial.then(async () => {
      this.events.push('enter');
      try {
        return await effect();
      } finally {
        this.events.push('leave');
      }
    });
    this.serial = result.then(
      () => {},
      () => {},
    );
    return result;
  }
}

export function completion() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
