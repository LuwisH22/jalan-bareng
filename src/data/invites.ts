import {
  collection,
  doc,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { getDb } from '../firebase/app';
import { normalizeEmail } from '../lib/email';
import { displayNameFor } from './trips';
import type { Invite, Role } from './types';

export const INVITE_DAYS = 7;

/** Ids are made on the device, so the link can be shown even while the write waits for signal. */
export function newInviteId(tripId: string): string {
  return doc(collection(getDb(), 'trips', tripId, 'invites')).id;
}

export async function createInvite(
  tripId: string,
  inviteId: string,
  tripName: string,
  email: string,
  role: Exclude<Role, 'owner'>,
  createdBy: string,
): Promise<void> {
  const ref = doc(getDb(), 'trips', tripId, 'invites', inviteId);
  const invite: Omit<Invite, 'createdAt'> & { createdAt: unknown } = {
    emailLower: normalizeEmail(email),
    role,
    tripName,
    createdBy,
    createdAt: serverTimestamp(),
    expiresAt: Timestamp.fromMillis(Date.now() + INVITE_DAYS * 86400000),
    status: 'pending',
    acceptedBy: null,
    acceptedAt: null,
    emailRequested: false,
  };
  await setDoc(ref, invite);
}

export function inviteLink(tripId: string, inviteId: string): string {
  return `${location.origin}/undangan/${tripId}/${inviteId}`;
}

export function revokeInvite(tripId: string, inviteId: string) {
  return updateDoc(doc(getDb(), 'trips', tripId, 'invites', inviteId), { status: 'revoked' });
}

/** The Apps Script worker sends the email on its next run and stamps emailSentAt. */
export function requestInviteEmail(tripId: string, inviteId: string) {
  return updateDoc(doc(getDb(), 'trips', tripId, 'invites', inviteId), { emailRequested: true });
}

export function renewInvite(tripId: string, inviteId: string) {
  return updateDoc(doc(getDb(), 'trips', tripId, 'invites', inviteId), {
    expiresAt: Timestamp.fromMillis(Date.now() + INVITE_DAYS * 86400000),
  });
}

/** Membership and the invite flip are one batch; the Rules reject either half alone. */
export async function acceptInvite(tripId: string, inviteId: string, invite: Invite, user: User) {
  const db = getDb();
  const batch = writeBatch(db);
  batch.set(doc(db, 'trips', tripId, 'members', user.uid), {
    uid: user.uid,
    email: normalizeEmail(user.email ?? ''),
    displayName: displayNameFor(user),
    role: invite.role,
    rsvp: 'ikut',
    checkin: null,
    checkinAt: null,
    joinedAt: serverTimestamp(),
    inviteId,
  });
  batch.update(doc(db, 'trips', tripId, 'invites', inviteId), {
    status: 'accepted',
    acceptedBy: user.uid,
    acceptedAt: serverTimestamp(),
  });
  await batch.commit();
}
