import type { ActivityAuthority } from './authority.js';
import { ConversationInput } from './conversation-input.js';
import { modelCapability } from './profile-capabilities.js';
import { team } from '../../team/src/index.js';
import { stringify } from 'yaml';
import { resolveActivity, type ActivitySelection } from './activity.js';
import { activityGuidance } from './activity-guidance.js';
import { catalogRoot, definitionPath, type Capture } from './catalog.js';
import { requestedActivity, researchIndex, researchReportSchema } from './research.js';
import { isAssessmentOperation, isReadOnlyOperation, operationTool } from './tools.js';
import { assertOperationCategory, operationID, resolveOperation } from './operation.js';

export interface TaskContext {
  assignment?: unknown;
  goal?: string;
  milestone?: unknown;
  acceptance?: readonly unknown[];
  evidence?: readonly unknown[];
  worktree?: string;
  capturedDocumentation?: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  readOnly?: boolean;
}

/** Assemble the sole model request for both inspection and a task activation. */
export function buildCodexRequest(
  capture: Capture,
  selection: ActivitySelection,
  task: TaskContext = {},
) {
  const selected = resolveActivity(capture, selection);
  const references = resolveReferences(capture, selected, task);
  const { operations } = references;
  const lookup = requestedActivity.bind(null, capture);
  const presentation = {
    capture,
    selected,
    references,
    task,
    ...activityContext(capture, selected, operations, lookup),
    bindings: operationReferences(operations),
    title: 'Operations',
  };
  return prepareView(
    presentation,
    operations.flatMap(({ id, tool }) => (tool ? [operationTool(id, tool)] : [])),
  );
}

export function activityContext(
  capture: Catalog,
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
      { capture, requester: component.id, actor, requestedActivity: lookup },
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
  { capturedDocumentation, outputSchema: responseSchema, readOnly }: TaskContext,
) {
  const outputSchema =
    capturedDocumentation ?? responseSchema ?? (report ? researchReportSchema : undefined);
  return {
    model: modelCapability(profile.model)?.model ?? profile.model,
    modelReasoningEffort: profile.reasoning,
    webSearchMode:
      capturedDocumentation || readOnly || sharedReadOnly ? 'disabled' : profile.webSearch,
    workingDirectory: worktree,
    ...(outputSchema && { outputSchema }),
  };
}

type Catalog = Capture | ActivityAuthority;
interface RequestContext {
  capture: Catalog;
  selected: {
    actor: ReturnType<typeof resolveActivity>['actor'];
    component: Catalog['components'][string];
    name: string;
    activity: Pick<
      ReturnType<typeof resolveActivity>['activity'],
      | 'instructions'
      | 'conversation'
      | 'purpose'
      | 'verification'
      | 'role'
      | 'profile'
      | 'standards'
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
  const { activity, continued, standards } = renderActivity(request);
  const input = [
    ...shared.actor,
    guidance,
    ...shared.formatting,
    section('Task', 'Task inputs supplied at activation', `Goal: ${goal}\n\n${renderData(task)}`),
    ...activity,
    standards,
    ...shared.references,
    ...sources,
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
        revision: capture.source.revision,
        project: capture.project.id,
      }),
    ],
    formatting: [
      section(
        'Human-facing messages',
        'ArcNexus response formatting',
        'Always write human-facing responses in Markdown, including status updates, questions, and final summaries. A simple statement or a single paragraph is fine. For longer responses, lead with the decision or finding and use paragraphs, lists, tables, headings, links, code blocks, or other Markdown elements as useful. Use real line breaks and blank lines to separate blocks. When the host supplies a schema, preserve the required machine-readable format and write the human-facing text fields in Markdown. For human questions, lead with the decision the operator must make. Keep the question separate from background and offer concrete choices where possible.',
      ),
    ],
    references: [
      section('Contract references', capture.project.contractRegistry, contractReferences(capture)),
      section(
        'Component index',
        `${catalogRoot}/components/`,
        componentIndex(capture, selected.component.id),
      ),
    ],
  };
}

