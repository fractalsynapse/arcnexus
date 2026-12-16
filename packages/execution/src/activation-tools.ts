import { workflowCommands } from './workflow-commands.js';
import { humanQuestionInput } from '../../architecture/src/browser.js';
import { createHash } from 'node:crypto';
import {
  workflowNames,
  activityActor,
  queryRepository,
  requestedActivity,
  isReadOnlyOperation,
  resolveOperation,
  type ActivitySelection,
  type AgentInspection,
  type TaskContext,
} from '../../architecture/src/index.js';
import { archiveResearch } from './research-archive.js';
import { saveCheckpoint } from './checkpoint.js';
import { InvalidCodexResponse } from './codex.js';
import { supplierLink } from './supplier-context.js';
import { taskPlan } from './task-records.js';
import { supplierLinkDiagnostic } from '../../direction/src/index.js';
import { capturedFindings, findingsSelection } from '../../coordination/src/index.js';
import { selfLinkedSupplier, type ActivityCheckpoint } from '../../workflow/src/index.js';
import { materializeEdits } from './formatter.js';
import type { HostTask } from './index.js';
import { callerRevision, inboxIdentity, researchFields, researchTarget } from './research.js';
import { decodeEdit, escalationCriterionDiagnostic } from './steward-response.js';
import {
  capturedToolDirectory,
  capturedToolFile,
  listToolDirectory,
  readToolFile,
  recordedToolEvidence,
} from './tool-files.js';
import { repairCheckExpectation, type StewardScope } from './steward-check.js';

type Tool = Pick<AgentInspection['request']['options']['tools'][number], 'name' | 'handler'>;
type Evidence = {
  editReceipt?: { id: string; path: string; before: string | null; after: string | null };
};

type Request = Record<string, unknown> & {
  kind: 'supplier' | 'research' | 'question' | 'escalation';
};
type RequestEvidence = {
  projectRequest?: Request & { scope: string };
  clarification?: { scope: string; question: string };
  researchRequest?: {
    inbox: string;
    question: string;
    decision: string;
    target?: ActivitySelection;
  };
  activation?: ActivityCheckpoint;
  projectReply?: { scope: string };
};

/** Dispatch captured project tools and keep final model output free of implicit actions. */
export class ActivationTools {
  activation?: string;
  private readonly scope: string;
  private readonly milestone?: string;
  private readonly acceptance: readonly unknown[];
  private readonly capturedDocumentation: boolean;
  private readonly readOnly: boolean;
  private readonly comparisonOrigin?: string;
  private handoff?: Request;

  /** Return whether a valid operation already requested a sequential handoff. */
  get requestedHandoff() {
    return this.handoff !== undefined;
  }

  /** Bind tool invocations to the current actor and durable activity position. */
  constructor(
    private readonly task: HostTask,
    private readonly selection: ActivitySelection,
    input: TaskContext,
    private readonly signal: AbortSignal,
  ) {
    this.scope = inboxIdentity(task, selection, input, callerRevision(task, selection));
    this.milestone = (input.milestone as { id?: string } | undefined)?.id;
    this.acceptance = input.acceptance ?? [];
    this.capturedDocumentation = input.capturedDocumentation !== undefined;
    this.readOnly = Boolean(input.readOnly);
    if (
      task.capture.components[selection.component]?.activityFlow?.reflection === selection.activity
    ) {
      const origin = (input.assignment as { origin?: { activation?: string } } | undefined)?.origin;
      this.comparisonOrigin = origin?.activation;
    }
    this.handoff = this.capturedDocumentation || this.readOnly ? undefined : this.pendingRequest();
  }

  /** Continue an acknowledged request if interruption occurred before its workflow recorded it. */
  private pendingRequest() {
    const events = this.task.observations<RequestEvidence>();
    const index = events.findLastIndex(
      ({ projectRequest }) => projectRequest?.scope === this.scope,
    );
    const request = events[index]?.projectRequest;
    if (!request || selfLinkedSupplier(request, this.milestone)) return;
    const handled = events
      .slice(index + 1)
      .some(({ clarification, researchRequest, activation, projectReply }) => {
        if (projectReply?.scope === this.scope) return true;
        if (request.kind === 'question')
          return clarification?.scope === this.scope && clarification.question === request.question;
        if (request.kind === 'research')
          return (
            researchRequest?.inbox === this.scope &&
            sameResearchRequest(this.selection.component, researchRequest, request)
          );
        return (
          !!activation &&
          activation.milestone === this.milestone &&
          activation.step === this.selection.activity &&
          activation.outcome.kind === request.kind
        );
      });
    if (!handled && !this.requestDiagnostic(request)) return request;
  }

