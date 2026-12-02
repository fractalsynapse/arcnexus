import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import type { Context } from 'cordis';
import { z } from 'zod';
import type { CollaborationJournal } from './journal-records.js';
import { recordTemplatePaths } from './record-template-paths.js';

const fields = {
  issue: ['summary', 'instruction', 'scope', 'criteria', 'verification'],
  comment: ['subject', 'summary', 'changes', 'verification', 'next'],
  commit: ['subject', 'summary', 'changes', 'scope', 'work'],
  review: ['summary', 'changes', 'criteria', 'verification', 'work', 'risks'],
} as const;

type Kind = keyof typeof fields;
type TemplateSet = Record<Kind, string>;
type RecordFields<K extends Kind> = Record<
  (typeof fields)[K][number] | (K extends 'issue' | 'review' ? 'subject' : never),
  string
>;
const kinds = Object.keys(fields) as Kind[];
const slot = /<!-- arcnexus-slot:([\w-]+) -->([ \t]*)/g;
const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });

export const commitWording = z.object({ subject: z.string(), body: z.string() });
export type CommitWording = z.infer<typeof commitWording>;

export interface RenderedRecord<K extends Kind = Kind> {
  key: string;
  kind: K;
  event: string;
  template: string;
  fields: Readonly<Record<string, string>>;
  text: string;
}

interface RecordEvent {
  recordTemplates?: { revision: string; digest: string; bytes: TemplateSet };
  collaborationRecord?: RenderedRecord;
  collaborationWritten?: string;
}

type TemplateSource = { revision: string; files?: readonly string[]; read(path: string): string };

/** Render and pin the data a provider needs independently of its transport. */
export class CollaborationRecords {
  private events: RecordEvent[];
  private templates?: NonNullable<RecordEvent['recordTemplates']>;

  /** Scope records to the admitted task's own replayable journal. */
  constructor(
    private readonly journal: CollaborationJournal,
    private readonly source: TemplateSource,
  ) {
    this.events = journal.events() as RecordEvent[];
  }

  /** Validate the complete captured set before the workflow sends a record. */
  admit() {
    if (this.templates) return this.templates;
    const retained = this.events.find(({ recordTemplates }) => recordTemplates)?.recordTemplates;
    const bytes = retained?.bytes ?? readTemplates(this.source);
    validateTemplates(bytes);
    const entry = { bytes, revision: this.source.revision, digest: identity(bytes) };
    if (retained && retained.digest !== entry.digest)
      throw new Error('Collaboration template hold: retained template digest differs');
    this.templates = retained ?? entry;
    if (!retained) this.remember({ recordTemplates: entry });
    return this.templates;
  }

  /** Retain the exact provider-neutral text before its first external write. */
  render<K extends Kind>(kind: K, event: string, data: RecordFields<K>): RenderedRecord<K> {
    const { bytes, digest } = this.admit();
    const key = identity([kind, event]);
    const previous = this.events.find(({ collaborationRecord }) => collaborationRecord?.key === key)
      ?.collaborationRecord as RenderedRecord<K> | undefined;
    if (previous) return previous;
    const content = checkedFields(kind, data);
    const template = bytes[kind].replace(/^---\n[\s\S]*?\n---\n+/, '');
    const text = template
      .replace(/<!--(?! arcnexus-slot:)[\s\S]*?-->/g, '')
      .replace(slot, (_placeholder, field: string, spacing: string) =>
        content[field] ? content[field] + spacing : '',
      )
      .trim()
      .replace(/\n{3,}/g, '\n\n');
    const record = { key, kind, event, template: digest, fields: content, text };
    this.remember({ collaborationRecord: record });
    return record;
  }

  /** Read authored records without trusting external free text as recovery state. */
  retained<K extends Kind>(kind: K): readonly RenderedRecord<K>[] {
    return this.events.flatMap(({ collaborationRecord }) =>
      collaborationRecord?.kind === kind ? [collaborationRecord as RenderedRecord<K>] : [],
    );
  }

  /** Select unsent comments so a continuation can reconcile them independently. */
  pendingComments() {
    const written = new Set(this.events.map(({ collaborationWritten }) => collaborationWritten));
    return this.events.flatMap(({ collaborationRecord: record }) =>
      record?.kind === 'comment' &&
      /^(checkpoint|route):/.test(record.event) &&
      !written.has(record.key)
        ? [record]
        : [],
    );
  }

