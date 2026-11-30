import { isAbsolute } from 'node:path';
import { collectExecutionOutcomes } from './execution-outcomes.js';
import { evidenceReference } from './outcome-fields.js';
import type { JournalEvent } from './journal-types.js';

type Result = ReturnType<typeof collectExecutionOutcomes>[number];
type Files = {
  path: string;
  content?: string | null;
  artifact?: string;
  revision?: string;
  before?: string | null;
};

/** Resolve an opaque artifact or a listed project path from one recorded result. */
export function selectOutcomeFile(
  events: readonly JournalEvent[],
  sequence: string,
  selection: string,
  retained: readonly JournalEvent[],
): Files | undefined {
  const response = collectExecutionOutcomes(events).find((item) => item.sequence === sequence);
  if (!response) return;
  if (selection.startsWith('evidence:')) return selectedArtifact(response, selection, retained);
  const { result, facts } = response;
  const approvedPath = filePaths(result).includes(selection);
  if (!approvedPath) return;
  const snapshot = facts.find(({ nativeStarted }) => nativeStarted)?.nativeStarted?.revision;
  const proposed = proposedContent(response, selection);
  if (proposed) return { ...proposed, revision: snapshot };
  const edited = result.filesChanged?.includes(selection);
  const checkpoint = edited
    ? facts.findLast(({ checkpoint }) => checkpoint)?.checkpoint?.head
    : undefined;
  const citation = result.sourceChanges?.find(({ path }) => path === selection);
  return {
    path: selection,
    revision: citation?.revision ?? checkpoint ?? (edited ? undefined : snapshot),
  };
}

function filePaths(result: Result['result']) {
  return [
    ...(result.proposedFiles ?? []),
    ...(result.filesChanged ?? []),
    ...(result.assignments ?? []).flatMap(({ files }) => files),
    ...(result.drafts ?? []).flatMap(({ path, sources }) => [
      path,
      ...sources.map((source) => source.path),
    ]),
    ...(result.sources ?? []).flatMap((source) => ('path' in source ? [source.path] : [])),
    ...(result.sourceChanges ?? []).map(({ path }) => path),
    ...(result.ratings ?? []).flatMap(({ sources, observations }) =>
      [...sources, ...observations].map(({ path }) => path),
    ),
  ];
}

function proposedContent({ result, facts }: Result, path: string): Files | undefined {
  if (result.proposedFiles?.includes(path)) {
    const proposal = facts.find(({ architectureProposal }) => architectureProposal?.proposal)
      ?.architectureProposal?.proposal;
    const architecture = proposal?.files.find((file) => file.path === path);
    if (architecture) return architecture;
    const edits = facts.find(({ plannerEdits }) => plannerEdits)?.plannerEdits?.edits;
    const planned = edits?.find((edit) => edit.path === path);
    if (planned) return planned;
  }
  if (!result.drafts?.some((draft) => draft.path === path)) return;
  const batch = facts.find(({ objectiveRecommendation }) => objectiveRecommendation)
    ?.objectiveRecommendation?.batch;
  if (!Array.isArray(batch?.drafts)) return;
  const draft: { content?: unknown } | undefined = batch.drafts.find((item) => item?.path === path);
  if (typeof draft?.content === 'string') return { path, content: draft.content };
}

function selectedArtifact(
  { result, facts }: Result,
  key: string,
  retained: readonly JournalEvent[],
): Files | undefined {
  const listed = [
    ...(result.evidence ?? []),
    ...(Array.isArray(result.findings) ? result.findings.flatMap(({ evidence }) => evidence) : []),
  ].find((entry) => entry.key === key);
  if (!listed) return;
  const verdict = facts.find((fact) => fact.verdict)?.verdict;
  const sources =
    verdict?.kind === 'accepted'
      ? verdict.evidence
      : verdict?.kind === 'rejected'
        ? verdict.findings.flatMap(({ evidence }) => evidence)
        : [];
  const artifact = sources.find((source) => evidenceReference(source).key === key);
  if (artifact && (!isAbsolute(artifact) || hasArtifactReceipt(retained, artifact)))
    return { path: listed.path, artifact };
}

function hasArtifactReceipt(events: readonly JournalEvent[], artifact: string) {
  return events.some(
    ({ observation }) => (observation as { artifact?: string } | null)?.artifact === artifact,
  );
}
