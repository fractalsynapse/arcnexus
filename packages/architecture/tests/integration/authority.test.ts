import { Agent } from '../../../agent/src/index.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { root, mapping, prepare, commit } from '../fixtures/activity.js';
import { Architecture, type TaskContext, type ActivityInspection } from '../../src/index.js';
import { OwnershipProject } from './ownership-project.js';

export const suite = { owner: 'architecture', level: 'integration', tags: ['regression'] } as const;

const architecture = new Architecture();

test('ARC-13 and ARC-25 bind inspection to the exact authority commit across candidate changes', (t) => {
  const project = new OwnershipProject(t);
  const revision = prepare(project);
  project.write('contracts/project.md', 'changed');
  const changed = commit(project);
  const capture = architecture.captureAuthority(project.root, revision);
  const selected = capture.inspect('beta', 'maintenance');
  assert.equal(selected, capture.inspect('beta', 'maintenance'));
  assert.deepEqual(selected.grants.shell.verification, ['npm test -- beta']);
  assert.ok(Object.isFrozen(selected.grants.shell.commands));
  assert.deepEqual(capture.inspect('alpha', 'testing').grants.shell.commands, []);
  assert.throws(() => capture.inspect('constructor', 'testing'), /Unknown/);
  assert.throws(
    () => architecture.captureAuthority(project.root, changed),
    /Invalid locked contract/,
  );
  assert.throws(() => architecture.captureAuthority(project.root, 'HEAD'), /revision/);
});

test('ARC-18 rejects mixed catalogs and broken references outside the selected activity', (t) => {
  const project = new OwnershipProject(t);
  prepare(project);
  const path = root + 'components/beta.yaml';
  const beta = project.capture.components.beta!;
  const obsolete = { ...beta.activities.maintenance!, operations: ['read-file'] };
  project.yaml(path, { ...beta, activities: { maintenance: obsolete } });
  assert.throws(() => architecture.captureAuthority(project.root, commit(project)), /operations/);
  const task = {
    ...mapping,
    role: 'missing',
    profile: 'standard',
    instructions: 'Inspect',
    standards: [],
  };
  project.yaml(path, { ...beta, activities: { maintenance: task } });
  assert.throws(
    () => architecture.captureAuthority(project.root, commit(project)),
    /beta\/maintenance.*missing/,
  );
});

test('ARC-24 validates unused groups and binds Architect scripts before activation', (t) => {
  const project = new OwnershipProject(t);
  const first = architecture.captureAuthority(project.root, prepare(project));
  const { capabilities } = first.project;
  const path = root + 'project.yaml';
  project.yaml(path, {
    ...first.project,
    capabilities: { ...capabilities, groups: { unused: { include: ['missing'] } } },
  });
  assert.throws(() => architecture.captureAuthority(project.root, commit(project)), /missing/);
  const host = { ...capabilities.environments.host, commands: ['node'], scripts: ['compare'] };
  project.yaml(path, {
    ...first.project,
    capabilities: { ...capabilities, environments: { host } },
  });
  assert.throws(
    () => architecture.captureAuthority(project.root, commit(project)),
    /Unprovisioned/,
  );
  project.write(root + 'scripts/compare.ts', 'console.log("approved");');
  assert.throws(
    () => architecture.captureAuthority(project.root, commit(project)),
    /Architect ownership/,
  );
});

test('ARC-30 stage checks preserve service authority across candidate edits', (t) => {
  const project = new OwnershipProject(t);
  const { project: base } = architecture.captureAuthority(
    project.root,
    prepare(project, { commands: ['npm test'], services: ['tests'] }),
  );
  const command = 'npm test -- hosted';
  const checks = {
    ...base.checks,
    guide: ['npm test'],
    staging: [{ command, service: 'tests' }],
  };
  project.yaml(root + 'project.yaml', { ...base, checks });
  const revision = commit(project);
  project.yaml(root + 'project.yaml', { ...base, checks: { ...checks, staging: [command] } });
  const changed = commit(project);
  const authority = architecture.captureAuthority(project.root, revision);
  const stage = authority.inspectChecks('staging');
  assert.deepEqual(stage.shell.verification, [command]);
  assert.deepEqual(stage.shell.checkServices, { [command]: 'tests' });
  assert.ok(Object.isFrozen(stage.shell.checkServices));
  assert.equal(authority.inspectChecks('staging'), stage);
  assert.deepEqual(authority.inspectChecks('acceptance').shell.verification, []);
  assert.throws(() => authority.inspectChecks('production'), /checks.production/);
  const candidate = architecture.captureAuthority(project.root, changed);
  assert.equal(candidate.inspectChecks('staging').shell.checkServices, undefined);
});

