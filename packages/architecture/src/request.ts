import { ConversationInput } from './conversation-input.js';
import { modelCapability } from './profile-capabilities.js';
import { team } from '../../team/src/index.js';
import { stringify } from 'yaml';
import type { resolveActivity } from './activity.js';
import { activityGuidance } from './activity-guidance.js';
import { catalogRoot, definitionPath, type Capture } from './catalog.js';
import { researchIndex, researchInbox, reportSchema, type ResearchStage } from './research.js';
export interface TaskContext {
  lifecycle?: readonly ResearchStage[];
  investigation?: {
    workspaceRevision: string | null;
    taskID?: string;
    recordedRevision?: string | null;
    requestedPredecessor?: string;
    comparison?: 'match' | 'mismatch' | 'unknown';
    admissions?: readonly { taskID: string; revision: string; reference: string }[];
  };
  assignment?: unknown;
  goal?: string;
  milestone?: unknown;
  acceptance?: readonly unknown[];
  evidence?: readonly unknown[];
  worktree?: string;
  capturedDocumentation?: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  readOnly?: boolean;
  protectedDraft?: boolean;
}

export function activityContext(
  capture: Capture,
  selected: RequestContext['selected'],
  operations: Parameters<typeof activityGuidance>[1],
  lookup: Parameters<typeof activityGuidance>[0]['requestedActivity'],
) {
  const { component, name, actor } = selected;
  return {
    report: Boolean(lookup(component.id, name)),
    research:
      Boolean(lookup(component.id, 'research')) &&
      (name === 'research' || operations.some(({ tool }) => tool === 'research')),
    guidance: activityGuidance(
      {
        capture,
        requester: component.id,
        actor,
        role: selected.activity.role,
        requestedActivity: lookup,
      },
      operations,
    ),
    scope: capabilityScope(actor, component.owns, operations),
  };
}

export function prepareView<T>(presentation: Omit<RequestContext, 'context'>, tools: T) {
  const { selected, references, report, task } = presentation;
  const { component, name, actor } = selected;
  const { context, placeholders } = resolveTask(task);
  const { input, continuation } = renderContext({ ...presentation, context });
  const view = {
    actor,
    component: component.id,
    activity: name,
    ...(selected.activity.conversation && { conversation: selected.activity.conversation }),
    placeholders,
    request: {
      input,
      options: { ...modelOptions(references, context.worktree, report, task), tools },
    },
  };
  return attachContinuation(view, continuation);
}

/** Keep the optional continuation renderer local to the Host, outside serialized inspection data. */
function attachContinuation<T extends object>(
  view: T,
  continuation: ConversationInput,
): T & { continuation?: ConversationInput } {
  return Object.defineProperty(view, 'continuation', { value: continuation });
}

/** Translate the captured profile and workspace into harness options. */
function modelOptions(
  { profile, sharedReadOnly }: RequestContext['references'],
  worktree: string,
  report: boolean,
  { capturedDocumentation, outputSchema: responseSchema, readOnly, lifecycle }: TaskContext,
) {
  const outputSchema =
    capturedDocumentation ?? responseSchema ?? (report ? reportSchema(lifecycle) : undefined);
  return {
    model: modelCapability(profile.model)?.model ?? profile.model,
    modelReasoningEffort: profile.reasoning,
    webSearchMode:
      capturedDocumentation || readOnly || sharedReadOnly ? 'disabled' : profile.webSearch,
    workingDirectory: worktree,
    ...(outputSchema && { outputSchema }),
  };
}

interface RequestContext {
  capture: Capture;
  selected: {
    actor: ReturnType<typeof resolveActivity>['actor'];
    component: Capture['components'][string];
    name: string;
    activity: Pick<
      ReturnType<typeof resolveActivity>['activity'],
      'instructions' | 'conversation' | 'purpose' | 'role' | 'profile' | 'standards'
    >;
  };
  task: TaskContext;
  context: ReturnType<typeof resolveTask>['context'];
  references: ReturnType<typeof commonReferences>;
  research: boolean;
  report: boolean;
  guidance: object;
  scope: object;
  title: string;
  bindings: Record<string, unknown>;
}

/** Serialize the resolved context in the same order for all callers. */
function renderContext(request: RequestContext) {
  const { selected, context, references } = request;
  const { goal, worktree: _worktree, ...task } = context;
  const shared = sharedContext(request);
  const guidance = guidanceSection(request);
  const sources = supportingSources(request);
  const { activity, continued, standards, grants } = renderActivity(request);
  const input = [
    ...shared.actor,
    guidance,
    section('Task', 'Task inputs supplied at activation', `Goal: ${goal}\n\n${renderTask(task)}`),
    ...activity,
    ...sources,
    standards,
    ...shared.references,
    ...shared.formatting,
    grants,
  ].join('\n\n');
  const continuation = new ConversationInput(
    { goal, ...task },
    selected.name,
    conversationIdentity(request),
    [guidance, ...continued, ...sources],
    references.standards,
    request.bindings,
  );
  return { input, continuation };
}

