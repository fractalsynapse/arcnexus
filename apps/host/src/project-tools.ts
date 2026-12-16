import { Context } from 'cordis';
import type { Client } from 'pg';
import { hostedAnalystPlugin } from '../../db/src/index.js';
import {
  type ActivitySelection,
  type ActivityAuthority,
} from '../../../packages/architecture/src/index.js';
import { claimedProjectTools } from '../../../packages/execution/src/index.js';
import { shellPlugin } from '../../../packages/shell/src/index.js';
import { dataPlugin } from '../../../packages/data/src/index.js';

type Assignment = Parameters<typeof hostedAnalystPlugin>[1] & { directory: string };
type Inputs = Parameters<typeof claimedProjectTools>;
type Runtime = Omit<Inputs[2], 'scope' | 'validate' | 'openAnalyst'>;
declare module 'cordis' {
  interface Context {
    hostedTools: {
      activate(
        selection: ActivitySelection,
        runtime: Runtime,
        observe: Inputs[3],
      ): ReturnType<typeof claimedProjectTools>;
    };
  }
}

/** Resolve authority from the launch assignment once, outside any mutable candidate checkout. */
export function hostedToolsPlugin(database: Client, assignment: Assignment) {
  const { directory, revision } = assignment;
  return {
    inject: ['architecture'],
    async apply(context: Context) {
      const readers = new Context();
      await readers.use(hostedAnalystPlugin(database, assignment));
      let captured: ActivityAuthority | undefined;
      context.provide('hostedTools', {
        async activate({ component, activity }, runtime, observe) {
          const authority = (captured ??= context.architecture.captureAuthority(
            directory,
            revision,
          ));
          const selection = { authority, component, activity };
          const binding = await readers.hostedAnalyst.bind(selection);
          const plugins = await parsers(
            authority.inspect(component, activity).grants.resources,
            binding.scope,
          );
          return claimedProjectTools(plugins, selection, { ...runtime, ...binding }, observe);
        },
      });
    },
  };
}

async function parsers(
  resources: string[],
  expected: import('../../../packages/data/src/index.js').DataScope,
) {
  const plugins = new Context();
  await plugins.use(shellPlugin);
  await plugins.use(
    dataPlugin(
      ({ scope, resource, operation }) =>
        operation === 'sql' &&
        scope.project === expected.project &&
        scope.execution === expected.execution &&
        scope.principal === expected.principal &&
        resources.includes(resource),
    ),
  );
  return plugins;
}
