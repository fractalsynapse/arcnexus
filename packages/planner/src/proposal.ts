import {
  revisionCitation,
  type Capture,
  type RevisionCitation,
} from '../../architecture/src/index.js';
import { citesVerifiedRun, type VerifiedGoalRun } from '../../execution/src/index.js';
import { readGoal } from './inventory.js';
import { recordID } from './guide-data.js';
import { guideCategory } from './guide-index.js';

const alignments = ['strong', 'partial', 'unmapped'] as const;
const evidenceLevels = ['demonstrated', 'partial', 'unverified'] as const;

export interface Rating {
  id: string;
  alignment: (typeof alignments)[number];
  evidence: (typeof evidenceLevels)[number];
  reason: string;
  sources: RevisionCitation[];
  observations: RevisionCitation[];
  run?: VerifiedGoalRun & { selection: RunSelection };
}

type RunSelection = { operation: string } | { criterion: string } | { delivery: true };

export interface GoalChange {
  id: string;
  category?: string;
  content: string | null;
}

export interface Proposal {
  summary: string;
  ratings: Rating[];
  comparison: string[];
  changes: GoalChange[];
  links: string[];
  sources: RevisionCitation[];
  objectiveFile?: ObjectiveFile;
}

export interface ObjectiveFile {
  name: string;
  category: string;
}

/** Check the complete model proposal against the inventory captured for this task. */
export function decodeProposal(
  reply: unknown,
  capture: Capture,
  ids: readonly string[],
  objective: boolean,
  run?: VerifiedGoalRun,
  focused = false,
): Proposal {
  const value = mapping(reply);
  const ratings = list(value.ratings, 'ratings').map((entry) => rating(entry, capture, run));
  const changes = goalChanges(value.changes, ids);
  checkRatings(ratings, ids, objective || focused, focused ? changes : []);
  const comparison = list(value.comparison, 'comparison').map((entry) => word(entry, 'comparison'));
  if (!comparison.length) throw new Error('Compare goal gaps, overlap and conflicts explicitly');
  const sources = citations(value.sources, capture, 'sources');
  if (objective && !sources.length)
    throw new Error('An objective needs at least one source citation for its proposed mapping');
  const objectiveFile = objective ? decodeObjectiveFile(value.objectiveFile) : undefined;
  return {
    summary: word(value.summary, 'summary'),
    ratings,
    comparison,
    changes,
    links: goalLinks(value.links, ids, changes),
    sources,
    ...(objectiveFile && { objectiveFile }),
  };
}

/** Resolve stable links against the captured and proposed inventories. */
function goalLinks(input: unknown, ids: readonly string[], changes: readonly GoalChange[]) {
  const available = new Set([...ids, ...changes.map(({ id }) => id)]);
  const links = list(input, 'links').map((entry) => word(entry, 'goal link'));
  if (new Set(links).size !== links.length || links.some((id) => !available.has(id)))
    throw new Error('Objective links must name distinct existing or proposed goals');
  return links;
}

function decodeObjectiveFile(input: unknown): ObjectiveFile | undefined {
  if (input === undefined) return;
  const { name, category } = mapping(input);
  if (typeof name !== 'string' || !recordID.test(name) || !guideCategory(category))
    throw new Error('An objective file needs a plain filename and a valid category');
  return { name, category };
}

/** Require exploration to cover the full inventory and forbid foreign or duplicate IDs. */
function checkRatings(
  ratings: readonly Rating[],
  ids: readonly string[],
  partial: boolean,
  changes: readonly GoalChange[],
) {
  const rated = ratings.map(({ id }) => id);
  if (changes.some(({ id }) => ids.includes(id) && !rated.includes(id)))
    throw new Error('Rate each affected existing goal before proposing a focused change');
  if (!partial && (rated.length !== ids.length || ids.some((id) => !rated.includes(id))))
    throw new Error('Exploration must rate each captured goal exactly once');
  if (new Set(rated).size !== rated.length || rated.some((id) => !ids.includes(id)))
    throw new Error('Ratings must use unique captured goal IDs');
}

/** Require traceable reasons for a rating and keep project alignment distinct from evidence. */
function rating(entry: unknown, capture: Capture, run?: VerifiedGoalRun): Rating {
  const value = mapping(entry);
  const alignment = alignments.find((option) => option === value.alignment);
  const evidence = evidenceLevels.find((option) => option === value.evidence);
  if (!alignment || !evidence) throw new Error('Invalid goal alignment or evidence rating');
  const sources = citations(value.sources, capture, 'sources');
  const observations = citations(value.observations, capture, 'observations');
  if (alignment !== 'unmapped' && !sources.length)
    throw new Error('A mapped goal needs a captured source citation');
  const citedRun = citesVerifiedRun(value.run, run, capture.source.revision) ? run : undefined;
  if (value.run && !citedRun) throw new Error('Unknown or stale verified run citation');
  if (evidence === 'demonstrated' && !citedRun)
    throw new Error('Demonstrated evidence requires an applicable verified run');
  if (evidence !== 'unverified' && !observations.length && !citedRun)
    throw new Error('An evidence rating needs a captured observation');
  return {
    id: word(value.id, 'rating ID'),
    alignment,
    evidence,
    reason: word(value.reason, 'rating reason'),
    sources,
    observations,
    run: citedRun && { ...citedRun, selection: selectedObservation(value.run) },
  };
}

/** Retain only the observation selected by Execution's validated citation precedence. */
function selectedObservation(input: unknown): RunSelection {
  const value = mapping(input);
  if ('operation' in value) return { operation: word(value.operation, 'operation') };
  if ('criterion' in value) return { criterion: word(value.criterion, 'criterion') };
  return { delivery: true };
}

/** Admit only complete, owner-free goal documents or removals of existing IDs. */
function goalChanges(input: unknown, ids: readonly string[]) {
  const seen = new Set<string>();
  return list(input, 'changes').map((entry): GoalChange => {
    const { id, content, category } = mapping(entry);
    if (typeof id !== 'string' || !recordID.test(id) || seen.has(id))
      throw new Error('Goal changes must use unique Markdown record IDs');
    seen.add(id);
    if (category !== undefined && !guideCategory(category))
      throw new Error(`Invalid goal category: ${id}`);
    if (content === null && ids.includes(id)) return { id, content };
    if (typeof content !== 'string')
      throw new Error(`Goal ${id} needs a complete Markdown document or valid removal`);
    const { body } = readGoal(id, content);
    if (!/(?:\*\*Success measures\.\*\*|^#{1,6} Success measures)\s+\S/im.test(body))
      throw new Error(`Goal ${id} needs an explicit Success measures section`);
    return { id, content, ...(category !== undefined && { category }) };
  });
}

/** Bind supplied citations to the captured revision before publishing a report. */
function citations(value: unknown, capture: Capture, name: string) {
  return list(value, name).map((entry) => revisionCitation(entry, capture.source));
}

/** Read a model object while rejecting arrays and scalars. */
function mapping(entry: unknown): Record<string, unknown> {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry))
    throw new Error('Planner response must contain structured objects');
  return entry as Record<string, unknown>;
}

/** Validate collection structure while retaining every supplied item. */
function list(value: unknown, name: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`Invalid Planner ${name} list`);
  return value;
}

/** Require meaningful prose without rewriting the model's supplied text. */
function word(value: unknown, name: string) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`Invalid Planner ${name}`);
  return value;
}
