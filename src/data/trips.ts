import { statusPatch } from '../lib/status';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  increment,
  serverTimestamp,
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { getDb } from '../firebase/app';
import { normalizeEmail } from '../lib/email';
import { targetChange } from '../lib/target';
import { formatStub } from '../lib/time';
import { meetupInstant } from '../lib/tripForm';
import type { PhotoValue } from '../ui/PhotoField';
import { coverRef, mediaPayload } from './media';
import type { Checkin, ExtraCountdown, Role, Rsvp, Target, TargetKind, Trip } from './types';

export type TargetInput = {
  kind: TargetKind;
  date: string;
  time: string;
  tz: string;
  label: string;
  place: string;
  mapsUrl: string;
};

export type TripInput = {
  name: string;
  destination: string;
  tz: string;
  startDate: string;
  endDate: string;
  target: TargetInput;
  cover: Trip['cover'];
  /** New trips only: an already normalized group link, or null for none. */
  whatsappUrl?: string | null;
};

export function displayNameFor(user: User): string {
  return user.displayName?.trim() || (user.email ?? 'Teman').split('@')[0];
}

function targetFields(t: TargetInput) {
  return {
    kind: t.kind,
    at: Timestamp.fromDate(meetupInstant(t)),
    tz: t.tz,
    label: t.label.trim(),
    place: t.place.trim(),
    mapsUrl: t.mapsUrl.trim(),
  };
}

/**
 * Trip, the creator's owner membership and the optional cover photo land together, as the Rules
 * require. New trips use the gallery cover and the Persiapan flow; the legacy URL cover stays null.
 */
export async function createTrip(input: TripInput, user: User, cover: PhotoValue | null): Promise<string> {
  const db = getDb();
  const tripRef = doc(collection(db, 'trips'));
  const target: Target = { ...targetFields(input.target), version: 1 };
  const batch = writeBatch(db);
  batch.set(tripRef, {
    name: input.name.trim(),
    destination: input.destination.trim(),
    tz: input.tz,
    startDate: input.startDate,
    endDate: input.endDate,
    ownerUid: user.uid,
    archived: false,
    cover: null,
    ...(cover ? { coverPhoto: { version: Date.now(), width: cover.width, height: cover.height } } : {}),
    prepRequired: true,
    ...(input.whatsappUrl ? { whatsappUrl: input.whatsappUrl } : {}),
    target,
    extraCountdowns: [],
    fxRates: {},
    createdAt: serverTimestamp(),
  });
  batch.set(doc(db, 'trips', tripRef.id, 'members', user.uid), {
    uid: user.uid,
    email: normalizeEmail(user.email ?? ''),
    displayName: displayNameFor(user),
    role: 'owner',
    rsvp: 'ikut',
    checkin: null,
    checkinAt: null,
    joinedAt: serverTimestamp(),
    inviteId: null,
  });
  if (cover) batch.set(coverRef(tripRef.id), mediaPayload(cover, { uid: user.uid }));
  await batch.commit();
  return tripRef.id;
}

/**
 * Field-level update so a concurrent edit to other trip fields is not overwritten.
 * A changed time or place also leaves a notice for the reminder worker. Only a new time or
 * zone bumps the version, which gives the H-1 and one-hour reminders new delivery keys.
 */
export async function updateTarget(tripId: string, t: TargetInput, before: TargetInput, actor: { uid: string; name: string }) {
  const f = targetFields(t);
  const change = targetChange(before, t);
  const db = getDb();
  const batch = writeBatch(db);
  batch.update(doc(db, 'trips', tripId), {
    'target.kind': f.kind,
    'target.at': f.at,
    'target.tz': f.tz,
    'target.label': f.label,
    'target.place': f.place,
    'target.mapsUrl': f.mapsUrl,
    ...(change.rearm ? { 'target.version': increment(1) } : {}),
  });
  if (change.notify) {
    batch.set(doc(collection(db, 'trips', tripId, 'notices')), {
      kind: 'meetup_change',
      itemId: null,
      summary: `${actor.name} mengubah titik kumpul: ${formatStub(f.at.toDate(), f.tz)}${f.place ? ` di ${f.place}` : ''}`,
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
    });
  }
  await batch.commit();
}

export function updateTripInfo(
  tripId: string,
  info: Pick<Trip, 'name' | 'destination' | 'tz' | 'startDate' | 'endDate'>,
) {
  return updateDoc(doc(getDb(), 'trips', tripId), { ...info, name: info.name.trim(), destination: info.destination.trim() });
}

export function updateCover(tripId: string, cover: Trip['cover']) {
  return updateDoc(doc(getDb(), 'trips', tripId), { cover });
}

/** Managers only (Rules agree). null removes the link. */
export function setWhatsappUrl(tripId: string, url: string | null) {
  return updateDoc(doc(getDb(), 'trips', tripId), { whatsappUrl: url ?? deleteField() });
}

export function setExtraCountdowns(tripId: string, list: ExtraCountdown[]) {
  return updateDoc(doc(getDb(), 'trips', tripId), { extraCountdowns: list });
}

export function setFxRate(tripId: string, currency: string, rate: string | null) {
  return updateDoc(doc(getDb(), 'trips', tripId), { [`fxRates.${currency}`]: rate ?? '' });
}

export function setArchived(tripId: string, archived: boolean) {
  return updateDoc(doc(getDb(), 'trips', tripId), { archived });
}

export function setRsvp(tripId: string, uid: string, rsvp: Rsvp) {
  // Rules refuse 'tidak' with a check-in still set, so leaving the trip clears it in the same write.
  const data = rsvp === 'tidak' ? { rsvp, checkin: null, checkinAt: null } : { rsvp };
  return updateDoc(doc(getDb(), 'trips', tripId, 'members', uid), data);
}

export function setCheckin(tripId: string, uid: string, checkin: Checkin | null) {
  return updateDoc(doc(getDb(), 'trips', tripId, 'members', uid), {
    checkin,
    checkinAt: checkin ? serverTimestamp() : null,
  });
}

/** Rsvp and check-in in one write, so the pair is never half saved. checkinAt only moves when the check-in changed. */
export function saveStatus(tripId: string, uid: string, rsvp: Rsvp, checkin: Checkin | null, prevCheckin: Checkin | null) {
  return updateDoc(doc(getDb(), 'trips', tripId, 'members', uid), statusPatch(rsvp, checkin, prevCheckin));
}

export function setMemberName(tripId: string, uid: string, displayName: string) {
  return updateDoc(doc(getDb(), 'trips', tripId, 'members', uid), { displayName: displayName.trim() });
}

export function setRole(tripId: string, uid: string, role: Exclude<Role, 'owner'>) {
  return updateDoc(doc(getDb(), 'trips', tripId, 'members', uid), { role });
}

export function removeMember(tripId: string, uid: string) {
  return deleteDoc(doc(getDb(), 'trips', tripId, 'members', uid));
}
