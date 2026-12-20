import { activityTask } from '../../../db/tests/fixtures/hosted-analyst.js';
import { Context } from 'cordis';
import { Client } from 'pg';
import { readFileSync } from 'node:fs';
import { architecturePlugin } from '../../../../packages/architecture/src/index.js';
import { hostedToolsPlugin } from '../../src/index.js';

const { hostURL, assignment, selection } = JSON.parse(readFileSync(0, 'utf8'));
const database = new Client({ connectionString: hostURL });
await database.connect();
const context = new Context();
await context.use(architecturePlugin);
await context.use(hostedToolsPlugin(database, assignment));
const runtime = {
  task: activityTask(assignment.request, 'Check reader recovery'),
  worktree: assignment.directory,
  signal: new AbortController().signal,
};
const endpoint = await context.hostedTools.activate(selection, runtime, () => {});
await endpoint.start();
process.kill(process.pid, 'SIGKILL');
