import { parseDocument } from 'yaml';
import { team } from '../../team/src/index.js';
import { resolveActivity, stewardSelection } from './activity.js';
import { openProject, type ProjectSource } from './source.js';
import { definitionPath, type Capture } from './catalog.js';
import { prepareArchitectureProposal } from './decode-proposal.js';
import {
  architectureIdentity,
  ArchitectureResponseError,
  assertArchitectureOwner,
} from './proposal.js';
import type { ArchitectureFileDraft } from './file-draft.js';

export function standardMarkdownPath(document: unknown) {
  return typeof document === 'string' && /\.md$/i.test(document) ? document : undefined;
}

/** Resolve a Markdown document from the captured standard and prove any requested historical definition. */
export function standardDocumentSource(capture: Capture, id: string, definitionRevision?: string) {
  if (!Object.hasOwn(capture.standards, id)) throw new Error('Standard unavailable');
  const definition = definitionPath('standards', id);
  const captured = capture.source;
  const { source, content } = definitionRevision
    ? historicalStandardSource(captured, definition, definitionRevision)
    : { source: captured, content: captured.read(definition) };
  const path = standardMarkdownPath(parseStandard(content));
  if (!path || !(source.files ?? source.paths).includes(path))
    throw new Error('Linked standard Markdown unavailable at the captured revision');
  return { source, path };
}

/** Recover the original definition bytes through the authorized history, including renames. */
function historicalStandardSource(source: ProjectSource, definition: string, revision: string) {
  const history = source.fileHistory?.(definition);
  if (!history?.revisions.some((entry) => entry.revision === revision))
    throw new Error('Standard definition revision unavailable');
  return { source: openProject(source.root, revision), content: history.read(revision) };
}

function parseStandard(content: string) {
  const definition = parseDocument(content);
  return definition.errors.length ? undefined : definition.get('document');
}

/** Select only a unique owner with a captured documentation activity and matching registry ownership. */
export function standardDocumentOwner(capture: Capture, path: string) {
  const ownership = team.ownerFor(Object.values(capture.components), path);
  if (ownership.kind !== 'owned') return;
  const { id } = ownership.owner;
  try {
    assertArchitectureOwner(capture, id, path);
    const selection = resolveActivity(capture, stewardSelection(id));
    if (selection.component.id === id && selection.actor === 'steward') return id;
  } catch {
    return undefined;
  }
}

/** Bind exact authored content as an assignment input with no Architect-owned file changes. */
export function prepareStandardDraft(
  capture: Capture,
  { id, revision, content }: ArchitectureFileDraft,
) {
  const { source, path } = standardDocumentSource(capture, id);
  const owner = standardDocumentOwner(capture, path);
  if (!owner)
    throw new ArchitectureResponseError('Linked standard Markdown has no eligible owning steward');
  const before = source.read(path);
  if (before === content)
    throw new ArchitectureResponseError('The linked Markdown draft is unchanged');
  const purpose = 'Review the linked Markdown edit for ' + id;
  const proposal = prepareArchitectureProposal(capture, {
    baseline: revision,
    purpose,
    consequences: [],
    implementation: [],
    changes: [],
    assignments: [
      { id, owner, purpose, protectedPaths: [path], implementationPaths: [], dependsOn: [] },
    ],
  });
  const body = { ...proposal, requestedDraft: { path, before, content } };
  return { ...body, id: architectureIdentity(body) };
}
