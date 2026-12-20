import { isDeepStrictEqual } from 'node:util';

type Change = { path: string[]; value?: unknown; remove?: true };

/** Snapshot the exact task and rendered guidance before callers advance mutable task state. */
export class ConversationInput {
  private readonly task: unknown;

  /** Keep this snapshot only for the lifetime of the managed binding. */
  constructor(
    task: unknown,
    private readonly activity: string,
    private readonly identity: string,
    private readonly sections: readonly string[],
    private readonly standards: readonly string[],
    private readonly capabilities: Record<string, unknown>,
  ) {
    this.task = structuredClone(task);
  }

  /** Name all applicable sources, transmitting their bodies only when newly applicable or changed. */
  after(previous: ConversationInput) {
    if (this.identity !== previous.identity) throw new Error('Incompatible conversation authority');
    const changes: Change[] = [];
    compare(previous.task, this.task, [], changes);
    const retained = this.sections.filter((section) => previous.sections.includes(section));
    const current = {
      activity: this.activity,
      ...groupEvidence(changes),
      currentCapabilities: Object.keys(this.capabilities),
      newOrChangedCapabilities: Object.fromEntries(
        Object.entries(this.capabilities).filter(
          ([id, value]) => !isDeepStrictEqual(value, previous.capabilities[id]),
        ),
      ),
      unchangedSections: retained.map((section) => section.split('\n', 1)[0]),
      applicableStandards: this.standards.map((standard) => standard.split('\n', 1)[0]),
    };
    return [
      '## Current activity context (changes from previous turn)\n' + JSON.stringify(current),
      ...this.sections.filter((section) => !retained.includes(section)),
      ...this.standards.filter((standard) => !previous.standards.includes(standard)),
    ].join('\n\n');
  }
}

/** Preserve removals and null values distinctly. Array offsets refer to the preceding snapshot. */
function compare(before: unknown, after: unknown, path: string[], changes: Change[]) {
  if (isDeepStrictEqual(before, after)) return;
  if (!record(before) || !record(after) || Array.isArray(before) !== Array.isArray(after)) {
    changes.push({ path, value: after });
    return;
  }
  for (const key of Object.keys(before).reverse()) {
    if (!Object.hasOwn(after, key)) changes.push({ path: [...path, key], remove: true });
  }
  for (const [key, value] of Object.entries(after)) {
    if (!Object.hasOwn(before, key)) changes.push({ path: [...path, key], value });
    else compare(before[key], value, [...path, key], changes);
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    (Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype)
  );
}

/** Keep exact evidence positions while sharing repeated directories and file names across fields. */
function groupEvidence(changes: Change[]) {
  const taskChanges: Change[] = [];
  const directories = new Map<string, Map<string, string[][]>>();
  for (const change of changes) {
    const { path, value } = change;
    if (path.at(-2) !== 'evidence' || typeof value !== 'string' || !value.startsWith('/')) {
      taskChanges.push(change);
      continue;
    }
    const split = value.lastIndexOf('/') + 1;
    const directory = value.slice(0, split);
    const file = value.slice(split);
    const files = directories.get(directory) ?? new Map<string, string[][]>();
    directories.set(directory, files);
    const paths = files.get(file) ?? [];
    paths.push(path);
    files.set(file, paths);
  }
  return {
    taskChanges,
    evidenceChanges: Array.from(directories, ([directory, files]) => ({
      directory,
      files: Array.from(files, ([name, paths]) => ({ name, paths })),
    })),
  };
}
