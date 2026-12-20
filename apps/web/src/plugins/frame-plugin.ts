import type { Context } from 'cordis';
import { createElement as h, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { GitReferenceScope, WebFrame } from '../../../../packages/ui/src/index.js';
import { platformScope } from '../platform/browser-platform.js';
import { usePlatformSession } from '../platform/session.js';

export function framePlugin(element: HTMLElement) {
  return {
    inject: ['ui', 'webCommands', 'uiPreferences', 'webPlatform'],
    /** Render the registered application and release the React tree on disposal. */
    apply(context: Context) {
      context.effect(() => {
        const root = createRoot(element);
        root.render(
          h(
            platformScope.Provider,
            { value: context.webPlatform },
            h(ProjectFrame, {
              registry: context.ui,
              commands: context.webCommands,
              preferences: context.uiPreferences,
            }),
          ),
        );
        return () => root.unmount();
      });
    },
  };
}

/** Link message revisions using the active project's repository. */
function ProjectFrame(props: ComponentProps<typeof WebFrame>) {
  const { project } = usePlatformSession();
  return h(GitReferenceScope.Provider, { value: project?.remote }, h(WebFrame, props));
}
