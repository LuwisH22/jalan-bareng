import type { Expense, ExpenseItemsDoc } from '../data/types';
import { splitReceipt } from './receiptSplit';

// Rows of a saved expense as the detail, Review and the WhatsApp recap show them.

/** Guests of an expense by name (then id), each labelled "<name> (tamu)" so a namesake member stays distinct. */
export function guestRows(e: Pick<Expense, 'guests'>): { id: string; name: string; amountMinor: number }[] {
  return Object.entries(e.guests ?? {})
    .sort(([ia, a], [ib, b]) => a.name.localeCompare(b.name, 'id') || (ia < ib ? -1 : ia > ib ? 1 : 0))
    .map(([id, g]) => ({ id, name: `${g.name} (tamu)`, amountMinor: g.share }));
}

/**
 * One row per saved share with the exact saved minor units: members in the order the form saved them,
 * then any other share holder by name, then the guests (see guestRows).
 */
export function shareRows(
  e: Pick<Expense, 'shares' | 'participants' | 'guests'>,
  nameOf: (uid: string) => string,
): { id: string; name: string; amountMinor: number }[] {
  const listed = e.participants.filter((uid) => e.shares[uid] !== undefined);
  const rest = Object.keys(e.shares)
    .filter((uid) => !e.participants.includes(uid))
    .sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'id'));
  const members = [...new Set([...listed, ...rest])].map((uid) => ({ id: uid, name: nameOf(uid), amountMinor: e.shares[uid] }));
  return [...members, ...guestRows(e)];
}

/** The WhatsApp rows (see shareRows). `itemsOf` (an item split the viewer may read) adds each person's item labels. */
export function summaryRows(
  e: Pick<Expense, 'shares' | 'participants' | 'guests'>,
  nameOf: (uid: string | null | undefined) => string,
  itemsOf?: (id: string) => string[],
): { name: string; amountMinor: number; items?: string[] }[] {
  return shareRows(e, nameOf).map(({ id, name, amountMinor }) => {
    const items = itemsOf?.(id) ?? [];
    return items.length > 0 ? { name, amountMinor, items } : { name, amountMinor };
  });
}

/**
 * The checked receipt lines as saved, for showing the receipt itself: "2× Nasi Goreng" with the line
 * price, then discounts, tax and service (a discount as a negative amount).
 */
export function receiptLineRows(d: Pick<ExpenseItemsDoc, 'lines' | 'adjustments'>): { label: string; amountMinor: number }[] {
  const ADJ = { discount: 'Diskon', tax: 'Pajak', service: 'Servis' } as const;
  return [
    ...d.lines.map((l) => ({ label: (l.qty ?? 1) > 1 ? `${l.qty}× ${l.name}` : l.name, amountMinor: l.amountMinor })),
    ...d.adjustments.map((a) => ({
      label: a.mode === 'included' ? `${ADJ[a.kind]} (sudah termasuk)` : ADJ[a.kind],
      amountMinor: a.kind === 'discount' ? -a.amountMinor : a.amountMinor,
    })),
  ];
}

/**
 * Each person's items from a saved item breakdown, with their part of each item price (before tax,
 * service and discount). Null when the breakdown no longer splits to `totalMinor` exactly. A receipt
 * split equally (no assignments) has no per-person items: an empty map.
 */
export function itemsByPerson(
  d: ExpenseItemsDoc,
  totalMinor: number,
  people: string[],
): Record<string, { label: string; amountMinor: number }[]> | null {
  if (d.assignments.length === 0) return {};
  const r = splitReceipt({ lines: d.lines, assignments: d.assignments, adjustments: d.adjustments, totalMinor, people });
  if (!r.ok) return null;
  const lines = new Map(d.lines.map((l) => [l.id, l]));
  const byLine = new Map(d.assignments.map((a) => [a.lineId, a]));
  const out: Record<string, { label: string; amountMinor: number }[]> = {};
  for (const [person, parts] of Object.entries(r.items)) {
    out[person] = parts.map(({ lineId, amountMinor }) => {
      const line = lines.get(lineId)!;
      const a = byLine.get(lineId)!;
      let label = line.name;
      if (a.mode === 'units' && (line.qty ?? 1) > 1) label = `${a.portions[person]}× ${line.name}`;
      if (a.mode === 'equal') {
        const holders = Object.entries(a.portions).filter(([p, v]) => v > 0 && people.includes(p)).length;
        if (holders > 1) label = `${line.name} (dibagi ${holders})`;
      }
      return { label, amountMinor };
    });
  }
  return out;
}
