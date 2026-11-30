import { createElement as h } from 'react';
import { CommitLink, DialogButton, ExternalLink, Icon } from '../../../../packages/ui/src/index.js';
import { issueLink, pullLink } from './github-links.js';
import type { RecordedOutcome } from './execution-outcome.js';
import { OutcomeFileExplorer } from './outcome-file-explorer.js';
import { useExecution } from './execution-scope.js';

/** Keep repository references and the observed changed-file count together. */
export function OutcomeLinks({ value, remote }: { value: RecordedOutcome; remote?: string }) {
  const { detail } = useExecution();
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
    changedPaths && changedFiles(changedPaths, detail),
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

function changedFiles(files: readonly string[], detail?: string) {
  const label = files.length + (files.length === 1 ? ' file changed' : ' files changed');
  return files.length && detail
    ? h(DialogButton, {
        title: 'Changed files',
        label,
        accessibleLabel: label,
        buttonIcon: 'file',
        className: 'arc-outcome-file-button',
        expandable: true,
        children: h(OutcomeFileExplorer, { files, label: 'Changed files', scope: { detail } }),
      })
    : h('span', null, h(Icon, { name: 'file' }), label);
}

function pullCaption(state?: string) {
  if (state?.toLowerCase() === 'merged') return 'Staging PR merged';
  if (state?.toLowerCase() === 'closed') return 'Staging PR closed';
  return 'Staging PR created';
}
