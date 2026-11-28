import { createElement as h, type ReactElement } from 'react';
import type {
  ArchitectureProposalDetail,
  ArchitectureReview,
} from '../../../../packages/architecture/src/review.js';
import { ArchitectureReviewForm, CommitLink } from '../../../../packages/ui/src/index.js';
import { useResource } from './resource.js';
import { useExecution } from './execution-scope.js';
import { ArchitectureFilePreview, architecturePreviewIssues } from './architecture-file-preview.js';

/** Fetch the exact proposal only while its review dialog is mounted. */
export function ArchitectureReviewContent({
  review,
  identity,
  send,
}: {
  review: ArchitectureReview;
  identity: string;
  send?: (answer: string) => Promise<void>;
}): ReactElement {
  const { events, project } = useExecution();
  const query = new URLSearchParams({ proposal: review.id });
  const result = useResource<ArchitectureProposalDetail>(events && events + '/proposal?' + query);
  if (result.error) return h('p', { role: 'alert' }, result.error);
  if (!result.value) return h('p', { role: 'status' }, 'Loading architecture proposal…');
  if (result.value.id !== review.id || result.value.baseline !== review.baseline)
    return h('p', { role: 'alert' }, 'The proposal changed. Reopen the review.');
  return h(ArchitectureReviewForm, {
    proposal: result.value,
    baselineLink: h(CommitLink, { remote: project?.remote, revision: result.value.baseline }),
    identity,
    send,
    renderContent: (path, content, write) => h(ArchitectureFilePreview, { path, content, write }),
    validateContent: architecturePreviewIssues,
  });
}
