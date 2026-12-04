import type { Capture } from './catalog.js';
import {
  architectureIdentity,
  architecturePatch,
  assertArchitectureOwner,
  ArchitectureResponseError,
  guidePath,
  type ArchitectureProposal,
} from './proposal.js';
import { validateProposalCatalog } from './proposal-catalog.js';
import { amendArchitectureRegistry } from './registry.js';
import { architectureAssignment } from './review.js';

type Contribution = NonNullable<ArchitectureProposal['contribution']>;

/** Resolve proposal intent and original bytes exactly once before rendering its approval question. */
export function prepareArchitectureProposal(
  capture: Capture,
  reply: Record<string, unknown>,
  feedback?: string,
  scope?: { authority: Capture; contribution: Contribution },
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
    files: proposalFiles(capture, reply.changes, authority, scope?.contribution.owner),
  };
  validatePrerequisites(body);
  body.files = amendArchitectureRegistry(capture, body.files, architectureIdentity(body))
    .filter(({ before, content }) => before !== content)
    .sort((a, b) => a.path.localeCompare(b.path));
  if (!body.files.length && !body.assignments?.length)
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
  const earlier = new Set<string>();
  const paths = new Set<string>();
  const diagnostics = [];
  for (const item of parsed.data) {
    if (earlier.has(item.id) || item.dependsOn.some((id) => !earlier.has(id)))
      diagnostics.push(`Invalid assignment dependencies: ${item.id}`);
    earlier.add(item.id);
    diagnostics.push(...assignmentTargetIssues(capture, item, paths));
  }
  if (diagnostics.length) throw new ArchitectureResponseError(diagnostics.join('\n'));
  return parsed.data;
}

/** Report every validated target conflict in the same repair attempt. */
function assignmentTargetIssues(
  capture: Capture,
  item: NonNullable<ArchitectureProposal['assignments']>[number],
  paths: Set<string>,
) {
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
    if (paths.has(path)) diagnostics.push(`Duplicate assignment target: ${path}`);
    paths.add(path);
  }
  if (item.protectedPaths.some((path) => !guidePath(capture, path)))
    diagnostics.push(`Assignment contains a non-guide protected path: ${item.id}`);
  return diagnostics;
}

/** Validate the complete path set before reading captured guide contents or deriving registry edits. */
function proposalFiles(capture: Capture, changes: unknown, authority: Capture, owner?: string) {
  if (!Array.isArray(changes))
    throw new ArchitectureResponseError('changes: expected an array of exact guide contents');
  const files = changes.map((value, index) => {
    if (!value || typeof value !== 'object')
      throw new ArchitectureResponseError(`changes[${index}]: expected an object`);
    const entry = value as Record<string, unknown>;
    return architecturePatch(
      capture,
      meaningful(entry.path, `changes[${index}].path`),
      entry.content,
      authority,
      owner,
    );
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
