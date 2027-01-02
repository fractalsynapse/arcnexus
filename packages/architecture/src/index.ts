export { historySelections, historyTypes } from './history-selection.js';
export { queryRepository } from './repository-query.js';
export { improvementProposal, findingReference } from './improvement.js';
import type { Context } from 'cordis';
import { checkOwnership, validateSpecification, type OwnershipAudit } from './working-tree.js';
import { openProject, type ProjectSource } from './source.js';
import { previewAuthority } from './activity-preview.js';
import { activityRequest } from './activity-request.js';
export { documentScope, projectToolBindings } from './activity-request.js';
export type ActivityInspection = ReturnType<typeof activityRequest>;
import { captureAuthority, resolveAuthority } from './authority.js';
export type { ActivityAuthority } from './authority.js';
import type { Capture } from './catalog.js';
import { componentID, type ActivitySelection } from './activity.js';
import type { TaskContext } from './request.js';
import type { Agent } from '../../agent/src/index.js';
import type { HostTask } from '../../execution/src/index.js';
import { ArchitectureAssessment } from './assessment.js';
import type { ArchitectureDraft } from './file-draft.js';

export { hasObservation } from './optimization-assessment.js';
export type { OwnershipAudit } from './working-tree.js';
export type { OwnershipFinding } from './ownership.js';
export { ownershipDiagnostic } from './ownership.js';

export {
  catalogRoot,
  definitionPath,
  projectCatalogPath,
  validateIsolatedDeploymentApproval,
  type Activity,
  type IsolatedDeploymentApproval,
} from './catalog.js';
export { openProject, ProjectRevisionUnavailable, type ProjectSource } from './source.js';

export type { ActivitySelection, Capture, TaskContext };
export { architectBinding, architectInvocation } from './architect-binding.js';
export { activityActor, stewardSelection } from './activity.js';
export { revisionCitation, type RevisionCitation } from './revision-citation.js';
export {
  canResearch,
  requestedActivity,
  researchDirectory,
  researchLifecycle,
  reportSchema,
} from './research.js';
export type AgentInspection = ActivityInspection;
export { workflowNames, workflowInputs } from './tools.js';
export type { ArchitectureProposal, ArchitectureDecision } from './proposal.js';
export type { ArchitectureRecord } from './approval.js';
export {
  architectureIdentity,
  isNativeGuidance,
  isTargetCodexConfig,
  assertCatalogReview,
  requiresArchitectureApproval,
} from './proposal.js';
export { architectureGate, architectureQuestion } from './approval.js';

declare module 'cordis' {
  interface Context {
    architecture: Architecture;
  }
}

/** Read the captured model and prepare its Codex request. */
export class Architecture {
  readonly activityRequest = activityRequest;
  readonly previewAuthority = previewAuthority;
  readonly validateSpecification = validateSpecification;

  /** Inspect candidate ownership without changing committed capture or active authority. */
  checkOwnership(directory: string): OwnershipAudit {
    return checkOwnership(directory);
  }

  /** Assess accepted guides through the real Agent and durable host approval path. */
  propose(
    agent: Agent,
    task: HostTask,
    feedback: string | undefined,
    signal: AbortSignal,
    draft?: ArchitectureDraft,
  ) {
    return new ArchitectureAssessment(agent, task, feedback, signal).propose(draft);
  }

  /** Resolve the committed inspection target once, including the CLI actor selectors. */
  inspect(input: ActivitySelection & { directory: string; revision?: string }) {
    const { directory, revision } = input;
    const capture =
      revision === undefined ? this.capture(directory) : this.captureAuthority(directory, revision);
    return this.request(capture, input);
  }

  /** Resolve replacement activity authority exclusively from the approved Git object. */
  captureAuthority(directory: string, revision: string) {
    return captureAuthority(directory, revision);
  }

  /** Capture the committed project resolved from a working directory. */
  capture(directory: string, revision?: string): Capture {
    return this.resolve(openProject(directory, revision));
  }

  /** Resolve the catalog from an already verified immutable Git tree. */
  resolve(source: ProjectSource): Capture {
    return resolveAuthority(source);
  }

  /** Prepare the request used by inspection and available to activation. */
  request(capture: Capture, selection: ActivitySelection, task?: TaskContext): AgentInspection {
    return activityRequest(
      capture,
      { component: componentID(capture, selection), activity: selection.activity },
      task,
    );
  }
}

export const architecturePlugin = {
  /** Register the captured catalog and request service. */
  apply(context: Context) {
    context.provide('architecture', new Architecture());
  },
};

export { canEdit, prepareArchitectureProposal } from './decode-proposal.js';
export { documentationSettings, type DocumentationSettings } from './documentation-settings.js';
export {
  InvalidDocumentationDirectories,
  validateDocumentationDirectories,
} from './documentation-proposal.js';

export {
  landedOperations,
  stagingOperations,
  validateActivityFlows,
  validateCapture,
  type LandedCheckPolicy,
} from './validation.js';

export { profilePricing } from './catalog-schema.js';
export { resolveCapabilities } from './capabilities.js';
