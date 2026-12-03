import type { Context } from 'cordis';
import type { HostAssignment } from '../../../apps/launcher/src/index.js';
import type { RuntimeImage } from '../../foundation/src/runtime-image.js';
import type { Client } from 'pg';
import { admittedProvider } from '../../capacity/src/index.js';
import type { WorkflowRequests } from '../../coordination/src/index.js';
import type { bindings } from './bindings.js';

/** Trusted project/provider selection for discovery before worker assignment. */
export interface CapacitySelection {
  operator: string;
  provider: string;
  project: string;
  remote: string;
}

export interface CapacityFacts extends CapacitySelection {
  revision: string;
  hosted: true;
  admitted: true;
}

/** Attributable observation only; this identity grants no execution authority. */
export interface AssignmentAdmission {
  operator: string;
  provider: string;
  project: string;
  remote: string;
  receipt: string;
  revision: string;
  runtime: RuntimeImage;
}

export type ResolveAssignment = (
  selection: AssignmentAdmission,
) => Promise<HostAssignment | undefined>;

/** Re-resolve deployment, catalog, receipt and provider authority for each observation. */
export class AdmissionBinding {
  /** Retain trusted composition collaborators, never request-provided native bindings. */
  constructor(
    private readonly catalog: Context['catalog'],
    private readonly requests: WorkflowRequests,
    private readonly database: Client,
    private readonly configuration: ReturnType<typeof bindings>,
    private readonly accepts: (request: Request) => boolean,
    private readonly assignment?: ResolveAssignment,
  ) {}

  /** Return only public identity after checking the exact live assignment and receipt pin. */
  async resolve(request: Request, selection: AssignmentAdmission) {
    const capacity = await this.resolveCapacity(request, selection);
    if (!capacity) return;
    if (!(await this.matchesAssignment(selection))) return;
    const { source } =
      (await this.configuration.capture(capacity.remote, selection.revision)) ?? {};
    if (source?.revision !== selection.revision) return;
    return {
      operator: selection.operator,
      provider: capacity.provider,
      project: capacity.project,
      remote: capacity.remote,
      receipt: selection.receipt,
      revision: source.revision,
      runtime: { image: selection.runtime.image, base: selection.runtime.base },
    };
  }

  /** Observe configured admitted capacity without claiming work or inferring runtime availability. */
  async resolveCapacity(
    request: Request,
    selection: CapacitySelection,
  ): Promise<CapacityFacts | undefined> {
    if (!this.accepts(request) || selection.operator !== this.configuration.operator) return;
    const project = await this.catalog.resolve(selection.operator, selection.project);
    if (!project || project.remote !== selection.remote) return;
    if (!this.configuration.hosted(project.remote)) return;
    const provider = this.configuration.provider(project.remote);
    if (provider !== selection.provider) return;
    if (!(await admittedProvider(this.database, selection.operator, provider))) return;
    const capture = await this.configuration.capture(project.remote, project.revision);
    if (capture?.source.revision !== project.revision) return;
    return {
      operator: selection.operator,
      provider,
      project: project.id,
      remote: project.remote,
      revision: project.revision,
      hosted: true,
      admitted: true,
    };
  }

  /** Re-read all authorities instead of trusting a retained successful observation. */
  async validate(request: Request, observation: AssignmentAdmission) {
    return Boolean(await this.resolve(request, observation));
  }

  /** Compare trusted runtime configuration and persisted state without claiming the receipt. */
  private async matchesAssignment(selection: AssignmentAdmission) {
    const assignment = await this.assignment?.(selection);
    if (
      !assignment ||
      assignment.project !== selection.project ||
      assignment.remote !== selection.remote ||
      assignment.request !== selection.receipt ||
      assignment.revision !== selection.revision
    )
      return false;
    const runtime = { image: assignment.image.approvedImage, base: assignment.image.base };
    if (!sameRuntime(runtime, selection.runtime)) return false;
    const caller = { remote: selection.remote, principal: selection.operator };
    const receipt = (await this.requests.list(caller)).find(({ id }) => id === selection.receipt);
    return Boolean(
      receipt &&
      ['queued', 'running'].includes(receipt.state) &&
      receipt.revision === selection.revision &&
      (!receipt.runtime || sameRuntime(receipt.runtime, runtime)),
    );
  }
}

function sameRuntime(left: RuntimeImage, right: RuntimeImage) {
  return left.image === right.image && left.base === right.base;
}
