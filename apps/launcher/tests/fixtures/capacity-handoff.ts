import { Context } from 'cordis';
import {
  launcherPlugin,
  type CapacityComposition,
  type CapacityOccupant,
} from '../../src/index.js';
export type { CapacityDecision as Decision } from '../../src/index.js';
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

/** Control authorities and runtime without implementing the tested handoff. */
export class CapacityFixture {
  readonly connection = new AbortController();
  admitted = true;
  configured = structuredClone(assignment);
  compatible = true;
  available = true;
  occupants: CapacityOccupant[] = [];
  serial = Promise.resolve();
  readonly events: string[] = [];
  readonly receipts = new Map<
    string,
    {
      admitted: boolean;
      configured: typeof assignment;
      compatible: boolean;
    }
  >();

  /** Exercise the installed public service using its canonical exported types. */
  async open() {
    const context = new Context();
    await context.use(launcherPlugin);
    return context.launcher.capacity(this.composition());
  }

  /** Bind authenticated identity separately from target selection. */
  private composition(): CapacityComposition {
    return {
      identity: { operator: identity.operator, provider: identity.provider },
      signal: this.connection.signal,
      admission: async (target) => this.receipts.get(target.receipt)?.admitted ?? this.admitted,
      assignment: async (target) =>
        this.receipts.get(target.receipt)?.configured ?? this.configured,
      runtime: {
        dispatch: (effect) => this.dispatch(effect),
        inspect: async (target) => ({
          compatible: this.receipts.get(target.receipt)?.compatible ?? this.compatible,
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
