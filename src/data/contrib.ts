import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { getDb } from '../firebase/app';
import { zonedToInstant } from '../lib/time';
import type { Actor } from './items';
import { mediaPayload, receiptRef, type PhotoBytes } from './media';
import type { AlbumLink, Booking, BudgetLine, Expense, ExpenseInput, ExpenseItemsDoc, ExpensePayDetail, Poll, Task } from './types';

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

export type { ExpenseInput };

export class EditConflict extends Error {
  constructor(public latestBy: string) {
    super('conflict');
  }
}

export function expensePayRef(tripId: string, expenseId: string) {
  return doc(getDb(), 'trips', tripId, 'expenses', expenseId, 'private', 'pay');
}

/** The receipt lines behind an item split; read and written like the receipt. */
export function expenseItemsRef(tripId: string, expenseId: string) {
  return doc(getDb(), 'trips', tripId, 'expenses', expenseId, 'private', 'items');
}

/** Private parts of an expense. 'keep' (edits only) leaves the stored doc as it is, null removes it. */
export type ExpensePayInput = { account: string; bank: string | null };
export type ExpenseExtras = { account: ExpensePayInput | null; receipt: PhotoBytes | null; items?: ExpenseItemsDoc | null };
export type ExpenseEditExtras = {
  account: ExpensePayInput | null | 'keep';
  receipt: PhotoBytes | null | 'keep';
  items?: ExpenseItemsDoc | null | 'keep';
};

/** The expense fields as written: no `guests` key at all when there are none (Firestore refuses undefined). */
function expenseFields(input: ExpenseInput): Omit<ExpenseInput, 'guests'> & { guests?: ExpenseInput['guests'] } {
  const { guests, ...rest } = input;
  return guests && Object.keys(guests).length > 0 ? { ...rest, guests } : rest;
}

/** The pay doc as stored: no `bank` key when none was given. */
function payDoc(p: ExpensePayInput): ExpensePayDetail {
  return p.bank ? { account: p.account, bank: p.bank } : { account: p.account };
}

/**
 * One batch: the expense with its hasReceipt/hasAccount flags and the private docs, so a receipt or
 * account never exists without its expense. An empty account writes no pay doc. The id is known before
 * the write settles, so the caller can find the saved expense afterwards.
 */
export function createExpense(tripId: string, input: ExpenseInput, actor: Actor, extras: ExpenseExtras): { id: string; write: Promise<void> } {
  const r = doc(col(tripId, 'expenses'));
  const batch = writeBatch(getDb());
  batch.set(r, {
    ...expenseFields(input),
    hasReceipt: extras.receipt !== null,
    ...(extras.receipt ? { receiptVersion: Date.now() } : {}),
    hasAccount: Boolean(extras.account),
    createdBy: actor.uid,
    version: 1,
    updatedAt: serverTimestamp(),
  });
  if (extras.account) batch.set(expensePayRef(tripId, r.id), payDoc(extras.account));
  if (extras.receipt) batch.set(receiptRef(tripId, r.id), mediaPayload(extras.receipt, actor));
  if (extras.items) batch.set(expenseItemsRef(tripId, r.id), extras.items);
  return { id: r.id, write: batch.commit() };
}

/**
 * Optimistic concurrency: the edit only lands if nobody saved since the form was opened.
 * The Rules also require version to advance by exactly one. The private docs change in the same
 * transaction, and the flags follow them.
 */
export async function updateExpense(
  tripId: string,
  id: string,
  baseVersion: number,
  input: ExpenseInput,
  actor: Actor,
  extras: ExpenseEditExtras = { account: 'keep', receipt: 'keep', items: 'keep' },
) {
  const db = getDb();
  await runTransaction(db, async (tx) => {
    const r = ref(tripId, 'expenses', id);
    const snap = await tx.get(r);
    if (!snap.exists()) throw new EditConflict('');
    const current = snap.data() as Expense & { updatedBy?: string };
    if (current.version !== baseVersion) throw new EditConflict(current.updatedBy ?? '');
    const flags: Partial<Expense> = {};
    // The account is the payer's: a new payer never inherits the old payer's number. The Rules refuse
    // a payer change that leaves the old pay doc in place, so it goes even when hasAccount says none.
    const account = extras.account === 'keep' && current.payerUid !== input.payerUid ? null : extras.account;
    if (account !== 'keep') {
      if (account) tx.set(expensePayRef(tripId, id), payDoc(account));
      else tx.delete(expensePayRef(tripId, id));
      flags.hasAccount = Boolean(account);
    }
    if (extras.receipt !== 'keep') {
      if (extras.receipt) {
        tx.set(receiptRef(tripId, id), mediaPayload(extras.receipt, actor));
        flags.receiptVersion = Date.now();
      } else {
        tx.delete(receiptRef(tripId, id));
      }
      flags.hasReceipt = extras.receipt !== null;
    }
    const items = extras.items ?? 'keep';
    if (items !== 'keep') {
      if (items) tx.set(expenseItemsRef(tripId, id), items);
      else tx.delete(expenseItemsRef(tripId, id));
    }
    const fields = expenseFields(input);
    // An edit without guests removes the stored ones, so no guest outlives the split it belonged to.
    const guests = fields.guests ?? (current.guests ? deleteField() : undefined);
    tx.update(r, {
      ...fields,
      ...(guests ? { guests } : {}),
      ...flags,
      version: baseVersion + 1,
      updatedAt: serverTimestamp(),
      updatedBy: actor.uid,
    });
  });
}

/**
 * The private docs go in the same batch, so a later expense can never inherit an orphaned receipt,
 * account or item breakdown.
 */
export function deleteExpense(tripId: string, id: string) {
  const batch = writeBatch(getDb());
  batch.delete(expensePayRef(tripId, id));
  batch.delete(receiptRef(tripId, id));
  batch.delete(expenseItemsRef(tripId, id));
  batch.delete(ref(tripId, 'expenses', id));
  return batch.commit();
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
