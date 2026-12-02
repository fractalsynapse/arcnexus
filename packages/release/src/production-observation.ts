/** The maintainer's authorization and trusted provider readback for one production release. */
export interface ProductionObservation {
  id: string;
  remote: string;
  target: string;
  commit: string;
  authority: string;
  maintainer: string;
  authorization: string;
  mergeEvidence: string;
  goal: string;
  corrects?: string;
  requiredTag?: string;
  tag?: { name: string; commit: string; evidence: string };
  requiredDeliverables: readonly DeliverableRequirement[];
  deliverables: readonly ProductionDeliverable[];
}

interface ProductionDeliverable {
  id: string;
  commit: string;
  identity: string;
  evidence: string;
  checks: readonly {
    id: string;
    subject: string;
    status: 'pending' | 'passed' | 'failed';
    evidence: string;
  }[];
}

/** Bind a Release Host to one repository and an observation-only production provider. */
export interface ProductionBinding {
  directory: string;
  remote: string;
  target: string;
  provider: {
    observe(id: string, signal: AbortSignal): Promise<ProductionObservation | undefined>;
    head(signal: AbortSignal): Promise<string | undefined>;
  };
}

interface DeliverableRequirement {
  id: string;
  checks: readonly string[];
}

export interface FailedProductionCheck {
  id: string;
  subject: string;
  evidence: string;
}

/** Accept only authorized facts for the configured repository and exact protected target. */
export function validateObservation(
  { remote, target }: ProductionBinding,
  id: string,
  observation: ProductionObservation,
) {
  if (
    observation.id !== id ||
    observation.remote !== remote ||
    observation.target !== target ||
    ![observation.commit, observation.authority].every((commit) => /^[a-f0-9]{40}$/.test(commit)) ||
    ![
      observation.maintainer,
      observation.authorization,
      observation.mergeEvidence,
      observation.goal,
    ].every((value) => value.trim())
  )
    return 'The observation lacks matching maintainer authority and exact production commit evidence.';
  return validateDeliverables(observation);
}

function validateDeliverables({ requiredDeliverables, deliverables }: ProductionObservation) {
  if (!Array.isArray(requiredDeliverables) || !Array.isArray(deliverables))
    return 'The applicable production deliverable policy or publication evidence is unavailable.';
  if (!distinct(requiredDeliverables) || !distinct(deliverables))
    return 'Production deliverable identities are ambiguous.';
  for (const { id: name, checks } of requiredDeliverables as readonly DeliverableRequirement[]) {
    if (
      !Array.isArray(checks) ||
      !checks.length ||
      new Set(checks).size !== checks.length ||
      checks.some((check) => !hasText(check))
    )
      return `Production deliverable ${name} has no distinct applicable live check policy.`;
  }
}

function distinct(entries: readonly { id: string }[]) {
  return (
    entries.every(({ id }) => id.trim()) &&
    new Set(entries.map(({ id }) => id)).size === entries.length
  );
}

/** Compare the exact authorization across observations, independently of live results. */
export function authorizationIdentity(release: ProductionObservation) {
  return JSON.stringify([
    release.id,
    release.remote,
    release.target,
    release.commit,
    release.authority,
    release.maintainer,
    release.authorization,
    release.goal,
    release.corrects,
    release.requiredTag,
    release.requiredDeliverables.map(({ id, checks }) => [id, [...checks].sort()]).sort(),
  ]);
}

/** Never replace an already observed tag or published deliverable identity on retry. */
export function publicationConflict(before: ProductionObservation, after: ProductionObservation) {
  const beforeTag = verifiedTag(before);
  const afterTag = verifiedTag(after);
  if (beforeTag && afterTag && beforeTag.name !== afterTag.name)
    return 'The retained production tag identity changed.';
  for (const entry of before.deliverables.filter((item) => published(before, item))) {
    const current = after.deliverables.find(
      (item) => item.id === entry.id && published(after, item),
    );
    if (current && current.identity !== entry.identity)
      return `The retained production deliverable ${entry.id} changed identity.`;
  }
}

/** A recovery must be another observed publication, even for a deployment at the same commit. */
export function publicationChanged(
  before: readonly ProductionObservation[],
  after: ProductionObservation,
) {
  const first = before[0];
  if (!first) return false;
  if (first.commit !== after.commit) return true;
  const tag = before.flatMap((release) => verifiedTag(release) ?? [])[0];
  const newTag = verifiedTag(after);
  if (tag && newTag && tag.name !== newTag.name) return true;
  return after.deliverables.some(
    (entry) =>
      published(after, entry) &&
      before.some((release) =>
        release.deliverables.some(
          (previous) =>
            previous.id === entry.id &&
            previous.identity !== entry.identity &&
            published(release, previous),
        ),
      ),
  );
}

function verifiedTag({ tag, commit, requiredTag }: ProductionObservation) {
  if (
    tag?.commit === commit &&
    hasText(tag.name) &&
    hasText(tag.evidence) &&
    (!requiredTag || tag.name === requiredTag)
  )
    return tag;
}

function published({ commit }: ProductionObservation, entry: ProductionDeliverable) {
  return entry.commit === commit && hasText(entry.identity) && hasText(entry.evidence);
}

function hasText(value: unknown) {
  return typeof value === 'string' && Boolean(value.trim());
}

/** Accept results only from exact observed artifacts or deployments subject to the policy. */
export function liveProductionChecks(release: ProductionObservation) {
  const missing = publicationHolds(release);
  const failed: FailedProductionCheck[] = [];
  for (const requirement of release.requiredDeliverables) {
    const entry = release.deliverables.find(({ id }) => id === requirement.id);
    if (!entry) {
      missing.push(
        `Production deliverable ${requirement.id} has no matching publication evidence.`,
      );
      continue;
    }
    if (published(release, entry)) collectLiveChecks(entry, requirement.checks, missing, failed);
  }
  return { missing, failed };
}

/** Every reported publication needs proof of the landed commit and an explicit check policy. */
function publicationHolds(release: ProductionObservation) {
  const missing: string[] = [];
  if ((release.requiredTag || release.tag) && !verifiedTag(release))
    missing.push('The required production tag has no matching commit evidence.');
  for (const entry of release.deliverables) {
    const { id } = entry;
    if (!published(release, entry))
      missing.push(
        `Production deliverable ${id} has no matching publication evidence for the landed commit.`,
      );
    if (!release.requiredDeliverables.some((requirement) => requirement.id === id))
      missing.push(
        `Applicable live checks are unavailable for observed production deliverable ${id}.`,
      );
  }
  return missing;
}

/** Match a required check to the published subject and keep evidence before declaring the result. */
function collectLiveChecks(
  entry: ProductionDeliverable,
  required: readonly string[],
  missing: string[],
  failed: FailedProductionCheck[],
) {
  for (const id of required) {
    const checks = Array.isArray(entry.checks) ? entry.checks : [];
    const matching = checks.filter((check) => check.id === id && check.subject === entry.identity);
    const [result] = matching;
    if (
      matching.length !== 1 ||
      !result ||
      !['passed', 'failed'].includes(result.status) ||
      !hasText(result.evidence)
    )
      missing.push(`Live production check ${id} for ${entry.id} has no exact result.`);
    else if (result.status === 'failed')
      failed.push({ id, subject: result.subject, evidence: result.evidence });
  }
}
