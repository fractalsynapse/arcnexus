import { Subscriptions } from '../../../../packages/ui/src/index.js';
import { GatewayFailure, type GatewayClient } from './gateway-client.js';

export interface Project {
  id: string;
  remote: string;
  name?: string;
  revision: string;
}

/** Own the active project for one platform composition. */
export class ProjectSession {
  private current: { project?: Project; revisionPending?: boolean };
  private pending?: { project: Project; refresh: Promise<void> };
  private readonly updates = new Subscriptions();

  /** Start with a known project when supplied by a local preview. */
  constructor(
    private readonly gateway: GatewayClient,
    project?: Project,
  ) {
    this.current = { project };
  }

  /** Expose a stable snapshot to React and gateway bindings. */
  readonly getSnapshot = () => this.current;

  /** Subscribe to changes under this composition's authority. */
  readonly subscribe = this.updates.subscribe;

  /** Change the project and notify this composition's consumers. */
  select(project?: Project) {
    this.current = { project };
    this.updates.publish();
  }

  /** Share one conditional refresh for the active selection. */
  readonly refreshRevision = () => {
    const { project } = this.current;
    if (!project) return;
    if (this.pending?.project === project) return this.pending.refresh;
    const refresh = this.refresh(project);
    this.pending = { project, refresh };
    this.current = { project, revisionPending: true };
    this.updates.publish();
    return refresh;
  };

  /** Keep the verified revision if refresh fails and accept a concurrent catalog update. */
  private async refresh(project: Project) {
    const path = '/projects/' + encodeURIComponent(project.id);
    let updated: Project | undefined;
    try {
      updated = await this.gateway.read<Project>(path, {
        method: 'PATCH',
        headers: { 'If-Match': '"' + project.revision + '"' },
      });
    } catch (error) {
      if (error instanceof GatewayFailure && error.status === 409)
        updated = await this.gateway.read<Project>(path).catch(() => undefined);
    }
    if (this.pending?.project === project) this.pending = undefined;
    if (this.current.project !== project) return;
    const changed = updated?.id === project.id && updated.revision !== project.revision;
    this.select(changed ? { ...project, ...updated } : project);
  }
}
