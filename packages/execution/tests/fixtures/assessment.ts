import assert from 'node:assert/strict';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import type { TestContext } from 'node:test';
import { ArchitectureFixture } from './architecture.js';
import { Agent } from '../../../agent/src/index.js';
import { Architecture } from '../../../architecture/src/index.js';
/** Exercise the public Architecture assessment with real journals and a deterministic actor response. */
export class AssessmentFixture extends ArchitectureFixture {
  readonly architecture = new Architecture();
  readonly agent = new Agent(this.architecture);

  /** Start without a pending proposal so each scenario exercises real assessment admission. */
  constructor(t: TestContext) {
    super(t, false);
  }

  /** Require a coverage report for the fixture's selected architecture activity. */
  requireReport() {
    const activities = this.parent.capture.components.architecture!.activities;
    activities.updating = { ...activities.review!, assessmentReport: 'optimization' };
  }

  /** Compare advertised response constraints with independent Host admission. */
  checkScope(data: unknown, report: unknown, expected: boolean) {
    const { optimizationSchema } = (
      data as { assignment: { optimizationSchema: Record<string, unknown> } }
    ).assignment;
    const validate = new AjvJsonSchemaValidator().getValidator(optimizationSchema);
    assert.equal(validate(report).valid, expected);
  }

  /** Return cited source whose original bytes are part of this explicit generic capture. */
  noChange() {
    return {
      kind: 'no-change',
      summary: 'The declared requirement is aligned.',
      evidence: [{ path: 'contract.md', quote: '| SERVICE-1 | Original requirement |' }],
    };
  }

  /** Use the public application operation with the actual admitted host task. */
  assess() {
    return this.architecture.propose(
      this.agent,
      this.parent,
      undefined,
      new AbortController().signal,
    );
  }
}