/** Only these references and the component purpose are invariant across a contribution. */
function sharedContext({ capture, selected }: RequestContext) {
  return {
    actor: [
      section('Actor and project', `${catalogRoot}/project.yaml`, {
        actor: selected.actor,
        instructionAuthority: { revision: capture.source.revision },
        project: capture.project.id,
      }),
    ],
    formatting: [
      section(
        'Human-facing messages',
        'ArcNexus response formatting',
        'Always write human-facing responses in Markdown, including progress and schema text. Lead with the decision or finding. Use real line breaks, paragraphs, lists, tables or code and preserve the required machine-readable format. Separate questions and offer choices.',
      ),
    ],
    references: [
      section('Contract references', capture.project.contractRegistry, contractReferences(capture)),
      section(
        'Component index',
        `${catalogRoot}/components/`,
        JSON.stringify(componentIndex(capture, selected.component.id)),
      ),
    ],
  };
}

/** Include retained reports and the Director template only in contexts where they can be used. */
function supportingSources({ capture, selected, research }: RequestContext) {
  const { component, actor } = selected;
  const sections: string[] = [];
  if (research) sections.push(researchSection(capture, component.id));
  if (actor === 'director') {
    const profiles = Object.entries(capture.components).flatMap(([id, member]) =>
      member.dependencies ? [[id, member.dependencies]] : [],
    );
    if (profiles.length)
      sections.push(
        section(
          'Component dependencies',
          catalogRoot + '/components/',
          JSON.stringify(Object.fromEntries(profiles)),
        ),
      );
    const path = capture.project.planTemplate;
    sections.push(`## Plan template\n${document(path, capture.source.read(path))}`);
  }
  return sections;
}

/** Show retained reports and mark earlier revisions without rewriting their evidence. */
function researchSection(capture: Capture, component: string) {
  const index = researchIndex(capture, component);
  const inbox = researchInbox(index);
  const note = inbox.historical
    ? ' — reports marked historical were recorded under an earlier revision; revalidate command and capability references under the current captured authority; complete reports remain at their paths'
    : '';
  return section('Research inbox', `${index.directory}${note}`, inbox.index);
}

/** Show the selected component's instructions and where it gets its authority. */
function renderActivity({ selected, references, scope, title, bindings }: RequestContext) {
  const { component, name, actor } = selected;
  const { role, standards } = references;
  const activitySource = `${definitionPath('components', component.id)} (activities.${name})`;
  const describe = (continued: boolean) => activityDescription(selected, activitySource, continued);
  const sections = [
    section('Role', definitionPath('roles', role.id), {
      purpose: role.purpose,
      responsibilities: role.responsibilities,
      instructions: role.instructions,
    }),
    section('Capabilities', `Derived from the ${actor} binding and ${activitySource}`, scope),
  ];
  return {
    activity: [describe(false), ...sections],
    grants: section(title, activitySource, JSON.stringify(bindings)),
    continued: [describe(true), ...sections],
    standards: section('Standards', activitySource, standards.join('\n\n') || 'None'),
  };
}

/** The purpose remains fixed within the contribution. */
function activityDescription(
  { component, name, activity }: RequestContext['selected'],
  activitySource: string,
  continued: boolean,
) {
  return section('Activity', activitySource, {
    component: component.id,
    activity: name,
    ...(activity.conversation && { conversation: activity.conversation }),
    activityPurpose: activity.purpose,
    instructions: activity.instructions,
    purpose: continued ? undefined : component.purpose,
    constraints: component.constraints,
  });
}

export function commonReferences<P extends { model: string; reasoning: string; webSearch: string }>(
  capture: Pick<Capture, 'roles' | 'source' | 'standards'> & {
    profiles: Readonly<Record<string, P>>;
  },
  selected: RequestContext['selected'],
) {
  const { activity } = selected;
  const role = reference(capture.roles, activity.role, 'role');
  const profile = reference(capture.profiles, activity.profile, 'profile');
  const standards = activity.standards.map((id) => {
    const standard = reference(capture.standards, id, 'standard');
    return document(standard.document, capture.source.read(standard.document));
  });
  return { role, sharedReadOnly: sharesReflection(selected), profile, standards };
}

// Native web search is thread-wide. Only the terminal turn loses write operations.
function sharesReflection({ component, activity }: RequestContext['selected']) {
  const reflection = component.activityFlow?.reflection;
  return (
    reflection &&
    activity.conversation &&
    component.activities[reflection]?.conversation === activity.conversation
  );
}

/** Resolve a declared ID without accepting inherited object properties. */
function reference<T>(values: Readonly<Record<string, T>>, id: string | undefined, family: string) {
  const value = id && Object.hasOwn(values, id) ? values[id] : undefined;
  if (!value) throw new Error(`Unknown ${family}: ${id ?? '<missing>'}`);
  return value;
}

