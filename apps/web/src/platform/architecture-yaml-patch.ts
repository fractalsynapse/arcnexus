import {
  isCollection,
  isNode,
  isScalar,
  isSeq,
  parseDocument,
  stringify,
  type Document,
  type Range,
  type YAMLSeq,
} from 'yaml';

export type YamlPath = string | readonly (string | number)[];
export type YamlListEdit =
  | { add: unknown }
  | { remove: number }
  | { from: number; to: number }
  | { replace: readonly string[] };
export interface YamlFields {
  document: Document.Parsed;
  update?(path: YamlPath, value: unknown): void;
  editList?(path: YamlPath, edit: YamlListEdit): void;
}

export function yamlValue(document: Document.Parsed, key: YamlPath) {
  const path = yamlPath(key);
  const value = document.getIn(path);
  return isCollection(value) ? (value.toJSON() as unknown) : value;
}

/** Retain neighboring bytes when a form changes an ordinary YAML scalar. */
export function patchYamlField(
  document: Document.Parsed,
  source: string,
  key: YamlPath,
  value: unknown,
) {
  const path = yamlPath(key);
  const field = document.getIn(path, true);
  if (isScalar(field) && field.range && (typeof value === 'string' || typeof value === 'boolean')) {
    const [start, end] = field.range;
    const original = source.slice(start, end);
    const encoded = stringify(value).trimEnd();
    if (!original.includes('\n') && !encoded.includes('\n'))
      return source.slice(0, start) + encoded + source.slice(end);
  }
  document.setIn(path, value);
  return document.toString();
}

export function yamlPath(key: YamlPath) {
  return typeof key === 'string' ? [key] : key;
}

/** Move or remove the actual YAML nodes so surviving entries keep their comments. */
export function patchYamlList(
  document: Document.Parsed,
  source: string,
  key: YamlPath,
  edit: YamlListEdit,
) {
  const path = yamlPath(key);
  const sequence = document.getIn(path, true);
  if (!isSeq(sequence)) {
    if (!('add' in edit) || sequence !== undefined) return source;
    document.setIn(path, [edit.add]);
    return document.toString();
  }
  const range = preserveLeadingComment(source, sequence, 'from' in edit);
  if ('add' in edit) sequence.add(edit.add);
  else if ('remove' in edit) sequence.items.splice(edit.remove, 1);
  else if ('replace' in edit)
    sequence.items = edit.replace.map((value) => document.createNode(value));
  else sequence.items.splice(edit.to, 0, ...sequence.items.splice(edit.from, 1));
  return replaceSequence(source, range, document.toString(), path);
}

function replaceSequence(
  source: string,
  range: Range | null | undefined,
  draft: string,
  path: readonly (string | number)[],
) {
  const written = parseDocument(draft).getIn(path, true);
  if (!range || !isSeq(written) || !written.range) return draft;
  const [start, end] = range;
  const [draftOffset, draftEnd] = written.range;
  const draftStart = commentStart(draft, draftOffset);
  const column = (text: string, offset: number) => offset - text.lastIndexOf('\n', offset - 1) - 1;
  const shift = column(source, start) - column(draft, draftStart);
  let section = draft
    .slice(draftStart, draftEnd)
    .replace(
      /\n( +)(?=\S)/g,
      (_, indent: string) => '\n' + ' '.repeat(Math.max(0, indent.length + shift)),
    );
  const original = source.slice(start, end);
  if (original.includes('\r\n')) section = section.replace(/\r?\n/g, '\r\n');
  const lineEnd = original.match(/\r?\n$/)?.[0];
  if (lineEnd && !section.endsWith('\n')) section += lineEnd;
  return source.slice(0, start) + section + source.slice(end);
}

/** Keep collection comments in source and carry a first item's comment when it moves. */
function preserveLeadingComment(source: string, sequence: YAMLSeq, moving: boolean) {
  const range = sequence.range;
  const comment = sequence.commentBefore?.replace(/\r(?=\n|$)/g, '');
  if (!range || !comment || sequence.flow) return range;
  sequence.commentBefore = undefined;
  const first = sequence.items[0];
  const start = commentStart(source, range[0]);
  const preceding = source
    .slice(start, range[0])
    .split(/\r?\n/)
    .map((line) => line.trimStart())
    .filter((line) => line.startsWith('#'))
    .map((line) => line.slice(1))
    .join('\n');
  const attached = preceding && (preceding === comment || comment.endsWith('\n' + preceding));
  if (!moving || !isNode(first) || !attached) return range;
  first.commentBefore = [preceding, first.commentBefore].filter(Boolean).join('\n');
  return [start, range[1], range[2]] satisfies Range;
}

/** Include leading comments emitted before a sequence's first node range. */
function commentStart(text: string, offset: number) {
  const lineStart = text.lastIndexOf('\n', offset - 1) + 1;
  const indent = text.slice(lineStart, offset);
  if (!/^ *$/.test(indent)) return offset;
  let start = lineStart;
  while (start > 1) {
    const preceding = text.lastIndexOf('\n', start - 2) + 1;
    if (!text.startsWith(indent + '#', preceding)) break;
    start = preceding;
  }
  return start + indent.length;
}
