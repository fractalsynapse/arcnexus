const reasoning = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
const extendedReasoning = [...reasoning, 'ultra'] as const;
const webSearch = ['disabled', 'cached', 'live'] as const;

/** Trusted selections exposed by the ArcNexus Codex execution composition. */
export const modelCapabilities = [
  codexModel('gpt-6-astra', extendedReasoning),
  codexModel('gpt-6.2-astra', extendedReasoning),
  codexModel('gpt-6-luna', reasoning),
  codexModel('gpt-6.1-sol', extendedReasoning),
  codexModel('gpt-6.2-sol', extendedReasoning),
  codexModel('gpt-6.1-terra', extendedReasoning),
] as const;

function codexModel(model: string, supportedReasoning: readonly string[]) {
  return { id: model, model, harness: 'Codex', reasoning: supportedReasoning, webSearch } as const;
}

export function modelCapability(id: string) {
  return modelCapabilities.find((item) => item.id === id);
}
