import { useState } from 'react';

/** Marks `key` as seen; true only the first time. */
export function firstAppearance(seen: Set<string>, key: string): boolean {
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
}

// In memory on purpose: a reload starts fresh, and nothing is stored on the device.
const seenThisLoad = new Set<string>();

/**
 * True when this is the first mount showing `key` in this page load, so a one-shot drawing plays
 * once and stays still on later visits. Decided once per mount: re-renders from realtime snapshots
 * (or a later key change) never flip it back on, so nothing replays.
 */
export function useFirstAppearance(key: string): boolean {
  const [first] = useState(() => firstAppearance(seenThisLoad, key));
  return first;
}
