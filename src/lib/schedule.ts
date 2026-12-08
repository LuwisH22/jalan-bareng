import type { ItemStatus } from '../data/types';
import { formatClock, formatDateShort } from './time';

type Slot = { title: string; date: string; startLocal: string | null; status: ItemStatus };

function when(s: Slot): string {
  return s.startLocal ? `${formatDateShort(s.date)}, ${formatClock(s.startLocal)}` : formatDateShort(s.date);
}

/**
 * Text for a change worth notifying people about, or null when nothing meaningful moved.
 * Only items that are or were Fix count; ideas (Wacana) change freely.
 */
export function describeScheduleChange(before: Slot | null, after: Slot): string | null {
  if (!before) return null;
  const t = after.title;
  if (before.status !== 'batal' && after.status === 'batal' && before.status === 'fix') return `"${t}" dibatalkan`;
  if (before.status !== 'fix' && after.status === 'fix') return `"${t}" jadi Fix: ${when(after)}`;
  if (before.status !== 'fix' || after.status !== 'fix') return null;
  if (before.date !== after.date) return `"${t}" pindah ke ${when(after)}`;
  if (before.startLocal !== after.startLocal) {
    return after.startLocal ? `Jam "${t}" pindah ke ${formatClock(after.startLocal)}` : `Jam "${t}" dikosongkan`;
  }
  return null;
}

type Timed = { status: ItemStatus; startAt: { toMillis(): number } | null };

/**
 * The plan that starts soonest after now, by absolute start (each item's startAt already
 * accounts for its own zone). Manual order on the day does not matter here.
 */
export function nextUpcoming<T extends Timed>(items: T[], nowMs: number): T | null {
  let best: T | null = null;
  for (const i of items) {
    if (i.status === 'batal' || !i.startAt) continue;
    const ms = i.startAt.toMillis();
    if (ms > nowMs && (!best || ms < best.startAt!.toMillis())) best = i;
  }
  return best;
}
