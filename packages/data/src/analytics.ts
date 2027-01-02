import { parse } from 'libpg-query';
import { parserEndpoint, type ParserAdapter } from '../../foundation/src/index.js';

export interface Relation {
  name: string;
  meaning: string;
  fields: readonly { name: string; type: string; meaning: string }[];
  relationships: readonly string[];
}

const functions = new Set([
  'count',
  'sum',
  'avg',
  'min',
  'max',
  'round',
  'lower',
  'upper',
  'length',
  'convert_from',
  ...'array_agg string_agg bool_and bool_or stddev variance percentile_cont percentile_disc'.split(
    ' ',
  ),
  ...'row_number rank dense_rank percent_rank cume_dist lag lead first_value last_value nth_value ntile'.split(
    ' ',
  ),
  ...'abs floor ceil ceiling trunc power sqrt mod concat concat_ws split_part substring replace btrim left right'.split(
    ' ',
  ),
  ...'date_trunc date_part age make_date to_char timezone'.split(' '),
  ...'cardinality array_length array_position array_to_string array_append array_remove'.split(' '),
  ...['json', 'jsonb'].flatMap((type) =>
    [
      'agg',
      'object_agg',
      'build_object',
      'build_array',
      'array_length',
      'extract_path',
      'extract_path_text',
      'typeof',
    ].map((op) => type + '_' + op),
  ),
  'to_json',
  'to_jsonb',
]);
const exclusions = {
  recursive: 'WITH RECURSIVE',
  intoClause: 'INTO',
  lockingClause: 'locking',
  into: 'writes',
};
const casts = new Set(
  'bool int2 int4 int8 numeric float4 float8 text varchar bpchar date interval time timetz timestamp timestamptz json jsonb uuid'.split(
    ' ',
  ),
);
const constructs = {
  SelectStmt:
    'SELECT, DISTINCT, GROUP BY, HAVING, ORDER BY, LIMIT, OFFSET, UNION, INTERSECT, EXCEPT',
  CommonTableExpr: 'WITH (read-only)',
  JoinExpr: 'JOIN',
  RangeSubselect: 'derived tables',
  SubLink: 'subqueries, EXISTS, IN',
  WindowDef: 'OVER, WINDOW',
  FuncCall: 'functions and aggregates with FILTER',
  CaseExpr: 'CASE',
  CoalesceExpr: 'COALESCE',
  MinMaxExpr: 'GREATEST, LEAST',
  A_ArrayExpr: 'ARRAY',
  A_Indirection: 'subscripting',
  TypeCast: 'CAST, ::',
  A_Expr: 'unqualified operators, BETWEEN, LIKE, NULLIF',
  NullTest: 'IS NULL',
  BooleanTest: 'IS TRUE/FALSE/UNKNOWN',
};
const expressions = new Set([
  ...Object.keys(constructs),
  'A_Indices',
  'RowExpr',
  'GroupingSet',
  'GroupingFunc',
  'ResTarget',
  'ColumnRef',
  'String',
  'A_Star',
  'A_Const',
  'Integer',
  'Float',
  'Boolean',
  'RangeVar',
  'BoolExpr',
  'SortBy',
  'List',
  'CaseWhen',
  'Alias',
]);

function withRelations(
  clause: {
    recursive?: boolean;
    ctes: { CommonTableExpr: { ctename: string; ctequery: object } }[];
  },
  relations: ReadonlySet<string>,
) {
  if (clause.recursive) throw new Error('Unsupported SQL clause: WITH RECURSIVE');
  const scope = new Set(relations);
  for (const { CommonTableExpr: cte } of clause.ctes) {
    if (!('SelectStmt' in cte.ctequery)) throw new Error('Expected a read-only CTE');
    authorize(cte, scope);
    scope.add(cte.ctename);
  }
  return scope;
}

function validateCast(names: { String: { sval: string } }[]) {
  const path = names.map((n) => n.String.sval);
  if (path.length === 2 && path[0] === 'pg_catalog') path.shift();
  if (path.length !== 1 || !casts.has(path[0]!))
    throw new Error('SQL cast unavailable: ' + path.join('.'));
}

/** Refuse unknown statement and expression nodes, including nested side effects. */
function authorize(value: unknown, relations: ReadonlySet<string>) {
  if (!value || typeof value !== 'object') return;
  const entries = Object.entries(value);
  const clause = entries.find(([key]) => key === 'withClause');
  const scope = clause ? withRelations(clause[1], relations) : relations;
  for (const [key, child] of entries) {
    if (key === 'withClause') continue;
    if (key === 'TypeCast') validateCast(child.typeName.names);
    if (key === 'SortBy' && child.useOp?.length > 1)
      throw new Error('Qualified operator unavailable');
    if ((/^[A-Z]/.test(key) && !expressions.has(key)) || Object.hasOwn(exclusions, key))
      throw new Error('Unsupported SQL clause: ' + key);
    if (key === 'RangeVar' && (child.schemaname || child.catalogname || !scope.has(child.relname)))
      throw new Error('Relation unavailable: ' + child.relname);
    if (key === 'FuncCall') {
      const name = child.funcname.length === 1 ? child.funcname[0].String?.sval : undefined;
      if (!functions.has(name))
        throw new Error(
          `SQL function unavailable: ${name ?? 'qualified function'}. Use action="index" to list supported functions.`,
        );
    }
    if (key === 'A_Expr' && child.name?.length > 1)
      throw new Error('Qualified operator unavailable');
    authorize(child, scope);
  }
}

/** Admit read-only analytics before dispatch to the independently restricted project connection. */
export function analyticsEndpoint(relations: readonly Relation[], read: ParserAdapter) {
  const names = new Set(relations.map((relation) => relation.name));
  const parsers = new Map<string, ParserAdapter>();
  if (names.size)
    parsers.set('sql', async (source) => {
      const { stmts = [] } = await parse(source);
      const statement = stmts[0]?.stmt;
      if (stmts.length !== 1 || !statement || !('SelectStmt' in statement))
        throw new Error('Expected a read-only query');
      authorize(statement, names);
      return read(source);
    });
  return parserEndpoint(names.size ? discovery(relations) : { relations }, parsers);
}

/** Preserve custom meanings and avoid repeating field labels and inferred descriptions. */
function discovery(relations: readonly Relation[]) {
  const sql = {
    statement: 'SELECT',
    columns:
      'JSON objects preserve all columns. Duplicate names use _2, _3, ... skipping existing labels. Use AS for stable keys.',
    constructs: Object.values(constructs),
    casts: [...casts],
    functions: [...functions],
    ...(relations.some((r) => r.fields.some((f) => f.type === 'bytea')) && {
      bytes:
        "For known UTF-8 bytes use convert_from(column, 'UTF8') in SQL. Filter out binary rows before decoding.",
    }),
    exclusions: Object.values(exclusions),
  };

  const compact = relations.map(({ fields, ...relation }) => ({
    ...relation,
    fields: fields.map(({ name, type, meaning }) =>
      meaning === name.replaceAll('_', ' ') ? [name, type] : [name, type, meaning],
    ),
  }));
  return {
    relations: compact,
    fieldFormat: ['name', 'type', 'meaning (defaults to name with spaces)'],
    sql,
  };
}
