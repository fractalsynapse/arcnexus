interface Node {
  id: string;
  owner: string;
  contribution?: string;
  dependsOn?: readonly string[];
}
interface Services {
  images?: Record<string, string>;
  durationMs: number;
  ready: boolean;
}
export interface MilestoneStatus extends Node {
  phase: string;
  original: boolean;
  deadline?: number;
  checkpoint?: string;
  services?: Services;
}
interface GraphFrame {
  plan?: { milestones?: Node[] };
  graph?: { version: number; original: string[] };
  milestoneTiming?: { node?: string; phase: string; deadline?: number };
  milestoneClosed?: { id: string; checkpoint?: string };
  contributionNode?: string;
  developmentServices?: Omit<Services, 'ready'> & { status: number | null };
}

/** Project only the selected attempt. Preserve IDs across revisions without exporting provider paths. */
export class ExecutionGraph {
  private version?: number;
  private definitions: Node[] = [];
  private readonly states = new Map<string, MilestoneStatus>();

  /** Preserve current state only for the tracked node identity. */
  private revise({ plan, graph }: GraphFrame) {
    if (graph && Array.isArray(plan?.milestones) && Array.isArray(graph.original)) {
      this.version = graph.version;
      this.definitions = plan.milestones;
      for (const { id, owner, contribution, dependsOn } of this.definitions) {
        this.states.set(id, {
          phase: 'planned',
          ...this.states.get(id),
          id,
          owner,
          contribution,
          dependsOn: dependsOn?.slice(),
          original: graph.original.includes(id),
        });
      }
    }
  }

  /** Lifecycle observations follow their named node even when a sibling finishes first. */
  accept(frame: GraphFrame) {
    const { milestoneTiming, contributionNode, developmentServices, milestoneClosed } = frame;
    if (frame.graph) this.revise(frame);
    const name = milestoneTiming?.node ?? milestoneClosed?.id ?? contributionNode;
    const state = name && this.states.get(name);
    if (!state) return;
    if (milestoneTiming) {
      state.phase = milestoneTiming.phase;
      if (milestoneTiming.deadline !== undefined) state.deadline = milestoneTiming.deadline;
      if (state.phase === 'reopened') delete state.checkpoint;
    }
    if (milestoneClosed) {
      state.checkpoint = milestoneClosed.checkpoint;
      state.phase = milestoneTiming?.phase ?? 'accepted';
    }
    if (developmentServices) {
      const { images, status, durationMs } = developmentServices;
      state.services = { images, ready: status === 0, durationMs };
    }
  }

  /** Provide distinct snapshots to streaming clients and retrospective reads. */
  snapshot() {
    if (this.version === undefined) return;
    return {
      version: this.version,
      nodes: this.definitions.map(({ id }) => structuredClone(this.states.get(id)!)),
    };
  }
}
