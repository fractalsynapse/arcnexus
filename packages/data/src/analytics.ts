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
]);
const exclusions = {
  withClause: 'WITH',
  intoClause: 'INTO',
  lockingClause: 'locking',
  TypeCast: 'casts',
};
const expressions = new Set([
  'SelectStmt',
  'ResTarget',
  'ColumnRef',
  'String',
  'A_Star',
  'A_Const',
  'Integer',
  'Float',
  'Boolean',
  'RangeVar',
  'JoinExpr',
  'FuncCall',
  'A_Expr',
  'BoolExpr',
  'NullTest',
  'BooleanTest',
  'SortBy',
  'List',
  'SubLink',
  'RangeSubselect',
  'CaseExpr',
  'CaseWhen',
  'CoalesceExpr',
  'Alias',
  'WindowDef',
]);

/** Refuse unknown statement and expression nodes, including nested side effects. */
function authorize(value: unknown, relations: ReadonlySet<string>) {
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    if ((/^[A-Z]/.test(key) && !expressions.has(key)) || Object.hasOwn(exclusions, key))
      throw new Error('Unsupported SQL clause: ' + key);
    if (
      key === 'RangeVar' &&
      (child.schemaname || child.catalogname || !relations.has(child.relname))
    )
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
    authorize(child, relations);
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
  const sql = {
    statement: 'SELECT',
    functions: [...functions],
    exclusions: Object.values(exclusions),
  };
  return parserEndpoint(names.size ? { relations, sql } : { relations }, parsers);
}
