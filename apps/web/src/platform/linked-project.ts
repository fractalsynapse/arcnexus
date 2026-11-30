import { useEffect } from 'react';
import { useBrowserPlatform } from './browser-platform.js';
import { usePlatformSession, type Project } from './session.js';

/** Reopen a linked view in its verified catalog project. */
export function useLinkedProject(path: string, id?: string) {
  const { gateway, session } = useBrowserPlatform();
  const { project, revisionPending } = usePlatformSession();
  useEffect(() => {
    const initial = session.getSnapshot().project?.id;
    if (!id || initial === id) return;
    const controller = new AbortController();
    void gateway
      .read<Project>('/projects/' + encodeURIComponent(id), { signal: controller.signal })
      .then(
        (record) => {
          if (
            !controller.signal.aborted &&
            initial === session.getSnapshot().project?.id &&
            record.id === id
          )
            session.select(record);
        },
        () => {},
      );
    return () => controller.abort();
  }, [gateway, session, path, id]);
  return { project, revisionPending };
}