  /** Bind the trusted CLI to the same journal, checked writer and handoff cursor. */
  commands() {
    const authorize = (handler: Tool['handler']) => {
      this.assertActive();
      if (this.readOnly || this.capturedDocumentation) throw new Error('Read-only activation');
      this.assertAuthority({ name: handler, handler });
    };
    return workflowCommands(authorize, {
      edit: (args) => this.edit(workflowNames.edit, args),
      archive: (args) => this.archive(String(args.id)),
      supplier: (args) => this.request('supplier', args),
      research: (args) => this.request('research', args),
      question: (args) => this.request('question', args),
      escalate: (args) => this.request('escalation', args),
    });
  }

  /** Stop effects on cancellation or after a sequential handoff has been acknowledged. */
  private assertActive() {
    this.signal.throwIfAborted();
    if (this.handoff) throw new Error('This activation has already requested a handoff');
  }

  /** Dispatch only the handler selected by the already validated captured binding. */
  async invoke(tool: Tool, args: Record<string, unknown>): Promise<unknown> {
    this.assertActive();
    if (this.capturedDocumentation) return this.readCaptured(tool, args);
    if (this.readOnly) this.assertReadOnly(tool);
    this.assertAuthority(tool);
    switch (tool.handler) {
      case 'read':
        return readToolFile(this.task, String(args.path), Number(args.offset ?? 0));
      case 'list':
        return listToolDirectory(this.task, String(args.path));
      case 'history':
        return this.executionHistory(args);
      case 'projectHistory':
        return this.projectHistory(args);
      case 'edit':
        return this.edit(tool.name, args);
      case 'archive':
        return this.archive(String(args.id));
      case 'check':
        return this.check(tool.name, args.expected as 'pass' | 'fail');
      case 'escalate':
        return this.request('escalation', args);
      default:
        return this.request(tool.handler, args);
    }
  }

  /** Read pinned source and scoped evidence, or invoke a captured, confined check. */
  private readCaptured(tool: Tool, args: Record<string, unknown>) {
    const { source } = this.task.capture;
    const path = String(args.path);
    if (tool.handler === 'read') {
      const offset = Number(args.offset ?? 0);
      return recordedToolEvidence(this.task, path)
        ? readToolFile(this.task, path, offset)
        : capturedToolFile(source, path, offset);
    }
    if (tool.handler === 'list') return capturedToolDirectory(source, path);
    if (tool.handler === 'history') return this.executionHistory(args);
    if (tool.handler === 'projectHistory') return this.projectHistory(args);
    this.assertReadOnly(tool);
    return this.check(tool.name, args.expected as 'pass' | 'fail');
  }

  /** Read only the bound journal, without copying it into the activation request. */
  private executionHistory(args: Record<string, unknown>) {
    const after = args.after === undefined ? undefined : BigInt(String(args.after));
    const through = args.through === undefined ? undefined : BigInt(String(args.through));
    const timeline = this.task.journal.timeline();
    const events = timeline.filter(
      ({ sequence }) =>
        (after === undefined || BigInt(sequence) > after) &&
        (through === undefined || BigInt(sequence) <= through),
    );
    const throughSequence = timeline.at(-1)?.sequence;
    if (args.detail === 'full' || after !== undefined || through !== undefined)
      return { through: throughSequence, events };
    return {
      through: throughSequence,
      events: events.map(({ sequence, taskID, observation }) => ({
        sequence,
        execution: taskID,
        fields: Object.keys(observation ?? {}),
      })),
    };
  }

  /** Execute the captured read capability independently of the worker's filesystem. */
  private async projectHistory(args: Record<string, unknown>) {
    if (args.action === 'repository') return queryRepository(this.task.capture, args.input);
    const history = this.task.journal.projectHistory;
    if (!history) return { types: [], storage: 'standalone' };
    const action = String(args.action);
    const input = args.input ?? {};
    if (action === 'comparable-assessment') return history(action, this.comparisonInput(input));
    if (action !== 'findings') return history(action, input);
    const { attention, ...selection } = findingsSelection.parse(input);
    if (attention === 'effect') return history(action, input);
    const findings = await history(action, selection);
    const view = capturedFindings(findings, this.task.capture.source, attention);
    if (!attention && !selection.key && !selection.status)
      view.findings = view.findings.filter(
        (item) => item.attention === 'guide' || item.attention === 'effect',
      );
    return view;
  }

