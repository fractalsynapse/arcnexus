import { recordPrediction } from './sequence-replay.js';
import { reconcileTesting } from './prediction-repair.js';
import { historicalEdit } from './deleted-source.js';
import { workflowCommands } from './workflow-commands.js';
import { humanQuestionInput } from '../../architecture/src/browser.js';
import { createHash } from 'node:crypto';
import {
  workflowNames,
  activityActor,
  requestedActivity,
  type ActivitySelection,
  type TaskContext,
} from '../../architecture/src/index.js';
import { archiveResearch } from './research-archive.js';
import { saveCheckpoint } from './checkpoint.js';
import { InvalidCodexResponse } from './codex.js';
import { supplierLink } from './supplier-context.js';
import { taskPlan } from './task-records.js';
import { supplierLinkDiagnostic } from '../../direction/src/index.js';
import { selfLinkedSupplier, type ActivityCheckpoint } from '../../workflow/src/index.js';
import { materializeEdits } from './formatter.js';
import type { HostTask } from './index.js';
import { callerRevision, inboxIdentity, researchFields, researchTarget } from './research.js';
import { expectationRepair } from './steward-check.js';
import { acceptanceIds, decodeEdit, escalationCriterionDiagnostic } from './steward-response.js';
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
    const authorize = (handler: keyof typeof workflowNames) => {
      this.assertActive();
      if (this.readOnly || this.capturedDocumentation) throw new Error('Read-only activation');
      if (this.task.inbox && (handler === 'edit' || handler === 'archive'))
        throw new Error('An inbox contribution is read-only');
      if (handler === 'research' || handler === 'question') return;
      const { component, activity } = this.selection;
      if (
        activityActor(this.task.capture.project, this.selection) !== 'steward' ||
        requestedActivity(this.task.capture, component, activity)
      )
        throw new Error('Read-only activation');
    };
    return workflowCommands(authorize, {
      expect: (args) => this.regression(args),
      edit: (args) => this.edit(workflowNames.edit, args),
      archive: (args) => this.archive(String(args.id)),
      supplier: (args) => this.request('supplier', args),
      research: (args) => this.request('research', args),
      question: (args) => this.request('question', args),
      escalate: (args) => this.request('escalation', args),
    });
  }

  /** Keep negative predictions inside the exact optional command and accepted milestone. */
  private async regression(args: Record<string, unknown>) {
    const { component: owner, activity } = this.selection;
    const command = String(args.command);
    const { shell } = this.task.capture.inspectVerification(owner, activity).grants;
    if (
      !this.milestone ||
      activity !== 'testing' ||
      !shell.commands.includes(workflowNames.expect) ||
      !shell.optionalChecks?.includes(command)
    )
      throw new Error('Expected an authorized optional Testing command');
    const regression = this.prediction(args);
    const scope = { owner, activity, expected: 'fail', regression } as const;
    if (this.task.capture.components[owner]?.activityFlow?.verification) {
      const recorded = recordPrediction(this.task, this.milestone, owner, command, regression);
      if (args.run !== true) return recorded;
    } else {
      await reconcileTesting(this.task, scope, this.task.pendingCheck(scope, command));
      const repair = expectationRepair(this.task, command, scope);
      if (repair) this.task.note(repair);
    }
    const result = await this.task.check(command, this.signal, { ...scope, checkOrigin: 'tool' });
    if (!result.regression) throw new Error(JSON.stringify(result));
    return result;
  }

  /** Only a recorded criterion may anchor an assertion prediction. */
  private prediction(args: Record<string, unknown>) {
    const { intent, assertion, status } = args;
    const regression = {
      intent: String(intent),
      assertion: String(assertion),
      status: Number(status),
    };
    if (
      !acceptanceIds(this.acceptance).has(regression.intent) ||
      !regression.intent.trim() ||
      !regression.assertion.trim() ||
      regression.status <= 0
    )
      throw new Error('Expected a captured criterion, assertion and failing status');
    return regression;
  }

  /** Stop effects on cancellation or after a sequential handoff has been acknowledged. */
  private assertActive() {
    this.signal.throwIfAborted();
    if (this.handoff) throw new Error('This activation has already requested a handoff');
  }

  /** Apply one proposed edit exactly once and checkpoint before returning its receipt. */
  private async edit(name: string, args: Record<string, unknown>) {
    if (args.historical) return historicalEdit(this.task, this.selection.component, args);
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
      throw new InvalidCodexResponse(
        `Use the authorized Shell command for ${String(reply.kind)} requests`,
      );
    if (reply.kind !== 'completed') return reply;
    if (this.hasDirectOperations(reply as Record<string, unknown>))
      throw new InvalidCodexResponse(
        'Use authorized Shell commands for edits, checks and research archival',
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
