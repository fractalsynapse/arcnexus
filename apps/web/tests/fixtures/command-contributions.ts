import type { CommandBinding } from '../../../../packages/ui/src/index.js';
import { mountWeb } from '../../src/composition.js';
import { planPlugin } from '../../src/platform/plan-plugin.js';
import { liveFeed } from './live-feed.js';
const project = {
  id: 'fixture',
  remote: 'https://github.com/example/fixture.git',
  revision: 'fixture',
};

/** Exercise the mounted command binding before, during, and after the Plan contribution. */
export async function commandContributions() {
  const feed = liveFeed('event: command\ndata: {"canSubmit":true,"receipt":null}\n\n');
  const scope = await mountWeb(document.createElement('div'), {
    commands: 'hosted',
    platform: {
      project,
      transport: async (path) =>
        path.endsWith('/commands/current')
          ? feed.response()
          : Response.json(path === '/ui-preferences' ? { entries: [] } : project),
    },
  });
  const binding = scope.webCommands;
  await waitForCommandState(binding);
  const before = availableCommands(binding);
  const contribution = await scope.use(planPlugin);
  const registered = availableCommands(binding);
  await contribution.dispose();
  const disposed = availableCommands(binding);
  scope.webPlatform.session.select(undefined);
  feed.close();
  return { before, registered, disposed };
}

function waitForCommandState(binding: CommandBinding) {
  if (binding.getSnapshot().status === 'Idle') return;
  return new Promise<void>((resolve) => {
    const remove = binding.subscribe(() => {
      if (binding.getSnapshot().status !== 'Idle') return;
      remove();
      resolve();
    });
  });
}

function availableCommands(binding: CommandBinding) {
  return [...binding.getSnapshot().supported, ...(binding.options?.map(({ id }) => id) ?? [])];
}
