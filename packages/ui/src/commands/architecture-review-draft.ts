import { useState } from 'react';

interface Draft {
  feedback: string;
  files: ReadonlyMap<string, string>;
}

const drafts = new Map<string, Draft>();

/** Preserve unsent feedback and file edits as one draft for an exact review gate. */
export function useArchitectureReviewDraft(identity: string) {
  const [draft, setDraft] = useState(
    () => drafts.get(identity) ?? { feedback: '', files: new Map<string, string>() },
  );
  const update = (next: Draft) => {
    drafts.set(identity, next);
    setDraft(next);
  };
  return {
    ...draft,
    setFeedback: (feedback: string) => update({ ...draft, feedback }),
    editFile: (path: string, content: string, original: string) => {
      const files = new Map(draft.files);
      if (content === original) files.delete(path);
      else files.set(path, content);
      update({ ...draft, files });
    },
    clear: () => drafts.delete(identity),
  };
}

export type ArchitectureReviewDraft = ReturnType<typeof useArchitectureReviewDraft>;
