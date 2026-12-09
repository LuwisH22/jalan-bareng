/** A wait shorter than this shows nothing, so a quick check never flashes the loader. */
export const SHOW_AFTER_MS = 400;
/** After this long the line says the connection is slow and offers Coba lagi. */
export const SLOW_AFTER_MS = 12000;

export type LoaderPhase = 'hidden' | 'shown' | 'slow';

export function loaderPhase(elapsedMs: number): LoaderPhase {
  if (elapsedMs < SHOW_AFTER_MS) return 'hidden';
  if (elapsedMs < SLOW_AFTER_MS) return 'shown';
  return 'slow';
}

/** How long the current wait has lasted; 0 when nothing is being waited for. */
export function elapsedSince(activeSinceMs: number | null, nowMs: number): number {
  return activeSinceMs === null ? 0 : Math.max(0, nowMs - activeSinceMs);
}

/**
 * When the current wait began. Re-renders while still waiting keep the first start; only a real
 * return to waiting (active false, then true again) starts a new one.
 */
export function nextActiveSince(prev: number | null, active: boolean, nowMs: number): number | null {
  if (!active) return null;
  return prev ?? nowMs;
}
