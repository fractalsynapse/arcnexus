import { Agent } from '../../../agent/src/index.js';
import { Architecture } from '../../../architecture/src/index.js';
import { hostTask } from '../../../execution/src/index.js';
import type { TaskSession } from '../../src/index.js';

/** Drive explicit provider attempts through HostTask activation, native pipes and durable answers. */
export class RefinementPlanner {
  attempts = 0;
  round = 1;
  readonly tasks = new Map<string, Set<string>>([
    ['1', new Set()],
    ['2', new Set()],
  ]);
  readonly identities: string[] = [];

  /** Bind the captured revision to justified read-only Planner outcomes. */
  constructor(
    private readonly revision: string,
    private readonly unfinished = true,
    private readonly selection = { component: 'planner', activity: 'planning' },
  ) {}

  /** Register each phase or goal session so assertions can independently read canonical history. */
  observe(session: TaskSession) {
    this.tasks.get(String(this.round))!.add(hostTask(session).taskID);
  }

  /** Resume the same unfinished child, retaining the answer while changing provider findings. */
  async propose(session: TaskSession, _mode: unknown, _report: unknown, signal: AbortSignal) {
    const attempt = ++this.attempts;
    this.round = this.unfinished ? (attempt < 3 ? 1 : 2) : attempt;
    this.observe(session);
    this.identities.push(hostTask(session).taskID);
    const agent = new Agent(new Architecture());
    const reply = (await hostTask(session).activate(
      agent,
      this.selection,
      { assignment: { attempt }, milestone: { id: 'refine' }, acceptance: [] },
      signal,
    )) as { finding: string; answer: string };
    return {
      kind: 'planned' as const,
      commit: this.revision,
      summary: reply.finding + '\n' + reply.answer,
      evidence: [],
    };
  }
}
