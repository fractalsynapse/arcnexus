import { useRef } from 'react';
import { useCommandAction } from './use-command-action.js';

/** Guard the form while it submits and clear the retained draft after acceptance. */
export function useGateSubmission(
  send: ((answer: string) => Promise<void>) | undefined,
  clear: () => void,
  fallback: string,
) {
  const inFlight = useRef(false);
  const { pending, error, perform } = useCommandAction();
  const submit = (answer: string) => {
    if (!send || inFlight.current) return;
    inFlight.current = true;
    void perform(async () => {
      try {
        await send(answer);
        clear();
      } finally {
        inFlight.current = false;
      }
    }, fallback);
  };
  return { pending, error, submit };
}
