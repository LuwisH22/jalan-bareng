import { collection, deleteField, doc, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore';
import { getDb } from '../firebase/app';
import { bookingWrite, type BookingSave } from '../lib/prep';
import type { Actor } from './items';
import type { Booking, PayDetail, WithId } from './types';

const bookingRef = (tripId: string, id: string) => doc(getDb(), 'trips', tripId, 'bookings', id);
const payRef = (tripId: string, id: string) => doc(getDb(), 'trips', tripId, 'bookings', id, 'private', 'pay');

/**
 * A Persiapan booking and its private pay detail in one batch; see bookingWrite for the fields.
 * `pay` null leaves an existing pay doc as it is; `{ account: '', note: '' }` clears it. Pay is only
 * written for a booking that is Perlu dibayar. On edit, paid marks of removed and newly added members
 * go in the same write; everyone else keeps theirs.
 */
export function savePrepBooking(
  tripId: string,
  existing: WithId<Pick<Booking, 'paid' | 'shares'>> | null,
  input: BookingSave,
  pay: PayDetail | null,
  actor: Actor,
) {
  const db = getDb();
  const batch = writeBatch(db);
  const ref = existing ? bookingRef(tripId, existing.id) : doc(collection(db, 'trips', tripId, 'bookings'));
  const { fields, clearPaid } = bookingWrite(input, existing);
  if (existing) {
    const drop = Object.fromEntries(clearPaid.map((uid) => [`paid.${uid}`, deleteField()]));
    batch.update(ref, { ...fields, ...drop, updatedAt: serverTimestamp() });
  } else {
    batch.set(ref, { ...fields, createdBy: actor.uid, updatedAt: serverTimestamp() });
  }
  if (pay && input.split) batch.set(payRef(tripId, ref.id), { account: pay.account, note: pay.note ?? '' });
  return batch.commit();
}

/** Removes the booking and its pay detail (if any) together. */
export function deletePrepBooking(tripId: string, id: string) {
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

/** Owner only (Rules agree): turning it on can lock Home, turning it off opens it. */
export function setPrepRequired(tripId: string, on: boolean) {
  return updateDoc(doc(getDb(), 'trips', tripId), { prepRequired: on });
}
