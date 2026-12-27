import { textDigest } from '../../foundation/src/index.js';
import { migrationFingerprints } from './history.js';

export type Migration = Readonly<{ id: string; sql: string }>;
type Entry = Migration & { readonly requires?: readonly string[] };
export interface MigrationContribution {
  readonly owner: string;
  readonly entries: readonly Entry[];
}

const history = new Map(migrationFingerprints.map((item) => [item.id, item]));

function validate(owner: string, entry: Entry) {
  const { id, sql, requires } = entry;
  const prior = history.get(id);
  const prefix = prior && id.startsWith('database/') ? 'data' : id.split('/')[0];
  if (prefix !== owner || !/^[a-z][\w-]*\/[a-z][\w-]*$/.test(id) || !sql.trim())
    throw new Error('Invalid migration owner, identity or SQL: ' + id);
  if (prior) {
    if (requires !== undefined || textDigest(sql) !== prior.digest)
      throw new Error('Changed historical migration: ' + id);
  } else if (!Array.isArray(requires) || new Set(requires).size !== requires.length)
    throw new Error('Expected explicit unique prerequisites: ' + id);
}

function register(domains: readonly MigrationContribution[]) {
  const owners = new Set<string>();
  const entries = new Map<string, Entry>();
  for (const { owner, entries: items } of domains) {
    if (!owner.trim() || owners.has(owner))
      throw new Error('Duplicate or empty migration owner: ' + owner);
    owners.add(owner);
    for (const item of items) {
      if (entries.has(item.id)) throw new Error('Duplicate migration: ' + item.id);
      validate(owner, item);
      entries.set(item.id, item);
    }
  }
  for (const id of history.keys())
    if (!entries.has(id)) throw new Error('Missing historical migration: ' + id);
  for (const { id, requires } of entries.values())
    for (const dependency of requires ?? [])
      if (!entries.has(dependency))
        throw new Error('Unknown prerequisite ' + dependency + ' for ' + id);
  return entries;
}

/** Always install the approved prefix first, then the lowest ready stable ID. */
export function assembleMigrations(domains: readonly MigrationContribution[]) {
  const pending = register(domains);
  const series: Migration[] = [];
  function take(id: string) {
    const entry = pending.get(id)!;
    pending.delete(id);
    series.push(Object.freeze({ id, sql: entry.sql }));
  }
  for (const id of history.keys()) take(id);
  const ids = [...pending.keys()].sort();
  while (pending.size) {
    const ready = ids.find((id) => pending.get(id)?.requires?.every((key) => !pending.has(key)));
    if (!ready)
      throw new Error('Cyclic migration prerequisites: ' + [...pending.keys()].join(', '));
    take(ready);
  }
  return Object.freeze(series);
}
