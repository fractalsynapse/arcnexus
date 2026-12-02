import { collaborationSource } from '../../collaboration/src/index.js';
import type { HostTask } from './index.js';
import { list, publicEvidence } from './task-records.js';

/** Share captured planning context without granting new authority or changing acceptance. */
export interface WorkBrief {
  readonly rationale: readonly string[];
  readonly decisions: readonly string[];
  readonly sources: readonly string[];
}

/** Record the briefing against the same capture used to plan the work. */
export function recordWorkBrief(task: HostTask, brief: WorkBrief) {
  task.note({ workBrief: { revision: task.capture.source.revision, brief } });
}

/** Render relevant planning inputs within the issue summary slot shared by all templates. */
export function workBriefText(task: HostTask) {
  const { remote, revision, paths } = task.capture.source;
  const brief = task
    .observations<{ workBrief?: { revision: string; brief: WorkBrief } }>()
    .findLast(({ workBrief }) => workBrief?.revision === revision)?.workBrief?.brief;
  if (!brief) return '';
  const rationale = brief.rationale.map((text) => publicEvidence(task, text)).filter(Boolean);
  const decisions = brief.decisions.filter((text) => text.trim());
  const sources = [...new Set(brief.sources)]
    .filter((path) => paths.includes(path))
    .map((path) => collaborationSource(remote, revision, path));
  const context = [
    rationale.join('\n\n'),
    decisions.length && '**Decisions**\n\n' + list(decisions),
    sources.length &&
      '**Captured sources**\n\n' + sources.map((source) => '- ' + source).join('\n'),
  ].filter(Boolean);
  return context.length ? ['### Planning context', ...context].join('\n\n') : '';
}
