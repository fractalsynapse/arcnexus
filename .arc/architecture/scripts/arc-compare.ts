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
  const result: 'unknown' | 'match' | 'mismatch' =
    expected == null || actual == null ? 'unknown' : expected === actual ? 'match' : 'mismatch';
  return { ...row, key, reference: row.reference, result } as const;
}

if (process.argv.includes('--help')) {
  console.log(
    'Pipe a JSON array of {key, expected, actual} records. Extra fields are preserved. Missing or null values are unknown. Scalar matches require the same type. Use --report with a reference per row for counts and comparisons.',
  );
} else {
  const data: unknown = JSON.parse(readFileSync(0, 'utf8'));
  if (!Array.isArray(data)) throw new Error('Expected a JSON array');
  const comparisons = data.map(compare);
  if (process.argv.includes('--report')) {
    const counts = { match: 0, mismatch: 0, unknown: 0 };
    for (const row of comparisons) {
      if (typeof row.reference !== 'string' || !row.reference.trim())
        throw new Error('Provide an evidence reference for ' + String(row.key));
      counts[row.result]++;
    }
    console.log(JSON.stringify({ counts, comparisons }));
  } else console.log(JSON.stringify(comparisons));
}
