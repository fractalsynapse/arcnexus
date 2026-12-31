/** Keep the structured Planner response shape valid for strict Codex JSON schemas. */
const citationSchema = {
  type: 'object',
  properties: { path: { type: 'string' }, quote: { type: 'string' } },
  required: ['path', 'quote'],
  additionalProperties: false,
} as const;

export const plannerOutputSchema = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    ratings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          alignment: { type: 'string', enum: ['strong', 'partial', 'unmapped'] },
          evidence: { type: 'string', enum: ['demonstrated', 'partial', 'unverified'] },
          reason: { type: 'string' },
          sources: { type: 'array', items: citationSchema },
          observations: { type: 'array', items: citationSchema },
        },
        required: ['id', 'alignment', 'evidence', 'reason', 'sources', 'observations'],
        additionalProperties: false,
      },
    },
    comparison: { type: 'array', items: { type: 'string' } },
    changes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          category: { type: 'string' },
          content: { type: ['string', 'null'] },
        },
        required: ['id', 'category', 'content'],
        additionalProperties: false,
      },
    },
    links: { type: 'array', items: { type: 'string' } },
    sources: { type: 'array', items: citationSchema },
    objectiveFile: {
      type: 'object',
      properties: { name: { type: 'string' }, category: { type: 'string' } },
      required: ['name', 'category'],
      additionalProperties: false,
    },
  },
  required: ['summary', 'ratings', 'comparison', 'changes', 'links', 'sources', 'objectiveFile'],
  additionalProperties: false,
} as const;
