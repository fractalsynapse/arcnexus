import { relative, resolve } from 'node:path';
import ts from 'typescript';
import { team } from '../../team/src/index.js';

type Members = readonly { id: string; owns: string[] }[];

/** Use the project's actual compiler options without emitting or running candidate code. */
export function projectInputs(root: string) {
  const config = resolve(root, 'tsconfig.json');
  const raw = ts.readConfigFile(config, ts.sys.readFile);
  if (raw.error) throw Error(ts.flattenDiagnosticMessageText(raw.error.messageText, '\n'));
  const parsed = ts.parseJsonConfigFileContent(raw.config, ts.sys, root, undefined, config);
  if (parsed.errors.length)
    throw Error(
      parsed.errors.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')).join('\n'),
    );
  return parsed;
}

/** Select direct static consumers by resolved module identity, including aliases and re-exports. */
function consumes(program: ts.Program, source: ts.SourceFile, owned: Set<string>) {
  const checker = program.getTypeChecker();
  return source.statements.some((statement) => {
    if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) return false;
    const specifier = statement.moduleSpecifier;
    if (!specifier) return false;
    return checker
      .getSymbolAtLocation(specifier)
      ?.declarations?.some((d) => owned.has(d.getSourceFile().fileName));
  });
}

function sourceOwners(program: ts.Program, root: string, members: Members) {
  const files = program
    .getSourceFiles()
    .filter(
      (f) => !program.isSourceFileFromExternalLibrary(f) && !program.isSourceFileDefaultLibrary(f),
    );
  const owners = new Map(
    files.map((f) => {
      const result = team.ownerFor(members, relative(root, f.fileName));
      return [f.fileName, result.kind === 'owned' ? result.owner.id : undefined];
    }),
  );
  return { files, owners };
}

/** Report the accountable file for each diagnostic. Never count a partial check as a build. */
export function impact(root: string, members: Members, owner: string) {
  if (!members.some((m) => m.id === owner)) throw Error('Unknown quality owner: ' + owner);
  const parsed = projectInputs(root);
  const program = ts.createProgram(parsed.fileNames, { ...parsed.options, noEmit: true });
  const { files, owners } = sourceOwners(program, root, members);
  const owned = new Set(
    files.filter((f) => owners.get(f.fileName) === owner).map((f) => f.fileName),
  );
  const consumers = files.filter((f) => !owned.has(f.fileName) && consumes(program, f, owned));
  const selected = files.filter((f) => owned.has(f.fileName)).concat(consumers);
  const errors = selected.flatMap((f) =>
    [...program.getSyntacticDiagnostics(f), ...program.getSemanticDiagnostics(f)].map((d) => ({
      owner: owners.get(f.fileName),
      file: relative(root, f.fileName),
      line: f.getLineAndCharacterOfPosition(d.start ?? 0).line + 1,
      code: d.code,
      message: ts.flattenDiagnosticMessageText(d.messageText, '\n'),
    })),
  );
  return {
    owner,
    files: Array.from(owned, (f) => relative(root, f)),
    consumers: consumers.map((f) => ({
      owner: owners.get(f.fileName),
      file: relative(root, f.fileName),
    })),
    errors,
  };
}
