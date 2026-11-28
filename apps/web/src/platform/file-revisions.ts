import type { GuideHistory, GuideRevision } from './guide.js';
import { useResource } from './resource.js';

export const capturedVersion = '@capture';

/** Resolve file commits through an approved capture that contains them. */
export function useFileRevisions(
  base: string | undefined,
  pinned?: string,
  current?: string,
  definitionRevision?: string,
) {
  const historical = current !== pinned || !!definitionRevision;
  const captured = useResource<GuideHistory>(historyPath(base, pinned, definitionRevision));
  const project = useResource<GuideHistory>(historical ? historyPath(base, current) : undefined);
  const latest = historical ? project : captured;
  return {
    captured,
    latest,
    historical,
    initial: historical ? capturedVersion : '',
    address: (version: string) =>
      revisionAddress(
        version,
        { revision: pinned, history: captured.value, definitionRevision },
        { revision: current, history: latest.value },
      ),
  };
}

type SelectedSource = {
  revision?: string;
  history?: GuideHistory;
  definitionRevision?: string;
};

function revisionAddress(version: string, captured: SelectedSource, latest: SelectedSource) {
  if (!version || version === capturedVersion) {
    const { revision, history, definitionRevision } = version ? captured : latest;
    return { revision, fileRevision: history?.revisions[0]?.revision, definitionRevision };
  }
  const found = latest.history?.revisions.some((entry) => entry.revision === version);
  const { revision, definitionRevision } = found ? latest : captured;
  return { revision, fileRevision: version, definitionRevision };
}

function historyPath(base?: string, revision?: string, definitionRevision?: string) {
  if (!base || !revision) return;
  const query = new URLSearchParams({ revision });
  if (definitionRevision) query.set('definitionRevision', definitionRevision);
  return base + '/revisions?' + query;
}

/** Combine the visible commit histories when an older capture is pinned in the link. */
export function historicalRevisions(
  latest: readonly GuideRevision[],
  captured: readonly GuideRevision[],
) {
  return [
    ...new Map([...latest, ...captured].map((entry) => [entry.revision, entry])).values(),
  ].sort((left, right) => Date.parse(right.updated) - Date.parse(left.updated));
}
