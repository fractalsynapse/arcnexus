import assert from 'node:assert/strict';
import test from 'node:test';
import { parse, stringify } from 'yaml';
import { textDigest } from '../../../foundation/src/index.js';
import type { Capture } from '../../src/index.js';
import { prepareArchitectureProposal } from '../../src/decode-proposal.js';

export const suite = { owner: 'architecture', level: 'unit', tags: ['regression'] } as const;

const original = '# Contract\n\n| FIX-1 | Existing outcome |\n';
const changed = original + '| FIX-2 | Additional approved outcome |\n';

/** Supply explicit generic captured bytes without consulting or editing the real project. */
class ProposalFixture {
  readonly capture: Capture;
  readonly request = {
    purpose: 'Clarify a required outcome',
    consequences: ['The next capture includes the new outcome'],
    implementation: [],
    changes: [{ path: 'contracts/architecture.md', content: changed }],
  };

  /** Retain source registry history and its original ownership and stage for exact amendment tests. */
  constructor(stage = 'locked') {
    const contract = ProposalFixture.contract(stage);
    const registry = stringify({
      schemaVersion: 1,
      authority: { lockOwner: 'Fixture architect' },
      contracts: [contract],
    });
    this.capture = {
      source: {
        revision: '1'.repeat(40),
        paths: ['registry.yaml', contract.file],
        read: (path: string) => (path === 'registry.yaml' ? registry : original),
      },
      project: {
        contractRegistry: 'registry.yaml',
        architect: { component: 'architecture', activity: 'updating' },
      },
      components: {
        architecture: {
          id: 'architecture',
          owns: ['contracts', 'docs/interface', '.arc/architecture'],
          activities: {},
        },
      },
      contracts: [contract],
    } as unknown as Capture;
  }

  /** Construct generic historical metadata whose preservation is observable in the proposed registry. */
  private static contract(stage: string) {
    return {
      id: 'architecture',
      file: 'contracts/architecture.md',
      owner: 'architecture',
      stage,
      digest: textDigest(original),
      acceptedBy: 'Fixture architect',
      acceptedAt: '2026-01-01',
      scenarios: 1,
      history: [{ note: 'Retained earlier acceptance' }],
    };
  }
}

test('exact contract proposals derive registry bytes and preserve prior stage and history', () => {
  const fixture = new ProposalFixture();
  const proposal = prepareArchitectureProposal(fixture.capture, fixture.request);
  const amendment = proposal.files.find(({ path }) => path === 'registry.yaml');
  assert(amendment?.content);
  const entry = parse(amendment.content).contracts[0];
  assert.equal(entry.stage, 'locked');
  assert.equal(entry.digest, textDigest(changed));
  assert.equal(entry.scenarios, 2);
  assert.equal(entry.history[0].note, 'Retained earlier acceptance');
  assert.equal(entry.history[1].digest, textDigest(original));
  assert.equal(entry.history[1].acceptedBy, 'Fixture architect');
  assert.equal(entry.history[1].revision, fixture.capture.source.revision);
  assert.equal(
    proposal.files.find(({ path }) => path === 'contracts/architecture.md')?.before,
    original,
  );
});

test('proposal identity binds exact bytes, intent and baseline rather than a model identity', () => {
  const fixture = new ProposalFixture();
  const first = prepareArchitectureProposal(fixture.capture, { ...fixture.request, id: 'forged' });
  const next = prepareArchitectureProposal(fixture.capture, {
    ...fixture.request,
    purpose: 'Different intent',
  });
  assert.notEqual(first.id, 'forged');
  assert.notEqual(first.id, next.id);
  assert.throws(
    () =>
      prepareArchitectureProposal(fixture.capture, { ...fixture.request, baseline: 'different' }),
    /baseline/,
  );
});

test('one proposal repair names all observable assignment errors', () => {
  const fixture = new ProposalFixture();
  const assignment = {
    owner: 'architecture',
    purpose: 'Supply reviewed engineering work',
    protectedPaths: [],
    implementationPaths: [],
    dependsOn: [],
  };
  assert.throws(
    () =>
      prepareArchitectureProposal(fixture.capture, {
        ...fixture.request,
        assignments: [
          { ...assignment, id: 'empty', dependsOn: ['future'] },
          { ...assignment, id: 'foreign', implementationPaths: ['unknown.ts'] },
        ],
      }),
    /Invalid assignment dependencies: empty\nAssignment must name its paths: empty\nArchitecture path is outside the approved scope of architecture: unknown.ts/,
  );
});

test('registry amendment retains a proposed contract stage', () => {
  const fixture = new ProposalFixture('proposed');
  const proposal = prepareArchitectureProposal(fixture.capture, fixture.request);
  const amendment = proposal.files.find(({ path }) => path === 'registry.yaml');
  assert(amendment?.content);
  assert.equal(parse(amendment.content).contracts[0].stage, 'proposed');
  assert.equal(fixture.capture.contracts[0]!.stage, 'proposed');
});

