import type { Booking } from '../data/types';

/** Punyaku: the booking is for me, I owe a share of it, or I paid for it. */
export function isMine(b: Pick<Booking, 'forUids' | 'payerUid' | 'shares'>, uid: string): boolean {
  return b.forUids.includes(uid) || b.payerUid === uid || (b.shares ? uid in b.shares : false);
}

/** Own payment state only: shown for required bookings where this member owes something to someone else. */
export function ownPayState(b: Pick<Booking, 'required' | 'payerUid' | 'shares' | 'paid'>, uid: string): 'Lunas' | 'Belum' | null {
  if (!b.required || b.payerUid === uid) return null;
  if (!((b.shares?.[uid] ?? 0) > 0)) return null;
  return b.paid?.[uid] ? 'Lunas' : 'Belum';
}
