import { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';
import { textDigest } from '../../foundation/src/index.js';

const bypass = z.object({
  actor_id: z.int(),
  actor_type: z.string(),
  bypass_mode: z.string(),
});

const rulesetSnapshot = z.strictObject({
  id: z.int().positive(),
  updatedAt: z.iso.datetime({ offset: true }),
  bypassActors: z.array(bypass),
});

export const githubMergePolicy = z.strictObject({
  repositoryId: z.int().positive(),
  reviewActor: z.string().min(1),
  writer: rulesetSnapshot,
  gates: rulesetSnapshot,
  otherTargets: rulesetSnapshot,
});

export type GitHubMergePolicy = z.output<typeof githubMergePolicy>;
export type GitHubRead = (path: string, signal: AbortSignal) => Promise<unknown>;

const ruleset = z.object({
  id: z.int(),
  target: z.literal('branch'),
  enforcement: z.literal('active'),
  updated_at: z.iso.datetime({ offset: true }),
  conditions: z.object({
    ref_name: z.strictObject({ include: z.array(z.string()), exclude: z.array(z.string()) }),
  }),
  rules: z.array(z.object({ type: z.string(), parameters: z.unknown().optional() })),
  bypass_actors: z.array(bypass).optional(),
});

const strictChecks = z.object({
  strict_required_status_checks_policy: z.literal(true),
  required_status_checks: z.array(z.object({ context: z.string() })).nonempty(),
});
const squashReview = z.object({ allowed_merge_methods: z.tuple([z.literal('squash')]) });

export function githubMergePolicyIdentity(policy: GitHubMergePolicy, app: number) {
  return textDigest(JSON.stringify([app, githubMergePolicy.parse(policy)]));
}

/** Match trusted bypass evidence to live revisions visible with repository Metadata. */
export async function verifyGitHubMergePolicy(
  read: GitHubRead,
  policy: GitHubMergePolicy,
  target: string,
  app: number,
  signal: AbortSignal,
) {
  const targetRef = 'refs/heads/' + target;
  const { writer, gates, otherTargets } = policy;
  if (!validBypass(policy, app)) return false;
  const [writeRule, gateRule, otherRule] = await Promise.all([
    liveRules(read, writer, { include: [targetRef], exclude: [] }, signal),
    liveRules(read, gates, { include: [targetRef], exclude: [] }, signal),
    liveRules(read, otherTargets, { include: ['~ALL'], exclude: [targetRef] }, signal),
  ]);
  return Boolean(
    writeRule?.has('update') &&
    otherRule?.has('update') &&
    gateRule?.has('non_fast_forward') &&
    gateRule.has('deletion') &&
    strictChecks.safeParse(gateRule.get('required_status_checks')).success &&
    squashReview.safeParse(gateRule.get('pull_request')).success,
  );
}

/** Admit one PR-only writer, gates without bypass and an App excluded from all other targets. */
function validBypass({ writer, gates, otherTargets }: GitHubMergePolicy, app: number) {
  const proposedWriter = [
    { actor_id: app, actor_type: 'Integration', bypass_mode: 'pull_request' },
  ];
  return (
    new Set([writer.id, gates.id, otherTargets.id]).size === 3 &&
    isDeepStrictEqual(writer.bypassActors, proposedWriter) &&
    gates.bypassActors.length === 0 &&
    otherTargets.bypassActors.every(
      (actor) => actor.actor_id !== app && ['Integration', 'Team'].includes(actor.actor_type),
    )
  );
}

async function liveRules(
  read: GitHubRead,
  snapshot: z.output<typeof rulesetSnapshot>,
  scope: { include: string[]; exclude: string[] },
  signal: AbortSignal,
) {
  const live = ruleset.safeParse(await read('rulesets/' + snapshot.id, signal));
  if (!live.success) return;
  const current = live.data;
  if (
    current.id !== snapshot.id ||
    Date.parse(current.updated_at) !== Date.parse(snapshot.updatedAt) ||
    !isDeepStrictEqual(current.conditions.ref_name, scope) ||
    (current.bypass_actors && !isDeepStrictEqual(current.bypass_actors, snapshot.bypassActors))
  )
    return;
  return new Map(current.rules.map(({ type, parameters }) => [type, parameters]));
}
