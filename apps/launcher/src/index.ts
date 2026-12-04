import type { Context } from 'cordis';
export { hostAssignmentSchema, type HostAssignment } from './host-assignment.js';
export { startHost } from './host-runtime.js';
import { enroll, status, connect, doctor } from './connection.js';
import { capacity } from './capacity-handoff.js';

export {
  capacity,
  CapacityHandoff,
  type CapacityComposition,
  type CapacityDecision,
  type CapacityObservation,
  type CapacityOccupant,
} from './capacity-handoff.js';
export { endpoint, type Identity } from './connection.js';

declare module 'cordis' {
  interface Context {
    launcher: {
      enroll: typeof enroll;
      status: typeof status;
      connect: typeof connect;
      doctor: typeof doctor;
      capacity: typeof capacity;
    };
  }
}

export const launcherPlugin = {
  /** Provide the enrollment, capacity and management client to trusted compositions. */
  apply(context: Context) {
    context.provide('launcher', { enroll, status, connect, doctor, capacity });
  },
};
