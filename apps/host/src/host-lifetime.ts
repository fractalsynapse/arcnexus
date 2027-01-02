import { HostedWorkerInterrupted } from '../../../packages/workflow/src/index.js';

/** Keep managed infrastructure interruptions distinct from durable operator cancellation. */
export function hostLifetime(managed: AbortSignal) {
  const controller = new AbortController();
  const stop = () => controller.abort(new HostedWorkerInterrupted('Hosted worker stopping'));
  const disconnect = () =>
    controller.abort(
      new HostedWorkerInterrupted('Managed App Server disconnected', { cause: managed.reason }),
    );
  managed.addEventListener('abort', disconnect, { once: true });
  if (managed.aborted) disconnect();
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  return {
    signal: controller.signal,
    close() {
      managed.removeEventListener('abort', disconnect);
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    },
  };
}
