const issueCreateCommand = 'Command failed: /usr/bin/gh issue create ';
const titleRejection = /^GraphQL: Title is too long \(maximum is \d+ characters\) \(createIssue\)$/;
const issueFailed = 'GitHub could not create the tracking issue.';
const issueTitleRejected = 'GitHub rejected the tracking issue because its title was too long.';

/** Distinguish a definitive rejection from an uncertain issue creation. */
function rejectedIssueTitle(diagnostic: string) {
  return titleRejection.test(diagnostic.trimEnd().split('\n').at(-1) ?? '');
}

/** Keep the full provider failure as evidence while giving the workflow a readable status. */
export class GitHubIssueCreationFailure extends Error {
  readonly rejected: boolean;

  /** Use subprocess stderr to classify the outcome independently of the issue body. */
  constructor(cause: unknown) {
    const stderr = (cause as { stderr?: unknown } | null)?.stderr;
    const rejected = typeof stderr === 'string' && rejectedIssueTitle(stderr);
    super(rejected ? issueTitleRejected : issueFailed, { cause });
    this.rejected = rejected;
  }
}

/** A retained raw diagnostic justifies a retry only when GitHub rejected the title. */
export function legacyIssueTitleRejection(reason: string) {
  return reason.startsWith(issueCreateCommand) && rejectedIssueTitle(reason);
}

/** Project older raw invocations into the same readable statuses. */
export function legacyIssueCreationFailure(reason: string) {
  if (!reason.startsWith(issueCreateCommand)) return;
  return legacyIssueTitleRejection(reason) ? issueTitleRejected : issueFailed;
}
