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
    'Pipe a JSON array of {key, expected, actual} records. Extra fields are preserved. Missing or null values are unknown. Scalar matches require the same type. With a reference per row, use --report for counts and all comparisons, or --exceptions for the same counts and only mismatch and unknown rows in input order. --report takes precedence if both are supplied.',
  );
} else {
  const data: unknown = JSON.parse(readFileSync(0, 'utf8'));
  if (!Array.isArray(data)) throw new Error('Expected a JSON array');
  const comparisons = data.map(compare);
  const report = process.argv.includes('--report');
  const exceptionsOnly = process.argv.includes('--exceptions');
  if (report || exceptionsOnly) {
    const counts = { match: 0, mismatch: 0, unknown: 0 };
    for (const row of comparisons) {
      if (typeof row.reference !== 'string' || !row.reference.trim())
        throw new Error('Provide an evidence reference for ' + String(row.key));
      counts[row.result]++;
    }
    if (report) console.log(JSON.stringify({ counts, comparisons }));
    else {
      const exceptions = comparisons.filter((row) => row.result !== 'match');
      console.log(JSON.stringify({ counts, exceptions }));
    }
  } else console.log(JSON.stringify(comparisons));
}
