import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareArchitectureProposal } from '../../../architecture/src/index.js';
import { textDigest } from '../../../foundation/src/index.js';
import {
  bindAssignmentSequence,
  validatePlan,
  validateRevision,
  type Milestone,
  type Plan,
} from '../../../direction/src/index.js';
import { reconcileCheckpoint, saveCheckpoint, type HostTask } from '../../src/index.js';
import {
  bindApprovedAssignments,
  confirmHandoff,
  requireCompatibilityWrite,
  validateAssignmentPlan,
} from '../../src/guided-work.js';
import { ActivationTools } from '../../src/activation-tools.js';
import { AdoptionFixture } from '../fixtures/architecture-adoption.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

const change = {
  from: 'export',
  activity: 'implementation',
  paths: ['src/service.txt'],
  checks: ['service-check'],
};

function captureHandoff(task: HostTask) {
  const capture = task.capture;
  const { service, client } = capture.components;
  return {
    ...capture,
    components: {
      ...capture.components,
      service: {
        ...service!,
        activities: {
          ...service!.activities,
          implementation: {
            ...service!.activities.implementation!,
            verification: ['service-check'],
          },
        },
      },
      client: {
        ...client!,
        activityFlow: {
          ...client!.activityFlow!,
          sequence: ['documentation', 'implementation', 'review'],
          compatibility: ['implementation', 'review'],
        },
        activities: { ...client!.activities, implementation: service!.activities.implementation! },
      },
    },
  };
}

function proposal(fixture: AdoptionFixture) {
  return prepareArchitectureProposal(captureHandoff(fixture.task), {
    purpose: 'Register a new interface through its existing consumer',
    consequences: [],
    implementation: [],
    changes: [],
    assignments: [
      {
        id: 'export',
        owner: 'service',
        purpose: 'Export interface',
        protectedPaths: [],
        implementationPaths: ['src/service.txt'],
        dependsOn: [],
      },
      {
        id: 'register',
        owner: 'client',
        purpose: 'Register interface',
        protectedPaths: [],
        implementationPaths: ['client/register.ts'],
        dependsOn: ['export'],
        handoff: change,
      },
    ],
  });
}

function acceptedPlan(task: HostTask) {
  const { capture } = task;
  const milestone = (id: string, owner: string, dependsOn: string[]) =>
    bindAssignmentSequence(capture, {
      id,
      owner,
      intent: id,
      dependsOn,
      criteria: [{ id, description: id }],
    });
  return bindApprovedAssignments(task, {
    focus: {
      purpose: 'Register interface',
      objectives: ['Keep the public interface available'],
      constraints: ['Preserve checks'],
    },
    milestones: [milestone('export', 'service', []), milestone('register', 'client', ['export'])],
  });
}

test('the Host binds an exact approved supplier only to a confirmed producer commit', async (t) => {
  const fixture = new AdoptionFixture(t);
  const { task, parent } = fixture;
  const exact = proposal(fixture);
  task.capture = captureHandoff(task);
  await fixture.approve(exact);
  parent.note({ architectureDelivery: exact.id });
  const plan = acceptedPlan(task);
  const [producer, supplier] = plan.milestones;
  assert(supplier && producer);
  assert.deepEqual(
    supplier.steps.map(({ activity }) => activity),
    ['implementation', 'review'],
  );
  requireCompatibilityWrite(task, supplier.id, 'client/register.ts');
  assert.throws(
    () => requireCompatibilityWrite(task, supplier.id, 'client/sibling.ts'),
    /outside its approved paths/,
  );
  await refuseEarlyCheck(task, plan, producer);
  const revision = await commitProducerCheckpoint(task, supplier);
  verifyOrderedCheckpoint(task, plan, producer, supplier, revision);
  await verifyReplacement(task, plan, producer, { ...supplier, checkpoint: revision });
});

async function refuseEarlyCheck(task: HostTask, plan: Plan, producer: Milestone) {
  task.note({ plan });
  const tools = new ActivationTools(
    task,
    { component: producer.owner, activity: 'implementation' },
    { goal: task.goal, milestone: { id: producer.id } },
    new AbortController().signal,
  );
  await assert.rejects(
    tools.invoke({ handler: 'check', name: 'service-check' }, { expected: 'pass' }),
    /requires assembled work from approved supplier register/,
  );
  await assert.rejects(
    tools.invoke(
      { handler: 'supplier', name: 'request-supplier' },
      {
        owner: 'client',
        milestone: 'duplicate',
        reason: 'Register the same export',
      },
    ),
    /Use the approved supplier assignment register/,
  );
}

async function commitProducerCheckpoint(task: HostTask, supplier: Milestone) {
  assert.throws(() => confirmHandoff(task, supplier), /no confirmed commit/);
  task.edits('service', 'implementation', [
    {
      path: 'src/service.txt',
      expected: textDigest('Original implementation'),
      content: 'Committed public export',
    },
  ]);
  const saved = saveCheckpoint(task);
  assert(saved);
  assert.throws(() => confirmHandoff(task, supplier), /no confirmed commit/);
  await reconcileCheckpoint(task, new AbortController().signal);
  assert.equal(confirmHandoff(task, supplier), saved.head);
  return saved.head;
}

function verifyOrderedCheckpoint(
  task: HostTask,
  plan: Plan,
  producer: Milestone,
  supplier: Milestone,
  revision: string,
) {
  const bound = { ...supplier, checkpoint: revision };
  const ordered = { ...plan, milestones: [bound, producer] };
  validatePlan(task.capture, ordered);
  validateAssignmentPlan(task, ordered);
  assert.throws(
    () =>
      validateAssignmentPlan(task, {
        ...ordered,
        milestones: [{ ...bound, handoff: { ...change, paths: ['other.ts'] } }, producer],
      }),
    /Unapproved interface checkpoint/,
  );
}

/** A replacement needs a confirmed descendant that changes a named producer input. */
async function verifyReplacement(
  task: HostTask,
  plan: Plan,
  producer: Milestone,
  supplier: Milestone,
) {
  const signal = new AbortController().signal;
  task.edits('client', 'implementation', [
    { path: 'client/register.ts', expected: null, content: 'Retain DB registration' },
  ]);
  assert(saveCheckpoint(task));
  await reconcileCheckpoint(task, signal);
  assert.throws(() => confirmHandoff(task, supplier), /must change an approved producer input/);

  task.edits('service', 'implementation', [
    {
      path: 'src/service.txt',
      expected: textDigest('Committed public export'),
      content: 'Repaired public export',
    },
  ]);
  const repaired = saveCheckpoint(task);
  assert(repaired);
  assert.throws(() => confirmHandoff(task, supplier), /no confirmed commit/);
  await reconcileCheckpoint(task, signal);
  assert.equal(confirmHandoff(task, supplier), repaired.head);
  const before = { ...plan, milestones: [supplier, producer] };
  const after = { ...plan, milestones: [{ ...supplier, checkpoint: repaired.head }, producer] };
  assert.throws(() => validateRevision(before, after, 0, new Map()), /preserve the checkpoint/);
}
