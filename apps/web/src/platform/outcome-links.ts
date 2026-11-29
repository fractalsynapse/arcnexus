import { createElement as h } from 'react';
import { CommitLink, ExternalLink, Icon } from '../../../../packages/ui/src/index.js';
import { issueLink, pullLink } from './github-links.js';
import type { RecordedOutcome } from './execution-outcome.js';

/** Keep repository references and the observed changed-file count together. */
export function OutcomeLinks({ value, remote }: { value: RecordedOutcome; remote?: string }) {
  const { outcome, issue, pull, changedPaths } = value;
  const issueUrl = issue && issueLink(remote, issue);
  const pullUrl = pull && pullLink(remote, pull.url);
  const merged = outcome?.kind === 'merged';
  const files = changedPaths?.length;
  if (!issueUrl && !pullUrl && files === undefined && !(merged && outcome?.commit)) return null;
  return h(
    'div',
    { className: 'arc-outcome-links' },
    issueUrl && h(ExternalLink, { href: issueUrl }, h(Icon, { name: 'issue' }), 'Issue #' + issue),
    files !== undefined &&
      h(
        'span',
        null,
        h(Icon, { name: 'file' }),
        files + (files === 1 ? ' file changed' : ' files changed'),
      ),
    pullUrl &&
      h(
        ExternalLink,
        { href: pullUrl },
        h(Icon, { name: 'pull' }),
        pullCaption(merged ? 'merged' : pull?.state),
      ),
    merged && outcome?.commit && h(CommitLink, { revision: outcome.commit, remote }),
  );
}

function pullCaption(state?: string) {
  if (state?.toLowerCase() === 'merged') return 'Staging PR merged';
  if (state?.toLowerCase() === 'closed') return 'Staging PR closed';
  return 'Staging PR created';
}
