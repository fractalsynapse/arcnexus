import { createElement as h } from 'react';
import { ExternalLink } from '../../../../packages/ui/src/index.js';
import { issueLink, pullLink } from './github-links.js';

function LinkedRecord({
  href,
  label,
  state,
  closed,
}: {
  href: string;
  label: string;
  state?: string;
  closed?: boolean;
}) {
  const anchor = h(ExternalLink, { href }, label);
  return h(
    'span',
    { className: 'arc-github-record' },
    closed ? h('s', null, anchor) : anchor,
    state && h('small', null, state),
  );
}

interface RecordedLinks {
  issue?: string;
  pull?: { url: string; state?: string } | null;
  outcome?: { kind?: string } | null;
}

export function OutcomeLinks({ value, remote }: { value: RecordedLinks; remote?: string }) {
  const { outcome, issue, pull } = value;
  const issueUrl = issue && issueLink(remote, issue);
  const pullUrl = pull && pullLink(remote, pull.url);
  const merged = outcome?.kind === 'merged';
  return (
    (issueUrl || pullUrl) &&
    h(
      'div',
      { className: 'arc-platform-inline arc-github-outcome' },
      issueUrl && h(LinkedRecord, { href: issueUrl, label: 'Issue #' + issue }),
      pullUrl &&
        h(LinkedRecord, {
          href: pullUrl,
          label: 'PR #' + pullUrl.split('/').at(-1),
          state: merged ? 'Merged' : pull?.state,
          closed: merged || pull?.state === 'closed',
        }),
    )
  );
}
