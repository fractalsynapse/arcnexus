import assert from 'node:assert/strict';
import { ownershipFindings, ownershipDiagnostic } from './ownership.js';
import { team } from '../../team/src/index.js';
import type { Capture } from './catalog.js';
import { buildCodexRequest } from './request.js';
import { operationID, resolveOperation } from './operation.js';

/** Validate the resolved architecture using the same Team, bindings and request builder as activation. */
export function validateCapture(capture: Capture) {
  validateOwnership(capture);
  stagingOperations(capture);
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
  for (const binding of [
    capture.project.director,
    capture.project.verifier,
    capture.project.architect,
  ]) {
    if (binding) buildCodexRequest(capture, binding);
  }
}

/** Resolve declared Host observations using the authority already in force at publication. */
export function stagingOperations(capture: Capture) {
  return landedOperations(capture, 'staging');
}

export type LandedCheckPolicy = 'staging' | 'production';

/** Reuse the same confined operation rules for both landed check policies. */
export function landedOperations(capture: Capture, policy: LandedCheckPolicy) {
  const field = 'checks.' + policy;
  const ids = capture.project.checks?.[policy] ?? [];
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
function validateOwnership(capture: Capture) {
  const findings = ownershipFindings(capture.components, capture.source.paths);
  if (findings.length) throw new Error(ownershipDiagnostic(findings));
}
