import { expandProposal } from './compact-proposal.js';
import { architectInvocation } from './architect-binding.js';
import { AgentActivityHold, InvalidAgentResponse, type Agent } from '../../agent/src/index.js';
import { withResponseCorrections } from '../../execution/src/correction-turns.js';
import { requireActivityVerification } from '../../execution/src/steward-check.js';
import type { HostTask } from '../../execution/src/index.js';
import type { TaskContext } from './request.js';
import { revisionCitation } from './revision-citation.js';
import {
  askArchitectureDecision,
  recordArchitectureProposal,
  type ArchitectureRecord,
} from './approval.js';
import { prepareArchitectureProposal } from './decode-proposal.js';
import { ArchitectureResponseError, type ArchitectureDecision } from './proposal.js';
import { requiresOptimization } from './improvement.js';
import { checkedOptimization } from './optimization-assessment.js';
import { architectAssignment, applyCorrection, assessmentProposal } from './assignment.js';
import { architectureFindings } from './findings.js';
import { documentationProposal } from './documentation-proposal.js';
import type { ArchitectureDraft, ArchitectureFileDraft } from './file-draft.js';
import { definitionPath } from './catalog.js';
import { prepareStandardDraft } from './standard-document.js';

/** Assess real captured source and keep proposals and human decisions in the existing task journal. */
export class ArchitectureAssessment {
  private readonly selection;

  /** Bind the explicit Architect activity, its real host session and the current feedback. */
  constructor(
    private readonly agent: Agent,
    private readonly task: HostTask,
    private readonly feedback: string | undefined,
    private readonly signal: AbortSignal,
  ) {
    const selection = architectInvocation(task, feedback).architect;
    if (!selection)
      throw new Error('Architecture updates require an explicit project architect binding');
    this.selection = selection;
  }

  /** Resume the exact pending batch or assess fresh inputs before asking the durable human gate. */
  async propose(draft?: ArchitectureDraft): Promise<ArchitectureDecision> {
    let feedback = this.feedback;
    let supplied = draft && (await this.prepareDraft(draft));
    while (true) {
      const result =
        supplied ??
        this.retained(feedback) ??
        (await withResponseCorrections(() => this.generate(feedback)));
      if ('kind' in result) return result;
      const decision = await this.decide(result, Boolean(draft && !('family' in draft)));
      if (decision.kind !== 'revise') return decision;
      feedback = [
        feedback,
        'Revision requested for proposal ' + result.proposal.id,
        decision.feedback,
      ]
        .filter(Boolean)
        .join('\n\n');
      supplied = undefined;
    }
  }

  /** Find this exact attempt or feedback successor in the retained journal. */
  private retained(feedback?: string) {
    return this.task
      .observations<{ architectureProposal?: ArchitectureRecord }>()
      .findLast(
        ({ architectureProposal }) =>
          architectureProposal?.proposal.baseline === this.task.capture.source.revision &&
          architectureProposal.proposal.feedback === feedback,
      )?.architectureProposal;
  }

  /** An editor draft uses the same preimage, validation and approval path as model output. */
  private prepareFile(draft: ArchitectureFileDraft) {
    if (draft.document) return prepareStandardDraft(this.task.capture, draft);
    const { family, id, revision, content } = draft;
    const path = definitionPath(family, id);
    return prepareArchitectureProposal(this.task.capture, {
      baseline: revision,
      purpose: 'Update ' + path,
      consequences: [],
      implementation: [],
      changes: [{ path, content }],
    });
  }

  /** Reuse an identical authored draft on resumption. */
  private retainedProposal(id: string) {
    return this.task
      .observations<{ architectureProposal?: ArchitectureRecord }>()
      .find(({ architectureProposal }) => architectureProposal?.proposal.id === id)
      ?.architectureProposal;
  }

  /** Verify supplied changes before recording an exact proposal or an unchanged assessment. */
  private async prepareDraft(
    draft: ArchitectureDraft,
  ): Promise<ArchitectureRecord | Extract<ArchitectureDecision, { kind: 'no-change' }>> {
    const proposal =
      'family' in draft ? this.prepareFile(draft) : documentationProposal(this.task.capture, draft);
    const prior = proposal && this.retainedProposal(proposal.id);
    if (prior) return prior;
    await requireActivityVerification(this.task, this.selection, this.signal);
    return proposal
      ? recordArchitectureProposal(this.task, proposal)
      : {
          kind: 'no-change',
          summary: 'Documentation directories are already set.',
          evidence: [],
        };
  }

  /** Record the exact human decision and retain the reviewed batch for later inspection. */
  private async decide(
    result: ArchitectureRecord,
    legacy: boolean,
  ): Promise<ArchitectureDecision | { kind: 'revise'; feedback: string }> {
    const { choice, receipt } = await askArchitectureDecision(
      this.task,
      this.selection,
      result.proposal,
      this.signal,
      legacy,
    );
    if (choice.action === 'revise') return { kind: 'revise', feedback: choice.feedback };
    if (choice.action === 'decline')
      await requireActivityVerification(this.task, this.selection, this.signal);
    return choice.action === 'approve'
      ? { kind: 'approved', ...result }
      : {
          kind: 'no-change',
          summary: 'The architecture proposal was declined; accepted authority is unchanged.',
          evidence: [result.report, receipt.evidence],
        };
  }