/** Include retained reports and the Director template only in contexts where they can be used. */
function supportingSources({ capture, selected, research }: RequestContext) {
  const { component, actor } = selected;
  const sections: string[] = [];
  if (research) {
    const index = researchIndex(capture, component.id);
    sections.push(section('Research inbox', index.directory, index));
  }
  if (actor === 'director') {
    const path = capture.project.planTemplate;
    sections.push(`## Plan template\n${document(path, capture.source.read(path))}`);
  }
  return sections;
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
    activity: [describe(false), ...sections, section(title, activitySource, bindings)],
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
    purpose: continued ? undefined : component.purpose,
    constraints: component.constraints,
    activity: name,
    ...(activity.conversation && { conversation: activity.conversation }),
    activityPurpose: activity.purpose,
    instructions: activity.instructions,
    ...(activity.verification?.length ? { verification: activity.verification } : {}),
  });
}

/** Name each captured operation's source and model-facing tool description. */
function operationReferences(operations: ReturnType<typeof resolveReferences>['operations']) {
  return Object.fromEntries(
    operations.map(({ id, tool, command, args, parameterValues, parameterSources }) => [
      id,
      {
        source: definitionPath('operations', id),
        ...(command ? { command, args, parameters: parameterValues, parameterSources } : {}),
        ...(tool ? { mcp: operationTool(id, tool).description } : {}),
      },
    ]),
  );
}

/** Resolve exactly the operations and standards granted by the activity. */
function resolveReferences(
  capture: Capture,
  selected: ReturnType<typeof resolveActivity>,
  { capturedDocumentation, readOnly }: TaskContext,
) {
  const { component, name, activity } = selected;
  if (
    typeof activity.instructions !== 'string' ||
    !Array.isArray(activity.operations) ||
    !Array.isArray(activity.standards)
  ) {
    throw new Error(`Incomplete activity mapping: ${component.id}/${name}`);
  }
  const shared = commonReferences(capture, selected);
  const operations = activityOperations(capture, selected, shared.profile);
  return {
    ...shared,
    operations:
      capturedDocumentation || readOnly ? operations.filter(isReadOnlyOperation) : operations,
  };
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

/** Resolve the mapped operations and verify their authority against the selected actor. */
function activityOperations(
  capture: Capture,
  { actor, component, name, activity }: ReturnType<typeof resolveActivity>,
  profile: Capture['profiles'][string],
) {
  return activity.operations.map((binding) => {
    const id = operationID(binding);
    const operation = resolveOperation(capture, id, component.id, name);
    assertOperationCategory(operation, profile);
    if (actor !== 'steward' && !isAssessmentOperation(operation))
      throw new Error(`Operation ${id} is unavailable for ${component.id}/${name}`);
    return operation;
  });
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
function contractReferences(capture: Catalog) {
  return (
    capture.contracts.map(({ id, file, stage }) => `- ${id} (${stage}): ${file}`).join('\n') ||
    'None'
  );
}

/** Keep other owners discoverable without including their full definitions. */
function componentIndex(capture: Catalog, current: string) {
  return Object.fromEntries(
    team
      .list<Catalog['components'][string]>(capture.components)
      .filter(({ id }) => id !== current)
      .map(({ id, summary, activityFlow }) => [
        id,
        {
          source: definitionPath('components', id),
          ...(summary === undefined ? {} : { summary }),
          ...(activityFlow?.sequences && { contributions: activityFlow.sequences }),
          ...(activityFlow && { acceptsAssignments: activityFlow.sequence.length > 0 }),
        },
      ]),
  );
}

/** Use YAML block scalars for multiline values in structured context. */
function renderData(content: unknown) {
  return stringify(content, { blockQuote: 'literal' }).trimEnd();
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
