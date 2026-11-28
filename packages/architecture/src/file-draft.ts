import { z } from 'zod';
import type { DocumentationSettings } from './documentation-settings.js';
import { definitionIssues } from './catalog-schema.js';

export const standardDocumentsResource = 'standard-documents';

export const architectureFamilies = {
  components: 'Components',
  operations: 'Operations',
  roles: 'Roles',
  standards: 'Standards',
  'execution-profiles': 'Execution profiles',
} as const;

export const architectureFamily = z.enum(
  Object.keys(architectureFamilies) as (keyof typeof architectureFamilies)[],
);
export type ArchitectureFamily = z.output<typeof architectureFamily>;

export const architectureFileDraft = z
  .strictObject({
    family: architectureFamily,
    id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
    revision: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/),
    content: z.string(),
    document: z.literal(true).optional(),
  })
  .superRefine(({ family, id, content, document }, context) => {
    if (document) {
      if (family !== 'standards')
        context.addIssue({
          code: 'custom',
          path: ['document'],
          message: 'Only standards link Markdown documents',
        });
      return;
    }
    for (const message of definitionIssues(family, id, content))
      context.addIssue({ code: 'custom', path: ['content'], message });
  });
export type ArchitectureFileDraft = z.output<typeof architectureFileDraft>;
export type ArchitectureDraft = ArchitectureFileDraft | DocumentationSettings;
