import { z } from 'zod';
import { stagingCheckRequirements } from './staging-ci.js';

type Read = (path: string) => Promise<unknown>;

export interface StagingRules {
  repository: string;
  target: string;
  publisherApp: number;
  writerRuleset: number;
  verificationRuleset: number;
  otherRefsRuleset: number;
}

const actor = z.object({
  actor_type: z.string(),
  actor_id: z.number().nullable(),
  bypass_mode: z.string(),
});
const rule = z.object({
  type: z.string(),
  parameters: z.record(z.string(), z.unknown()).optional(),
});
const ruleset = z.object({
  id: z.int().positive(),
  target: z.literal('branch'),
  source: z.string(),
  source_type: z.literal('Repository'),
  enforcement: z.literal('active'),
  conditions: z.object({
    ref_name: z.object({ include: z.array(z.string()), exclude: z.array(z.string()) }),
  }),
  bypass_actors: z.array(actor),
  rules: z.array(rule),
});

type Ruleset = z.output<typeof ruleset>;
const matchingRef = (refs: string[], ref: string) => refs.length === 1 && refs[0] === ref;
const exactStaging = ({ conditions: { ref_name: refs } }: Ruleset, ref: string) =>
  matchingRef(refs.include, ref) && refs.exclude.length === 0;
const restrictsUpdates = (item: z.output<typeof rule>) =>
  item.type === 'update' &&
  (item.parameters === undefined || item.parameters.update_allows_fetch_and_merge === false);

/** Require independent writer, review and other-ref protections on the live provider. */
export async function verifyStagingRules(read: Read, policy: StagingRules) {
  const { repository, target, writerRuleset, verificationRuleset, otherRefsRuleset } = policy;
  const ref = 'refs/heads/' + target;
  const ids = [writerRuleset, verificationRuleset, otherRefsRuleset];
  if (new Set(ids).size !== ids.length) throw new Error('Staging rulesets must be separate');
  const [writer, checks, other] = await Promise.all(
    ids.map((id) => ruleDetails(read, repository, id)),
  );
  await verifyNoUpstream(read, repository, [writer!, other!]);
  assertWriter(writer!, ref, policy.publisherApp);
  assertVerification(checks!, ref);
  assertOtherRefs(other!, ref, policy.publisherApp);
  await assertEffective(read, policy, stagingCheckRequirements(checks!.rules).length > 0);
}

async function ruleDetails(read: Read, repository: string, id: number) {
  const rule = ruleset.parse(
    await read(`repos/${repository}/rulesets/${id}?includes_parents=false`),
  );
  if (rule.id !== id || rule.source.toLowerCase() !== repository.toLowerCase())
    throw new Error('The pinned GitHub ruleset belongs to another repository');
  return rule;
}

/** GitHub can omit the update parameters. A standalone repository cannot sync a fork upstream. */
async function verifyNoUpstream(read: Read, repository: string, policies: Ruleset[]) {
  if (
    !policies.some(({ rules }) =>
      rules.some(({ type, parameters }) => type === 'update' && parameters === undefined),
    )
  )
    return;
  const observed = z
    .object({ full_name: z.string(), fork: z.boolean() })
    .parse(await read('repos/' + repository));
  if (observed.fork || observed.full_name.toLowerCase() !== repository.toLowerCase())
    throw new Error('The protected repository may have an upstream update path');
}

function assertWriter(rule: Ruleset, ref: string, app: number) {
  const [bypass] = rule.bypass_actors;
  if (
    !exactStaging(rule, ref) ||
    rule.bypass_actors.length !== 1 ||
    bypass?.actor_type !== 'Integration' ||
    bypass.actor_id !== app ||
    bypass.bypass_mode !== 'pull_request' ||
    !rule.rules.some(restrictsUpdates) ||
    !rule.rules.some(({ type }) => type === 'deletion') ||
    rule.rules.some(
      (item) =>
        !restrictsUpdates(item) &&
        !['creation', 'deletion', 'non_fast_forward'].includes(item.type),
    )
  )
    throw new Error('Staging writes are not limited to the exact PR-only publisher');
}

function assertVerification(rule: Ruleset, ref: string) {
  const review = rule.rules.find(({ type }) => type === 'pull_request');
  const reviews = review?.parameters?.required_approving_review_count;
  if (
    !exactStaging(rule, ref) ||
    rule.bypass_actors.length !== 0 ||
    typeof reviews !== 'number' ||
    !Number.isInteger(reviews) ||
    reviews < 0
  )
    throw new Error('Staging has no separate, non-bypassed pull request policy');
}

function assertOtherRefs(rule: Ruleset, ref: string, app: number) {
  const refs = rule.conditions.ref_name;
  if (
    !matchingRef(refs.include, '~ALL') ||
    !matchingRef(refs.exclude, ref) ||
    !rule.rules.some(restrictsUpdates) ||
    rule.bypass_actors.some(
      ({ actor_type, actor_id }) =>
        actor_id === null ||
        !['Integration', 'Team', 'User'].includes(actor_type) ||
        (actor_type === 'Integration' && actor_id === app),
    )
  )
    throw new Error('The publisher can write a non-staging ref after PR retargeting');
}

async function assertEffective(
  read: Read,
  { repository, target, writerRuleset, verificationRuleset, otherRefsRuleset }: StagingRules,
  requiredChecks: boolean,
) {
  const binding = z.array(z.object({ type: z.string(), ruleset_id: z.int().positive() }));
  const live = binding.parse(
    await read(`repos/${repository}/rules/branches/${encodeURIComponent(target)}`),
  );
  const has = (id: number, type: string) =>
    live.some((rule) => rule.ruleset_id === id && rule.type === type);
  if (
    !has(writerRuleset, 'update') ||
    !has(writerRuleset, 'deletion') ||
    !has(verificationRuleset, 'pull_request') ||
    has(verificationRuleset, 'required_status_checks') !== requiredChecks ||
    live.some(({ ruleset_id, type }) => ruleset_id === otherRefsRuleset || type === 'merge_queue')
  )
    throw new Error(
      'The pinned staging writer and verification rules are not effective for direct squash merges',
    );
}
