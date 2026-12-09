import type { Obligation } from './prep';

/**
 * One member's transfers to one payer, in one currency, to one account: what "Bayar ke <payer>" pays
 * in a single transfer, and what a trip admin marks Lunas in one go.
 */

/** A booking's pay doc as far as the viewer knows it: 'unknown' while loading, denied or offline. */
export type AccountInfo = { status: 'ok' | 'missing' | 'unknown'; account: string; note: string };

export type PayGroup = {
  key: string;
  uid: string;
  payerUid: string;
  currency: string;
  /** Every share in the group, paid or not, in obligation order. */
  items: Obligation[];
  unpaid: Obligation[];
  totalMinor: number;
  unpaidMinor: number;
};

/**
 * The account part of a group key. Numbers compare without spaces, dots or dashes. A pay doc saved
 * without a number is 'none'. One the viewer cannot read is '*': those merge with each other (by
 * payer and currency, which is all that is known) but never with a known account.
 */
export function accountKey(a: AccountInfo | undefined): string {
  if (!a || a.status === 'unknown') return '*';
  const n = a.account.replace(/[\s.-]/g, '').toLowerCase();
  return n ? `acct:${n}` : 'none';
}

export function payGroups(
  obs: Obligation[],
  memberUids: string[],
  payerOf: (bookingId: string) => string | null,
  accountOf: (bookingId: string) => AccountInfo | undefined,
): PayGroup[] {
  const groups = new Map<string, PayGroup>();
  for (const o of obs) {
    const payerUid = payerOf(o.bookingId) ?? '';
    const key = [o.uid, payerUid, o.currency, accountKey(accountOf(o.bookingId))].join('|');
    let g = groups.get(key);
    if (!g) {
      g = { key, uid: o.uid, payerUid, currency: o.currency, items: [], unpaid: [], totalMinor: 0, unpaidMinor: 0 };
      groups.set(key, g);
    }
    g.items.push(o);
    g.totalMinor += o.amountMinor;
    if (!o.paid) {
      g.unpaid.push(o);
      g.unpaidMinor += o.amountMinor;
    }
  }
  const rank = (uid: string) => {
    const i = memberUids.indexOf(uid);
    return i < 0 ? memberUids.length : i;
  };
  // Stable: within a member, groups keep the order of their first booking.
  return [...groups.values()].sort((a, b) => rank(a.uid) - rank(b.uid));
}
