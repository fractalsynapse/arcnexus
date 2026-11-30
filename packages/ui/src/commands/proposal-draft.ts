import { retainedGateDraft } from './retained-gate-draft.js';

interface ProposalDraft {
  feedback: string;
  edits: ReadonlyMap<string, string>;
  selected: readonly string[];
}

const useDraft = retainedGateDraft<ProposalDraft>();

/** Track exact replacement bytes for either file paths or objective identities. */
export function useProposalDraft(identity: string, initialSelection: readonly string[] = []) {
  const { value, update, clear } = useDraft(identity, () => ({
    feedback: '',
    edits: new Map<string, string>(),
    selected: initialSelection,
  }));
  return {
    ...value,
    identity,
    clear,
    setFeedback: (feedback: string) => update((current) => ({ ...current, feedback })),
    edit(key: string, content: string, original: string) {
      update((current) => {
        const edits = new Map(current.edits);
        if (content === original) edits.delete(key);
        else edits.set(key, content);
        return { ...current, edits };
      });
    },
    select(key: string, checked: boolean) {
      update((current) => ({
        ...current,
        selected: checked
          ? [...new Set([...current.selected, key])]
          : current.selected.filter((id) => id !== key),
      }));
    },
  };
}

export type ProposalDraftState = ReturnType<typeof useProposalDraft>;
