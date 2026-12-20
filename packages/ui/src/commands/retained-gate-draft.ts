import { useRef, useState } from 'react';

/** Keep unsent work for an exact gate when its dialog closes or the timeline remounts. */
export function retainedGateDraft<Value>() {
  const retained = new Map<string, Value>();
  return function useGateDraft(identity: string | undefined, initial: () => Value) {
    const initialize = () => ({
      identity,
      value: (identity ? retained.get(identity) : undefined) ?? initial(),
    });
    const [snapshot, setSnapshot] = useState(initialize);
    const current = useRef(snapshot);
    const draft = snapshot.identity === identity ? snapshot : initialize();
    return {
      value: draft.value,
      update(change: (value: Value) => Value) {
        const before = current.current.identity === identity ? current.current : draft;
        const next = { identity, value: change(before.value) };
        current.current = next;
        if (identity) retained.set(identity, next.value);
        setSnapshot(next);
      },
      clear() {
        if (identity) retained.delete(identity);
      },
    };
  };
}
