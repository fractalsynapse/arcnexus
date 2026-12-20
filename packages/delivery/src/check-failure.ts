import type { HostTask } from '../../execution/src/index.js';
import {
  GitHubPullReadFailure,
  GitHubReviewRejection,
  type GitHubPullObservation,
} from '../../collaboration/src/index.js';
import { StagingIntegrationUnavailable } from '../../coordination/src/index.js';
import { MissingStagingPolicy, PublicationHold, StagingBaseMoved } from './staging-integration.js';
import type { Publication } from './publication.js';

/** Return new provider evidence to Workflow without editing an accepted candidate. */
export class PublicationCheckFailure extends Error {
  /** Preserve the exact candidate and complete retained failure artifacts. */
  constructor(
    message: string,
    readonly candidate: string,
    readonly evidence: readonly string[],
    readonly identity: string,
  ) {
    super(message);
  }
}

/** Preserve full provider diagnostics and the reconciliation action without asserting absence. */
export function retainProviderFailure(task: HostTask, publication: Publication, error: unknown) {
  const diagnostic = error instanceof Error ? (error.stack ?? error.message) : String(error);
  const evidence = [task.store('publication-provider-failure.log', errorDetails(error))];
  if (error instanceof GitHubPullReadFailure)
    evidence.push(retainProviderObservation(task, error.observation, error.read));
  if (error instanceof GitHubReviewRejection)
    evidence.push(retainProviderObservation(task, error.observation));
  task.note({
    publicationHold: {
      branch: publication.branch,
      head: publication.head,
      candidate: publication.candidate,
      diagnostic,
      evidence,
      requiredAction: requiredAction(error),
      ...(error instanceof MissingStagingPolicy && { code: 'missing-staging-policy' }),
    },
  });
  return error;
}

function requiredAction(error: unknown) {
  if (error instanceof GitHubPullReadFailure)
    return `Obtain the ${error.read} for ${error.observation.pr} and reverify the retained publication before retrying effects`;
  if (error instanceof PublicationHold || error instanceof StagingIntegrationUnavailable)
    return error.message;
  return 'Resolve the provider diagnostic and observe PR and issue-branch facts before retrying effects';
}

/** Preserve failed provider observations and associated diagnostics beyond the error message. */
function errorDetails(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const command = error as Error & { stdout?: string | Buffer; stderr?: string | Buffer };
  const causes = error instanceof AggregateError ? error.errors : [error.cause];
  return [
    error.stack ?? error.message,
    command.stdout?.toString(),
    command.stderr?.toString(),
    ...causes.filter((cause) => cause !== undefined).map(errorDetails),
  ]
    .filter((detail) => detail !== undefined)
    .join('\n');
}

/** Preserve the old acceptance and the exact staging observation for accountable reassembly. */
export function retainStagingChange(
  task: HostTask,
  publication: Publication,
  error: StagingBaseMoved,
) {
  const change = {
    expected: error.expected,
    observed: error.observed,
    target: publication.target,
    issue: publication.issue,
    head: publication.head,
  };
  const evidence = task.store('publication-staging-changed.json', JSON.stringify(change, null, 2));
  task.note({ publicationStagingChanged: { ...change, evidence } });
  error.evidence = [evidence];
  return error;
}

/** Store source-separated provider observations alongside the complete diagnostic. */
export function retainProviderObservation(
  task: HostTask,
  observation: GitHubPullObservation,
  read?: string,
) {
  return task.store(
    'publication-provider-observation.json',
    JSON.stringify({ read, ...observation }, null, 2),
  );
}
