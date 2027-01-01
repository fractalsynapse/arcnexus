const listeners = new Set<() => void>();

/** Wake assignment streams after an authorized project setting changes. */
export function onProjectSettingsChanged(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function notifyProjectSettingsChanged() {
  for (const listener of [...listeners]) listener();
}
