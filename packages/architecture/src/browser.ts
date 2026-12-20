import { z } from 'zod';

export {
  componentActivityFlow,
  recordedActivityInstructions,
  type ComponentActivityFlow,
} from './catalog-schema.js';

const text = z.string().refine((value) => Boolean(value.trim()));

/** Share the optional presentation across the local tool and durable browser receipt. */
export const humanQuestionDetails = z.strictObject({
  context: text.optional().describe('Brief background the operator needs to make the decision'),
  choices: z.array(text).optional().describe('Distinct complete responses the operator can choose'),
});

export type HumanQuestionDetails = z.output<typeof humanQuestionDetails>;

export const humanQuestionInput = z.strictObject({
  question: text.describe('One specific decision stated as a short question in plain language'),
  details: humanQuestionDetails.optional(),
});

/** Give terminal clients the same decision and choices while preserving exact gate identity. */
export function humanQuestionPrompt(question: string, details?: HumanQuestionDetails) {
  const choices = details?.choices?.map((choice) => '- ' + choice).join('\n');
  return [question, details?.context, choices].filter(Boolean).join('\n\n');
}
