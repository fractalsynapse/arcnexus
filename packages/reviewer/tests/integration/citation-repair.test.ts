import { stagePolicy } from '../../../architecture/tests/fixtures/request-authority.js';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { AgentActivityHold, InvalidAgentResponse, type Agent } from '../../../agent/src/index.js';
import type { Capture, TaskContext } from '../../../architecture/src/index.js';
import { Coordination } from '../../../coordination/src/index.js';
import type { Plan } from '../../../direction/src/index.js';
import { HostTask } from '../../../execution/src/index.js';
import { verificationIdentity, verify, type Candidate } from '../../../verification/src/index.js';
import { validateCitations } from '../../src/index.js';

const policy = stagePolicy({ acceptance: ['npm test'] });
export const suite = { owner: 'reviewer', level: 'integration', tags: ['regression'] } as const;

const invalid = '../../evidence/candidate.diff';
const candidate: Candidate = { digest: 'verified-tree', evidence: [] };
const plan: Plan = {
  focus: { purpose: 'Review the fixture', objectives: [], constraints: [] },
  milestones: [
    {
      id: 'change',
      owner: 'reviewer',
      criteria: [{ id: 'scope', description: 'Only the scoped change is staged' }],
      steps: [],
    },
  ],
};

type RepairMode =
  'valid' | 'invalid' | 'different' | 'successive' | 'native' | 'changed-then-corrected';

/** Drive Verification and Reviewer against one journal and an explicit scripted decision. */
class CitationScenario {
  readonly task: HostTask;
  readonly requests: TaskContext[] = [];
  readonly checkLog: string;
  checks = 0;
  private readonly root = mkdtempSync(join(tmpdir(), 'arcnexus-citation-repair-'));

  /** Bind the fixture to one admitted run and one observed check. */
  constructor(
    t: TestContext,
    private readonly repair: RepairMode = 'valid',
  ) {
    this.task = this.admit();
    this.checkLog = this.task.store('check.log', 'Observed exit 0\n');
    t.after(() => {
      this.task.close();
      rmSync(this.root, { recursive: true, force: true });
    });
    t.mock.method(this.task, 'check', async (id: string) => {
      this.checks++;
      return { ...this.observedCheck(), id };
    });
    t.mock.method(
      this.task,
      'activate',
      async (_agent: Agent, _selection: unknown, data: TaskContext) => this.respond(data),
    );
  }

  /** Open a real journal with only the authority required by the verification fixture. */
  private admit() {
    const capture = {
      source: {
        root: this.root,
        revision: 'captured',
        remote: 'https://example.com/citation-repair.git',
      },
      components: {},
      project: {
        council: [{ component: 'reviewer', activity: 'assessment', requiresResults: true }],
        checks: policy.checks,
      },
      inspectChecks: policy.inspectChecks,
    } as unknown as Capture;
    const journal = new Coordination(this.root).admit(capture.source.remote, 'Citation regression');
    assert('close' in journal);
    return new HostTask(
      {
        capture,
        common: this.root,
        executable: '',
        base: 'staging',
        fresh: true,
        storage: this.root,
      },
      'Citation regression',
      journal,
    );
  }

  /** Start with an invalid reference and supply the configured repair on a second call. */
  private respond(data: TaskContext) {
    this.requests.push(data);
    const visit = this.requests.length;
    const verification = verificationIdentity(this.task, plan, candidate, [this.observedCheck()]);
    if (this.repair === 'native' && visit === 1)
      throw new InvalidAgentResponse('Malformed native JSON');
    if (this.repair === 'successive' && visit <= 2)
      return {
        kind: 'accepted',
        feedback: 'Keep testing out-of-scope citations.',
        verification,
        candidate: candidate.digest,
        criteria: ['scope'],
        evidence: [`missing-${visit}.log`],
      };
    const repairing = visit > 1;
    return {
      kind: 'accepted',
      feedback: 'Keep testing out-of-scope citations.',
      verification,
      candidate:
        repairing &&
        (this.repair === 'different' || (this.repair === 'changed-then-corrected' && visit === 2))
          ? 'other-tree'
          : candidate.digest,
      criteria: ['scope'],
      evidence: [repairing && this.repair !== 'invalid' ? this.checkLog : invalid],
    };
  }

  /** Describe the exact controlled check observation consumed by Verification. */
  observedCheck() {
    return {
      id: 'npm test',
      status: 0,
      command: 'npm',
      args: ['test'],
      cwd: this.root,
      durationMs: 1,
      log: this.checkLog,
    };
  }

  /** Use the normal Verification call so a repeated check would be observable. */
  run(input = candidate) {
    return verify({} as Agent, this.task, plan, input, new AbortController().signal);
  }
}

