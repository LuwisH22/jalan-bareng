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
import { isLinkInvite, type EmailInvite, type Invite, type InviteRole, type LinkInvite, type LinkUses } from './types';

export const INVITE_DAYS = 7;

/** Ids are made on the device, so the link can be shown even while the write waits for signal. */
export function newInviteId(tripId: string): string {
  return doc(collection(getDb(), 'trips', tripId, 'invites')).id;
}

function expiry() {
  return Timestamp.fromMillis(Date.now() + INVITE_DAYS * 86400000);
}

/** An invite for one address. With `mail`, the Apps Script worker emails it on its next run. */
export async function createInvite(
  tripId: string,
  inviteId: string,
  tripName: string,
  email: string,
  role: InviteRole,
  createdBy: string,
  mail = false,
): Promise<void> {
  const ref = doc(getDb(), 'trips', tripId, 'invites', inviteId);
  const invite: Omit<EmailInvite, 'createdAt'> & { createdAt: unknown } = {
    emailLower: normalizeEmail(email),
    role,
    tripName,
    createdBy,
    createdAt: serverTimestamp(),
    expiresAt: expiry(),
    status: 'pending',
    acceptedBy: null,
    acceptedAt: null,
    emailRequested: mail,
  };
  await setDoc(ref, invite);
}

/** A link with no address, shared by chat. It is never mailed. */
export async function createLinkInvite(
  tripId: string,
  inviteId: string,
  tripName: string,
  uses: LinkUses,
  role: InviteRole,
  createdBy: string,
): Promise<void> {
  const ref = doc(getDb(), 'trips', tripId, 'invites', inviteId);
  const invite: Omit<LinkInvite, 'createdAt'> & { createdAt: unknown } = {
    kind: 'link',
    uses,
    role,
    tripName,
    createdBy,
    createdAt: serverTimestamp(),
    expiresAt: expiry(),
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
  return updateDoc(doc(getDb(), 'trips', tripId, 'invites', inviteId), { expiresAt: expiry() });
}

/**
 * Membership and the invite flip are one batch; the Rules reject either half alone. A group link stays
 * open, so joining through it writes the membership only.
 */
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
  if (!(isLinkInvite(invite) && invite.uses === 'many')) {
    batch.update(doc(db, 'trips', tripId, 'invites', inviteId), {
      status: 'accepted',
      acceptedBy: user.uid,
      acceptedAt: serverTimestamp(),
    });
  }
  await batch.commit();
}

/** What the owner sees for an invite: the address, or which kind of link. */
export function inviteTitle(i: Invite): string {
  if (!isLinkInvite(i)) return i.emailLower;
  return i.uses === 'once' ? 'Tautan sekali pakai' : 'Tautan grup';
}