  /** Use the current activation when a query omits its comparison identity. */
  private comparisonInput(input: object) {
    const timeline = this.task.journal.timeline();
    const activation = this.comparisonOrigin ?? this.activation;
    const current = timeline.findLast(
      ({ observation }) =>
        (observation as { nativeStarted?: { activation: string } })?.nativeStarted?.activation ===
          activation && !!activation,
    );
    const actor = (current?.observation as { nativeStarted?: Record<string, string> } | undefined)
      ?.nativeStarted;
    return {
      component: this.selection.component,
      activity: actor?.activity ?? this.selection.activity,
      execution: this.task.taskID,
      revision: this.task.capture.source.revision,
      profile: actor?.profile,
      model: actor?.model,
      reasoning: actor?.reasoning,
      before: current?.sequence,
      ...input,
    };
  }

  /** Preserve unresolved expectations before executing another request for the same operation. */
  private check(id: string, expected: 'pass' | 'fail') {
    const activity =
      this.task.capture.components[this.selection.component]?.activities[this.selection.activity];
    if (expected !== 'pass' && activity?.verification?.includes(id))
      throw new Error(`Operation ${id} requires pass for declared activity verification`);
    const scope: StewardScope<string> = {
      owner: this.selection.component,
      activity: this.selection.activity,
      expected,
    };
    repairCheckExpectation(this.task, id, scope);
    if (!this.task.worktree) this.task.planningWorkspace(this.signal);
    return this.task.check(id, this.signal, scope);
  }

  /** Keep special actors and research read-only even if a capture is misconfigured. */
  private assertAuthority(tool: Tool) {
    if (this.task.inbox && ['edit', 'archive'].includes(tool.handler))
      throw new Error(
        'An inbox contribution is read-only; request explicit implementation through escalation',
      );
    if (!['edit', 'archive', 'check', 'supplier', 'escalate'].includes(tool.handler)) return;
    const actor = activityActor(this.task.capture.project, this.selection);
    const { component, activity } = this.selection;
    if (actor !== 'steward' || requestedActivity(this.task.capture, component, activity))
      this.assertReadOnly(tool);
  }

  /** Restrict protected assessments to the captured operation's real read-only capability. */
  private assertReadOnly(tool: Tool) {
    const { component, activity } = this.selection;
    if (['read', 'list', 'check', 'history', 'projectHistory'].includes(tool.handler)) {
      const operation = resolveOperation(this.task.capture, tool.name, component, activity);
      if (operation.tool === tool.handler && isReadOnlyOperation(operation)) return;
    }
    throw new Error(`Operation ${tool.name} is unavailable for ${component}/${activity}`);
  }

  /** Apply one proposed edit exactly once and checkpoint before returning its receipt. */
  private async edit(name: string, args: Record<string, unknown>) {
    const proposal = decodeEdit(args);
    const root = this.task.capture.project.knowledgeRoot ?? '.arc';
    if (
      [`${root}/goals/`, `${root}/objectives/`].some((prefix) => proposal.path.startsWith(prefix))
    )
      throw new Error('Objectives and goals require the exact Planner approval route');
    const id = createHash('sha256')
      .update(JSON.stringify([this.scope, name, proposal]))
      .digest('hex');
    const prior = this.task
      .observations<Evidence>()
      .findLast(({ editReceipt }) => editReceipt?.id === id)?.editReceipt;
    if (prior) return prior;
    const [edit] = await materializeEdits(
      this.task,
      this.selection.component,
      [proposal],
      this.signal,
    );
    if (!edit) throw new Error('The checked edit produced no file proposal');
    return this.retainEdit(id, edit);
  }

  /** Route a reusable research report through the same one-file checked path. */
  private archive(report: string) {
    const [edit] = archiveResearch(this.task, this.selection.component, [report]);
    return edit ? this.retainEdit(report, edit) : { id: report, archived: true };
  }

  /** Save the accepted file and its receipt through the existing branch checkpoint. */
  private retainEdit(id: string, edit: Parameters<HostTask['edits']>[2][number]) {
    const { component, activity } = this.selection;
    const [observed] = this.task.edits(component, activity, [edit], this.activation);
    if (!observed) throw new Error('The checked edit produced no observation');
    const editReceipt = { id, ...observed };
    if (!saveCheckpoint(this.task, undefined, { editReceipt })) this.task.note({ editReceipt });
    return editReceipt;
  }

