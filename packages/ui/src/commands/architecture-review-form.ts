import { createElement as h, type ReactNode } from 'react';
import type { ArchitectureProposalDetail } from '../../../architecture/src/review.js';
import {
  architectureRevisionFeedback,
  summarizeRevisionFeedback,
} from '../../../architecture/src/revision-feedback.js';
import { Tabs } from '../controls/tabs.js';
import { DiffView } from '../content/diff-view.js';
import { MarkdownView } from '../content/markdown-view.js';
import { ReviewActions } from './review-actions.js';
import { ReviewFeedback } from './review-feedback.js';
import { useCommandAction } from './use-command-action.js';
import {
  useArchitectureReviewDraft,
  type ArchitectureReviewDraft,
} from './architecture-review-draft.js';

interface Props {
  proposal: ArchitectureProposalDetail;
  baselineLink?: ReactNode;
  identity: string;
  send?: (answer: string) => Promise<void>;
  renderContent(path: string, content: string, write?: (content: string) => void): ReactNode;
  validateContent(path: string, content: string): readonly string[];
}

type DecisionProps = Required<Pick<Props, 'proposal' | 'send'>> & {
  draft: ArchitectureReviewDraft;
  invalid: string[];
};

/** Review one complete, exact proposal using the shared tab and diff displays. */
export function ArchitectureReviewForm(props: Props) {
  const { proposal, baselineLink, identity, send, validateContent } = props;
  const draft = useArchitectureReviewDraft(identity);
  const invalid = Array.from(draft.files)
    .filter(([path, text]) => validateContent(path, text).length)
    .map(([path]) => path);
  return h(
    'section',
    { className: 'arc-objective-review' },
    proposal.contribution && h('strong', null, proposal.contribution.owner, ' · Contract approval'),
    h(MarkdownView, { content: proposal.purpose, message: true }),
    baselineLink && h('p', null, 'Baseline ', baselineLink),
    h(Tabs, {
      label: 'Architecture proposal',
      divided: true,
      sections: proposalSections(props, draft),
    }),
    send && h(ArchitectureDecisionForm, { proposal, draft, send, invalid }),
  );
}

function proposalSections(
  { proposal, send, renderContent }: Props,
  draft: ArchitectureReviewDraft,
) {
  return [
    ...proposalChanges(proposal, renderContent, send ? draft : undefined),
    ...(proposal.assignments?.length
      ? [{ title: 'Assignments', content: assignmentList(proposal.assignments) }]
      : []),
    { title: 'Consequences', content: items(proposal.consequences, 'No consequences recorded.') },
    {
      title: 'Prerequisites',
      content: items(proposal.implementation, 'No implementation required.'),
    },
    ...revisionSections(proposal.feedback),
  ];
}

function proposalChanges(
  proposal: ArchitectureProposalDetail,
  renderContent: Props['renderContent'],
  draft?: ArchitectureReviewDraft,
) {
  return [
    ...(proposal.requestedDraft
      ? [
          {
            title: 'Requested edit',
            content: proposalFileViews([proposal.requestedDraft], renderContent),
          },
        ]
      : []),
    ...(proposal.files.length
      ? [
          {
            id: 'changes',
            title: `Changes (${proposal.files.length})`,
            content: proposalFileViews(proposal.files, renderContent, draft),
          },
        ]
      : []),
  ];
}

function revisionSections(feedback?: string) {
  return feedback
    ? [
        {
          title: 'Feedback',
          content: h(MarkdownView, { content: summarizeRevisionFeedback(feedback), message: true }),
        },
      ]
    : [];
}

function assignmentList(assignments: NonNullable<ArchitectureProposalDetail['assignments']>) {
  return h(
    'ul',
    { className: 'arc-report-list', role: 'list' },
    assignments.map(({ id, owner, purpose, protectedPaths, implementationPaths, dependsOn }) =>
      h(
        'li',
        { key: id },
        h('strong', null, owner),
        h(MarkdownView, { content: purpose, message: true }),
        items([...protectedPaths, ...implementationPaths], ''),
        dependsOn.length > 0 && h('small', null, 'After ', dependsOn.join(', ')),
      ),
    ),
  );
}

function proposalFileViews(
  source: ArchitectureProposalDetail['files'],
  render: Props['renderContent'],
  draft?: ArchitectureReviewDraft,
) {
  const files = source.map(({ path, before, content }) => ({
    path,
    before,
    after: draft?.files.get(path) ?? content,
  }));
  return h(DiffView, {
    ...(files.length === 1 ? { file: files[0]! } : { files }),
    renderContent: (path, content) => {
      const original = source.find((file) => file.path === path)?.content;
      const write =
        draft && original != null
          ? (text: string) => draft.editFile(path, text, original)
          : undefined;
      return render(path, content, write);
    },
  });
}

function items(entries: string[], empty: string) {
  return entries.length
    ? h(
        'ul',
        { className: 'arc-report-list', role: 'list' },
        entries.map((entry, index) =>
          h(
            'li',
            { key: index },
            h(MarkdownView, { className: 'arc-agent-summary', content: entry, message: true }),
          ),
        ),
      )
    : h('p', null, empty);
}

function ArchitectureDecisionForm({ proposal, draft, send, invalid }: DecisionProps) {
  const { pending, error, perform } = useCommandAction();
  const feedback = architectureRevisionFeedback(draft.feedback, draft.files);
  const help = approvalHelp(draft, proposal);
  const submit = (action: 'approve' | 'decline' | 'revise') =>
    void perform(async () => {
      const { id, baseline } = proposal;
      await send(
        JSON.stringify({ action, id, baseline, ...(action === 'revise' && { feedback }) }),
      );
      draft.clear();
    }, 'The review could not be submitted.');
  return h(
    'div',
    { className: 'arc-objective-review' },
    h(ReviewFeedback, {
      value: draft.feedback,
      disabled: pending,
      change: draft.setFeedback,
    }),
    h('small', null, help),
    invalid.length > 0 &&
      h('p', { role: 'alert' }, 'Fix validation errors in ' + invalid.join(', ')),
    h(ArchitectureReviewActions, { pending, feedback, invalid: !!invalid.length, submit }),
    error && h('p', { role: 'alert' }, error),
  );
}

function approvalHelp(draft: ArchitectureReviewDraft, proposal: ArchitectureProposalDetail) {
  if (draft.files.size)
    return 'Request changes to send your file edits back to the owner for a new review.';
  if (proposal.requestedDraft)
    return 'Approve the assignment to send this draft to its owner for separate approval.';
  return 'Approving the whole batch continues this Architect run.';
}

function ArchitectureReviewActions({
  pending,
  feedback,
  invalid,
  submit,
}: {
  pending: boolean;
  feedback: string;
  invalid: boolean;
  submit(action: 'approve' | 'decline' | 'revise'): void;
}) {
  const hasFeedback = Boolean(feedback.trim());
  return h(ReviewActions, {
    pending,
    decline: { label: 'Decline', onClick: () => submit('decline') },
    revise: {
      label: 'Request changes',
      onClick: () => submit('revise'),
      disabled: !hasFeedback || invalid,
    },
    approve: { label: 'Approve batch', onClick: () => submit('approve'), disabled: hasFeedback },
  });
}
