import { assertLocalIsolation } from './host-config.js';
import type { HostTask } from './index.js';
import type { Clarification } from './clarifications.js';
import { isDeepStrictEqual } from 'node:util';
import { parse } from 'yaml';
import type { ArchitectureProposal, Capture } from '../../architecture/src/index.js';

/** Allow text revisions without authorizing executable, verification or scope changes. */
function validateLocalDraft(capture: Capture, proposal: ArchitectureProposal) {
  for (const { path, before, content } of proposal.files) {
    if (path === capture.project.contractRegistry || capture.contracts.some((c) => c.file === path))
      continue;
    if (
      path.startsWith('.arc/architecture/') &&
      path.endsWith('.yaml') &&
      before &&
      content &&
      isDeepStrictEqual(declarations(before), declarations(content))
    )
      continue;
    if (path.endsWith('.md') && !path.endsWith('/accepted-limits.md')) continue;
    throw new Error('Local exploration cannot change effective privileges or checks: ' + path);
  }
}

/** Ignore prose only. Preserve every structured declaration and command. */
function declarations(source: string) {
  const value: unknown = parse(source);
  return JSON.parse(
    JSON.stringify(value, (key, v: unknown) =>
      key === 'instructions' &&
      (typeof v === 'string' || (Array.isArray(v) && v.every((s) => typeof s === 'string')))
        ? undefined
        : v,
    ),
  ) as unknown;
}
/** Check trusted scope again immediately before local effects. */
export function verifyIsolation(task: HostTask) {
  const { localExploration: binding, storage, github, capture } = task.config;
  if (!binding || github || task.capture.source.remote !== binding.remote)
    throw new Error('Local exploration isolation changed');
  assertLocalIsolation(binding, capture.source, storage);
}

/** Retain local validation separately from any human decision, including after restart. */
export function localArchitecture(task: HostTask, proposal: ArchitectureProposal, create = false) {
  const { localExploration: binding, capture } = task.config;
  const { id, baseline } = proposal;
  const events = task.observations<{
    localArchitecture?: { id: string; baseline: string; receipt: string; remote: string };
    clarification?: Clarification;
  }>();
  const saved = events.find((e) => e.localArchitecture?.id === id)?.localArchitecture;
  if (!binding) {
    if (saved) throw new Error('Local exploration lost isolation');
    return;
  }
  verifyIsolation(task);
  if (saved && (saved.remote !== binding.remote || saved.baseline !== baseline))
    throw new Error('Local exploration isolation changed');
  if (saved) return saved.receipt;
  if (!create) return;
  assertNoPendingReview(events, id);
  validateLocalDraft(capture, proposal);
  const record = { id, baseline, remote: binding.remote };
  const receipt = task.store('local-architecture.json', JSON.stringify(record));
  task.note({ localArchitecture: { ...record, receipt } });
  return receipt;
}

/** An existing human question retains its original authority. */
function assertNoPendingReview(events: readonly { clarification?: Clarification }[], id: string) {
  if (
    events.some(
      ({ clarification: c }) =>
        (c?.review && 'id' in c.review && c.review.id === id) ||
        c?.question.startsWith('Architecture proposal ' + id),
    )
  )
    throw new Error('Local exploration cannot replace a pending human decision');
}
