import type { ActivityInspection, AgentInspection } from '../../architecture/src/index.js';
import type { CodexObservation } from './codex-events.js';

export interface CodexTools {
  schema?: string;
  url: string;
  stderr?: string;
  observe?(event: CodexObservation): void;
}

export interface CodexActivation {
  executable: string;
  view: AgentInspection | ActivityInspection;
  log: string;
  signal: AbortSignal;
  tools: CodexTools;
  continuity?: {
    key: string;
    expected?: string;
    previous?: import('./app-server-events.js').NativeTotals;
    bind(threadId: string): void;
  };
}

export interface CodexConversation {
  activate(activation: CodexActivation): Promise<unknown>;
  close(): Promise<void>;
}

export interface CodexHarness {
  agentLimits?(signal: AbortSignal): AsyncIterable<number>;
  conversation?(relay?: boolean): CodexConversation;
  readonly mcpSocketDirectory?: string;
  activate(activation: CodexActivation): Promise<unknown>;
}

const disabledFeatures = [
  'apps',
  'browser_use',
  'browser_use_external',
  'hooks',
  'image_generation',
  'in_app_browser',
  'multi_agent',
  'plugins',
  'shell_snapshot',
  'shell_tool',
  'skill_mcp_dependency_install',
  'skill_search',
  'unified_exec',
  'view_image',
];

export const codexTrustFeatures = Object.fromEntries(
  disabledFeatures.map((feature) => [feature, false]),
);

/** Expose the identical activity-scoped checked tools to either Codex transport. */
export function codexMcpBinding(url: string) {
  return { url, required: true, default_tools_approval_mode: 'approve' };
}