test('Reviewer distinguishes retained judgment evidence from a readable history locator', async (t) => {
  const fixture = new CitationScenario(t);
  const locator = 'journal:parent-execution';
  const verdict = await fixture.run({ ...candidate, evidence: [fixture.checkLog, locator] });
  assert.equal(verdict.kind, 'accepted');
  const request = fixture.requests[0]!;
  const { citableEvidence } = request.assignment as { citableEvidence: string[] };
  assert.ok(request.evidence?.includes(locator));
  assert.ok(citableEvidence.includes(fixture.checkLog));
  assert.ok(!citableEvidence.includes(locator));
  assert.doesNotThrow(() =>
    validateCitations(
      { ...verdict, evidence: citableEvidence },
      fixture.task.capture.source.root,
      fixture.task.evidence,
    ),
  );
});

test('Reviewer repairs an invalid citation on the same candidate and original checklist', async (t) => {
  const fixture = new CitationScenario(t);
  const verdict = await fixture.run();
  assert.deepEqual(verdict, {
    kind: 'accepted',
    feedback: 'Keep testing out-of-scope citations.',
    candidate: candidate.digest,
    verification: verificationIdentity(fixture.task, plan, candidate, [fixture.observedCheck()]),
    criteria: ['scope'],
    evidence: [fixture.checkLog],
  });
  assert.equal(fixture.checks, 1);
  assert.equal(fixture.requests.length, 2);
  const [first, second] = fixture.requests;
  const { citationRepair, ...reused } = second?.assignment as Record<string, unknown>;
  assert.deepEqual(reused, first?.assignment);
  assert.deepEqual(second?.acceptance, first?.acceptance);
  assert(JSON.stringify(citationRepair).includes(invalid));
  assert(JSON.stringify(citationRepair).includes('retained evidence'));
  const catalog = (second?.evidence as string[]).find((path) =>
    path.includes('-retained-evidence-'),
  );
  assert(catalog);
  assert(JSON.parse(readFileSync(catalog, 'utf8')).references.includes(fixture.checkLog));
});

test('a second invalid citation and a changed candidate each fail the same gate', async (t) => {
  for (const repair of ['invalid', 'different'] as const) {
    const fixture = new CitationScenario(t, repair);
    await assert.rejects(fixture.run(), AgentActivityHold);
    assert.equal(fixture.requests.length, repair === 'invalid' ? 2 : 3);
    assert.equal(fixture.checks, 1);
  }
});

test('Reviewer repairs native JSON before citation validation without rerunning checks', async (t) => {
  const fixture = new CitationScenario(t, 'native');
  assert.equal((await fixture.run()).kind, 'accepted');
  assert.equal(fixture.requests.length, 2);
  assert.equal(fixture.checks, 1);
  assert.match(JSON.stringify(fixture.requests[1]), /Malformed native JSON/);
});

test('Reviewer repairs successive distinct citation findings in the same assessment', async (t) => {
  const fixture = new CitationScenario(t, 'successive');
  assert.equal((await fixture.run()).kind, 'accepted');
  assert.equal(fixture.requests.length, 3);
  assert.equal(fixture.checks, 1);
  assert.match(JSON.stringify(fixture.requests[1]), /missing-1/);
  assert.match(JSON.stringify(fixture.requests[2]), /missing-2/);
});

test('Reviewer repairs a changed citation-only candidate while preserving the original verdict', async (t) => {
  const fixture = new CitationScenario(t, 'changed-then-corrected');
  const verdict = await fixture.run();
  assert.equal(verdict.kind, 'accepted');
  assert.equal(verdict.candidate, candidate.digest);
  assert.equal(fixture.requests.length, 3);
  assert.equal(fixture.checks, 1);
  assert.match(JSON.stringify(fixture.requests[2]), /different candidate/);
});

test('assessment and successive citation repairs reference the complete historical catalog', async (t) => {
  const fixture = new CitationScenario(t, 'successive');
  fixture.task.store('earliest-report.txt', 'Complete original report\nsecond line\n');
  fixture.task.store('latest-answer.txt', 'Complete clarification answer\nsecond line\n');
  const expected = [...fixture.task.evidence];
  assert.equal((await fixture.run()).kind, 'accepted');
  assert.equal(fixture.requests.length, 3);
  for (const request of fixture.requests) {
    const evidence = request.evidence as string[];
    assert.equal(evidence.length, 1);
    const index = JSON.parse(readFileSync(evidence[0]!, 'utf8'));
    assert.equal(index.kind, 'retained-task-evidence');
    assert.deepEqual(index.references, expected);
    assert.ok(expected.every((path) => !evidence.includes(path)));
  }
  assert.equal(fixture.checks, 1);
});