  /** Check whether the same provider effect was already observed. */
  isWritten(record: RenderedRecord) {
    return this.events.some(({ collaborationWritten }) => collaborationWritten === record.key);
  }

  /** Record actual delivery after the provider has acknowledged the stable record. */
  written(record: RenderedRecord) {
    if (!this.isWritten(record)) this.remember({ collaborationWritten: record.key });
  }

  /** Retain each observation before updating the in-memory view. */
  private remember(event: RecordEvent) {
    this.journal.record({ ...event });
    this.events.push(event);
  }
}

function readTemplates(source: TemplateSource) {
  const project = source.files?.some(
    (path) => path === recordTemplatePaths.comment || path === recordTemplatePaths.commit,
  );
  return Object.fromEntries(
    kinds.map((kind) => {
      const path = recordTemplatePaths[kind];
      const compiled = new URL('../templates/' + path, import.meta.url);
      const bundled = existsSync(compiled)
        ? compiled
        : new URL('../../../' + path, import.meta.url);
      if (project && !source.files?.includes(path))
        throw new Error('Collaboration template hold: missing ' + path);
      return [kind, project ? source.read(path) : readFileSync(bundled, 'utf8')];
    }),
  ) as TemplateSet;
}

function validateTemplates(bytes: TemplateSet) {
  for (const kind of kinds) {
    const slots = [...bytes[kind].matchAll(slot)].map((match) => match[1]!);
    const expected: readonly string[] = fields[kind];
    if (slots.length !== expected.length || expected.some((key) => !slots.includes(key)))
      throw new Error('Collaboration template hold: invalid ' + kind + ' fields');
  }
}

function checkedFields<K extends Kind>(kind: K, data: RecordFields<K>) {
  const content = data as Record<string, string>;
  const required =
    kind === 'issue' || kind === 'review' ? ['subject', ...fields[kind]] : fields[kind];
  for (const field of required)
    if (
      typeof content[field] !== 'string' ||
      (!content[field]!.trim() && (kind !== 'comment' || field === 'subject'))
    )
      throw new Error('Collaboration template hold: missing ' + kind + ' field ' + field);
  return content;
}

