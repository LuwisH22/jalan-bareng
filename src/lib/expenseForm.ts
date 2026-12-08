import type { Expense, ExpenseInput, WithId } from '../data/types';
import { amountToInput, convertToIdr, currencyExp, formatAmount, parseAmount, splitEqual, validateShares } from './money';
import type { PayLoadStatus } from './prep';
import { todayInTz } from './time';

/** What the expense sheet holds while someone types. Amounts stay as typed strings until saved. */
export type ExpenseFormState = {
  title: string;
  amount: string;
  currency: string;
  category: string;
  date: string;
  payerUid: string;
  mode: 'equal' | 'custom';
  account: string;
  members: string[];
  custom: Record<string, string>;
  /** Legacy receipt link of an older expense; kept unless removed. */
  receiptUrl?: string;
};

/** Suggestions for Kategori; any text is allowed and stored categories are offered too. */
export const EXPENSE_CATEGORIES = ['Makan', 'Transport', 'Penginapan', 'Tiket & masuk', 'Belanja', 'Lainnya'];

/** An existing expense (legacy ones included) as the sheet's starting state. The account loads separately. */
export function formFromExpense(e: Expense): ExpenseFormState {
  return {
    title: e.title,
    amount: amountToInput(e.amountMinor, e.currency),
    currency: e.currency,
    category: e.category,
    date: e.date,
    payerUid: e.payerUid,
    mode: e.splitMode === 'custom' ? 'custom' : 'equal',
    account: '',
    members: [...e.participants],
    custom: Object.fromEntries(Object.entries(e.shares).map(([uid, v]) => [uid, amountToInput(v, e.currency)])),
    receiptUrl: e.receiptUrl ?? '',
  };
}

export type ShareCheck = { kind: 'ok' } | { kind: 'incomplete' } | { kind: 'short'; diff: number } | { kind: 'over'; diff: number };

export function amountExample(currency: string): string {
  return currencyExp(currency) === 0 ? '125.000' : '45,50';
}

function customShares(form: ExpenseFormState): Record<string, number> | null {
  const out: Record<string, number> = {};
  for (const uid of form.members) {
    const v = parseAmount(form.custom[uid] ?? '', form.currency);
    if (v === null) return null;
    out[uid] = v;
  }
  return out;
}

/** Live state of a Pembagian split: every selected member filled in, and how far off the total is. */
export function shareCheck(form: ExpenseFormState): ShareCheck {
  const amount = parseAmount(form.amount, form.currency);
  const shares = customShares(form);
  if (amount === null || !shares || form.members.length === 0) return { kind: 'incomplete' };
  const { ok, diff } = validateShares(amount, shares);
  if (ok) return { kind: 'ok' };
  return diff < 0 ? { kind: 'short', diff: -diff } : { kind: 'over', diff };
}

export function shareMismatchText(check: ShareCheck, currency: string): string | null {
  if (check.kind === 'short') return `Pembagian belum pas: kurang ${formatAmount(check.diff, currency)}`;
  if (check.kind === 'over') return `Pembagian belum pas: lebih ${formatAmount(check.diff, currency)}`;
  return null;
}

/** Equal shares for the preview, or null while the amount is not a valid number. */
export function equalPreview(form: ExpenseFormState): Record<string, number> | null {
  const amount = parseAmount(form.amount, form.currency);
  return amount === null ? null : splitEqual(amount, form.members);
}

/**
 * Turns the sheet into the stored expense. Equal splits use splitEqual; Pembagian needs an amount for
 * every selected member and the exact total. Members not selected get no share key, so they owe nothing.
 * The account is returned as typed (leading zeros kept), or null when left empty.
 */
