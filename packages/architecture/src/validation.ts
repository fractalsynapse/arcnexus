import assert from 'node:assert/strict';
import { type Members, ownershipFindings, ownershipDiagnostic } from './ownership.js';
import { team } from '../../team/src/index.js';
import type { Capture } from './catalog.js';
import { definitionSchemas } from './catalog-schema.js';
import { buildCodexRequest } from './request.js';
import { operationID, resolveOperation } from './operation.js';
import { requestedActivity } from './research.js';
import { isReadOnlyOperation } from './tools.js';

/** Validate the resolved architecture using the same Team, bindings and request builder as activation. */
export function validateCapture(capture: Capture) {
  validateOwnership(capture);
  validateActivityFlows(capture);
  stagingOperations(capture);
  if (capture.project.checks?.guide) landedOperations(capture, 'guide');
  landedOperations(capture, 'production');
  for (const component of team.list(capture.components)) {
    assert(component.purpose?.trim(), `Missing purpose: ${component.id}`);
    for (const [activity, mapping] of Object.entries(component.activities)) {
      const scope = `${component.id}/${activity}`;
      if (mapping.executor !== 'host')
        buildCodexRequest(capture, { component: component.id, activity });
      const ids = mapping.operations.map(operationID);
      assert.equal(new Set(ids).size, ids.length, `${scope}: duplicate operation bindings`);
      for (const id of mapping.verification ?? []) {
        assert(ids.includes(id), `${scope}: unmapped verification ${id}`);
        const operation = resolveOperation(capture, id, component.id, activity);
        assert(
          operation.command && operation.tool === 'check',
          `${scope}: invalid verification ${id}`,
        );
      }
    }
  }
}

/** Require explicit sequences and available actor bindings before new live work is admitted. */
export function validateActivityFlows(capture: Capture) {
  const bound = actorBindings(capture);
  for (const component of Object.values(capture.components)) {
    const result = definitionSchemas.components.safeParse(component);
    assert(result.success, `${component.id}: ${result.error?.message}`);
    const { reflection, requested } = result.data.activityFlow;
    validateMembership(component.id, result.data.activityFlow, component.activities, bound);
    if (reflection) validateReflection(capture, component.id, reflection, bound);
    for (const activity of requested)
      assert(
        requestedActivity(capture, component.id, activity),
        `${component.id}/${activity}: unavailable requested read-only activity`,
      );
  }
}

export function validateMembership(
  owner: string,
  flow: import('./catalog-schema.js').ComponentActivityFlow,
  activities: object,
  bound: Set<string>,
) {
  const { sequence, requested, reflection, sequences } = flow;
  const assigned = new Set([
    ...sequence,
    ...Object.values(sequences ?? {}).flatMap((item) => item.sequence),
    ...requested,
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

function validateReflection(
  capture: Capture,
  component: string,
  activity: string,
  bound: Set<string>,
) {
  const scope = validateBinding(capture, { component, activity });
  assert(!bound.has(scope), scope + ': Reflection must be separate');
  const ids = capture.components[component]!.activities[activity]!.operations;
  for (const id of ids.map(operationID)) {
    const operation = resolveOperation(capture, id, component, activity);
    assert(
      isReadOnlyOperation(operation) && !operation.command,
      scope + ': Reflection requires data reads',
    );
  }
  return activity;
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

/** Reuse the same confined operation rules for both landed check policies. */
export function landedOperations(capture: Capture, policy: LandedCheckPolicy | 'guide') {
  const field = 'checks.' + policy;
  const ids = capture.project.checks?.[policy] ?? [];
  if (policy === 'guide') assert(ids.length, field + ': empty guide policy');
  assert.equal(new Set(ids).size, ids.length, field + ': duplicate operations');
  for (const id of ids) {
    assert(Object.hasOwn(capture.operations, id), `${field}: unknown operation ${id}`);
    const operation = resolveOperation(capture, id);
    assert(
      operation.tool === 'check' && operation.command && operation.network === false,
      `${field}: unavailable confined operation ${id}`,
    );
  }
  return ids;
}

/** Refuse the complete captured inventory with every Team path and conflicting owner intact. */
export function validateOwnership(capture: { components: Members; source: Capture['source'] }) {
  const findings = ownershipFindings(capture.components, capture.source.paths);
  if (findings.length) throw new Error(ownershipDiagnostic(findings));
}

type Actors = {
  project: Pick<Capture['project'], 'director' | 'verifier' | 'architect' | 'planner' | 'delivery'>;
  components: Members;
};

export function actorBindings(capture: Actors) {
  const { director, verifier, architect, planner, delivery } = capture.project;
  assert(director && verifier, 'Project Director and independent Reviewer need explicit bindings');
  const bound = new Set([validateBinding(capture, director), validateBinding(capture, verifier)]);
  if (architect) {
    bound.add(validateBinding(capture, architect));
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
