import {
  collection,
  doc,
  serverTimestamp,
  Timestamp,
  writeBatch,
  type WriteBatch,
} from 'firebase/firestore';
import { getDb } from '../firebase/app';
import { describeScheduleChange } from '../lib/schedule';
import { zonedToInstant } from '../lib/time';
import type { Item, ItemStatus, WithId } from './types';

export type Actor = { uid: string; name: string };

export type ItemInput = {
  title: string;
  date: string;
  startLocal: string | null;
  endLocal: string | null;
  tz: string;
  location: string;
  mapsUrl: string;
  notes: string;
  status: ItemStatus;
};

function startAt(date: string, startLocal: string | null, tz: string) {
  return startLocal ? Timestamp.fromDate(zonedToInstant(date, startLocal, tz)) : null;
}

function logActivity(batch: WriteBatch, tripId: string, actor: Actor, itemId: string | null, summary: string) {
  batch.set(doc(collection(getDb(), 'trips', tripId, 'activity')), {
    uid: actor.uid,
    name: actor.name,
    itemId,
    summary,
    at: serverTimestamp(),
  });
}

function noteChange(batch: WriteBatch, tripId: string, actor: Actor, itemId: string, version: number, summary: string) {
  batch.set(doc(collection(getDb(), 'trips', tripId, 'notices')), {
    kind: 'schedule_change',
    itemId,
    version,
    summary,
    createdBy: actor.uid,
    createdAt: serverTimestamp(),
  });
}

export async function createItem(tripId: string, input: ItemInput, order: number, actor: Actor): Promise<string> {
  const db = getDb();
  const ref = doc(collection(db, 'trips', tripId, 'items'));
  const batch = writeBatch(db);
  batch.set(ref, {
    ...input,
    title: input.title.trim(),
    order,
    startAt: startAt(input.date, input.startLocal, input.tz),
    version: 1,
    updatedBy: actor.uid,
    updatedAt: serverTimestamp(),
  });
  logActivity(batch, tripId, actor, ref.id, `${actor.name} menambah "${input.title.trim()}"`);
  await batch.commit();
  return ref.id;
}

/**
 * Writes only the fields that changed, so two people editing different fields of the same
 * activity both keep their edit. Time, day and status changes bump the version that reminders key on.
 */
export async function updateItem(
  tripId: string,
  before: WithId<Item>,
  input: ItemInput & { order?: number },
  actor: Actor,
) {
  const db = getDb();
  const changed: Record<string, unknown> = {};
  (Object.keys(input) as (keyof typeof input)[]).forEach((k) => {
    if (input[k] !== before[k as keyof Item]) changed[k] = input[k];
  });
  if (Object.keys(changed).length === 0) return;
  const timing = 'date' in changed || 'startLocal' in changed || 'tz' in changed || 'status' in changed;
  const version = timing ? before.version + 1 : before.version;
  if ('date' in changed || 'startLocal' in changed || 'tz' in changed) {
    changed.startAt = startAt(input.date, input.startLocal, input.tz);
  }
  if (timing) changed.version = version;
  changed.updatedBy = actor.uid;
  changed.updatedAt = serverTimestamp();

  const batch = writeBatch(db);
  batch.update(doc(db, 'trips', tripId, 'items', before.id), changed);
  const meaningful = describeScheduleChange(before, input);
  logActivity(batch, tripId, actor, before.id, meaningful ? `${actor.name}: ${meaningful}` : `${actor.name} mengubah "${input.title}"`);
  if (meaningful) noteChange(batch, tripId, actor, before.id, version, meaningful);
  await batch.commit();
}

export async function moveItem(tripId: string, item: WithId<Item>, date: string, order: number, actor: Actor) {
  if (date === item.date) {
    const db = getDb();
    const batch = writeBatch(db);
    batch.update(doc(db, 'trips', tripId, 'items', item.id), { order, updatedBy: actor.uid, updatedAt: serverTimestamp() });
    await batch.commit();
    return;
  }
  await updateItem(tripId, item, { ...pick(item), date, order }, actor);
}

export function pick(item: Item): ItemInput {
  return {
    title: item.title,
    date: item.date,
    startLocal: item.startLocal,
    endLocal: item.endLocal,
    tz: item.tz,
    location: item.location,
    mapsUrl: item.mapsUrl,
    notes: item.notes,
    status: item.status,
  };
}

export async function deleteItem(tripId: string, item: WithId<Item>, actor: Actor) {
  const db = getDb();
  const batch = writeBatch(db);
  batch.delete(doc(db, 'trips', tripId, 'items', item.id));
  logActivity(batch, tripId, actor, item.id, `${actor.name} menghapus "${item.title}"`);
  if (item.status === 'fix') noteChange(batch, tripId, actor, item.id, item.version + 1, `"${item.title}" dihapus dari jadwal`);
  await batch.commit();
}

export async function addComment(tripId: string, itemId: string, actor: Actor, text: string) {
  const db = getDb();
  const batch = writeBatch(db);
  batch.set(doc(collection(db, 'trips', tripId, 'items', itemId, 'comments')), {
    authorUid: actor.uid,
    authorName: actor.name,
    text: text.trim(),
    at: serverTimestamp(),
  });
  await batch.commit();
}

export async function deleteComment(tripId: string, itemId: string, commentId: string) {
  const db = getDb();
  const batch = writeBatch(db);
  batch.delete(doc(db, 'trips', tripId, 'items', itemId, 'comments', commentId));
  await batch.commit();
}
