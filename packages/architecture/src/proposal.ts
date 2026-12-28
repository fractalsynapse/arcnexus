import { validateScriptName } from '../../shell/src/index.js';
import { catalogDirectory, projectCatalogPath, definitionPath } from './catalog-paths.js';
import type { ArchitectureProposalDetail as ArchitectureProposal } from './review.js';
import { textDigest, type ContentPatch } from '../../foundation/src/index.js';
import type { ActivityAuthority } from './authority.js';
import type { Capture } from './catalog.js';
import { InvalidAgentResponse } from '../../agent/src/index.js';
import type { ActivityOutcome } from '../../workflow/src/index.js';
import { team } from '../../team/src/index.js';

export type { ArchitectureProposalDetail as ArchitectureProposal } from './review.js';

export type ArchitectureDecision =
  | { kind: 'no-change'; summary: string; evidence: readonly string[] }
  | { kind: 'approved'; proposal: ArchitectureProposal; report: string }
  | (Extract<ActivityOutcome, { kind: 'supplier' }> & { scope: string });

/** Distinguish a rejected model proposal from source, execution or human gate failures. */
export class ArchitectureResponseError extends InvalidAgentResponse {}

/** Identify exact guide content and intent without trusting a model-supplied identity. */
export function architectureIdentity(proposal: Omit<ArchitectureProposal, 'id'>) {
  const {
    baseline,
    purpose,
    feedback,
    consequences,
    implementation,
    files,
    assignments,
    contribution,
    requestedDraft,
  } = proposal;
  return textDigest(
    JSON.stringify({
      baseline,
      purpose,
      feedback,
      consequences,
      implementation,
      files,
      assignments,
      contribution,
      requestedDraft,
    }),
  );
}

/** Resolve original bytes from captured authority and refuse implementation disguised as a guide. */
export function architecturePatch(
  capture: Capture,
  path: string,
  content: unknown,
  authority = capture,
  owner?: string,
): ContentPatch {
  assertProposalPath(authority, path, owner);
  if (typeof content !== 'string' && content !== null)
    throw new ArchitectureResponseError(`Invalid architecture content: ${path}`);
  return {
    path,
    before: capture.source.paths.includes(path) ? capture.source.read(path) : null,
    content,
  };
}

// Task plans can ask for review of existing definitions. Only the approved proposal carries authority.
export function assertCatalogReview(capture: Capture, owner: string, paths: readonly string[]) {
  if (
    !paths.length ||
    owner !== capture.project.architect?.component ||
    new Set(paths).size !== paths.length
  )
    throw new Error('Expected distinct catalog paths for the Architect owner');
  const definitions = new Set([
    projectCatalogPath,
    ...Object.keys(capture.components).map((id) => definitionPath('components', id)),
  ]);
  for (const path of paths) {
    if (
      !definitions.has(path) ||
      !capture.source.files?.includes(path) ||
      capture.contracts.some((entry) => entry.file === path)
    )
      throw new Error('Expected an existing project or component definition: ' + path);
    assertArchitectureOwner(capture, owner, path);
  }
}

const scripts = catalogDirectory('scripts') + '/';

/** Apply the same path policy to previews and exact Architect proposals. */
export function assertProposalPath(
  authority: Capture | ActivityAuthority,
  path: string,
  contributor?: string,
) {
  assertArchitectureOwner(authority, contributor ?? authority.project.architect?.component, path);
  if (!path.startsWith(scripts)) {
    if (!guidePath(authority, path))
      throw new ArchitectureResponseError(
        `Architecture proposal contains an implementation path: ${path}`,
      );
    return;
  }
  if (contributor !== undefined || !path.endsWith('.ts'))
    throw new ArchitectureResponseError('Expected an Architect-owned TypeScript script: ' + path);
  if (authority.source.paths.includes(path) && !authority.source.files?.includes(path))
    throw new ArchitectureResponseError('Not a regular file: ' + path);
  try {
    validateScriptName(path.slice(scripts.length, -3));
  } catch (error) {
    throw new ArchitectureResponseError((error as Error).message);
  }
}

/** Every retained script must be provisioned in the complete proposed catalog. */
export function validateScriptChanges(
  next: Capture | ActivityAuthority,
  files: readonly ContentPatch[],
) {
  const environments = Object.values(next.project.capabilities.environments);
  for (const { path, content } of files) {
    if (!path.startsWith(scripts) || content === null) continue;
    const name = path.slice(scripts.length, -3);
    if (!environments.some((env) => env.scripts.includes(name)))
      throw new ArchitectureResponseError('Unprovisioned script: ' + name);
  }
}

/** Resolve a safe path and require the actual captured owner and registry to agree. */
export function assertArchitectureOwner(
  capture: Capture | ActivityAuthority,
  owner: string | undefined,
  path: string,
) {
  const parts = path.split('/');
  if (
    parts.some(
      (part) => !part || part === '.' || part === '..' || part === '.git' || /[\\\0]/.test(part),
    )
  )
    throw new ArchitectureResponseError(`Unsafe architecture path: ${path}`);
  const resolved = team.ownerFor(Object.values(capture.components), path);
  const registered = capture.contracts.filter((entry) => entry.file === path);
  if (
    path === capture.project.contractRegistry ||
    resolved.kind !== 'owned' ||
    resolved.owner.id !== owner ||
    registered.length > 1 ||
    registered.some((entry) => entry.owner !== owner)
  )
    throw new ArchitectureResponseError(
      `Architecture path is outside the approved scope of ${owner}: ${path}`,
    );
}

/** Classify reviewable guide source while excluding implementation and foreign ordinary documents. */
export function guidePath(capture: Pick<Capture, 'contracts' | 'standards'>, path: string) {
  return (
    capture.contracts.some((entry) => entry.file === path) ||
    Object.values(capture.standards ?? {}).some((entry) => entry.document === path) ||
    /\.(?:md|ya?ml)$/.test(path)
  );
}

/** Match guidance files that native harness discovery can consume. */
export function isNativeGuidance(path: string) {
  return /(?:^|\/)(?:AGENTS(?:\.override)?\.md|\.agents\/skills\/)/.test(path);
}

/** Match target configuration that cannot override the trusted harness binding. */
export function isTargetCodexConfig(path: string) {
  return /(?:^|\/)\.codex\/config\.toml$/.test(path);
}

/** Classify the same protected paths for proposals, checked writes and architecture adoption. */
export function requiresArchitectureApproval(capture: Capture, path: string) {
  return (
    path.startsWith('.arc/architecture/') ||
    isNativeGuidance(path) ||
    isTargetCodexConfig(path) ||
    path === capture.project.contractRegistry ||
    path === capture.project.planTemplate ||
    capture.contracts.some((entry) => entry.file === path) ||
    Object.values(capture.standards ?? {}).some((entry) => entry.document === path)
  );
}
