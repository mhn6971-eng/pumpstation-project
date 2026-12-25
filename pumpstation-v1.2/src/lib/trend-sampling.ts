/**
 * Limit plotted points without dropping the entire end of a long time range.
 * This only controls the returned display series; original readings remain in
 * the database, and statistics should always be calculated before sampling.
 */
export function sampleTrendPoints<T>(points: T[], limit: number): T[] {
  if (!Number.isInteger(limit) || limit < 2) throw new RangeError("trend point limit must be an integer of at least two");
  if (points.length <= limit) return points;
  const last = points.length - 1;
  return Array.from({ length: limit }, (_, i) => points[Math.floor((i * last) / (limit - 1))]);
}
