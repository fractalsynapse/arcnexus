const legacyExecutionFields = [
  'testStack',
  'testStackSocket',
  'postgresqlImage',
  'assembly',
  'assemblyWorker',
  'fixture',
  'predecessor',
  'privateSocket',
] as const;

/** Reject removed isolation configuration instead of silently falling back to a provider. */
export function rejectLegacyExecutionConfiguration(value: unknown, location: string) {
  if (!value || typeof value !== 'object') return;
  for (const field of legacyExecutionFields)
    if (Object.hasOwn(value, field))
      throw new Error(
        `Legacy ${location}.${field} is no longer supported; remove it and configure developmentCompose with a Compose runner.`,
      );
}