  /** Return malformed output to its caller, retaining distinct diagnoses and stopping unchanged repeats. */
  private async generate(
    feedback?: string,
  ): Promise<ArchitectureRecord | Exclude<ArchitectureDecision, { kind: 'approved' }>> {
    if (!this.task.worktree) this.task.planningWorkspace(this.signal);
    await requireActivityVerification(this.task, this.selection, this.signal, 'preflight');
    const findings = initialFindings(this.task, this.selection);
    const seen = new Set<string>();
    let diagnostic: string | undefined;
    let previousResponse: unknown;
    while (true) {
      this.signal.throwIfAborted();
      const data = architectAssignment(this.task, feedback, findings, diagnostic, previousResponse);
      try {
        const reply = await this.task.activate(this.agent, this.selection, data, this.signal);
        previousResponse = applyCorrection(previousResponse, reply);
        return await this.decode(previousResponse, data, feedback);
      } catch (error) {
        this.signal.throwIfAborted();
        if (!(error instanceof InvalidAgentResponse)) throw error;
        if (seen.has(error.identity))
          throw new AgentActivityHold(
            `Architect repeated an unchanged finding: ${error.message}`,
            this.task.evidence.slice(),
          );
        seen.add(error.identity);
        diagnostic = error.message;
        this.task.note({ architectureResponseRepair: diagnostic, previousResponse });
      }
    }
  }

  /** Decode the actor response without applying any proposed source change or trusting its approval data. */
  private async decode(
    reply: unknown,
    data: Omit<TaskContext, 'goal' | 'worktree'>,
    feedback?: string,
  ) {
    if (!reply || typeof reply !== 'object')
      throw new ArchitectureResponseError('Architect response must be an object');
    const value = expandProposal(reply as Record<string, unknown>);
    this.requireReport(value);
    if (value.kind === 'no-change') return this.noChange(value, feedback);
    if (value.kind === 'supplier') return this.supplier(value, data);
    if (value.kind !== 'proposal')
      throw new ArchitectureResponseError(
        'Return a justified no-change assessment or an exact proposal; approval belongs to the host human gate',
      );
    const proposal = assessmentProposal(this.task.capture, value, feedback);
    const optimization = await checkedOptimization(
      this.task,
      value.optimization,
      feedback,
      proposal,
    );
    await requireActivityVerification(this.task, this.selection, this.signal, 'repair');
    return recordArchitectureProposal(this.task, proposal, optimization);
  }

  /** Validate the captured output contract before either terminal response path. */
  private requireReport(value: Record<string, unknown>) {
    if (
      (value.kind === 'no-change' || value.kind === 'proposal') &&
      value.optimization === undefined &&
      requiresOptimization(this.task, this.feedback)
    )
      throw new ArchitectureResponseError(
        'The captured Architect activity requires a structured optimization report',
      );
  }

  /** Require revision-linked source evidence rather than accepting an unsupported no-change claim. */
  private async noChange(value: Record<string, unknown>, feedback?: string) {
    const evidence = assessmentEvidence(this.task, value);
    const optimization = await checkedOptimization(this.task, value.optimization, feedback);
    await requireActivityVerification(this.task, this.selection, this.signal, 'repair');
    const report = this.task.store(
      'architecture-assessment.md',
      `${value.summary}\n\n${evidence.join('\n')}\n`,
    );
    const assessment = {
      kind: 'no-change' as const,
      summary: value.summary as string,
      evidence: [report, ...evidence],
    };
    this.task.note({
      architectureAssessment: assessment,
      baseline: this.task.capture.source.revision,
      ...(optimization && { architectureOptimization: optimization }),
    });
    return assessment;
  }

  /** Accept only a complete explicit supplier request from the actual caller inbox. */
  private supplier(value: Record<string, unknown>, data: Omit<TaskContext, 'goal' | 'worktree'>) {
    for (const field of ['milestone', 'owner', 'reason', 'question'] as const)
      if (typeof value[field] !== 'string' || !value[field].trim())
        throw new ArchitectureResponseError(`Architect supplier requires ${field}`);
    if (!this.task.capture.components[String(value.owner)])
      throw new ArchitectureResponseError(`Unknown supplier owner: ${String(value.owner)}`);
    const scope = this.task.inboxScope(this.selection, data);
    const answered = this.task
      .observations<{ projectReply?: { scope: string; owner: string; question: string } }>()
      .some(
        ({ projectReply }) =>
          projectReply?.scope === scope &&
          projectReply.owner === value.owner &&
          projectReply.question === value.question,
      );
    if (answered)
      throw new ArchitectureResponseError(
        'This supplier question is already answered completely in assignment.answers',
      );
    return {
      kind: 'supplier' as const,
      milestone: value.milestone as string,
      owner: value.owner as string,
      reason: value.reason as string,
      question: value.question as string,
      scope,
      evidence: [],
    };
  }
}

function initialFindings(task: HostTask, selection: { component: string; activity: string }) {
  const activity = task.capture.components[selection.component]?.activities[selection.activity];
  return task.journal.projectHistory && activity?.data.resources.includes('observations')
    ? undefined
    : architectureFindings(task);
}

/** Validate meaningful no-change claims against exact captured source citations. */
function assessmentEvidence(task: HostTask, value: Record<string, unknown>) {
  if (
    typeof value.summary !== 'string' ||
    !value.summary.trim() ||
    !Array.isArray(value.evidence) ||
    !value.evidence.length
  )
    throw new ArchitectureResponseError(
      'A no-change assessment requires a summary and source citations',
    );
  const evidence = value.evidence.map((entry) => {
    try {
      const citation = revisionCitation(entry, task.capture.source);
      return `${task.capture.source.revision}:${citation.path} · ${citation.quote}`;
    } catch (error) {
      throw new ArchitectureResponseError((error as Error).message);
    }
  });
  return evidence;
}
