import type { ComponentProps, ReactNode } from 'react';
import type { CommandQuestion } from '../../../../packages/ui/src/index.js';
import type { Question } from './timeline-groups.js';

type Review = NonNullable<Question['review']>;
type ReviewDialog = NonNullable<ComponentProps<typeof CommandQuestion>['customReview']>;

export interface RunReview {
  label: string;
  describe(answer: string): string;
  action?(identity: string): ReviewDialog;
  receipt?: ReactNode;
}

export type RunReviewAdapter = (review: Review) => RunReview | undefined;
