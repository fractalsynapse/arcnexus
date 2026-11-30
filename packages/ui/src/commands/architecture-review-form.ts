import { createElement as h, Fragment, type ReactNode } from 'react';
import type {
  ArchitectureProposalDetail,
  ArchitectureReviewDecision,
} from '../../../architecture/src/review.js';
import {
  architectureRevisionFeedback,
  summarizeRevisionFeedback,
} from '../../../architecture/src/revision-feedback.js';
import { Tabs } from '../controls/tabs.js';
import { DiffView } from '../content/diff-view.js';
import { MarkdownView } from '../content/markdown-view.js';
import { ProposalReview, type ProposalDecisionOptions } from './proposal-review.js';
import { useProposalDraft, type ProposalDraftState } from './proposal-draft.js';

interface Props {
  proposal: ArchitectureProposalDetail;
  baselineLink?: ReactNode;
  identity: string;
  send?: (answer: string) => Promise<void>;
  renderContent(path: string, content: string, write?: (content: string) => void): ReactNode;
  validateContent(path: string, content: string): readonly string[];
}

/** Review one complete, exact proposal using the shared review shell. */
export function ArchitectureReviewForm(props: Props) {
  const draft = useProposalDraft(props.identity);
  return h(ProposalReview, {
    draft,
    decision: decisionOptions(props, draft),
    children: h(ProposalOverview, { ...props, draft }),
  });
}

function ProposalOverview(props: Props & { draft: ProposalDraftState }) {
  const { proposal, baselineLink, draft } = props;
  return h(
    Fragment,
    null,
    proposal.contribution && h('strong', null, proposal.contribution.owner, ' · Contract approval'),
    h(MarkdownView, { content: proposal.purpose, message: true }),
    baselineLink && h('p', null, 'Baseline ', baselineLink),
    h(Tabs, {
      label: 'Architecture proposal',
      divided: true,
      sections: proposalSections(props, draft),
    }),
  );
}

function decisionOptions(
  { proposal, send, validateContent }: Props,
  draft: ProposalDraftState,
): ProposalDecisionOptions | undefined {
  if (!send) return;
  const invalid = Array.from(draft.edits)
    .filter(([path, text]) => validateContent(path, text).length)
    .map(([path]) => path);
  return {
    send,
    answer: (action) => architectureDecision(action, proposal, draft),
    approveLabel: 'Approve batch',
    help: approvalHelp(draft, proposal),
    validation:
      invalid.length > 0
        ? h('p', { role: 'alert' }, 'Fix validation errors in ' + invalid.join(', '))
        : undefined,
  };
}

function architectureDecision(
  action: ArchitectureReviewDecision['action'],
  proposal: ArchitectureProposalDetail,
  draft: ProposalDraftState,
) {
  const { id, baseline } = proposal;
  return {
    action,
    id,
    baseline,
    ...(action === 'revise' && {
      feedback: architectureRevisionFeedback(draft.feedback, draft.edits),
    }),
  };
}

function proposalSections({ proposal, send, renderContent }: Props, draft: ProposalDraftState) {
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
  draft?: ProposalDraftState,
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
  draft?: ProposalDraftState,
) {
  const files = source.map(({ path, before, content }) => ({
    path,
    before,
    after: draft?.edits.get(path) ?? content,
  }));
  return h(DiffView, {
    ...(files.length === 1 ? { file: files[0]! } : { files }),
    renderContent: (path, content) => {
      const original = source.find((file) => file.path === path)?.content;
      const write =
        draft && original != null ? (text: string) => draft.edit(path, text, original) : undefined;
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

function approvalHelp(draft: ProposalDraftState, proposal: ArchitectureProposalDetail) {
  if (draft.edits.size)
    return 'Request changes to send your file edits back to the owner for a new review.';
  if (proposal.requestedDraft)
    return 'Approve the assignment to send this draft to its owner for separate approval.';
  return 'Approving the whole batch continues this Architect run.';
}
