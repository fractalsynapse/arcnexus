import { isDeepStrictEqual } from 'node:util';
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { Quality, qualityScopePrefix, type QualityScope } from '../../foundation/src/index.js';
import { team } from '../../team/src/index.js';
import type { Capture, ActivityAuthority } from '../../architecture/src/index.js';
import type { CheckResult } from './check.js';

const qualityApplicability = {
  'owner-format-files': 'format:check',
  'owner-lint-files': 'lint',
} as const;

/** Validate confined scope evidence without loading candidate executable configuration in the host. */
export function qualityObservation(
  capture: Capture,
  worktree: string,
  owner: string | undefined,
  result: CheckResult,
  stdout: string,
): CheckResult {
  const applicability = capture.operations[result.id]?.applicability;
  if (!applicability || !(applicability in qualityApplicability)) return result;
  const evidence = qualityEvidence(capture, worktree, owner, applicability, result.status, stdout);
  if (evidence.diagnostic) appendFileSync(result.log, '\nError: ' + evidence.diagnostic + '\n');
  const { notApplicable: reason, ...details } = evidence;
  return { ...result, ...details, ...(reason ? { status: 'not-applicable', reason } : {}) };
}

export type Ownership = Pick<Capture | ActivityAuthority, 'components'>;
export function capturedMembers({ components }: Ownership) {
  return team.list<Ownership['components'][string]>(components);
}

/** Require an unambiguous report for the captured owner and command. */
export function qualityEvidence(
  capture: Ownership,
  worktree: string,
  owner: string | undefined,
  applicability: string,
  status: CheckResult['status'],
  stdout: string,
): { selection?: QualityScope; notApplicable?: string; diagnostic?: string } {
  if (!Object.hasOwn(qualityApplicability, applicability)) return {};
  try {
    const operation = qualityApplicability[applicability as keyof typeof qualityApplicability];
    const records = reports(stdout);
    if (status !== 0 && !records.length) return {};
    const selection = readSelection(records, owner, operation);
    validateScope(capture, worktree, selection);
    const reason =
      status === 0 && !selection.files.length
        ? `No applicable ${operation} files for ${owner}`
        : undefined;
    return { selection, ...(reason ? { notApplicable: reason } : {}) };
  } catch (error) {
    const diagnostic = error instanceof Error ? error.message : String(error);
    return { diagnostic };
  }
}

/** Authorize observed files through the current Team rather than raw component-document equality. */
function validateScope(capture: Ownership, worktree: string, selection: QualityScope) {
  const members = capturedMembers(capture);
  const files = new Quality(worktree).validateOwnership(members);
  for (const path of selection.files) {
    const resolved = team.ownerFor(members, path);
    assert(
      files.has(path) && resolved.kind === 'owned' && resolved.owner.id === selection.owner,
      `Quality selection exceeds captured scope: ${path}`,
    );
  }
}

function reports(text: string) {
  return text.split('\n').filter((line) => line.startsWith(qualityScopePrefix));
}

/** Reconcile the retained selection with the exact bytes whose digest was checked. */
export function matchesSelection(
  owner: string,
  applicability: string,
  selection: QualityScope | undefined,
  log: Buffer,
) {
  if (!selection?.files.length || !Object.hasOwn(qualityApplicability, applicability)) return false;
  const operation = qualityApplicability[applicability as keyof typeof qualityApplicability];
  try {
    return isDeepStrictEqual(readSelection(reports(log.toString()), owner, operation), selection);
  } catch {
    return false;
  }
}

/** Require one unambiguous record from the declared command; a successful exit alone does not prove scope. */
function readSelection(
  records: string[],
  owner: string | undefined,
  operation: string,
): QualityScope {
  assert(records.length === 1, 'Missing or ambiguous quality selection evidence');
  const scope = JSON.parse(records[0]!.slice(qualityScopePrefix.length));
  assert(
    scope && scope.operation === operation && scope.owner === owner,
    'Quality selection binding mismatch',
  );
  assert(
    Array.isArray(scope.files) && scope.files.every((path: unknown) => typeof path === 'string'),
    'Invalid quality selection files',
  );
  return scope;
}
