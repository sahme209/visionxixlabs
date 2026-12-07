/**
 * Columns that split `count` tiles into even rows of at most `max`, so a long path wraps into balanced
 * rows instead of squeezing or leaving a short last row (12 with max 6 → 6 + 6, 7 with max 6 → 4 + 3).
 */
export function balancedColumns(count: number, max: number): number {
  if (count <= 0) return 1;
  return Math.max(1, Math.ceil(count / Math.ceil(count / Math.max(1, max))));
}
