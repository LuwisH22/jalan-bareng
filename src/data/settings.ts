import { addDoc, collection, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { getDb } from '../firebase/app';
import type { NotifyChannel } from './types';

export function setNotifyChannel(uid: string, channel: NotifyChannel) {
  return setDoc(doc(getDb(), 'users', uid), { notifyChannel: channel }, { merge: true });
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
