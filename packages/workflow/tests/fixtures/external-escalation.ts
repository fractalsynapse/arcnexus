import assert from 'node:assert/strict';
import type { Plan } from '../../../direction/src/index.js';
import {
  Workflow,
  type TaskEvent,
  type TaskQuestion,
  type TaskSession,
  type WorkflowServices,
} from '../../src/index.js';

/** Drive the public workflow around a retained external evidence request. */
export class ExternalEscalation {
  private readonly directorQuestion = 'Which native check result should the steward use?';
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
    private readonly directorAsks = false,
  ) {
    this.workflow = new Workflow({
      ...services,
      execution: this.execution(services.execution),
      direction: {
        ...services.direction,
        revise: async (session) => {
          calls.push('direction/escalation');
          if (this.directorAsks) await this.askAsDirector(session);
          return revised();
        },
      },
      agent: { execute: async (_session, { owner }, name) => this.activity(owner, name) },
    });
  }

  /** Record the same observation the native Director records with its answer. */
  private async askAsDirector(session: TaskSession) {
    const gate = {
      scope: 'director-escalation',
      question: this.directorQuestion,
      details: { context: this.request.reason },
    };
    const answer = await session.ask?.(gate.question, new AbortController().signal, gate);
    assert.ok(answer);
    this.events.push({
      actor: session.capture.project.director,
      clarification: { ...gate, answer },
    });
  }

  /** Expose the original question for the workflow outcome assertion. */
  get question() {
    return this.request.question;
  }

  /** Check the unanswered path retains the external observation and exact gate. */
  async assertHeld() {
    const held = await this.run();
    assert.equal(held.kind, 'blocked', 'reason' in held ? held.reason : undefined);
    assert.equal('reason' in held && held.reason, this.question);
    assert.ok(held.evidence.includes('postgres-skipped.log'));
    assert.equal(this.calls.at(-1), 'direction/escalation');
  }

  /** Reopen the same journal with the exact gate the operator originally observed. */
  run(answer?: string) {
    return this.workflow.run(
      { directory: '.', goal: 'Verify complete flows' },
      {
        progress() {},
        answer: async (question, _signal, gate) => {
          assert.equal(question, this.directorAsks ? this.directorQuestion : this.question);
          assert.equal(gate?.question, question);
          assert.ok(gate.scope);
          assert.equal(gate.details?.context, this.request.reason);
          if (answer && (this.directorAsks || this.gate)) {
            if (this.directorAsks) assert.equal(gate.scope, 'director-escalation');
            else assert.deepEqual(gate, this.gate);
          }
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
      assert.equal(
        answered.feedback.question,
        this.directorAsks ? this.directorQuestion : this.question,
      );
      assert.equal(answered.feedback.answer, this.answer);
      assert.deepEqual(answered.feedback.evidence, this.request.evidence);
    }
    this.calls.push(`${owner}/${name}`);
    return name === 'testing' && !answered
      ? this.request
      : { kind: 'completed' as const, evidence: [] };
  }
}
