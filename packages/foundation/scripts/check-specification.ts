import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path/posix';
import { parse } from 'yaml';
import { team } from '../../team/src/index.js';
import { Architecture, type ActivityAuthority } from '../../architecture/src/index.js';
import { acceptanceScenarios, retiredGuidanceFindings } from '../src/index.js';

const catalogRoot = '.arc/architecture';

type Component = ActivityAuthority['components'][string];
type Contract = ActivityAuthority['contracts'][number] & { dependsOn: string[]; scenarios: number };

/** Validate the working copy of the tracked specification for local use and CI. */
class SpecificationCheck {
  private readonly paths: readonly string[];

  /** Supply the Git inventory that determines which paths are subject to checks. */
  constructor(paths: readonly string[]) {
    this.paths = paths;
  }

  /** Fail on the first violation and report applicable executable checks only after validation. */
  run(output: string | undefined): void {
    for (const path of this.paths) {
      if (/\.(?:[cm]?[jt]s|[jt]sx)$/i.test(path)) {
        assert(path.endsWith('.ts'), `Use strict TypeScript (.ts) for tracked code: ${path}`);
      }
    }
    const project = readMapping<ActivityAuthority['project']>(join(catalogRoot, 'project.yaml'));
    const components = this.catalog<Component>('components');
    this.checkOwnership(components);
    for (const path of this.paths) {
      if (path.endsWith('.md')) this.checkMarkdown(path);
    }
    this.checkGuidance();
    new Architecture().validateSpecification(process.cwd());
    this.checkContracts(project.contractRegistry, components);
    this.report(output);
  }

  /** Reject retired operation vocabulary in current instruction and reference files. */
  private checkGuidance() {
    const findings = retiredGuidanceFindings(this.paths, (path) => readFileSync(path, 'utf8'));
    assert.equal(findings.length, 0, findings.join('\n'));
  }

  /** Index definitions and reject repeated IDs or mismatched filenames. */
  private catalog<T extends { id: string }>(kind: string): ReadonlyMap<string, T> {
    const prefix = join(catalogRoot, kind) + '/';
    const index = new Map<string, T>();
    for (const path of this.paths) {
      if (!path.startsWith(prefix) || !path.endsWith('.yaml')) continue;
      const entry = readMapping<T>(path);
      assert(!index.has(entry.id), `Duplicate ${kind} ID`);
      assert.equal(path, `${prefix}${entry.id}.yaml`);
      index.set(entry.id, entry);
    }
    return index;
  }

  /** Refuse all Team coverage findings together, with stable path and conflicting-ID ordering. */
  private checkOwnership(components: ReadonlyMap<string, Component>): void {
    const findings = team.validateCoverage(Array.from(components.values()), [...this.paths].sort());
    if (!findings.length) return;

    const diagnostics = findings.map((finding) => {
      const owners = finding.kind === 'collision' ? finding.owners.map(({ id }) => id).sort() : [];
      const detail = owners.length ? ` (${owners.join(', ')})` : '';
      return `Specification ownership ${finding.kind}: ${finding.path}${detail}`;
    });
    throw new Error(diagnostics.join('\n'));
  }

  /** Resolve all owners of a tracked path so callers can detect collisions and gaps. */
  private ownersFor(path: string, components: ReadonlyMap<string, Component>): string[] {
    return team.owners(components.values(), path).map(({ id }) => id);
  }

  /** Verify registered owners, bytes, dependencies and acceptance scenarios. */
  private checkContracts(registry: string, components: ReadonlyMap<string, Component>): void {
    const { contracts } = readMapping<{ contracts: Contract[] }>(registry);
    const ids = new Set(contracts.map(({ id }) => id));
    const scenarios = new Set<string>();
    assert.equal(ids.size, contracts.length, 'Duplicate contract ID');
    for (const item of contracts) {
      const body = readFileSync(item.file);
      assert.deepEqual(
        this.ownersFor(item.file, components),
        [item.owner],
        `Contract owner: ${item.file}`,
      );
      assert.equal(
        createHash('sha256').update(body).digest('hex'),
        item.digest,
        `Contract digest: ${item.file}`,
      );
      assert(
        item.dependsOn.every((id) => ids.has(id)),
        `Unknown dependency: ${item.id}`,
      );
      if (item.stage === 'locked')
        assert(item.acceptedBy && item.acceptedAt, `Missing acceptance: ${item.id}`);
      this.checkScenarios(item, body.toString(), scenarios);
    }
  }

  /** Check the declared count and register scenario IDs across all contracts. */
  private checkScenarios(contract: Contract, body: string, scenarios: Set<string>): void {
    const rows = acceptanceScenarios(body);
    assert.equal(rows.length, contract.scenarios, `Scenario count: ${contract.id}`);
    for (const id of rows) {
      assert(id && !scenarios.has(id), `Duplicate acceptance scenario: ${id}`);
      scenarios.add(id);
    }
  }

  /** Reject missing local links and invalid skill identity or description. */
  private checkMarkdown(path: string): void {
    const contents = readFileSync(path, 'utf8');
    if (path.endsWith('/SKILL.md')) {
      const metadata = parseMapping<{ name?: string; description?: string }>(
        contents.split('---', 3)[1] ?? '',
        path,
      );
      assert.equal(metadata.name, dirname(path).split('/').at(-1), `Skill name: ${path}`);
      assert(metadata.description, `Skill description: ${path}`);
    }
    // Fenced records may preserve verbatim input or excerpts from other directories.
    const prose = contents.replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, '');
    for (const [, target] of prose.matchAll(/(?<!!)\[[^\]\n]+\]\(([^)\s#]+)(?:#[^)]*)?\)/g)) {
      if (!target || /^[\w+.-]+:/.test(target)) continue;
      assert(existsSync(join(dirname(path), target)), `Missing link target: ${path} → ${target}`);
    }
  }

  /** Publish the existing CI applicability output and describe the completed checks. */
  private report(output: string | undefined): void {
    const hasExecutableSources = this.paths.some((path) =>
      /^(?:src\/|tests\/|(?:apps|packages)\/[^/]+\/(?:src|tests)\/).+\.ts$/.test(path),
    );
    if (output) appendFileSync(output, `executable=${hasExecutableSources}\n`);
    console.log(
      'Specification checks passed: TypeScript, ownership, activities, contracts, links and skills.',
    );
    if (!hasExecutableSources)
      console.log(
        'Product checks are inapplicable: this revision has no tracked product source or tests.',
      );
  }
}

/** Parse an authored mapping at the YAML boundary before checking its contents. */
function parseMapping<T>(contents: string, path: string): T {
  const value: unknown = parse(contents);
  assert(
    value && typeof value === 'object' && !Array.isArray(value),
    `Expected a mapping: ${path}`,
  );
  return value as T;
}

/** Read a tracked YAML definition for working-copy validation. */
function readMapping<T>(path: string): T {
  return parseMapping(readFileSync(path, 'utf8'), path);
}

const paths = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
  .split('\0')
  .filter(Boolean);
new SpecificationCheck(paths).run(process.env.GITHUB_OUTPUT);
