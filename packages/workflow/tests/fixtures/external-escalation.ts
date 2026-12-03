import assert from 'node:assert/strict';
import type { Plan } from '../../../direction/src/index.js';
import {
  Workflow,
  type TaskEvent,
  type TaskQuestion,
  type WorkflowServices,
} from '../../src/index.js';

/** Drive the public workflow around a retained external evidence request. */
export class ExternalEscalation {
  readonly answer = 'The isolated database found a fixture registration failure.';
  private readonly events: TaskEvent[] = [];
  private readonly workflow: Workflow;
  private gate?: TaskQuestion;

  private readonly request = {
    kind: 'escalation',
    question: 'What did the isolated PostgreSQL check report?',
    reason: 'The retained check has skipped database assertions',
    criteria: ['owner'],
    evidence: ['postgres-skipped.log'],
  } as const;

  /** Customize only the escalation, the observed actor, and durable workflow history. */
  constructor(
    services: WorkflowServices,
    private readonly calls: string[],
    revised: () => { kind: string; plan: Plan },
  ) {
    this.workflow = new Workflow({
      ...services,
      execution: this.execution(services.execution),
      direction: {
        ...services.direction,
        revise: async () => {
          calls.push('direction/escalation');
          return revised();
        },
      },
      agent: { execute: async (_session, { owner }, name) => this.activity(owner, name) },
    });
  }

  /** Expose the original question for the workflow outcome assertion. */
  get question() {
    return this.request.question;
  }

  /** Reopen the same journal with the exact gate the operator originally observed. */
  run(answer?: string) {
    return this.workflow.run(
      { directory: '.', goal: 'Verify complete flows' },
      {
        progress() {},
        answer: async (question, _signal, gate) => {
          assert.equal(question, this.question);
          assert.equal(gate?.question, question);
          assert.ok(gate.scope);
          assert.equal(gate.details?.context, this.request.reason);
          if (answer) assert.deepEqual(gate, this.gate);
          this.gate = gate;
          return answer;
        },
      },
      new AbortController().signal,
    );
  }

  /** Preserve activity checkpoints across the gate while reusing verification and delivery. */
  private execution(execution: WorkflowServices['execution']): WorkflowServices['execution'] {
    return {
      ...execution,
      admit: async (...args) => ({
        ...(await execution.admit(...args)),
        record: (event) => this.events.push(event),
        history: () => this.events,
      }),
      checkpoint: async (_session, activation) => {
        this.events.push({ activation });
      },
    };
  }

  /** Prove the next testing activation can inspect the complete recorded answer. */
  private activity(owner: string, name: string) {
    const answered = this.events.findLast(
      (event) => 'feedback' in event && event.feedback.kind === 'answer',
    );
    if (name === 'testing' && this.calls.includes('direction/escalation')) {
      assert.ok(
        answered,
        'The same activity reactivated before the operator could supply evidence',
      );
      assert.ok('feedback' in answered && answered.feedback.kind === 'answer');
      assert.equal(answered.feedback.question, this.question);
      assert.equal(answered.feedback.answer, this.answer);
      assert.deepEqual(answered.feedback.evidence, this.request.evidence);
    }
    this.calls.push(`${owner}/${name}`);
    return name === 'testing' && !answered
      ? this.request
      : { kind: 'completed' as const, evidence: [] };
  }
}
