import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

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

/** Counts `key` as already seen, so a later useFirstAppearance(key) opens still (a skeleton stood in for it). */
export function markAppeared(key: string) {
  seenThisLoad.add(key);
}

/** The key of a trip's Home entrance: its cards rise once, unless a Home-shaped skeleton showed first. */
export const homeEntrance = (tripId: string) => `home:${tripId}`;

/** True when the person asked for reduced motion. */
export function prefersReducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/**
 * Brings a form's error line into view when an error appears: the line may sit mid-form or right above the
 * footer's Simpan, scrolled away. Nearest edge (its CSS scroll-margin keeps it off the footer), smoothly
 * unless reduced motion is asked for.
 */
export function useRevealError(line: RefObject<HTMLElement | null>, error: string | null | undefined) {
  useEffect(() => {
    if (!error) return;
    line.current?.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }, [line, error]);
}

/**
 * Keeps `mark` (an absolutely positioned, aria-hidden element inside `group`) over the group's active item,
 * the first element matching `selector`, by transform and width. It slides (its CSS transition) only when
 * `active` changes; the first placement, size changes (fonts, rotation) and coming back from hidden jump.
 * Hidden while nothing matches. Measures only: it never moves focus or scroll.
 */
export function useSlidingMark(group: RefObject<HTMLElement | null>, mark: RefObject<HTMLElement | null>, selector: string, active: unknown) {
  const placed = useRef(false);
  const place = useRef((slide: boolean) => {
    const g = group.current;
    const m = mark.current;
    if (!g || !m) return;
    const el = g.querySelector<HTMLElement>(selector);
    if (!el) {
      m.hidden = true;
      placed.current = false;
      return;
    }
    const animate = slide && placed.current;
    m.hidden = false;
    if (!animate) m.style.transition = 'none';
    const gr = g.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    m.style.transform = `translate(${er.left - gr.left - g.clientLeft}px, ${er.top - gr.top - g.clientTop}px)`;
    m.style.width = `${er.width}px`;
    m.style.height = `${er.height}px`;
    if (!animate) {
      // Commit the jump before the transition comes back, so it does not slide from the old place.
      void m.offsetWidth;
      m.style.transition = '';
    }
    placed.current = true;
  });

  useLayoutEffect(() => {
    place.current(true);
  }, [active]);

  useEffect(() => {
    const g = group.current;
    if (!g || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => place.current(false));
    ro.observe(g);
    // Not the mark itself: its own width transition would cut its slide short.
    for (const child of g.children) if (child !== mark.current) ro.observe(child);
    return () => ro.disconnect();
  }, [group, mark]);
}

/**
 * For a panel that swaps on a deliberate choice: a React key that changes with the chosen value only (never
 * with the data shown), and the `panel-in` class once the choice has changed at least once in this mount, so
 * the first panel on page load does not fade and a realtime snapshot for the same choice replays nothing.
 */
export function usePanelSwap(value: string): { key: string; className: string | undefined } {
  const [first] = useState(value);
  const [moved, setMoved] = useState(false);
  if (!moved && value !== first) setMoved(true);
  return { key: value, className: moved || value !== first ? 'panel-in' : undefined };
}
