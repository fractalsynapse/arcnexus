import { readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { Context } from 'cordis';
import { launcherPlugin } from './index.js';
import { withCodexAccount } from './codex-account.js';
import { serveAssignments } from './assignments.js';
import { preflight } from './preflight.js';
import { configure, identityFor, saveIdentity, settings } from './settings.js';

async function connect(command: 'register' | 'status' | 'connect', file?: string) {
  const context = new Context();
  await context.use(launcherPlugin);
  const { api } = settings();
  if (command === 'connect') {
    const identity = identityFor(api);
    const stream = await context.launcher.connect(api, identity);
    console.log('Launcher online');
    await serveAssignments(stream, identity.id, file);
    throw new Error('Launcher assignment stream closed');
  }
  if (command === 'status') {
    console.log(JSON.stringify(await context.launcher.status(api, identityFor(api))));
    return;
  }
  const code = readFileSync(0, 'utf8').trim();
  const identity = await context.launcher.enroll(
    api,
    code,
    hostname(),
    process.platform + '-' + process.arch,
  );
  saveIdentity(api, identity);
  console.log('Launcher pending admission: ' + identity.id);
}

const [command, api, mcp, accountHome] = process.argv.slice(2);
if (command === 'configure' && api && mcp && process.argv.length <= 6) {
  configure(api, mcp, accountHome);
  console.log('Launcher worker concurrency: ' + settings().concurrency);
  console.log('Launcher endpoints configured');
} else if (
  command === 'codex-account' &&
  (api === 'status' || api === 'login' || api === 'browser-login') &&
  mcp &&
  accountHome &&
  process.argv.length === 6
) {
  await withCodexAccount(mcp, accountHome, async (account) => {
    if (api !== 'status')
      await account.signIn(
        (url, code) => console.log('Open ' + url + (code ? ' with code ' + code : '')),
        api === 'browser-login' ? 'chatgpt' : 'chatgptDeviceCode',
      );
    console.log((await account.mode()) ?? 'signed out');
  });
} else if (command === 'preflight' && api && process.argv.length === 4) {
  console.log(JSON.stringify(await preflight(api)));
} else if (command === 'doctor' && process.argv.length === 3) {
  const context = new Context();
  await context.use(launcherPlugin);
  const endpoints = settings();
  const health = await context.launcher.doctor(endpoints.api, endpoints.mcp);
  console.log(JSON.stringify(health));
  if (!health.api || !health.mcp) process.exitCode = 1;
} else if (
  ((command === 'register' || command === 'status') && process.argv.length === 3) ||
  (command === 'connect' && !mcp)
) {
  await connect(command, api);
} else {
  throw new Error(
    'Use configure <api-url> <mcp-url> [concurrency], doctor, preflight <assignment.json>, register (code via stdin), status, connect [assignments.json], or codex-account <status|login|browser-login> <codex-executable> <private-account-directory>',
  );
}
