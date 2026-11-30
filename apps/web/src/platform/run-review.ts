import type { ComponentProps, ReactNode } from 'react';
import type { CommandQuestion } from '../../../../packages/ui/src/index.js';
import type { Question } from './timeline-groups.js';

type Review = NonNullable<Question['review']>;
type QuestionLauncher = Pick<ComponentProps<typeof CommandQuestion>, 'label' | 'customReview'>;

export interface RunReview {
  label: string;
  describe(answer: string): string;
  action?(identity: string): QuestionLauncher;
  receipt?: ReactNode;
}

export type RunReviewAdapter = (review: Review) => RunReview | undefined;