test('ARC-30 invalid checks identify the project field before any activation', (t) => {
  const project = new OwnershipProject(t);
  const { project: base } = architecture.captureAuthority(project.root, prepare(project));
  for (const [entry, reason] of [
    ['npm testing', /checks\.production.*Unavailable verification/],
    ['npm test -- {owner}', /checks\.production.*Unbound/],
    [{ command: 'npm test', service: 'other' }, /checks\.production.*other/],
  ] as const) {
    const checks = { ...base.checks, production: [entry] };
    project.yaml(root + 'project.yaml', { ...base, checks });
    assert.throws(() => architecture.captureAuthority(project.root, commit(project)), reason);
  }
});

test('ARC-30 working-tree ownership is independent of project verification syntax', (t) => {
  const project = new OwnershipProject(t);
  const { project: base } = architecture.captureAuthority(project.root, prepare(project));
  for (const amendment of [[], ['unavailable']]) {
    project.yaml(root + 'project.yaml', { ...base, checks: { ...base.checks, amendment } });
    assert.throws(() => architecture.validateSpecification(project.root), /amendment/);
  }
  const checks = { ...base.checks, guide: ['npm test'] };
  project.yaml(root + 'project.yaml', { ...base, checks });
  project.write('outside.txt', 'unowned');
  assert.deepEqual(architecture.checkOwnership(project.root).findings, [
    { kind: 'unowned', path: 'outside.txt' },
  ]);
  project.yaml(root + 'project.yaml', { ...base, checks, remote: 'other' });
  assert.throws(() => architecture.checkOwnership(project.root), /origin/);
});

for (const actor of ['director', 'council'] as const) {
  test('ARC-13 ' + actor + ' cannot receive steward capabilities through a bound activity', (t) => {
    const project = new OwnershipProject(t);
    const allowed = ['cat', 'arc-question', 'arc-research request', 'npm test'];
    const restricted = ['arc-edit', 'arc-supplier', 'arc-research archive', 'arc-stack up'];
    const commands = [...allowed, ...restricted];
    const revision = prepare(project, { commands, services: ['tests'] });
    const base = architecture.captureAuthority(project.root, revision);
    const { component, activity } =
      actor === 'director' ? base.project.director : base.project.council[0]!;
    const original = base.components[component]!;
    const capture = (commands: string[], service?: string) => {
      const verification = [service ? { command: 'npm test', service } : 'npm test'];
      const entry = { ...original.activities[activity], shell: { commands }, verification };
      const path = root + 'components/' + component + '.yaml';
      project.yaml(path, { ...original, activities: { [activity]: entry } });
      return architecture.captureAuthority(project.root, commit(project));
    };
    const bound = capture(allowed).inspect(component, activity);
    assert.deepEqual(bound.grants.shell.commands, allowed);
    for (const denied of restricted)
      assert.throws(() => capture([...allowed, denied]), /assessment/);
    assert.throws(() => capture(allowed, 'tests'), /assessment/);
  });
}

test('ARC-25 checks strict scripts against provisioned types without running candidate code', (t) => {
  const project = new OwnershipProject(t);
  const path = root + 'scripts/compare.ts';
  const valid =
    'import {join} from "node:path"; const value: string = join(process.cwd(), "x"); throw new Error(value);';
  const revision = prepare(project, { commands: ['node'], scripts: { compare: valid } });
  assert.doesNotThrow(() => architecture.captureAuthority(project.root, revision));
  project.write(root + 'scripts/tsconfig.json', '{"compilerOptions":{"strict":false}}');
  project.write(root + 'scripts/candidate.ts', 'export const value = true;');
  for (const source of [
    'function unchecked(argument) { return argument; }',
    'const value: number = "incorrect";',
    'import {value} from "./candidate.js"; console.log(value);',
  ]) {
    project.write(path, source);
    assert.throws(
      () => architecture.captureAuthority(project.root, commit(project)),
      /compare\.ts.*TS\d+/,
    );
  }
  assert.doesNotThrow(() => architecture.captureAuthority(project.root, revision));
});

