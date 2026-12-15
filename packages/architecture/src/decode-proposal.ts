import { replacement } from './repository-selection.js';
import { replaceOnce, textDigest } from '../../foundation/src/index.js';
import { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';
import type { Capture } from './catalog.js';
import {
  architectureIdentity,
  architecturePatch,
  assertArchitectureOwner,
  ArchitectureResponseError,
  guidePath,
  requiresArchitectureApproval,
  type ArchitectureProposal,
} from './proposal.js';
import { validateProposalCatalog } from './proposal-catalog.js';
import { amendArchitectureRegistry } from './registry.js';
import { stewardSelection } from './activity.js';
import { operationID, resolveOperation } from './operation.js';
import { architectureAssignment } from './review.js';

type Contribution = NonNullable<ArchitectureProposal['contribution']>;
type Assignment = NonNullable<ArchitectureProposal['assignments']>[number];
type Consumer = NonNullable<Assignment['consumes']>[number];

/** Resolve proposal intent and original bytes exactly once before rendering its approval question. */
export function prepareArchitectureProposal(
  capture: Capture,
  reply: Record<string, unknown>,
  feedback?: string,
  scope?: { authority: Capture; contribution: Contribution },
  prerequisite?: string,
): ArchitectureProposal {
  if (reply.baseline !== undefined && reply.baseline !== capture.source.revision)
    throw new ArchitectureResponseError(
      'Proposal baseline must match the current captured revision',
    );
  const authority = scope?.authority ?? capture;
  const body = {
    ...proposalBody(reply, feedback, capture.source.revision),
    assignments: scope ? undefined : assignmentsFor(authority, reply.assignments),
    contribution: scope?.contribution,
    files: proposalFiles(capture, reply, authority, scope?.contribution.owner),
  };
  if (prerequisite) body.implementation = [prerequisite];
  else validatePrerequisites(body);
  body.files = amendArchitectureRegistry(capture, body.files, architectureIdentity(body))
    .filter(({ before, content }) => before !== content)
    .sort((a, b) => a.path.localeCompare(b.path));
  if (!body.files.length && !body.assignments?.length && !prerequisite)
    throw new ArchitectureResponseError(
      'Use a justified no-change assessment when all proposed bytes are unchanged',
    );
  validateProposalCatalog(capture, body.files);
  return { id: architectureIdentity(body), ...body };
}

function validatePrerequisites(body: Omit<ArchitectureProposal, 'id'>) {
  const authored = new Set(body.files.map(({ path }) => path));
  for (const assignment of body.assignments ?? [])
    for (const path of [...assignment.protectedPaths, ...assignment.implementationPaths])
      if (authored.has(path))
        throw new ArchitectureResponseError(`Architect and assignment both target ${path}`);
  if (
    !body.contribution &&
    body.implementation.length &&
    !body.assignments?.some(({ implementationPaths }) => implementationPaths.length > 0)
  )
    throw new ArchitectureResponseError(
      'Prerequisite implementation must name its owned source paths in an assignment',
    );
}

function proposalBody(
  reply: Record<string, unknown>,
  feedback: string | undefined,
  baseline: string,
) {
  return {
    baseline,
    purpose: meaningful(reply.purpose, 'purpose'),
    feedback,
    consequences: strings(reply.consequences, 'consequences'),
    implementation: strings(reply.implementation, 'implementation'),
  };
}

/** Validate assignment paths and their prerequisites against the captured authority. */
function assignmentsFor(capture: Capture, value: unknown) {
  if (value === undefined) return;
  const parsed = architectureAssignment.array().safeParse(value);
  if (!parsed.success) throw new ArchitectureResponseError(parsed.error.message);
  const earlier = new Map<string, Assignment>();
  const paths = new Map<string, string>();
  const diagnostics = [];
  for (const item of parsed.data) {
    if (earlier.has(item.id) || item.dependsOn.some((id) => !earlier.has(id)))
      diagnostics.push(`Invalid assignment dependencies: ${item.id}`);
    diagnostics.push(
      ...assignmentTargetIssues(capture, item, paths),
      ...assignmentActivityIssues(capture, item),
      ...consumedInterfaceIssues(capture, item, earlier),
    );
    earlier.set(item.id, item);
  }
  if (diagnostics.length) throw new ArchitectureResponseError(diagnostics.join('\n'));
  return parsed.data;
}

/** Validate the producer and required consumer operation named in each reviewed interface. */
function consumedInterfaceIssues(
  capture: Capture,
  item: Assignment,
  earlier: Map<string, Assignment>,
) {
  const diagnostics = [];
  for (const boundary of item.consumes ?? []) {
    const { from, contract } = boundary;
    if (
      !item.dependsOn.includes(from) ||
      !earlier.has(from) ||
      earlier.get(from)?.owner === item.owner
    )
      diagnostics.push(
        `Interface ${contract} for ${item.id} requires an earlier foreign supplier dependency: ${from}`,
      );
    diagnostics.push(...consumerCheckIssues(capture, item, boundary));
    const producer = earlier.get(from);
    if (producer && boundary.checkpoint)
      diagnostics.push(...checkpointCheckIssues(capture, item, producer, boundary));
  }
  return diagnostics;
}

/** Refuse check scopes that the consumer cannot run with its captured binding. */
function consumerCheckIssues(capture: Capture, item: Assignment, consumer: Consumer) {
  const { contract, check } = consumer;
  const { activityFlow, activities } = capture.components[item.owner] ?? {};
  const sequence = activityFlow?.sequence;
  const mapping = activities?.[check.activity];
  const scope = `${check.activity}/${check.operation}`;
  const label = `Interface ${contract} for ${item.id}`;
  if (
    !sequence?.includes(check.activity) ||
    !mapping?.verification?.includes(check.operation) ||
    !mapping.operations.some((binding) => operationID(binding) === check.operation) ||
    capture.operations[check.operation]?.tool !== 'check'
  )
    return [`${label} requires a captured consumer check: ${scope}`];
  if (!check.parameters) return [];

  const { parameterValues } = resolveOperation(
    capture,
    check.operation,
    item.owner,
    check.activity,
  );
  return Object.entries(check.parameters)
    .filter(([name, expected]) => !isDeepStrictEqual(parameterValues[name], expected))
    .map(
      ([name, expected]) =>
        `${label}: ${scope} parameter ${name} expected ${JSON.stringify(expected)}, captured ${JSON.stringify(parameterValues[name]) ?? 'no value'}`,
    );
}

/** Confirm a detached proof can execute both scopes using approved consumer fixture paths. */
function checkpointCheckIssues(
  capture: Capture,
  item: Assignment,
  producer: Assignment,
  boundary: Consumer,
) {
  const { fixturePaths, producerCheck } = boundary.checkpoint!;
  const diagnostics = consumerCheckIssues(capture, producer, { ...boundary, check: producerCheck });
  for (const path of fixturePaths) {
    assertArchitectureOwner(capture, item.owner, path);
    if (requiresArchitectureApproval(capture, path))
      diagnostics.push(`Checkpoint fixture may not change protected path: ${path}`);
  }
  for (const [owner, check] of [
    [item.owner, boundary.check],
    [producer.owner, producerCheck],
  ] as const) {
    const mapping = capture.components[owner]?.activities[check.activity];
    if (!mapping?.operations.some((binding) => operationID(binding) === check.operation)) continue;
    if (!isNativeCheckpoint(capture, owner, check))
      diagnostics.push(
        `Checkpoint verification requires a native Compose check: ${owner}/${check.activity}/${check.operation}`,
      );
  }
  return diagnostics;
}

/** Resolve the exact captured service without guessing from authored operation names. */
function isNativeCheckpoint(capture: Capture, owner: string, check: Consumer['check']) {
  const operation = resolveOperation(capture, check.operation, owner, check.activity);
  const stack = operation.testStack;
  if (stack?.action !== 'exec' || !('serviceParameter' in stack)) return false;
  const service = operation.parameterValues[stack.serviceParameter];
  return typeof service === 'string' && Boolean(service);
}

/** Report every validated target conflict in the same repair attempt. */
function assignmentTargetIssues(capture: Capture, item: Assignment, paths: Map<string, string>) {
  const diagnostics = [];
  const targets = [...item.protectedPaths, ...item.implementationPaths];
  if (!targets.length) diagnostics.push(`Assignment must name its paths: ${item.id}`);
  for (const path of targets) {
    try {
      assertArchitectureOwner(capture, item.owner, path);
    } catch (error) {
      if (!(error instanceof ArchitectureResponseError)) throw error;
      diagnostics.push(error.message);
    }
    if (overlapsAssignment(paths, path, item.id))
      diagnostics.push(`Overlapping assignment target: ${path}`);
    paths.set(path, item.id);
  }
  if (item.protectedPaths.some((path) => !guidePath(capture, path)))
    diagnostics.push(`Assignment contains a non-guide protected path: ${item.id}`);
  for (const path of item.implementationPaths)
    if (requiresArchitectureApproval(capture, path))
      diagnostics.push(`Assignment ${item.id} requires an exact steward approval for ${path}`);
  return diagnostics;
}

/** A declared ancestor of another assignment would give both milestones the same target. */
function overlapsAssignment(paths: ReadonlyMap<string, string>, path: string, id: string) {
  return [...paths].some(
    ([prior, assignment]) =>
      prior === path ||
      (assignment !== id && (prior.startsWith(path + '/') || path.startsWith(prior + '/'))),
  );
}

/** Verify the captured owner can actually draft and implement the proposed work. */
function assignmentActivityIssues(capture: Capture, item: Assignment) {
  const diagnostics = [];
  const component = Object.hasOwn(capture.components, item.owner)
    ? capture.components[item.owner]
    : undefined;
  if (component?.activityFlow) {
    if (item.protectedPaths.length) {
      try {
        stewardSelection(item.owner, capture);
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        diagnostics.push(error.message);
      }
    }
    if (
      item.implementationPaths.length &&
      !component.activityFlow.sequence.some((activity) =>
        component.activities[activity]?.operations.some(
          (entry) => capture.operations[operationID(entry)]?.tool === 'edit',
        ),
      )
    )
      diagnostics.push(
        `No mapped checked-edit activity for assignment ${item.id} owned by ${item.owner}`,
      );
  }
  return diagnostics;
}

function applyGuideTransform(path: string, before: string, value: unknown) {
  const parsed = guideTransform.safeParse(value);
  if (!parsed.success) throw new ArchitectureResponseError(parsed.error.message);
  try {
    return replaceOnce(before, parsed.data.replace, path);
  } catch (error) {
    throw new ArchitectureResponseError((error as Error).message);
  }
}

/** Validate the complete path set before reading captured guide contents or deriving registry edits. */
/** Bind a complete edit batch to the original authorized paths and exact preimages. */
export function proposalFiles(
  capture: Capture,
  { changes, baseline }: Record<string, unknown>,
  authority: Capture,
  owner?: string,
) {
  if (!Array.isArray(changes))
    throw new ArchitectureResponseError('changes: expected an array of exact guide contents');
  const captured = owner === undefined && !!baseline && baseline === capture.source.revision;
  const files = changes.map((value, index) => {
    if (!value || typeof value !== 'object')
      throw new ArchitectureResponseError(`changes[${index}]: expected an object`);
    const entry = value as Record<string, unknown>;
    const path = meaningful(entry.path, 'changes[' + index + '].path');
    if (entry.transform === undefined)
      return architecturePatch(capture, path, entry.content, authority, owner);
    if ('content' in entry)
      throw new ArchitectureResponseError('Supply transform or content, not both');
    const patch = architecturePatch(capture, path, null, authority, owner);
    const bound = captured && entry.expected === 'baseline';
    if (patch.before === null || (!bound && textDigest(patch.before) !== entry.expected))
      throw new ArchitectureResponseError('Edit baseline mismatch: ' + path);
    return { ...patch, content: applyGuideTransform(path, patch.before, entry.transform) };
  });
  if (new Set(files.map(({ path }) => path)).size !== files.length)
    throw new ArchitectureResponseError('changes: duplicate architecture path');
  return files;
}

/** Reject missing intent rather than coercing arbitrary model values into an approval batch. */
function meaningful(value: unknown, path: string) {
  if (typeof value !== 'string' || !value.trim())
    throw new ArchitectureResponseError(`${path}: expected nonempty text`);
  return value;
}

/** Preserve authored consequence and prerequisite order without accepting partial array values. */
function strings(value: unknown, path: string) {
  if (!Array.isArray(value)) throw new ArchitectureResponseError(`${path}: expected an array`);
  return value.map((entry, index) => meaningful(entry, `${path}[${index}]`));
}

const guideTransform = z.strictObject({
  replace: z.union([replacement, z.array(replacement).nonempty()]),
});
