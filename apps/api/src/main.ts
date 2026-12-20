import { verifyPlatformDatabase } from '../../db/src/index.js';
import { capacityPlugin } from '../../../packages/capacity/src/index.js';
import { reviewPlatform } from '../../../packages/platform/src/index.js';
import { uiPreferencesDataPlugin } from '../../../packages/ui/src/preferences/server.js';
import { protectedPublisherPath, workCheckpointPath } from './staging-publisher.js';
import { gitStagingPublisherPlugin } from './git-staging-publisher.js';
import { launcherBuilds } from './launcher-builds.js';
import { apiPlugin, capacityApiPlugin, serveApi } from './index.js';

const platform = await reviewPlatform({ live: true });
const {
  context,
  database,
  control,
  connections,
  authenticate,
  followTimeline,
  followCommands,
  hostAssignments,
} = platform;
for (const connection of connections) {
  connection.on('error', (error) => {
    console.error(
      JSON.stringify({
        event: 'database-connection-lost',
        code: 'code' in error ? error.code : undefined,
      }),
    );
    process.exit(1);
  });
}
await verifyPlatformDatabase(database);
await context.use(uiPreferencesDataPlugin(database));
await context.use(apiPlugin(authenticate, followTimeline, followCommands));
await context.use(capacityPlugin(control));
await context.use(
  capacityApiPlugin(
    async (request) => (await authenticate(request, 'platform'))?.principal,
    hostAssignments,
  ),
);
const publisher = process.env.ARC_STAGING_PUBLISHER_CONFIG_FILE;
if (publisher) await context.use(gitStagingPublisherPlugin(publisher, platform));
const builds = launcherBuilds(process.env.ARC_LAUNCHER_ARTIFACTS);
const { url } = await serveApi(
  async (request) => {
    const path = new URL(request.url).pathname;
    if (path === '/health' && request.method === 'GET')
      return new Response(null, { status: 204, headers: { 'X-ArcNexus-Service': 'api' } });
    if (path === '/launcher-builds' || path.startsWith('/launcher-builds/')) return builds(request);
    if (path.startsWith('/capacity-providers')) return context.capacityApi(request);
    if (path === protectedPublisherPath && context.gitStagingPublisherApi)
      return context.gitStagingPublisherApi(request);
    if (path === workCheckpointPath && context.gitWorkPublisherApi)
      return context.gitWorkPublisherApi(request);
    return context.api(request);
  },
  Number(process.env.PORT ?? 0),
  process.env.ARC_GATEWAY_BIND,
);
console.log(url);
