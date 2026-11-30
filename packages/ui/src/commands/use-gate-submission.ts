import { CommandAction, useCommandAction } from './use-command-action.js';

const submissions = new Map<string, CommandAction>();

function gateAction(identity: string) {
  const existing = submissions.get(identity);
  if (existing) return existing;
  const action = new CommandAction();
  submissions.set(identity, action);
  return action;
}

/** Keep pending submissions and failures with the gate across views until acceptance. */
export function useGateSubmission(
  identity: string | undefined,
  send: (answer: string) => Promise<void>,
  clear: () => void,
  fallback: string,
) {
  const { pending, error, perform } = useCommandAction(identity ? gateAction(identity) : undefined);
  const submit = (answer: string) => {
    void perform(async () => {
      await send(answer);
      clear();
      if (identity) submissions.delete(identity);
    }, fallback);
  };
  return { pending, error, submit };
}
