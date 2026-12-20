export const lockHostedProject =
  "SELECT pg_advisory_xact_lock(hashtextextended('arcnexus/host/' || $1, 0))";