test('ARC-30 project script checks use the approved program and local environment', (t) => {
  const project = new OwnershipProject(t);
  const revision = prepare(project, {
    commands: ['node'],
    scripts: { compare: 'console.log(1);' },
  });
  const { project: base } = architecture.captureAuthority(project.root, revision);
  const command = 'compare assembled';
  const checks = { ...base.checks, acceptance: [command] };
  project.yaml(root + 'project.yaml', { ...base, checks });
  const approved = commit(project);
  project.write(root + 'scripts/compare.ts', 'console.log(2);');
  const authority = architecture.captureAuthority(project.root, approved);
  const stage = authority.inspectChecks('acceptance');
  assert.deepEqual(stage.shell.verification, [command]);
  assert.deepEqual(stage.scripts, [{ name: 'compare', source: 'console.log(1);' }]);
  assert.ok(Object.isFrozen(stage.scripts[0]));
  for (const extra of [{ git: 'inventory' }, { service: 'tests' }]) {
    const acceptance = [{ command, ...extra }];
    project.yaml(root + 'project.yaml', { ...base, checks: { ...checks, acceptance } });
    assert.throws(
      () => architecture.captureAuthority(project.root, commit(project)),
      /local script/,
    );
  }
});

test('ARC-18 unused check applicability fails before activation', (t) => {
  const project = new OwnershipProject(t);
  const revision = prepare(project, {
    commands: ['npm test'],
    verification: ['npm test -- {owner}'],
    applicability: { 'npm test -- obsolete {owner}': 'owner-test-suites' },
  });
  assert.throws(() => architecture.captureAuthority(project.root, revision), /obsolete/);
});

const task = {
  assignment: 'assignment',
  goal: 'goal',
  milestone: 'work',
  acceptance: [],
  evidence: [],
  worktree: '/workspace',
};
function assertRequest(view: ActivityInspection, revision: string) {
  assert.match(
    view.continuation!.after(view.continuation!),
    /"currentCapabilities":\["shell","data","service"\]/,
  );
  const options = view.request.options;
  assert.deepEqual(
    options.tools.map((t) => t.name),
    ['shell', 'data', 'service'],
  );
  assert.equal(options.model, 'gpt-6.2-sol');
  assert.equal(options.modelReasoningEffort, 'medium');
  assert.equal(options.webSearchMode, 'disabled');
  for (const text of [
    'npm test -- beta',
    'arc-edit',
    'activities',
    'contracts/guide.md',
    'src/beta',
    revision,
  ])
    assert.ok(view.request.input.includes(text), text);
  assert.doesNotMatch(
    view.request.input,
    /\.arc\/architecture\/operations|activity-call|\{owner\}/,
  );
}

test('ARC-13 agent inspection and activation share captured grants without inheriting a previous activity', async (t) => {
  const project = new OwnershipProject(t);
  const { revision, authority, agent, selection } = maintenance(project);
  project.write(root + 'components/beta.yaml', 'invalid');
  const view = agent.inspectActivity(authority, selection, task);
  assertRequest(view, revision);
  const activate = (input: TaskContext) =>
    agent.activateActivity(authority, selection, input, async (v) => v, t.signal);
  assert.deepEqual(await activate(task), view);
  await assert.rejects(async () => activate({}), /Missing activation inputs/);
  const reviewer = agent.inspectActivity(
    authority,
    { component: 'alpha', activity: 'testing' },
    task,
  );
  assert.equal(reviewer.actor, 'reviewer');
  assert.throws(() => reviewer.continuation!.after(view.continuation!), /incompatible/i);
  assert.doesNotMatch(reviewer.request.input, /arc-edit|npm test -- beta/);
  assert.throws(
    () => agent.inspectActivity(authority, selection, { ...task, readOnly: true }),
    /read.only/i,
  );
});

test('ARC-25 offline validation resolves tracked working bytes without granting authority', (t) => {
  const project = new OwnershipProject(t);
  const revision = prepare(project);
  const { project: base } = architecture.captureAuthority(project.root, revision);
  assert.equal(architecture.validateSpecification(project.root), undefined);
  const checks = { ...base.checks, guide: ['npm testing'] };
  project.yaml(root + 'project.yaml', { ...base, checks });
  assert.throws(() => architecture.validateSpecification(project.root), /checks.guide/);
  assert.deepEqual(architecture.captureAuthority(project.root, revision).project, base);
});

test('ARC-13 a steward needs instructions before inspection or activation', (t) => {
  const project = new OwnershipProject(t);
  const { components } = architecture.captureAuthority(project.root, prepare(project));
  const beta = components.beta!;
  const maintenance = { ...beta.activities.maintenance!, instructions: '' };
  project.yaml(root + 'components/beta.yaml', { ...beta, activities: { maintenance } });
  assert.throws(
    () => architecture.validateSpecification(project.root),
    /beta\/maintenance: .*instructions/,
  );
  const revision = commit(project);
  assert.throws(
    () => architecture.captureAuthority(project.root, revision),
    /beta\/maintenance: .*instructions/,
  );
});

