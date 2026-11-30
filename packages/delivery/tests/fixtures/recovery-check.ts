import { existsSync, readFileSync } from 'node:fs';

const baseline = readFileSync('baseline', 'utf8');
process.stdout.write(
  JSON.stringify({
    phase: process.argv[2],
    cwd: process.cwd(),
    checked: readFileSync('checked.txt', 'utf8'),
    baseline,
  }) + '\n',
);
if (process.argv[2] === 'current' && baseline !== 'durable evidence\n') {
  process.stdout.write('Recovered required command rejected baseline:\n' + baseline);
  process.exitCode = 1;
}

if (
  process.argv[2] === 'staging' &&
  existsSync('staging.txt') &&
  !readFileSync('checked.txt', 'utf8').includes('owner repaired')
) {
  process.stdout.write('Accountable verification found missing staging adaptation\n');
  process.exitCode = 1;
}
