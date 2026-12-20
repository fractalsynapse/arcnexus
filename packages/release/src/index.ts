import type { Context } from 'cordis';
import { ProductionRelease } from './production-release.js';
import type { ProductionBinding } from './production-observation.js';

export type { ProductionBinding, ProductionObservation } from './production-observation.js';
export type { ProductionIncident, ProductionResult } from './production-journal.js';

declare module 'cordis' {
  interface Context {
    productionRelease: ProductionRelease;
  }
}

/** Install the production observer only when the trusted Host supplies a binding. */
export function productionReleasePlugin(binding: ProductionBinding) {
  return {
    inject: ['execution', 'workflow'],
    apply(context: Context) {
      context.provide(
        'productionRelease',
        new ProductionRelease(binding, context.execution, context.workflow),
      );
    },
  };
}