test('ARC-13 shared role instructions apply only to Reflection', (t) => {
  const project = new OwnershipProject(t);
  const revision = prepare(project, { commands: ['cat'] });
  const beta = architecture.captureAuthority(project.root, revision).components.beta!;
  const maintenance = { ...beta.activities.maintenance!, instructions: '' };
  project.yaml(root + 'roles/steward.yaml', {
    id: 'steward',
    instructions: ['Reflect on the change.'],
  });
  project.yaml(root + 'components/beta.yaml', { ...beta, activities: { maintenance } });
  assert.throws(() => architecture.validateSpecification(project.root), /instructions/);
  const activityFlow = { sequence: [], requested: [], reflection: 'maintenance' };
  project.yaml(root + 'components/beta.yaml', {
    ...beta,
    activityFlow,
    activities: { maintenance },
  });
  architecture.validateSpecification(project.root);
  const capture = architecture.captureAuthority(project.root, commit(project));
  assert.equal(capture.inspect('beta', 'maintenance').entry.role, 'steward');
});

test('ARC-25 Host checkpoints resolve exact commands without admitting a model', (t) => {
  const project = new OwnershipProject(t);
  const capture = architecture.captureAuthority(project.root, prepare(project));
  const beta = capture.components.beta!;
  const { maintenance } = beta.activities;
  const checkpoint = { ...maintenance, executor: 'host', profile: undefined, shell: {} };
  const bind = (entry: object) => {
    project.yaml(root + 'components/beta.yaml', { ...beta, activities: { maintenance: entry } });
    return architecture.captureAuthority(project.root, commit(project));
  };
  const host = bind(checkpoint);
  assert.throws(() => host.inspect('beta', 'maintenance'), /Host-only/);
  const { grants } = host.inspectVerification('beta', 'maintenance');
  assert.deepEqual(grants.shell.verification, ['npm test -- beta']);
  assert.deepEqual(grants.shell.commands, ['npm test']);
  assert(Object.isFrozen(grants.shell.verification));
  assert.throws(() => bind({ ...checkpoint, shell: { commands: ['npm test'] } }), /Host activity/);
  assert.throws(
    () => bind({ ...checkpoint, verification: ['npm testing'] }),
    /Unavailable verification/,
  );
});

test('ARC-18 defaults leave empty activities, documentation and Host verification isolated', (t) => {
  const project = new OwnershipProject(t);
  const original = architecture.captureAuthority(
    project.root,
    prepare(project, {
      commands: ['cat'],
      resources: ['activities'],
      services: ['cache'],
      diagnostics: { cache: ['node --version'] },
    }),
  );
  const { capabilities } = original.project;
  const host = capabilities.environments.host!;
  const basic = { commands: ['pwd', 'bash', 'arc-sql'] };
  const environments = { host: { ...host, commands: [...host.commands, ...basic.commands] } };
  project.yaml(root + 'project.yaml', {
    ...original.project,
    capabilities: { ...capabilities, environments, defaults: ['basic'], groups: { basic } },
  });
  const next = architecture.captureAuthority(project.root, commit(project));
  const inspect = (documents = false) => next.inspect('beta', 'maintenance', documents).grants;
  assert.deepEqual(inspect().shell.commands, [...basic.commands, 'cat']);
  assert.deepEqual(inspect(true).shell.commands, ['cat']);
  assert.deepEqual(inspect(true).resources, []);
  assert.equal(inspect(true).services, undefined);
  assert.deepEqual(inspect().services?.cache, ['node --version']);
  assert.deepEqual(next.inspect('alpha', 'testing').grants.shell.commands, []);
  assert.deepEqual(next.inspectChecks('acceptance'), original.inspectChecks('acceptance'));
});

function maintenance(project: OwnershipProject) {
  const revision = prepare(project, {
    services: ['monitor'],
    diagnostics: { monitor: ['node --version'] },
    commands: ['npm test', 'arc-edit', 'cat'],
    verification: ['npm test -- {owner}'],
    resources: ['activities'],
  });
  const authority = architecture.captureAuthority(project.root, revision);
  const agent = new Agent(architecture);
  const selection = { component: 'beta', activity: 'maintenance' };
  return { revision, authority, agent, selection };
}

