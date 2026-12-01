import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { stringify } from 'yaml';
import { Agent } from '../../../agent/src/index.js';
import { prepareArchitectureProposal } from '../../../architecture/src/index.js';
import type { AgentInspection, TaskContext } from '../../../architecture/src/index.js';
import { applyArchitecture, refreshArchitecture } from '../../src/architecture-edits.js';
import { ActivationTools } from '../../src/activation-tools.js';
import { NativeObservation } from '../../src/native-observation.js';
import { AdoptionFixture } from '../fixtures/architecture-adoption.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;
const signal = new AbortController().signal;
const edit = { name: 'checked-edit', handler: 'edit' } as const;

test('adoption preserves checked receipts and changes subsequent captured edit scope', async (t) => {
  const fixture = new AdoptionFixture(t);
  fixture.controlAvailability(t);
  const proposal = scopeProposal(fixture);
  fixture.parent.note({ architectureProposal: { proposal, report: 'controlled scope fixture' } });
  Object.assign(fixture, { proposal });
  await fixture.approve();
  await applyArchitecture(fixture.task, proposal.id, signal);
  await exerciseBoundary(fixture);
});

/** Extend the exact reviewed fixture proposal with a distinguishable new owned resource. */
function scopeProposal(f: AdoptionFixture) {
  const changes = f.proposal.files.map((file) => {
    if (file.path !== '.arc/architecture/components/service.yaml') return file;
    const component = f.task.capture.components.service!;
    return {
      path: file.path,
      content: stringify({ ...component, owns: [...component.owns, 'adopted'] }),
    };
  });
  return prepareArchitectureProposal(f.task.capture, {
    purpose: 'Grant subsequent service activities ownership of adopted resources',
    consequences: ['Earlier edits retain their original authority'],
    implementation: [],
    changes,
  });
}

/** Finish the original activation before host adoption, then execute a new admitted activation. */
async function exerciseBoundary(f: AdoptionFixture) {
  const { task } = f;
  const original = task.capture;
  const agent = new Agent(f.architecture);
  const selection = { component: 'service', activity: 'implementation' };
  const input = {
    goal: task.goal,
    assignment: {},
    milestone: {},
    acceptance: [],
    evidence: [],
    worktree: task.worktree,
  };
  let retained: unknown;
  await agent.activate(
    { capture: original, selection, task: input },
    async (view) => {
      retained = await originalEdits(f, view, input);
    },
    signal,
  );
  const history = structuredClone(authorityHistory(f));
  assert.equal(await refreshArchitecture(task, f.proposal.id, signal), true);
  assert.notEqual(task.capture.source.revision, original.source.revision);
  assert.equal(task.config.capture, original);
  assert.deepEqual(authorityHistory(f), history);
  await adoptedEdits(f, input);
  assertHistoricalAuthority(f, history, retained);
}

/** Read the complete historical authority observations without candidate attribution. */
function authorityHistory(f: AdoptionFixture) {
  return f.task.observations<any>().filter((e) => e.editIntent || e.editReceipt || e.nativeStarted);
}

/** Admit a later activation using adopted authority and observe the newly writable path. */
async function adoptedEdits(f: AdoptionFixture, input: TaskContext) {
  const { task } = f;
  const selection = { component: 'service', activity: 'implementation' };
  await new Agent(f.architecture).activate(
    { capture: task.capture, selection, task: input },
    async (view) => {
      const tools = new ActivationTools(task, selection, input, signal);
      const observation = new NativeObservation(task, view, input);
      tools.activation = observation.activation;
      const receipt = await tools.invoke(edit, {
        path: 'adopted/new.txt',
        expected: null,
        content: 'Adopted scope',
      });
      assert(receipt);
      assert.equal(readFileSync(join(f.workspace, 'adopted/new.txt'), 'utf8'), 'Adopted scope');
    },
    signal,
  );
}

/** Exercise checked authorization after source application while the active capture is still original. */
async function originalEdits(f: AdoptionFixture, view: AgentInspection, input: TaskContext) {
  const observation = new NativeObservation(f.task, view, input);
  const tools = new ActivationTools(
    f.task,
    { component: view.component, activity: view.activity },
    input,
    signal,
  );
  tools.activation = observation.activation;
  const proposal = { path: 'src/retained.txt', expected: null, content: 'Original authority' };
  const receipt = await tools.invoke(edit, proposal);
  await assert.rejects(
    tools.invoke(edit, { path: 'adopted/new.txt', expected: null, content: 'Premature authority' }),
    /captured owners: none/,
  );
  assert.equal(existsSync(join(f.workspace, 'adopted/new.txt')), false);
  assert.equal(readFileSync(join(f.workspace, 'src/retained.txt'), 'utf8'), 'Original authority');
  assert.deepEqual(await tools.invoke(edit, proposal), receipt);
  return receipt;
}

/** Reject relabeling of original edit intent, activation identity or checkpoint receipt after adoption. */
function assertHistoricalAuthority(f: AdoptionFixture, history: any[], receipt: unknown) {
  const events = f.task.observations<any>();
  const original = history.find((e) => e.editIntent);
  assert(original);
  assert.equal(original.authority, f.task.config.capture.source.revision);
  const start = history.find((e) => e.nativeStarted)?.nativeStarted;
  assert.equal(original.nativeActivation, start.activation);
  assert.equal(start.revision, original.authority);
  assert.equal(original.owner, 'service');
  assert.deepEqual(
    events.find((e) => e.editReceipt?.id === (receipt as { id: string }).id)?.editReceipt,
    receipt,
  );
  assert.deepEqual(events.filter((e) => e.editIntent).at(0), original);
  assert.equal(events.filter((e) => e.editIntent).at(-1).authority, f.task.capture.source.revision);
  assert.notEqual(
    events.filter((e) => e.editIntent).at(-1).nativeActivation,
    original.nativeActivation,
  );
  console.log(
    JSON.stringify({
      criterion: 'adoption-scope-stability',
      history,
      receipt,
      adopted: f.task.capture.source.revision,
    }),
  );
}
