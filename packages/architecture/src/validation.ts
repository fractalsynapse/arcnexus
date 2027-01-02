import assert from 'node:assert/strict';
import { type Members, ownershipFindings, ownershipDiagnostic } from './ownership.js';
import { team } from '../../team/src/index.js';
import type { Capture } from './catalog.js';
import { activityRequest } from './activity-request.js';

/** Check model request materialization after eager policy validation. */
export function validateCapture(capture: Capture) {
  validateActivityFlows(capture);
  for (const { id: component, activities } of team.list(capture.components)) {
    for (const [activity, entry] of Object.entries(activities))
      if (!entry.executor) activityRequest(capture, { component, activity });
  }
}

export function validateActivityFlows(capture: Capture) {
  const bound = actorBindings(capture);
  for (const { id, activityFlow, activities } of Object.values(capture.components))
    validateMembership(id, activityFlow, activities, bound, capture.project.council);
}

export function validateMembership(
  owner: string,
  flow: import('./catalog-schema.js').ComponentActivityFlow,
  activities: object,
  bound: Set<string>,
  council: Capture['project']['council'],
) {
  const { sequence, requested, reflection, sequences } = flow;
  const assigned = new Set([
    ...sequence,
    ...Object.values(sequences ?? {}).flatMap((item) => item.sequence),
    ...requested.filter(
      (name) => !council.some((member) => member.component === owner && member.activity === name),
    ),
  ]);
  if (reflection) assigned.add(reflection);
  for (const activity of Object.keys(activities)) {
    const scope = `${owner}/${activity}`;
    assert(
      bound.has(scope) !== assigned.has(activity),
      `${scope}: expected a sequence, request or project actor binding`,
    );
  }
}

/** Require a project actor to resolve to its explicit executable class. */
function validateBinding(
  capture: Actors,
  { component, activity }: Capture['project']['director'],
  executor?: 'host',
) {
  const existing = Object.hasOwn(capture.components, component) && capture.components[component];
  const mapping =
    existing && Object.hasOwn(existing.activities, activity) && existing.activities[activity];
  const scope = `${component}/${activity}`;
  assert(mapping && mapping.executor === executor, `${scope}: unavailable project actor binding`);
  assert(
    executor === 'host' ? !mapping.profile : mapping.profile,
    `${scope}: invalid project actor profile`,
  );
  return scope;
}

/** Resolve declared Host observations using the authority already in force at publication. */
export function stagingOperations(capture: Capture) {
  return landedOperations(capture, 'staging');
}

export type LandedCheckPolicy = 'staging' | 'production';

export function landedOperations(capture: Capture, policy: LandedCheckPolicy | 'guide') {
  if (policy !== 'guide' && !capture.project.checks[policy]) return [];
  return capture.inspectChecks(policy).shell.verification;
}

/** Refuse the complete captured inventory with every Team path and conflicting owner intact. */
export function validateOwnership(capture: { components: Members; source: Capture['source'] }) {
  const findings = ownershipFindings(capture.components, capture.source.paths);
  if (findings.length) throw new Error(ownershipDiagnostic(findings));
}

type Actors = {
  project: Pick<Capture['project'], 'director' | 'council' | 'architect' | 'planner' | 'delivery'>;
  components: Members;
};

export function actorBindings(capture: Actors) {
  const { architect, planner, delivery } = capture.project;
  const bound = independentActors(capture);
  if (architect) {
    bound.add(validateBinding(capture, architect));
    for (const activity of architectSelections(architect.selections))
      bound.add(validateBinding(capture, { component: architect.component, activity }));
    if (architect.feedbackActivity !== undefined) {
      assert.equal(
        typeof architect.feedbackActivity,
        'string',
        'Invalid Architect feedback activity',
      );
      bound.add(
        validateBinding(capture, {
          component: architect.component,
          activity: architect.feedbackActivity,
        }),
      );
    }
  }
  if (planner) bound.add(validateBinding(capture, planner));
  if (delivery?.integrationActivity)
    bound.add(validateBinding(capture, delivery.integrationActivity, 'host'));
  return bound;
}

function architectSelections(selections: unknown) {
  if (selections === undefined) return [];
  assert(
    selections && typeof selections === 'object' && !Array.isArray(selections),
    'Invalid Architect selections',
  );
  return Object.entries(selections).map(([name, activity]) => {
    assert(
      /^[a-z][a-z0-9-]*$/.test(name) && typeof activity === 'string',
      'Invalid Architect selection: ' + name,
    );
    return activity;
  });
}

function independentActors(capture: Actors) {
  const { director, council } = capture.project;
  assert(
    director && Array.isArray(council) && council.length,
    'Project Director and independent council need explicit bindings',
  );
  const bound = new Set([validateBinding(capture, director)]);
  for (const member of council) {
    const scope = validateBinding(capture, member);
    assert(!bound.has(scope), 'Duplicate independent council binding: ' + scope);
    assert(
      member.requiresResults === undefined || typeof member.requiresResults === 'boolean',
      'Invalid council evidence requirement',
    );
    bound.add(scope);
  }
  return bound;
}
