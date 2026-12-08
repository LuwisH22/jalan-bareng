const STEP = 1000;

/** Fractional position so a move or insert updates a single document. */
export function orderBetween(before: number | null, after: number | null): number {
  if (before === null && after === null) return STEP;
  if (before === null) return (after as number) - STEP;
  if (after === null) return before + STEP;
  return (before + after) / 2;
}