function identity(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/** Connect authored bodies to the same retained identity across provider retries. */
export function collaborationRecordText(record: RenderedRecord) {
  return record.text + '\n\n<!-- arcnexus-record:' + record.key + ' -->';
}

/** Keep agent wording readable without exposing private runtime paths or raw internal identifiers. */
export function collaborationText(text: string, evidence?: (path: string) => string | undefined) {
  return text
    .replace(/\bBearer\s+\S+|\b(?:gh[pousr]_|github_pat_|sk-proj-)\w+/gi, '[redacted]')
    .replace(
      /(?:\/var\/lib\/arcnexus\/state|\/home\/|\/tmp\/|\/run\/secrets)[^\s`),;]+/g,
      (path) => evidence?.(path) ?? privateReference(path, evidence),
    )
    .replace(/\b[0-9a-f]{40,64}\b/gi, (hash) => hash.slice(0, 8))
    .replace(/<!--([\s\S]*?)-->/g, '$1')
    .replace(/</g, '&lt;')
    .replace(/@(?=[\w-])/g, '&#64;')
    .replace(/\0/g, '')
    .trim();
}

/** Select a standalone title without Markdown list or heading markers. */
export function collaborationSubject(text: string) {
  const line = collaborationText(text)
    .split('\n')
    .map((line) => line.trim().replace(/^(?:#+|[-+*]|\d+[.)])\s+/, ''))
    .find(Boolean);
  if (!line) return;
  return sentences.segment(line)[Symbol.iterator]().next().value?.segment.trim();
}

const proofHeading =
  /^(?:verification|validation|testing|test results?|checks?|check results?|ci(?: status)?|independent review|staging verification)\b/i;
const checkTopic =
  /\b(?:checks?|tests?|testing|builds?|lint|types?|typecheck|formatting|ci|verification|validation|review|assessment|integration|staging|delivery gates?)\b/i;
const checkOutcome =
  /\b(?:pass(?:ed|es)?|fail(?:ed|ures?)?|skip(?:ped|s)?|exited|succeeded|successful(?:ly)?|green|pending|unavailable|not run|accept(?:ed|s)|rejected|approved|remain(?:s)? (?:delivery )?gates?)\b/i;
const changeDescription =
  /^(?:[-*]\s+)?(?:add|allow|clarify|display|document|exclude|expose|keep|make|preserve|record|render|retain|show|surface|update)\b/i;
const checkCount =
  /^(?:[-*]\s+)?(?:all\s+)?[\d,]+\s+(?:pass(?:ed|es)?|fail(?:ed|ures?)?|skip(?:ped|s)?)\b/i;

/** Keep rationale in the review summary and leave check claims to the Host's evidence. */
export function reviewRationale(text: string) {
  return text
    .split(/(?=^#+\s+)/m)
    .flatMap(rationaleSection)
    .filter(Boolean)
    .join('\n\n');
}

function rationaleSection(section: string) {
  const heading = /^(?:#+\s+)([^\n]+)\n?/.exec(section);
  if (heading && proofHeading.test(heading[1]!)) return [];
  return section
    .slice(heading?.[0].length ?? 0)
    .split(/\n\s*\n/)
    .map((paragraph) =>
      Array.from(sentences.segment(paragraph), ({ segment }) => segment.trim())
        .filter((sentence) => !isCheckReport(sentence))
        .join(' '),
    );
}

function isCheckReport(sentence: string) {
  return (
    checkCount.test(sentence) ||
    (!changeDescription.test(sentence) && checkTopic.test(sentence) && checkOutcome.test(sentence))
  );
}

/** Keep observed check results and intentional negative checks distinct in public records. */
export function collaborationCheckResult(
  status: number | string | null | undefined,
  expected?: string,
) {
  if (typeof status !== 'number') return (status && collaborationText(status)) || 'Unavailable';
  if (expected === 'fail')
    return status === 0 ? 'Unexpected pass' : `Failed as expected (exit ${status})`;
  return status === 0 ? 'Passed' : `Failed (exit ${status})`;
}

function privateReference(path: string, evidence?: (path: string) => string | undefined) {
  const punctuation = /[.!?:]+$/.exec(path)?.[0] ?? '';
  const location = punctuation ? path.slice(0, -punctuation.length) : path;
  return (evidence?.(location) ?? 'the retained run evidence') + punctuation;
}

/** Render canonical commit links only for exact refs obtained by the Host. */
export function collaborationCommit(remote: string, commit: string) {
  const github = githubRecordRoot(remote);
  if (github && /^[0-9a-f]{40}$/.test(commit))
    return `[${commit.slice(0, 8)}](${github}/commit/${commit})`;
  return commit.slice(0, 8);
}

/** Link a repository-relative planning source to the exact captured Git revision. */
export function collaborationSource(remote: string, revision: string, path: string) {
  const github = githubRecordRoot(remote);
  const name = collaborationText(path).replace(/[[\]]/g, '\\$&');
  if (!github || !/^[a-f0-9]{40}$/.test(revision)) return name;
  const location = path.split('/').map(encodeURIComponent).join('/');
  return `[${name}](${github}/blob/${revision}/${location})`;
}

/** Link to the exact reviewed delta without exposing the Host's private artifact path. */
export function collaborationComparison(remote: string, base: string, head: string) {
  const github = githubRecordRoot(remote);
  if (github && [base, head].every((ref) => /^[0-9a-f]{40}$/.test(ref)))
    return `[Compare the reviewed changes](${github}/compare/${base}...${head})`;
  return `Compare ${base.slice(0, 8)} with ${head.slice(0, 8)} in Git.`;
}

function githubRecordRoot(remote: string) {
  return /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\.git$/.test(remote)
    ? remote.slice(0, -4)
    : undefined;
}

export const collaborationRecordsPlugin = {
  apply(context: Context) {
    context.provide(
      'collaborationRecords',
      (journal, source) => new CollaborationRecords(journal, source),
    );
  },
};

declare module 'cordis' {
  interface Context {
    collaborationRecords: (
      journal: CollaborationJournal,
      source: TemplateSource,
    ) => CollaborationRecords;
  }
}
