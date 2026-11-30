import { z } from 'zod';
import { pullNumber, pullQueryArguments } from './github-pull.js';
import { decodeGitHubResponse } from './read.js';
import { safeContributorBranch } from './git-transport.js';

const oid = z.string().regex(/^[a-f0-9]{40}$/);
const repo = z.object({ nameWithOwner: z.string() });
const branchTarget = z.object({ oid });
const issue = z.object({
  number: z.int().positive(),
  url: z.string(),
  state: z.string(),
  repository: repo,
});
const source = z.object({
  name: z.string(),
  prefix: z.string(),
  target: branchTarget.extend({ tree: branchTarget }).nullable(),
  refUpdateRule: z.object({ viewerCanPush: z.boolean() }).nullable(),
});
const pull = z.object({
  number: z.int().positive(),
  url: z.string(),
  state: z.string(),
  isDraft: z.boolean(),
  baseRefName: z.string(),
  baseRefOid: oid,
  baseRef: z.object({ target: branchTarget.nullable() }).nullable(),
  headRefName: z.string(),
  headRefOid: oid,
  headRef: source.nullable(),
  headRepository: repo.nullable(),
  closingIssuesReferences: z
    .object({ totalCount: z.int().nonnegative(), nodes: z.array(issue.nullable()).nullable() })
    .nullable(),
});
type PullObservation = z.output<typeof pull>;
const repositoryObservation = repo.extend({
  defaultBranchRef: z.object({ name: z.string() }).nullable(),
  isArchived: z.boolean(),
  isDisabled: z.boolean(),
  isLocked: z.boolean(),
  viewerPermission: z.enum(['ADMIN', 'MAINTAIN', 'WRITE', 'TRIAGE', 'READ']).nullable(),
  pullRequest: pull.nullable(),
});
const response = z.object({
  errors: z.array(z.unknown()).length(0).optional(),
  data: z.object({ repository: repositoryObservation.nullable() }),
});

const query = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    nameWithOwner defaultBranchRef { name } isArchived isDisabled isLocked viewerPermission
    pullRequest(number: $number) {
      number url state isDraft baseRefName baseRefOid baseRef { target { oid } }
      headRefName headRefOid headRepository { nameWithOwner }
      headRef { name prefix target { oid ... on Commit { tree { oid } } } refUpdateRule { viewerCanPush } }
      closingIssuesReferences(first: 1) { totalCount nodes { number url state repository { nameWithOwner } } }
    }
  }
}`;

export interface ContributorPull {
  pr: string;
  issue: string;
  sourceRepository: string;
  branch: string;
  head: string;
  base: string;
  tree: string;
}

export interface ContributorPush {
  pr: string;
  issue: string;
  branch: string;
  target: string;
  head: string;
  previous: string;
}

/** Reobserve source authority and refuse a changed head, issue or branch before normal effects. */
export function assertContributorAdvance(input: ContributorPush, observed: ContributorPull) {
  if (!oid.safeParse(input.head).success || input.previous !== observed.head)
    throw new Error('Contributor source head changed or the replacement commit is invalid');
  if (
    input.pr !== observed.pr ||
    input.issue !== observed.issue ||
    input.branch !== observed.branch
  )
    throw new Error('Contributor pull request, source branch or linked issue changed');
}

/** Resolve one exact same-repository contributor PR through provider-controlled fields. */
export async function observeContributor(
  read: (args: string[]) => Promise<string>,
  repository: string,
  pr: string,
  target: string,
  publicationBinding: boolean,
): Promise<ContributorPull> {
  const number = pullNumber(pr, repository);
  const raw = await read(pullQueryArguments(query, repository, number));
  return decodeGitHubResponse(raw, `contributor PR ${number}`, () =>
    contributor(response.parse(JSON.parse(raw)).data.repository, {
      repository,
      number,
      target,
      publicationBinding,
    }),
  );
}

interface Selection {
  repository: string;
  number: number;
  target: string;
  publicationBinding: boolean;
}

function contributor(
  observed: z.output<typeof repositoryObservation> | null,
  selection: Selection,
) {
  const { repository, target, number } = selection;
  const pull = observed?.pullRequest;
  if (
    !observed ||
    !sameRepo(observed, repository) ||
    !pull ||
    pull.number !== number ||
    pullNumber(pull.url, repository) !== number
  )
    throw new Error('Could not verify the bound contributor pull request');
  if (pull.state !== 'OPEN' || pull.isDraft)
    throw new Error('Contributor admission requires an open non-draft pull request');
  if (pull.baseRefName !== target || pull.baseRef?.target?.oid !== pull.baseRefOid)
    throw new Error('Contributor pull request does not match the current staging destination');
  const tree = contributorTree(observed, pull, selection);
  return {
    pr: pull.url,
    issue: linkedIssue(pull, repository),
    sourceRepository: `https://github.com/${repository}.git`,
    branch: pull.headRefName,
    head: pull.headRefOid,
    base: pull.baseRefOid,
    tree,
  };
}

function contributorTree(
  observed: z.output<typeof repositoryObservation>,
  pull: PullObservation,
  { repository, target, publicationBinding }: Selection,
) {
  const { headRepository, headRef, headRefName, headRefOid } = pull;
  if (headRepository && !sameRepo(headRepository, repository))
    throw new Error('Contributor branch is in a foreign fork and cannot be advanced by this Host');
  const permission = observed.viewerPermission;
  const writable =
    permission === null ? publicationBinding : ['ADMIN', 'MAINTAIN', 'WRITE'].includes(permission);
  if (
    !headRepository ||
    !headRef?.target ||
    !observed.defaultBranchRef ||
    observed.isArchived ||
    observed.isDisabled ||
    observed.isLocked ||
    !writable ||
    headRef.refUpdateRule?.viewerCanPush === false ||
    ['main', target, observed.defaultBranchRef.name].includes(headRefName) ||
    headRef.prefix !== 'refs/heads/' ||
    headRef.name !== headRefName ||
    !safeContributorBranch(headRefName)
  )
    throw new Error('Contributor source branch is unwritable under the bound repository policy');
  if (headRef.target.oid !== headRefOid)
    throw new Error('Contributor source branch changed during observation');
  return headRef.target.tree.oid;
}

function linkedIssue(pull: PullObservation, repository: string) {
  const connection = pull.closingIssuesReferences;
  const issue = connection?.nodes?.[0];
  const url = `https://github.com/${repository}/issues/${issue?.number}`;
  if (
    connection?.totalCount !== 1 ||
    connection.nodes?.length !== 1 ||
    !issue ||
    issue.state !== 'OPEN' ||
    !sameRepo(issue.repository, repository) ||
    issue.url.toLowerCase() !== url.toLowerCase()
  )
    throw new Error(
      'Contributor admission requires exactly one linked open issue in the bound repository',
    );
  return issue.url;
}

function sameRepo(candidate: { nameWithOwner: string }, repository: string) {
  return candidate.nameWithOwner.toLowerCase() === repository.toLowerCase();
}
