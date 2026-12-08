import { collection, deleteField, doc, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore';
import { getDb } from '../firebase/app';
import { stalePaid } from '../lib/prep';
import type { Actor } from './items';
import type { Booking, PayDetail } from './types';

/** Ticket fields come from the old booking form; shares are minor units per selected member. */
export type RequiredBookingInput = Pick<
  Booking,
  'type' | 'title' | 'ref' | 'startAt' | 'endAt' | 'checkInAt' | 'tz' | 'address' | 'mapsUrl' | 'driveUrl' | 'notes'
> & {
  payerUid: string;
  currency: string;
  shares: Record<string, number>;
};

const bookingRef = (tripId: string, id: string) => doc(getDb(), 'trips', tripId, 'bookings', id);
const payRef = (tripId: string, id: string) => doc(getDb(), 'trips', tripId, 'bookings', id, 'private', 'pay');

/**
 * Booking and its private pay detail in one batch. `pay` null leaves an existing pay doc as it is;
 * `{ account: '', note: '' }` clears it. On edit, `before.paid` entries of members no longer
 * selected are dropped in the same write; everyone else keeps their paid mark.
 */
export function saveRequiredBooking(
  tripId: string,
  id: string | null,
  input: RequiredBookingInput,
  pay: PayDetail | null,
  actor: Actor,
  before?: Pick<Booking, 'paid'>,
) {
  const db = getDb();
  const batch = writeBatch(db);
  const ref = id ? bookingRef(tripId, id) : doc(collection(db, 'trips', tripId, 'bookings'));
  // forUids mirrors the shares so the Booking tab still shows who it is for.
  const fields = { ...input, forUids: Object.keys(input.shares), required: true, updatedAt: serverTimestamp() };
  if (id) {
    const drop = Object.fromEntries(stalePaid(before?.paid, input.shares).map((uid) => [`paid.${uid}`, deleteField()]));
    batch.update(ref, { ...fields, ...drop });
  } else {
    batch.set(ref, { ...fields, paid: {}, createdBy: actor.uid });
  }
  if (pay) batch.set(payRef(tripId, ref.id), { account: pay.account, note: pay.note ?? '' });
  return batch.commit();
}

export function deleteRequiredBooking(tripId: string, id: string) {
  const batch = writeBatch(getDb());
  batch.delete(payRef(tripId, id));
  batch.delete(bookingRef(tripId, id));
  return batch.commit();
}

/** One field path per member, so two managers ticking different people never overwrite each other. */
export function setPaid(tripId: string, bookingId: string, uid: string, paid: boolean, actor: Actor) {
  return updateDoc(bookingRef(tripId, bookingId), {
    [`paid.${uid}`]: paid ? { at: serverTimestamp(), by: actor.uid } : deleteField(),
    updatedAt: serverTimestamp(),
  });
}

export function setPrepRequired(tripId: string, on: boolean) {
  return updateDoc(doc(getDb(), 'trips', tripId), { prepRequired: on });
}
