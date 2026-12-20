import type { Context } from 'cordis';
import { z } from 'zod';
import { dataOperation, type DataScope } from '../../data/src/index.js';
import { modelRequest } from '../../foundation/src/model-request.js';

const selection = z.strictObject({ component: z.string().min(1), activity: z.string().min(1) });
const inspection = z.strictObject({
  actor: z.string(),
  component: z.string(),
  activity: z.string(),
  conversation: z.string().optional(),
  placeholders: z.array(z.string()),
  request: modelRequest,
});

type Project = { directory: string; revision: string };

/** Register a project-scoped, read-only projection of the Commands inspection. */
export function commandInspectionPlugin(
  resolve: (scope: DataScope) => Promise<Project | undefined>,
) {
  return {
    inject: ['commands', 'data', 'architecture'],
    /** Resolve a pinned project from trusted bindings before invoking Commands. */
    apply(context: Context) {
      const projectFor = async (scope: DataScope) => {
        const project = await resolve(scope);
        if (!project) throw new Error('Project inspection is unavailable');
        return project;
      };
      const read = dataOperation(selection, inspection, async (scope, input) =>
        context.commands.inspect({ ...input, ...(await projectFor(scope)) }),
      );
      const architect = dataOperation(z.strictObject({}), inspection, async (scope) => {
        const project = await projectFor(scope);
        const { architect } = context.architecture.captureAuthority(
          project.directory,
          project.revision,
        ).project;
        if (!architect) throw new Error('The captured project has no Architect binding');
        return context.commands.inspect({ ...project, ...architect });
      });
      context.effect(() =>
        context.data.register({ id: 'agent-inspection', operations: { read, architect } }),
      );
    },
  };
}
