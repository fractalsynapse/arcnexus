import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import type ts from 'typescript';

const load = createRequire(import.meta.url);

/** The compiler can resolve only packaged declarations and the captured command under review. */
function declarations(compiler: typeof ts) {
  const files = new Map<string, string>();
  for (const name of ['typescript', '@types/node', 'undici-types']) {
    const directory = dirname(load.resolve(name + '/package.json'));
    const patterns = name === 'typescript' ? ['lib/lib.*.d.ts'] : ['**/*.d.ts'];
    const paths = compiler.sys.readDirectory(directory, ['.d.ts'], undefined, patterns);
    for (const path of [...paths, join(directory, 'package.json')]) {
      const text = compiler.sys.readFile(path);
      if (text === undefined) throw new Error('Missing script declaration: ' + path);
      files.set(join('/node_modules', name, relative(directory, path)), text);
    }
  }
  return files;
}

function scriptHost(compiler: typeof ts, files: ReadonlyMap<string, string>): ts.CompilerHost {
  return {
    getCurrentDirectory: () => '/',
    getNewLine: () => '\n',
    useCaseSensitiveFileNames: () => true,
    getCanonicalFileName: (name) => name,
    getDefaultLibFileName: () => '/node_modules/typescript/lib/lib.es2023.d.ts',
    fileExists: (path) => files.has(path),
    readFile: (path) => files.get(path),
    getSourceFile(path, version) {
      const text = files.get(path);
      if (text !== undefined) return compiler.createSourceFile(path, text, version);
    },
    writeFile() {
      throw new Error('Script validation cannot emit files');
    },
  };
}

/** Use the same strict, erasable TypeScript subset for each independently provisioned command. */
export function validateScripts(scripts: readonly { name: string; source: string }[]) {
  if (!scripts.length) return;
  const compiler = load('typescript') as typeof ts;
  const files = declarations(compiler);
  const options: ts.CompilerOptions = {
    target: compiler.ScriptTarget.ES2023,
    module: compiler.ModuleKind.NodeNext,
    moduleDetection: compiler.ModuleDetectionKind.Force,
    types: ['node'],
    noEmit: true,
    skipLibCheck: true,
    strict: true,
    noUncheckedIndexedAccess: true,
    erasableSyntaxOnly: true,
  };
  const host = scriptHost(compiler, files);
  for (const { name, source } of scripts) {
    const path = '/scripts/' + name + '.ts';
    files.set(path, source);
    const program = compiler.createProgram([path], options, host);
    const diagnostics = compiler.getPreEmitDiagnostics(program);
    if (diagnostics.length)
      throw new Error(name + '.ts: ' + compiler.formatDiagnostics(diagnostics, host));
    files.delete(path);
  }
}
