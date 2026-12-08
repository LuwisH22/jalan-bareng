import type { ReceiptLine } from './receiptParse';
import type { LineAssignment } from './receiptSplit';

/** Who had what in Bagi menu, by line id. A line without an entry is unassigned. */
export type Assignments = Record<string, LineAssignment>;

/** A whole-number quantity above one makes a line countable by units; anything else is one item. */
export function unitsOf(line: Pick<ReceiptLine, 'qty'>): number {
  return line.qty !== null && Number.isInteger(line.qty) && line.qty > 1 ? line.qty : 1;
}

/** Multi-unit lines start with a units stepper, single items with an equal share. */
export function defaultMode(line: Pick<ReceiptLine, 'qty'>): LineAssignment['mode'] {
  return unitsOf(line) > 1 ? 'units' : 'equal';
}

function put(a: Assignments, lineId: string, mode: LineAssignment['mode'], portions: Record<string, number>): Assignments {
  const next = { ...a };
  const kept = Object.fromEntries(Object.entries(portions).filter(([, v]) => v > 0));
  if (Object.keys(kept).length === 0) delete next[lineId];
  else next[lineId] = { lineId, mode, portions: kept };
  return next;
}

/** Equal share: tapping adds the person to the line, tapping again takes them off. */
export function toggleEqual(a: Assignments, lineId: string, person: string): Assignments {
  const cur = a[lineId]?.mode === 'equal' ? a[lineId].portions : {};
  const portions = { ...cur };
  if ((portions[person] ?? 0) > 0) delete portions[person];
  else portions[person] = 1;
  return put(a, lineId, 'equal', portions);
}

/** Units: adds or removes units for one person, never past what is left of the line's quantity. */
export function stepUnits(a: Assignments, line: Pick<ReceiptLine, 'id' | 'qty'>, person: string, delta: number): Assignments {
  const cur = a[line.id]?.mode === 'units' ? a[line.id].portions : {};
  const used = Object.values(cur).reduce((s, v) => s + v, 0);
  const mine = cur[person] ?? 0;
  const next = Math.max(0, Math.min(mine + delta, mine + Math.max(0, unitsOf(line) - used)));
  return put(a, line.id, 'units', { ...cur, [person]: next });
}

/**
 * Switches a line between units and an equal share. Holders carry over to an equal share; back to
 * units each holder keeps one unit when there are enough, otherwise the line starts over.
 */
export function setLineMode(a: Assignments, line: Pick<ReceiptLine, 'id' | 'qty'>, mode: LineAssignment['mode']): Assignments {
  const cur = a[line.id];
  if (!cur || cur.mode === mode) return a;
  const holders = Object.keys(cur.portions).filter((p) => cur.portions[p] > 0);
  if (mode === 'equal') return put(a, line.id, 'equal', Object.fromEntries(holders.map((p) => [p, 1])));
  return holders.length <= unitsOf(line) ? put(a, line.id, 'units', Object.fromEntries(holders.map((p) => [p, 1]))) : put(a, line.id, 'units', {});
}

export function dropPerson(a: Assignments, person: string): Assignments {
  let next = a;
  for (const x of Object.values(a)) {
    if (person in x.portions) next = put(next, x.lineId, x.mode, { ...x.portions, [person]: 0 });
  }
  return next;
}

export function dropLine(a: Assignments, lineId: string): Assignments {
  const next = { ...a };
  delete next[lineId];
  return next;
}

/** One line in Bagi menu: who holds it and, for units, how many of its units are taken. */
export function lineState(
  line: Pick<ReceiptLine, 'qty'>,
  x: LineAssignment | undefined,
  people: string[],
): { assigned: boolean; used: number; qty: number; holders: string[] } {
  const qty = unitsOf(line);
  const holders = people.filter((p) => (x?.portions[p] ?? 0) > 0);
  if (!x) return { assigned: false, used: 0, qty, holders };
  if (x.mode === 'equal') return { assigned: holders.length > 0, used: holders.length > 0 ? qty : 0, qty, holders };
  const used = holders.reduce((s, p) => s + x.portions[p], 0);
  return { assigned: used === qty, used, qty, holders };
}

/** Integers for values nums[k] / den summing to `total`: floors, leftovers to the largest remainders, ties to the earlier. */
function largestRemainder(nums: number[], den: number, total: number): number[] {
  const floors = nums.map((n) => Math.floor(n / den));
  let left = total - floors.reduce((s, v) => s + v, 0);
  const order = nums.map((_, k) => k).sort((p, q) => (nums[q] % den) - (nums[p] % den) || p - q);
  for (const k of order) {
    if (left <= 0) break;
    if (nums[k] % den === 0) continue;
    floors[k]++;
    left--;
  }
  return floors;
}

/**
 * Running item totals per person while Bagi menu is open, before tax, service and discount. A fully
 * taken line splits exactly like splitReceipt does (ties to the earlier person); a part-taken units line
 * charges the taken units rounded down.
 */
export function itemTotals(lines: ReceiptLine[], a: Assignments, people: string[]): Record<string, number> {
  const out: Record<string, number> = Object.fromEntries(people.map((p) => [p, 0]));
  for (const line of lines) {
    const x = a[line.id];
    if (!x) continue;
    const st = lineState(line, x, people);
    if (st.holders.length === 0) continue;
    const weights = people.map((p) => (st.holders.includes(p) ? (x.mode === 'units' ? x.portions[p] : 1) : 0));
    const den = x.mode === 'units' ? st.qty : st.holders.length;
    const nums = weights.map((w) => line.amountMinor * w);
    const parts = st.assigned ? largestRemainder(nums, den, line.amountMinor) : nums.map((n) => Math.floor(n / den));
    people.forEach((p, k) => (out[p] += parts[k]));
  }
  return out;
}