  /** Hand deferred requests back to the sequential workflow after this tool session ends. */
  private request(kind: Request['kind'], args: Record<string, unknown>) {
    const fields =
      kind === 'question'
        ? humanQuestionInput.parse(args)
        : kind === 'research'
          ? this.researchFields(args)
          : kind === 'escalation'
            ? escalationFields(args)
            : this.supplierFields(args);
    const request = { ...fields, kind };
    if (selfLinkedSupplier(request, this.milestone))
      throw new Error(
        `Supplier milestone ${this.milestone} is your current milestone. Continue this activity or link a distinct contribution.`,
      );
    const diagnostic = this.requestDiagnostic(request);
    if (diagnostic) throw new Error(diagnostic);
    this.handoff = request;
    this.task.note({ projectRequest: { scope: this.scope, ...this.handoff } });
    return {
      recorded: kind,
      instructions: 'Return an empty JSON object now so the host can fulfill the request.',
    };
  }

  /** Resolve ambiguity before acknowledgement without reinterpreting historical requests. */
  private supplierFields(args: Record<string, unknown>) {
    requestStrings(args, 'supplier');
    const { distinctOutcome, ...request } = args;
    const milestones = taskPlan(this.task)?.milestones ?? [];
    const linked = milestones.some(({ id }) => id === request.milestone);
    const planned = milestones.filter(({ owner }) => owner === request.owner);
    if (linked && distinctOutcome)
      throw new Error('An existing milestone cannot also specify distinctOutcome.');
    if (planned.length && !linked && !distinctOutcome)
      throw new Error(
        `Unknown supplier milestone ${request.milestone}. Accepted links: ${JSON.stringify(planned.map(supplierLink))}. A new milestone for this owner requires distinctOutcome.`,
      );
    return distinctOutcome
      ? { ...request, reason: [request.reason, distinctOutcome].join('\n\n') }
      : request;
  }

  /** Validate the target before recording an acknowledged inbox handoff. */
  private researchFields(args: Record<string, unknown>) {
    const fields = researchFields(args);
    researchTarget(this.task.capture, this.selection, fields);
    return fields;
  }

  /** Validate the retained authority both before acknowledgement and after interruption. */
  private requestDiagnostic(request: Request) {
    if (request.kind === 'escalation')
      return escalationCriterionDiagnostic(request, this.acceptance);
    if (request.kind !== 'supplier') return;
    const plan = taskPlan(this.task);
    return supplierLinkDiagnostic(plan, { ...request, requester: this.milestone });
  }

  /** Accept a structured outcome and attach only requests received over MCP. */
  finish(reply: unknown) {
    if (this.handoff) return this.handoff;
    if (!reply || typeof reply !== 'object' || !('kind' in reply)) return reply;
    if (['research', 'question', 'supplier', 'escalation'].includes(String(reply.kind)))
      throw new InvalidCodexResponse(`Use the mapped MCP tool for ${String(reply.kind)} requests`);
    if (reply.kind !== 'completed') return reply;
    if (this.hasDirectOperations(reply as Record<string, unknown>))
      throw new InvalidCodexResponse(
        'Use mapped MCP tools for edits, checks and research archival',
      );
    return {
      ...reply,
      edits: [],
      checks: [],
    };
  }

  /** Refuse requested effects in model output; successful tool calls are already recorded. */
  private hasDirectOperations(reply: Record<string, unknown>) {
    return ['edits', 'checks', 'archiveResearch'].some((key) => {
      const value = reply[key];
      return value !== undefined && (!Array.isArray(value) || value.length > 0);
    });
  }
}

/** The other handoffs still accept only their original required text fields. */
function requestStrings(args: Record<string, unknown>, kind: string) {
  for (const value of Object.values(args))
    if (typeof value !== 'string' || !value.trim()) throw new Error(`Empty ${kind} request field`);
  return args;
}

/** Match the complete acknowledged route, including explicit custom activity IDs. */
function sameResearchRequest(
  component: string,
  current: NonNullable<RequestEvidence['researchRequest']>,
  request: Request,
) {
  return (
    current.question === request.question &&
    current.decision === request.decision &&
    (current.target?.component ?? component) === (request.component ?? component) &&
    (current.target?.activity ?? 'research') === (request.activity ?? 'research')
  );
}

/** Require a decision and preserve any named criteria without granting authority. */
function escalationFields(args: Record<string, unknown>) {
  const { reason, question, criteria } = args;
  const fields = requestStrings({ reason, question }, 'escalation');
  if (
    criteria !== undefined &&
    (!Array.isArray(criteria) || criteria.some((id) => typeof id !== 'string' || !id.trim()))
  )
    throw new Error('Escalation criteria must be nonempty acceptance IDs');
  return { ...fields, ...(criteria !== undefined && { criteria }) };
}