test('ARC-13 protected drafting grants only the owner’s existing document commands', async (t) => {
  const { authority, agent, selection } = maintenance(new OwnershipProject(t));
  const draft = { ...task, readOnly: true, protectedDraft: true };
  const view = await agent.activateActivity(authority, selection, draft, async (v) => v, t.signal);
  assert.deepEqual(view, agent.inspectActivity(authority, selection, draft));
  const grants = view.request.input.split('## Activity grants\n')[1]!;
  assert.match(grants, /"commands":\["cat"\]/);
  assert.doesNotMatch(grants, /arc-edit|npm test|"activities"|monitor/);
  assert.throws(
    () => agent.inspectActivity(authority, selection, { ...draft, readOnly: false }),
    /read.only/,
  );
});

test('ARC-25 formal sequence checks follow the terminal review without granting it model tools', (t) => {
  const repo = new OwnershipProject(t);
  const owner = pairedAuthority(repo).components.beta!;
  const verification = {
    after: 'documentation',
    commands: ['npm test -- {owner}'],
    optionalDuring: ['maintenance'],
  };
  function bind(flow: object) {
    repo.yaml(root + 'components/beta.yaml', {
      ...owner,
      activityFlow: { ...owner.activityFlow, ...flow },
    });
    return architecture.captureAuthority(repo.root, commit(repo));
  }
  const approved = bind({ verification });
  const inspect = (name: string) => approved.inspectVerification('beta', name).grants.shell;
  assert.deepEqual(inspect('maintenance').optionalChecks, ['npm test -- beta']);
  assert.deepEqual(inspect('maintenance').verification, []);
  assert.deepEqual(inspect('documentation').verification, ['npm test -- beta']);
  const reviewer = approved.inspect('beta', 'documentation').grants.shell;
  assert.deepEqual(reviewer.commands, []);
  assert.deepEqual(reviewer.verification, []);
  const alternate = { purpose: 'Short repair', sequence: ['maintenance'] };
  assert.throws(() => bind({ verification, sequences: { repair: alternate } }), /terminal/);
  const change = (v: object) => () => bind({ verification: { ...verification, ...v } });
  assert.throws(change({ after: 'maintenance' }), /terminal/);
  assert.throws(change({ commands: ['inaccessible'] }), /inaccessible/);
  assert.throws(change({ regression: 'required' }), /Testing/);
});

function pairedAuthority(repo: OwnershipProject) {
  return architecture.captureAuthority(
    repo.root,
    prepare(repo, { commands: ['npm test'], paired: true }),
  );
}

test('ARC-31 referenced contribution families resolve against owner activities and cannot replace the gate', (t) => {
  const repo = new OwnershipProject(t);
  const initial = pairedAuthority(repo);
  const beta = initial.components.beta!;
  const reconcile = { purpose: 'Reconcile a report', sequence: ['maintenance', 'documentation'] };
  const activityFlow = {
    ...beta.activityFlow,
    include: ['reconcile'],
    verification: { after: 'documentation', commands: ['npm test -- {owner}'] },
  };
  const save = (flow: object) =>
    repo.yaml(root + 'components/beta.yaml', { ...beta, activityFlow: flow });
  save(activityFlow);
  const read = () => architecture.captureAuthority(repo.root, commit(repo));
  assert.throws(read, /Unknown contribution family/);
  function withFamily(sequence: string[]) {
    repo.yaml(root + 'project.yaml', {
      ...initial.project,
      contributionFamilies: { reconcile: { ...reconcile, sequence } },
    });
    return read();
  }
  const resolved = withFamily(reconcile.sequence);
  assert.deepEqual(resolved.components.beta!.activityFlow.sequences?.reconcile, reconcile);
  assert(!resolved.components.alpha!.activityFlow.sequences?.reconcile);
  assert.throws(() => withFamily(['maintenance']), /terminal/);
  assert.throws(() => withFamily(['foreign', 'documentation']), /Unavailable/);
  save({ ...activityFlow, sequences: { reconcile } });
  assert.throws(read, /Duplicate contribution/);
});

test('ARC-19 reject missing and duplicate council membership and Director overlap', (t) => {
  const repo = new OwnershipProject(t);
  const { project } = pairedAuthority(repo);
  const select = (council: unknown) => () => {
    repo.yaml(root + 'project.yaml', { ...project, council });
    return architecture.captureAuthority(repo.root, commit(repo));
  };
  const member = { component: 'alpha', activity: 'testing' };
  assert.throws(select([]), /council/i);
  assert.throws(select([member, member]), /Duplicate independent/);
  assert.throws(select([project.director]), /Duplicate independent/);
  assert.throws(select([member, { ...member, activity: 'missing' }]), /unavailable/);
});