export function buildExpense(
  form: ExpenseFormState,
  tz: string,
  now: Date = new Date(),
): { ok: true; input: ExpenseInput; account: string | null } | { ok: false; error: string } {
  const title = form.title.trim();
  if (!title) return { ok: false, error: 'Isi nama pengeluaran.' };
  const amount = parseAmount(form.amount, form.currency);
  if (amount === null || amount <= 0) {
    return { ok: false, error: `Jumlah belum benar. Contoh: ${amountExample(form.currency)}.` };
  }
  if (!form.payerUid) return { ok: false, error: 'Pilih yang bayar.' };
  const members = [...new Set(form.members)];
  if (members.length === 0) return { ok: false, error: 'Pilih minimal satu member.' };

  let shares: Record<string, number>;
  if (form.mode === 'equal') {
    shares = splitEqual(amount, members);
  } else {
    const typed = customShares({ ...form, members });
    if (!typed) return { ok: false, error: 'Isi bagian tiap member yang dipilih.' };
    const check = shareCheck({ ...form, members });
    const text = shareMismatchText(check, form.currency);
    if (text) return { ok: false, error: text };
    shares = typed;
  }

  return {
    ok: true,
    input: {
      title,
      category: form.category.trim() || 'Lainnya',
      amountMinor: amount,
      currency: form.currency,
      payerUid: form.payerUid,
      participants: members,
      splitMode: form.mode,
      shares,
      receiptUrl: form.receiptUrl ?? '',
      date: /^\d{4}-\d{2}-\d{2}$/.test(form.date) ? form.date : todayInTz(now, tz),
    },
    account: form.account.trim() ? form.account : null,
  };
}

/**
 * The account the sheet sends. 'keep' leaves the stored pay doc alone (untouched, or it failed to load),
 * null deletes it, a string replaces it. A new payer without a typed account clears the old payer's number.
 * `typed` is null until someone types in the field.
 */
export function accountToSend({
  isEdit,
  status,
  typed,
  payerChanged,
}: {
  isEdit: boolean;
  status: PayLoadStatus;
  typed: string | null;
  payerChanged: boolean;
}): string | null | 'keep' {
  const value = typed !== null && typed.trim() ? typed : null;
  // New expense, or a new payer: the stored number (if any) is not theirs, so send exactly what was typed.
  if (!isEdit || payerChanged) return value;
  const loaded = status === 'ok' || status === 'missing';
  return typed !== null && loaded ? value : 'keep';
}

/** Same people the Rules let read an expense's receipt and account. */
export function canReadPrivate(e: Pick<Expense, 'payerUid' | 'createdBy' | 'participants'>, uid: string, isManager: boolean): boolean {
  return isManager || e.payerUid === uid || e.createdBy === uid || e.participants.includes(uid);
}

/**
 * My total share of every expense: IDR plus whatever converts with the trip rates, and the rest
 * per currency. `converted` names the foreign currencies folded into the IDR figure.
 */
export function myShare(
  expenses: Pick<Expense, 'currency' | 'shares'>[],
  uid: string,
  rates: Record<string, string>,
): { idr: number; other: Record<string, number>; converted: string[] } {
  let idr = 0;
  const other: Record<string, number> = {};
  const converted = new Set<string>();
  for (const e of expenses) {
    const mine = e.shares[uid];
    if (!mine) continue;
    const inIdr = convertToIdr(mine, e.currency, rates);
    if (inIdr === null) {
      other[e.currency] = (other[e.currency] ?? 0) + mine;
    } else {
      idr += inIdr;
      if (e.currency !== 'IDR') converted.add(e.currency);
    }
  }
  return { idr, other, converted: [...converted].sort() };
}

/**
 * Which expense's account to show for a suggested transfer: only expenses the receiver paid with an
 * account, in that currency (any when the view is merged into IDR), that the debtor has a share in and
 * that I may read. The latest date wins; none means no account is offered.
 */
export function accountSource<E extends WithId<Expense>>(
  expenses: E[],
  t: { from: string; to: string },
  currency: string | null,
  uid: string,
  isManager: boolean,
): E | null {
  const pool = expenses.filter(
    (e) =>
      e.payerUid === t.to &&
      e.hasAccount === true &&
      e.shares[t.from] !== undefined &&
      (currency === null || e.currency === currency) &&
      canReadPrivate(e, uid, isManager),
  );
  if (pool.length === 0) return null;
  return [...pool].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))[0];
}
