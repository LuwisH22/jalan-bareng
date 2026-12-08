import type { SnapStatus } from '../data/store';
import type { Booking, PayDetail, Trip, WithId } from '../data/types';
import type { TripPhase } from './time';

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

export type GateAction = 'loading' | 'redirect' | 'open';

/** How long an online phone waits for the server before its cached bookings decide the gate. */
export const SERVER_WAIT_MS = 8000;

/** `phase` is tripPhase(trip, now); `serverWaitOver` turns true SERVER_WAIT_MS after Home opened. */
export type GateContext = { phase: TripPhase; serverWaitOver: boolean };

/**
 * What Home does with the Persiapan gate. The gate holds only before departure: from the meetup on,
 * Home is open whatever is still unpaid. A cache-only snapshot that says "not done" may be an older
 * copy on a trusted phone, so while online it waits for the server, for SERVER_WAIT_MS at most; then,
 * and always offline, the cache decides. A failed read never waits forever: it redirects as before.
 */
export function gateAction(prep: PrepStatus, bookingsStatus: SnapStatus, online: boolean, ctx: GateContext): GateAction {
  if (!prep.applies || ctx.phase !== 'sebelum') return 'open';
  const failed = bookingsStatus === 'denied' || bookingsStatus === 'error';
  if (prep.loading && !failed) return 'loading';
  if (prep.complete) return 'open';
  if (bookingsStatus === 'cache' && online && !ctx.serverWaitOver) return 'loading';
  return 'redirect';
}

/**
 * Paid entries an edit removes in the same write: members no longer selected, and members newly
 * added (a mark left over from before was not for this amount). Everyone else keeps theirs.
 */
export function paidToClear(before: Pick<Booking, 'paid' | 'shares'>, shares: Record<string, number>): string[] {
  const had = before.shares ?? {};
  const gone = Object.keys(before.paid ?? {}).filter((uid) => !(uid in shares));
  const added = Object.keys(shares).filter((uid) => !(uid in had));
  return [...new Set([...gone, ...added])];
}

/** Ticket fields from the booking model; legacy bookings carry the same ones. */
export type TicketFields = Pick<
  Booking,
  'type' | 'title' | 'ref' | 'startAt' | 'endAt' | 'checkInAt' | 'tz' | 'address' | 'mapsUrl' | 'driveUrl' | 'notes'
>;
/** Who paid and who owes what, in minor units. Present only when the booking is Perlu dibayar. */
export type PaySplit = { payerUid: string; currency: string; shares: Record<string, number> };
export type BookingSave = TicketFields & { forUids: string[]; split: PaySplit | null };

/**
 * What a Persiapan save writes (timestamps and createdBy are added by the data layer). `before` is
 * null for a new booking. Perlu dibayar on: payer, currency and shares, forUids mirroring the shares,
 * required true. Off: the ticket fields, forUids and required false; any stored payer, shares and
 * paid marks are left as they are (they no longer count anywhere) so switching back restores them.
 */
export function bookingWrite(
  input: BookingSave,
  before: Pick<Booking, 'paid' | 'shares'> | null,
): { fields: Record<string, unknown>; clearPaid: string[] } {
  const { split, forUids, ...ticket } = input;
  if (!split) return { fields: { ...ticket, forUids, required: false }, clearPaid: [] };
  const fields: Record<string, unknown> = { ...ticket, ...split, forUids: Object.keys(split.shares), required: true };
  // A new booking, or an older one without a paid map, starts with nothing paid.
  if (!before || !before.paid) return { fields: { ...fields, paid: {} }, clearPaid: [] };
  return { fields, clearPaid: paidToClear(before, split.shares) };
}

export type PayLoadStatus = 'idle' | 'loading' | 'ok' | 'missing' | 'denied' | 'error';

/** Editing a booking: the pay fields open only once the stored detail is known (loaded or absent). */
export function payEditable(isEdit: boolean, status: PayLoadStatus): boolean {
  return !isEdit || status === 'ok' || status === 'missing';
}

/**
 * What the booking sheet sends as `pay`. null leaves the stored pay doc unchanged, so a detail that
 * failed to load is never overwritten with blanks. A new booking sends pay only when something was typed.
 */
export function payToSend(isEdit: boolean, status: PayLoadStatus, typed: PayDetail | null): PayDetail | null {
  if (!isEdit) return typed && (typed.account || typed.note) ? typed : null;
  return payEditable(isEdit, status) ? typed : null;
}