test('the Architect cannot draft a contract when the registry names another owner', () => {
  const { capture, request } = new ProposalFixture();
  const conflicting = {
    ...capture,
    contracts: capture.contracts.map((contract) => ({ ...contract, owner: 'service' })),
  };
  assert.throws(
    () => prepareArchitectureProposal(conflicting, request),
    /outside the approved scope.*contracts\/architecture.md/,
  );
});

for (const path of [
  '../outside.md',
  '.arc/architecture/../outside.yaml',
  'packages/service/src/code.ts',
  'AGENTS.md',
  'registry.yaml',
]) {
  test(`refuse unapproved path classes and separately authored registry bytes: ${path}`, () => {
    const fixture = new ProposalFixture();
    assert.throws(() =>
      prepareArchitectureProposal(fixture.capture, {
        ...fixture.request,
        changes: [{ path, content: 'replacement' }],
      }),
    );
  });
}

test('unchanged content requests a justified no-change assessment', () => {
  const fixture = new ProposalFixture();
  assert.throws(
    () =>
      prepareArchitectureProposal(fixture.capture, {
        ...fixture.request,
        changes: [{ path: 'contracts/architecture.md', content: original }],
      }),
    /no-change/,
  );
});

test('a proposal cannot put a registered contract in a checked-edit assignment', () => {
  const { capture, request } = new ProposalFixture();
  assert.throws(
    () =>
      prepareArchitectureProposal(capture, {
        ...request,
        changes: [],
        assignments: [
          {
            id: 'proposal',
            owner: 'architecture',
            purpose: 'Amend its locked contract',
            implementationPaths: ['contracts/architecture.md'],
            protectedPaths: [],
            dependsOn: [],
          },
        ],
      }),
    /requires an exact steward approval/,
  );
});

test('anchored architecture edits produce the same approved bytes as a full replacement', () => {
  const { capture, request } = new ProposalFixture();
  const path = request.changes[0]!.path;
  const transform = { replace: { before: original.trim(), after: changed.trim() } };
  const edit = { path, expected: textDigest(original), transform };
  const propose = (change: object) =>
    prepareArchitectureProposal(capture, { ...request, changes: [change] });
  assert.deepEqual(propose(edit), prepareArchitectureProposal(capture, request));
  assert.throws(() => propose({ ...edit, expected: 'stale' }), /baseline/);
  assert.throws(
    () => propose({ ...edit, transform: { replace: { before: '|', after: 'x' } } }),
    /match once/,
  );
  assert.throws(() => propose({ ...edit, content: 'also' }), /content/);
});

function integratedProposal() {
  const { capture, request } = new ProposalFixture();
  const path = request.changes[0]!.path;
  const extra = 'docs/interface/guide.md';
  const input = {
    ...capture,
    source: { ...capture.source, paths: [...capture.source.paths, extra] },
  };
  const expected = textDigest(original);
  const other = {
    path: extra,
    expected,
    transform: { replace: { before: '# Contract\n', after: '' } },
  };
  const propose = (replace: unknown) =>
    prepareArchitectureProposal(input, {
      ...request,
      changes: [{ path, expected, transform: { replace } }, other],
    });
  const full = prepareArchitectureProposal(input, {
    ...request,
    changes: [
      { path, content: '# Contract\nAdditional intent\n\n| FIX-1 | Revised outcome |\n' },
      { path: extra, content: '\n| FIX-1 | Existing outcome |\n' },
    ],
  });
  return { propose, full };
}

test('Architect batches independent anchors across files against the original captured bytes', () => {
  const { propose, full } = integratedProposal();
  const replacements = [
    { before: 'Existing outcome', after: 'Revised outcome' },
    { before: '# Contract', after: '# Contract\nAdditional intent' },
  ];
  assert.deepEqual(propose(replacements), full);
  assert.deepEqual(propose([...replacements].reverse()), full);
  assert.throws(
    () => propose([...replacements, { before: 'outcome', after: 'result' }]),
    /overlap/i,
  );
  assert.throws(
    () => propose([...replacements, { before: 'Additional intent', after: 'result' }]),
    /match once/i,
  );
  assert.throws(() => propose([]));
});

test('an exact batch revision binds anchored edits without repeating file hashes', () => {
  const { capture, request } = new ProposalFixture();
  const edit = {
    path: request.changes[0]!.path,
    expected: 'baseline',
    transform: { replace: { before: original, after: changed } },
  };
  const batch = { ...request, baseline: capture.source.revision, changes: [edit] };
  const prepare = (values: object) => prepareArchitectureProposal(capture, { ...batch, ...values });
  assert.deepEqual(prepare({}), prepareArchitectureProposal(capture, request));
  assert.throws(() => prepare({ baseline: 'other' }), /baseline/);
  assert.throws(() => prepare({ baseline: undefined }), /baseline/);
  assert.throws(() => prepare({ changes: [{ ...edit, expected: 'wrong' }] }), /baseline/);
  assert.throws(
    () => prepare({ changes: [{ ...edit, transform: { replace: { before: '|', after: '!' } } }] }),
    /match once/,
  );
});
