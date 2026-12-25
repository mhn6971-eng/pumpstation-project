/**
 * The operational interval cutover belongs to the destination installation,
 * not to an imported historical data snapshot. Restoring an older backup must
 * not roll this migration marker backwards and make current days use the legacy
 * six-slot schedule again.
 */
export const PROCESS_INTERVALS_V2_START_DAY = "processIntervalsV2StartDay";

function isScheduleMarker(row: unknown): row is Record<string, unknown> {
  return Boolean(row && typeof row === "object" && !Array.isArray(row)
    && (row as Record<string, unknown>).key === PROCESS_INTERVALS_V2_START_DAY);
}

/** Keep the destination's marker, if present; otherwise use the backup's. */
export function preserveProcessIntervalsStartDay<T>(incoming: readonly T[], destination: readonly T[]): T[] {
  const localMarker = destination.find(isScheduleMarker);
  if (!localMarker) return [...incoming];
  return [...incoming.filter((row) => !isScheduleMarker(row)), localMarker as T];
}

export function isProcessIntervalsStartDay(row: unknown): boolean {
  return isScheduleMarker(row);
}
