import { z } from 'zod';
import { team } from '../../team/src/index.js';
import type { Activity, Capture } from './catalog.js';

const name = z.string().min(1);
export const repositorySelection = z.union([
  z
    .strictObject({ activities: z.literal(true) })
    .describe('Grouped activity bindings and sequences across the capture'),
  z
    .strictObject({ path: name.optional(), terms: z.array(name).nonempty() })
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
  return {
    revision,
    matches: search(
      capture,
      query.path,
      'terms' in query ? query.terms : query.text ? [query.text] : [],
    ),
  };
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

function search({ components, source }: Capture, filter: string | undefined, terms: string[]) {
  const members = team.list(components);
  const matches: { path: string; owners: string[]; line?: number; text?: string }[] = [];
  const hits =
    terms.length && source.containing
      ? new Set(terms.flatMap((term) => source.containing!(term)))
      : undefined;
  for (const path of source.files ?? source.paths) {
    if (hits && !hits.has(path)) continue;
    if (filter && !path.includes(filter)) continue;
    const owners = team.owners(members, path).map((member) => member.id);
    if (!terms.length) {
      matches.push({ path, owners });
      continue;
    }
    const content = source.read(path);
    if (content.includes('\0')) continue;
    for (const [index, value] of content.split('\n').entries())
      if (terms.some((term) => value.includes(term)))
        matches.push({ path, owners, line: index + 1, text: value });
  }
  return matches;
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
