import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import { getDb } from '../firebase/app';
import { zonedToInstant } from '../lib/time';
import type { Actor } from './items';
import type { AlbumLink, Booking, BudgetLine, Expense, Poll, Task } from './types';

const col = (tripId: string, name: string) => collection(getDb(), 'trips', tripId, name);
const ref = (tripId: string, name: string, id: string) => doc(getDb(), 'trips', tripId, name, id);

export function toTimestamp(date: string, time: string, tz: string): Timestamp | null {
  return date && time ? Timestamp.fromDate(zonedToInstant(date, time, tz)) : null;
}

/* Bookings --------------------------------------------------------------- */

export type BookingInput = Omit<Booking, 'createdBy'>;

export function saveBooking(tripId: string, id: string | null, input: BookingInput, actor: Actor) {
  if (id) return updateDoc(ref(tripId, 'bookings', id), { ...input });
  return addDoc(col(tripId, 'bookings'), { ...input, createdBy: actor.uid });
}

export function deleteBooking(tripId: string, id: string) {
  return deleteDoc(ref(tripId, 'bookings', id));
}

/* Tasks (shared) ------------------------------------------------------------ */

export function addTask(tripId: string, input: Pick<Task, 'title' | 'assigneeUid' | 'dueDate'>, actor: Actor) {
  return addDoc(col(tripId, 'tasks'), {
    ...input,
    title: input.title.trim(),
    done: false,
    doneBy: null,
    doneAt: null,
    createdBy: actor.uid,
    createdAt: serverTimestamp(),
  });
}

export function setTaskDone(tripId: string, id: string, done: boolean, actor: Actor) {
  return updateDoc(ref(tripId, 'tasks', id), { done, doneBy: done ? actor.uid : null, doneAt: done ? serverTimestamp() : null });
}

export function deleteTask(tripId: string, id: string) {
  return deleteDoc(ref(tripId, 'tasks', id));
}

/* Polls --------------------------------------------------------------------- */

export function createPoll(tripId: string, input: Pick<Poll, 'question' | 'kind' | 'options'>, actor: Actor) {
  return addDoc(col(tripId, 'polls'), {
    ...input,
    status: 'open',
    createdBy: actor.uid,
    createdAt: serverTimestamp(),
    insertedItemId: null,
  });
}

export function setVote(tripId: string, pollId: string, uid: string, optionIds: string[]) {
  const r = doc(getDb(), 'trips', tripId, 'polls', pollId, 'votes', uid);
  return optionIds.length ? setDoc(r, { uid, optionIds }) : deleteDoc(r);
}

export function closePoll(tripId: string, pollId: string) {
  return updateDoc(ref(tripId, 'polls', pollId), { status: 'closed' });
}

export function deletePoll(tripId: string, pollId: string) {
  return deleteDoc(ref(tripId, 'polls', pollId));
}

/* Money ---------------------------------------------------------------------- */

export type ExpenseInput = Omit<Expense, 'createdBy' | 'version' | 'updatedAt'>;

export class EditConflict extends Error {
  constructor(public latestBy: string) {
    super('conflict');
  }
}

export function createExpense(tripId: string, input: ExpenseInput, actor: Actor) {
  return addDoc(col(tripId, 'expenses'), { ...input, createdBy: actor.uid, version: 1, updatedAt: serverTimestamp() });
}

/**
 * Optimistic concurrency: the edit only lands if nobody saved since the form was opened.
 * The Rules also require version to advance by exactly one.
 */
export async function updateExpense(tripId: string, id: string, baseVersion: number, input: ExpenseInput, actor: Actor) {
  const db = getDb();
  await runTransaction(db, async (tx) => {
    const r = ref(tripId, 'expenses', id);
    const snap = await tx.get(r);
    if (!snap.exists()) throw new EditConflict('');
    const current = snap.data() as Expense & { updatedBy?: string };
    if (current.version !== baseVersion) throw new EditConflict(current.updatedBy ?? '');
    tx.update(r, { ...input, version: baseVersion + 1, updatedAt: serverTimestamp(), updatedBy: actor.uid });
  });
}

export function deleteExpense(tripId: string, id: string) {
  return deleteDoc(ref(tripId, 'expenses', id));
}

export function recordSettlement(tripId: string, s: { fromUid: string; toUid: string; amountMinor: number; currency: string }, actor: Actor) {
  return addDoc(col(tripId, 'settlements'), {
    ...s,
    status: 'dicatat',
    createdBy: actor.uid,
    createdAt: serverTimestamp(),
    confirmedAt: null,
  });
}

export function confirmSettlement(tripId: string, id: string) {
  return updateDoc(ref(tripId, 'settlements', id), { status: 'dikonfirmasi', confirmedAt: serverTimestamp() });
}

export function deleteSettlement(tripId: string, id: string) {
  return deleteDoc(ref(tripId, 'settlements', id));
}

export function addBudget(tripId: string, line: BudgetLine) {
  return addDoc(col(tripId, 'budget'), line);
}

export function deleteBudget(tripId: string, id: string) {
  return deleteDoc(ref(tripId, 'budget', id));
}

/* Album -------------------------------------------------------------------- */

export function addAlbum(tripId: string, input: Pick<AlbumLink, 'date' | 'title' | 'driveUrl'>, actor: Actor) {
  return addDoc(col(tripId, 'albums'), { ...input, createdBy: actor.uid, createdAt: serverTimestamp() });
}

export function deleteAlbum(tripId: string, id: string) {
  return deleteDoc(ref(tripId, 'albums', id));
}

export function addHighlight(tripId: string, input: { date: string; text: string; driveUrl: string }, actor: Actor) {
  return addDoc(col(tripId, 'highlights'), { ...input, uid: actor.uid, name: actor.name, createdAt: serverTimestamp() });
}

export function deleteHighlight(tripId: string, id: string) {
  return deleteDoc(ref(tripId, 'highlights', id));
}
