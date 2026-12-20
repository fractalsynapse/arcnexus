import { useState, useSyncExternalStore } from 'react';
import { Subscriptions } from '../registry/subscriptions.js';

/** Keep a command's pending state and failure feedback with the action. */
export class CommandAction {
  private readonly notifications = new Subscriptions();
  private snapshot = { pending: false, error: '' };

  readonly subscribe = this.notifications.subscribe;
  readonly getSnapshot = () => this.snapshot;

  readonly perform = async (action: () => Promise<void>, fallback: string) => {
    if (this.snapshot.pending) return;
    this.publish({ pending: true, error: '' });
    let error = '';
    try {
      await action();
    } catch (reason) {
      error = reason instanceof Error ? reason.message : fallback;
    } finally {
      this.publish({ pending: false, error });
    }
  };

  /** Publish a new action snapshot to every mounted control. */
  private publish(snapshot: { pending: boolean; error: string }) {
    this.snapshot = snapshot;
    this.notifications.publish();
  }
}

/** Observe a local action or one shared across instances of a control. */
export function useCommandAction(shared?: CommandAction) {
  const [local] = useState(() => shared ?? new CommandAction());
  const action = shared ?? local;
  const state = useSyncExternalStore(action.subscribe, action.getSnapshot);
  return { ...state, perform: action.perform };
}