/** Keep unavailable task data explicit and separate from supplied evidence. */
function resolveTask(task: TaskContext) {
  const placeholders: string[] = [];
  const context = {
    assignment: task.assignment ?? '<assignment>',
    goal: task.goal ?? '<goal>',
    milestone: task.milestone ?? '<milestone>',
    acceptance: task.acceptance ?? '<acceptance>',
    evidence: task.evidence ?? '<evidence>',
    worktree: task.worktree ?? '<worktree>',
    ...(task.investigation && { investigation: task.investigation }),
    ...(task.lifecycle?.length ? { lifecycle: task.lifecycle } : {}),
  };
  for (const name of Object.keys(context) as (keyof typeof context)[]) {
    if (task[name] === undefined) placeholders.push(`<${name}>`);
  }
  return { context, placeholders };
}

/** Report the capabilities granted to the actor for the chosen activity. */
function capabilityScope(
  actor: string,
  owns: readonly string[],
  operations: readonly { tool?: string }[],
) {
  const mayEdit = actor === 'steward' && operations.some(({ tool }) => tool === 'edit');
  return {
    observations:
      actor === 'reviewer'
        ? ['captured project', 'candidate and task evidence by reference']
        : ['captured project', 'recorded task position and answers'],
    checkedEditRoots: mayEdit ? owns : [],
    canRequestSupplier: actor === 'steward' && operations.some(({ tool }) => tool === 'supplier'),
    canPublish: false,
  };
}

/** Let the agent find a contract by ID and see whether it is locked. */
function contractReferences(capture: Capture) {
  return (
    capture.contracts.map(({ id, file, stage }) => `- ${id} (${stage}): ${file}`).join('\n') ||
    'None'
  );
}

/** Keep other owners discoverable without including their full definitions. */
function componentIndex(capture: Capture, current: string) {
  const acceptsAssignments: string[] = [];
  const otherComponents: string[] = [];
  const grouped = new Map<string, string[]>();
  for (const { id, activityFlow } of team.list<Capture['components'][string]>(capture.components)) {
    if (id === current) continue;
    const members = activityFlow?.sequence.length ? acceptsAssignments : otherComponents;
    members.push(id);
    for (const [name, flow] of Object.entries(activityFlow?.sequences ?? {})) {
      const key = JSON.stringify({ name, ...flow });
      const owners = grouped.get(key) ?? [];
      owners.push(id);
      grouped.set(key, owners);
    }
  }
  return {
    source: definitionPath('components', '<id>'),
    acceptsAssignments,
    ...(otherComponents.length && { otherComponents }),
    ...(grouped.size && {
      contributionOwnerDefault: 'acceptsAssignments',
      contributions: contributionIndex(grouped, acceptsAssignments),
    }),
  };
}

/** List explicit owners only when they differ from the accepting-owner default. */
function contributionIndex(
  grouped: ReadonlyMap<string, readonly string[]>,
  acceptsAssignments: readonly string[],
) {
  const accepting = new Set(acceptsAssignments);
  return Array.from(grouped, ([entry, owners]) => {
    const flow = JSON.parse(entry) as { name: string } & Record<string, unknown>;
    const defaultOwners =
      owners.length === acceptsAssignments.length && owners.every((owner) => accepting.has(owner));
    return { ...flow, ...(defaultOwners ? {} : { owners }) };
  });
}

/** Preserve nested machine schemas as compact JSON rather than deeply indented YAML. */
function renderTask(task: Omit<RequestContext['context'], 'goal' | 'worktree'>) {
  const { assignment, ...position } = task;
  if (
    assignment &&
    typeof assignment === 'object' &&
    Object.values(assignment).some(
      (value: unknown) => value && typeof value === 'object' && Object.hasOwn(value, '$schema'),
    )
  )
    return `assignment: ${JSON.stringify(assignment)}\n${renderData(position)}`;
  return renderData(task);
}

/** Use YAML block scalars for multiline values in structured context. */
function renderData(content: unknown) {
  return stringify(content, { blockQuote: 'literal', lineWidth: 0 }).trimEnd();
}

/** Mark the extent of verbatim authored content even when it contains headings. */
function document(path: string, text: string) {
  const end = text.endsWith('\n') ? '' : '\n';
  return `Source: ${path}\n--- BEGIN ${path} ---\n${text}${end}--- END ${path} ---`;
}

/** Attribute each input section to the source of its authority or values. */
function section(name: string, source: string, content: unknown) {
  return `## ${name}\nSource: ${source}\n\n${typeof content === 'string' ? content : renderData(content)}`;
}

function conversationIdentity({ capture, selected }: RequestContext) {
  const { actor, component, activity } = selected;
  return JSON.stringify([capture.source.revision, actor, component.id, activity.conversation]);
}

function guidanceSection({ selected, guidance }: RequestContext) {
  return section(
    'Request, escalate, or delegate',
    definitionPath('components', selected.component.id),
    guidance,
  );
}
