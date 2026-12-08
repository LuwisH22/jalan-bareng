/** Count shown by a progress meter: never below 0 or above the total, so stale data never reads "6/5". */
export function clampProgress(value: number, max: number): { shown: number; total: number } {
  const total = Math.max(max, 0);
  return { shown: Math.min(Math.max(value, 0), total), total };
}
