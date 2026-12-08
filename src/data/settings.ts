import { addDoc, collection, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { getDb } from '../firebase/app';
import { normalizeEmail } from '../lib/email';
import type { NotifyChannel } from './types';

export function setNotifyChannel(uid: string, channel: NotifyChannel) {
  return setDoc(doc(getDb(), 'users', uid), { notifyChannel: channel }, { merge: true });
}

/**
 * Keeps the account's name and email current in its own profile, for the Admin aplikasi list.
 * A merge: notifyChannel and anything else in the doc stay as they are; an empty name is not written.
 */
export function saveOwnProfile(user: User) {
  const displayName = user.displayName?.trim();
  return setDoc(
    doc(getDb(), 'users', user.uid),
    { emailLower: normalizeEmail(user.email ?? ''), ...(displayName ? { displayName } : {}) },
    { merge: true },
  );
}

/** Picked up by the reminder worker on its next run; it sends only to this one member. */
export function requestTestSend(tripId: string, targetUid: string, channel: Exclude<NotifyChannel, 'off'>, requestedBy: string) {
  return addDoc(collection(getDb(), 'trips', tripId, 'testSends'), {
    targetUid,
    channel,
    requestedBy,
    createdAt: serverTimestamp(),
  });
}
