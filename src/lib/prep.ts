import type { Booking, Trip, WithId } from '../data/types';

/** One member's share of one required booking that they still have to transfer to the payer. */
export type Obligation = {
  bookingId: string;
  title: string;
  uid: string;
  amountMinor: number;
  currency: string;
  paid: boolean;
};

export type PrepStatus = {
  applies: boolean;
  loading: boolean;
  requiredCount: number;
  paid: number;
  total: number;
  complete: boolean;
};

export function requiredBookings<B extends WithId<Booking>>(bookings: B[]): B[] {
  return bookings
    .filter((b) => b.required === true)
    .sort((a, b) => a.title.localeCompare(b.title, 'id') || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Who owes what, from the live booking data only: required bookings, a positive share, a current
 * member, and never the payer (they cover their own share). Ordered by booking title, then member order.
 */
export function obligations(bookings: WithId<Booking>[], memberUids: string[]): Obligation[] {
  const out: Obligation[] = [];
  for (const b of requiredBookings(bookings)) {
    const shares = b.shares ?? {};
    for (const uid of memberUids) {
      const amount = shares[uid];
      if (!(amount > 0) || uid === b.payerUid) continue;
      out.push({
        bookingId: b.id,
        title: b.title,
        uid,
        amountMinor: amount,
        currency: b.currency ?? 'IDR',
        paid: Boolean(b.paid?.[uid]),
      });
    }
  }
  return out;
}

/** Home opens once at least one required booking exists and every obligation is marked paid. */
export function prepStatus(trip: Trip, bookings: WithId<Booking>[] | undefined, memberUids: string[]): PrepStatus {
  const applies = trip.prepRequired === true;
  const loading = bookings === undefined;
  const list = bookings ?? [];
  const requiredCount = requiredBookings(list).length;
  const obs = obligations(list, memberUids);
  const paid = obs.filter((o) => o.paid).length;
  const total = obs.length;
  return { applies, loading, requiredCount, paid, total, complete: !applies || (requiredCount >= 1 && paid === total) };
}

/** Paid entries of members no longer selected; an edit removes them in the same write. */
export function stalePaid(paid: Booking['paid'], shares: Record<string, number>): string[] {
  return Object.keys(paid ?? {}).filter((uid) => !(uid in shares));
}
