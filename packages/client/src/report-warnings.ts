/**
 * One-line summary of the warnings in one or more sync reports, ready to append to a message.
 * The backend puts local-database failures first, so the first warning is the one to show.
 */
export function summarizeReportWarnings(reports: ReadonlyArray<{ warnings?: string[] }>): string {
  const [first, ...rest] = reports.flatMap((r) => r.warnings ?? []);
  if (!first) {
    return "";
  }
  return rest.length > 0 ? ` · ${first} (+${rest.length})` : ` · ${first}`;
}
