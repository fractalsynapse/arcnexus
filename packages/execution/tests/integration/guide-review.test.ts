import { prepareArchitectureProposal } from '../../../architecture/src/index.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Execution } from '../../src/index.js';
import { Coordination } from '../../../coordination/src/index.js';
import { AdoptionFixture } from '../fixtures/architecture-adoption.js';
export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

test('exact guide review registers the verified proposal and approval in its delivery evidence', async (t) => {
  const fixture = new AdoptionFixture(t);
  const { parent, task, proposal } = fixture;
  await fixture.approve();
  parent.note({ architectureDelivery: proposal.id });
  const execution = new Execution(
    fixture.architecture,
    new Coordination(fixture.root),
    fixture.root,
  );
  const plan = execution.guideReview(task, proposal.id);
  assert.equal(plan?.milestones[0]?.criteria[0]?.id, 'exact-approved-guide');
  const approval = task.evidence.find((file) => file.includes('-approved-guide-'));
  assert.ok(approval);
  const record = JSON.parse(readFileSync(approval, 'utf8'));
  assert.equal(JSON.stringify(record.proposal), JSON.stringify(proposal));
  assert.ok(parent.evidence.includes(record.receipt));
  execution.guideReview(task, proposal.id);
  assert.equal(task.evidence.filter((file) => file.includes('-approved-guide-')).length, 1);
});

test('approved project instructions stay in guide review', async (t) => {
  const fixture = new AdoptionFixture(t);
  const { parent, task } = fixture;

  const proposal = prepareArchitectureProposal(parent.capture, {
    purpose: 'Clarify a guide',
    consequences: ['The team sees the adopted policy'],
    implementation: [],
    changes: [{ path: 'AGENTS.md', content: '# Approved guide\n' }],
  });
  await fixture.approve(proposal);
  parent.note({ architectureDelivery: proposal.id });
  const execution = new Execution(
    fixture.architecture,
    new Coordination(fixture.root),
    fixture.root,
  );
  assert.equal(
    execution.guideReview(task, proposal.id)?.milestones[0]?.criteria[0]?.id,
    'exact-approved-guide',
  );
});
