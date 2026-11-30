const dateTime = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

/** Use the browser's local time for dated run and revision choices. */
export function recordedTime(timestamp: string) {
  return dateTime.format(new Date(timestamp));
}

/** Name an execution consistently in the selector and history details. */
function runLabel(timestamp: string | null, number: number) {
  return timestamp ? recordedTime(timestamp) : 'Run ' + number;
}

/** Use the same recorded label in history controls and reported token usage. */
export function labeledRuns(entries: readonly { execution: string; startedAt: string | null }[]) {
  return entries.map(({ execution, startedAt }, index) => ({
    id: execution,
    label: runLabel(startedAt, entries.length - index),
  }));
}
