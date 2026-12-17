import { readFileSync } from 'node:fs';

/** Compare labeled scalar observations while retaining their original evidence references. */
function compare(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Expected an object per observation');
  const row = value as Record<string, unknown>;
  const { key, expected, actual } = row;
  if (typeof key !== 'string' || !key.trim()) throw new Error('Provide a nonempty key');
  for (const field of [expected, actual])
    if (field != null && !['string', 'boolean', 'number'].includes(typeof field))
      throw new Error('Compare scalar fields for ' + key);
  const result =
    expected == null || actual == null ? 'unknown' : expected === actual ? 'match' : 'mismatch';
  return { ...row, result };
}

if (process.argv.includes('--help')) {
  console.log(
    'Pipe a JSON array of {key, expected, actual} records. Extra fields are preserved. Missing or null values are unknown. Scalar matches require the same type.',
  );
} else {
  const data: unknown = JSON.parse(readFileSync(0, 'utf8'));
  if (!Array.isArray(data)) throw new Error('Expected a JSON array');
  console.log(JSON.stringify(data.map(compare)));
}
