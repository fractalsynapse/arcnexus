/** Refuse timed Experiment D changes that exceed the recorded pre-approved scope. */
export function assertExperimentDScope(input: {
  approvedContracts: readonly string[];
  changedPaths: readonly string[];
  scriptAuthors: Readonly<Record<string, string>>;
  architectureOwner: string;
}) {
  const approved = new Set(input.approvedContracts);
  for (const path of input.changedPaths) {
    if (path.startsWith('.arc/architecture/scripts/')) {
      if (input.scriptAuthors[path] !== input.architectureOwner)
        throw new Error(
          'Experiment D verification script must be authored by Architecture: ' + path,
        );
      continue;
    }
    if (path.startsWith('.arc/architecture/') && !approved.has(path))
      throw new Error(
        'Experiment D contract or architecture edit is outside pre-approved scope: ' + path,
      );
  }
}
