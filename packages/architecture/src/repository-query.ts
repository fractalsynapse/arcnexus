import { structure } from './structure.js';
import { z } from 'zod';
import { team } from '../../team/src/index.js';
import type { Activity, Capture } from './catalog.js';

const name = z.string().min(1);
const alternatives = z.array(name).nonempty();
const excerpts = z
  .strictObject({
    paths: alternatives,
    terms: alternatives,
    excerpts: z.enum(['lines', 'paragraphs']),
  })
  .describe('Group literal matches by captured path and starting line');
export const repositorySelection = z.union([
  z
    .strictObject({ structure: z.literal(true) })
    .describe('Purpose and activity bytes, shared roles and recurring paragraphs by location'),
  excerpts,
  z.strictObject({ searches: z.array(excerpts).nonempty() }),
  z
    .strictObject({ activities: z.literal(true) })
    .describe('Grouped activity bindings and sequences across the capture'),
  z
    .strictObject({ path: name.optional(), terms: alternatives })
    .describe('Lines containing any literal term'),
  z
    .strictObject({ path: name.optional(), text: name.optional() })
    .refine((value) => value.path || value.text, 'Supply path or text'),
  z.strictObject({
    since: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
    path: name.optional(),
  }),
  z.strictObject({ component: name, activity: name.optional() }),
  z.strictObject({ operation: name }),
  z.strictObject({ role: name }),
  z.strictObject({ standard: name }),
  z.strictObject({ file: name, revision: name }),
]);

/** Resolve recorded catalog definitions and tracked source even with no hosted journal. */
export function queryRepository(capture: Capture, input: unknown) {
  const query = repositorySelection.parse(input);
  const { source, components } = capture;
  const revision = source.revision;
  if ('structure' in query) return { revision, ...structure(capture) };
  if ('activities' in query) return { revision, ...activityInventory(capture) };
  if ('since' in query) return changedFiles(capture, query);
  if ('component' in query) {
    const component = definition(components, query.component);
    const value = query.activity ? definition(component.activities, query.activity) : component;
    return { revision, value };
  }
  if ('operation' in query) return { revision, consumers: consumers(capture, query.operation) };
  if ('role' in query) return { revision, value: definition(capture.roles, query.role) };
  if ('standard' in query) {
    const standard = definition(capture.standards, query.standard);
    return { revision, value: standard, text: source.read(standard.document) };
  }
  if ('file' in query) return compareFile(capture, query.file, query.revision);
  const grouped = (item: z.infer<typeof excerpts>) => ({
    revision,
    files: search(capture, item.paths, item.terms, item.excerpts),
  });
  if ('searches' in query) return { revision, results: query.searches.map(grouped) };
  if ('excerpts' in query) return grouped(query);
  const terms = 'terms' in query ? query.terms : query.text ? [query.text] : [];
  const files = search(capture, query.path ? [query.path] : [], terms, 'lines');
  return { revision, matches: files.flatMap(flatMatches) };
}

function flatMatches({ path, owners, excerpts }: ReturnType<typeof search>[number]) {
  const file = { path, owners };
  return excerpts
    ? Object.entries(excerpts).map(([line, text]) => ({ ...file, line: Number(line), text }))
    : [file];
}

function definition<T>(catalog: Readonly<Record<string, T>>, key: string): T {
  if (!Object.hasOwn(catalog, key)) throw Error('Unknown catalog entry: ' + key);
  return catalog[key]!;
}

function consumers({ components }: Capture, operation: string) {
  return Object.entries(components).flatMap(([component, member]) =>
    Object.entries(member.activities).flatMap(([activity, { operations }]) =>
      operations.some(
        (binding) => (typeof binding === 'string' ? binding : binding.operation) === operation,
      )
        ? [{ component, activity }]
        : [],
    ),
  );
}

type Mode = z.infer<typeof excerpts>['excerpts'];

function search({ components, source }: Capture, filters: string[], terms: string[], mode: Mode) {
  const members = team.list(components);
  const candidates = terms.length
    ? (source.containingAny?.(terms) ??
      (source.containing && terms.flatMap((term) => source.containing!(term))))
    : undefined;
  const hits = candidates && new Set(candidates);
  return (source.files ?? source.paths).flatMap((path) => {
    if (hits && !hits.has(path)) return [];
    if (filters.length && !filters.some((filter) => path.includes(filter))) return [];
    const excerpts = terms.length ? matchingText(source.read(path), terms, mode) : undefined;
    if (excerpts && !Object.keys(excerpts).length) return [];
    const owners = team.owners(members, path).map((member) => member.id);
    return [{ path, owners, excerpts }];
  });
}

function matchingText(content: string, terms: string[], mode: Mode) {
  const result: Record<number, string> = {};
  if (content.includes('\0')) return result;
  const lines = content.split('\n');
  let start = 0;
  let matched = false;
  for (const [index, line] of lines.entries()) {
    matched ||= terms.some((term) => line.includes(term));
    if (mode === 'paragraphs' && lines[index + 1]?.trim() && line.trim()) continue;
    if (matched) result[start + 1] = lines.slice(start, index + 1).join('\n');
    start = index + 1;
    matched = false;
  }
  return result;
}

function changedFiles({ source, components }: Capture, query: { since: string; path?: string }) {
  const revision = source.revision;
  if (!source.changedSince) throw Error('Captured revision comparison unavailable');
  const members = team.list(components);
  const changes = source
    .changedSince(query.since)
    .filter(({ path }) => !query.path || path.includes(query.path))
    .map((change) => ({
      ...change,
      owners: team.owners(members, change.path).map((member) => member.id),
    }));
  return { revision, previous: query.since, changes };
}

/** Fold only equal declarations. Preserve operation parameters and sequence order. */
function groupBindings<T extends object>(entries: { component: string; value: T }[]) {
  const groups = new Map<string, T & { components: string[] }>();
  for (const { component, value } of entries) {
    const key = JSON.stringify(value);
    const group = groups.get(key);
    if (group) group.components.push(component);
    else groups.set(key, { ...value, components: [component] });
  }
  return [...groups.values()];
}

function activityInventory({ components }: Capture) {
  const entries = Object.entries(components);
  const flows = entries.map(([component, { activityFlow }]) => ({
    component,
    value: { flow: activityFlow ?? null },
  }));
  const bindings = entries.flatMap(([component, member]) =>
    Object.entries(member.activities).map(([activity, definition]) => ({
      component,
      value: binding(activity, definition),
    })),
  );
  return { sequences: groupBindings(flows), bindings: groupBindings(bindings) };
}

function binding(activity: string, definition: Activity) {
  const { role, profile, executor, conversation, operations, standards, verification } = definition;
  return { activity, role, profile, executor, conversation, operations, standards, verification };
}

function compareFile({ source }: Capture, file: string, previous: string) {
  const history = source.fileHistory?.(file);
  if (!history) throw Error('Captured file history unavailable');
  return {
    revision: source.revision,
    previous,
    before: history.read(previous),
    after: source.read(file),
  };
}
