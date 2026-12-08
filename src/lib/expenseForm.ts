import type { Expense, ExpenseGuest, ExpenseInput, ExpenseItemsDoc, WithId } from '../data/types';
import { amountToInput, convertToIdr, currencyExp, formatAmount, parseAmount, splitEqual, validateShares } from './money';
import type { PayLoadStatus } from './prep';
import { splitReceipt } from './receiptSplit';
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
  bank: string;
  members: string[];
  custom: Record<string, string>;
  /** Legacy receipt link of an older expense; kept unless removed. */
  receiptUrl?: string;
  /**
   * An item split (from Foto struk): the total and every share, guests included, stay as saved.
   * The sheet then edits only the other fields, so no guest share can move onto a member.
   */
  locked?: {
    amountMinor: number;
    currency: string;
    /** Kept as saved: an item split, or a whole-receipt equal split that has guests. */
    splitMode: Expense['splitMode'];
    participants: string[];
    shares: Record<string, number>;
    guests?: Record<string, ExpenseGuest>;
  };
};

/** Item splits and anything with guests keep their split when edited from the manual sheet. */
export function isLockedSplit(e: Pick<Expense, 'splitMode' | 'guests'>): boolean {
  return e.splitMode === 'items' || Object.keys(e.guests ?? {}).length > 0;
}

/** Suggestions for Kategori; any text is allowed and stored categories are offered too. */
export const EXPENSE_CATEGORIES = ['Makan', 'Transport', 'Penginapan', 'Tiket & masuk', 'Belanja', 'Lainnya'];

/** An existing expense (legacy ones included) as the sheet's starting state. Bank and account load separately. */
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
    bank: '',
    members: [...e.participants],
    custom: Object.fromEntries(Object.entries(e.shares).map(([uid, v]) => [uid, amountToInput(v, e.currency)])),
    receiptUrl: e.receiptUrl ?? '',
    ...(isLockedSplit(e)
      ? {
          locked: {
            amountMinor: e.amountMinor,
            currency: e.currency,
            splitMode: e.splitMode,
            participants: [...e.participants],
            shares: { ...e.shares },
            ...(e.guests ? { guests: { ...e.guests } } : {}),
          },
        }
      : {}),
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

/** The payer's transfer detail as the pay doc stores it. */
export type PayInput = { account: string; bank: string | null };

/**
 * Bank and Nomor rekening as saved: the account as text without spaces (leading zeros kept, so it pastes
 * as one number), the bank trimmed. No account means no pay doc, whatever the bank says.
 */
function payInput(account: string, bank: string): PayInput | null {
  const digits = account.replace(/\s+/g, '');
  return digits ? { account: digits, bank: bank.trim() || null } : null;
}

/**
 * Turns the sheet into the stored expense. Equal splits use splitEqual; Pembagian needs an amount for
 * every selected member and the exact total. Members not selected get no share key, so they owe nothing.
 * The account comes back with its bank (see payInput), or null when left empty.
 */
export function buildExpense(
  form: ExpenseFormState,
  tz: string,
  now: Date = new Date(),
): { ok: true; input: ExpenseInput; account: PayInput | null } | { ok: false; error: string } {
  const title = form.title.trim();
  if (!title) return { ok: false, error: 'Isi nama pengeluaran.' };
  if (form.bank.trim() && !form.account.trim()) return { ok: false, error: 'Isi juga nomor rekeningnya, atau kosongkan Bank.' };
  if (!form.payerUid) return { ok: false, error: 'Pilih yang bayar.' };
  const common = {
    title,
    category: form.category.trim() || 'Lainnya',
    payerUid: form.payerUid,
    receiptUrl: form.receiptUrl ?? '',
    date: /^\d{4}-\d{2}-\d{2}$/.test(form.date) ? form.date : todayInTz(now, tz),
  };
  const lock = form.locked;
  if (lock) {
    if (!validateShares(lock.amountMinor, lock.shares, lock.guests).ok) return { ok: false, error: 'Pembagian struk ini tidak pas dengan totalnya.' };
    return {
      ok: true,
      input: {
        ...common,
        amountMinor: lock.amountMinor,
        currency: lock.currency,
        participants: [...lock.participants],
        splitMode: lock.splitMode,
        shares: { ...lock.shares },
        ...(lock.guests ? { guests: { ...lock.guests } } : {}),
      },
      account: payInput(form.account, form.bank),
    };
  }
  const amount = parseAmount(form.amount, form.currency);
  if (amount === null || amount <= 0) {
    return { ok: false, error: `Jumlah belum benar. Contoh: ${amountExample(form.currency)}.` };
  }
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
      ...common,
      amountMinor: amount,
      currency: form.currency,
      participants: members,
      splitMode: form.mode,
      shares,
    },
    account: payInput(form.account, form.bank),
  };
}

/**
 * The pay doc the sheet sends. 'keep' leaves the stored one alone (untouched, or it failed to load),
 * null deletes it, a value replaces it. A new payer without a typed account clears the old payer's number.
 * `typed` (both fields as shown) is null until someone types in Bank or Nomor rekening.
 */
export function accountToSend({
  isEdit,
  status,
  typed,
  payerChanged,
}: {
  isEdit: boolean;
  status: PayLoadStatus;
  typed: { account: string; bank: string } | null;
  payerChanged: boolean;
}): PayInput | null | 'keep' {
  const value = typed ? payInput(typed.account, typed.bank) : null;
  // New expense, or a new payer: the stored number (if any) is not theirs, so send exactly what was typed.
  if (!isEdit || payerChanged) return value;
  const loaded = status === 'ok' || status === 'missing';
  return typed !== null && loaded ? value : 'keep';
}

/** Guests of an expense by name (then id), each labelled "<name> (tamu)" so a namesake member stays distinct. */
export function guestRows(e: Pick<Expense, 'guests'>): { id: string; name: string; amountMinor: number }[] {
  return Object.entries(e.guests ?? {})
    .sort(([ia, a], [ib, b]) => a.name.localeCompare(b.name, 'id') || (ia < ib ? -1 : ia > ib ? 1 : 0))
    .map(([id, g]) => ({ id, name: `${g.name} (tamu)`, amountMinor: g.share }));
}

/**
 * One WhatsApp row per saved share with the exact saved minor units: members in the order the form
 * saved them, then any other share holder by name, then the guests (see guestRows). `itemsOf` (an item
 * split the viewer may read) adds each person's item labels to their row.
 */
export function summaryRows(
  e: Pick<Expense, 'shares' | 'participants' | 'guests'>,
  nameOf: (uid: string | null | undefined) => string,
  itemsOf?: (id: string) => string[],
): { name: string; amountMinor: number; items?: string[] }[] {
  const listed = e.participants.filter((uid) => e.shares[uid] !== undefined);
  const rest = Object.keys(e.shares)
    .filter((uid) => !e.participants.includes(uid))
    .sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'id'));
  const withItems = (id: string, row: { name: string; amountMinor: number }) => {
    const items = itemsOf?.(id) ?? [];
    return items.length > 0 ? { ...row, items } : row;
  };
  const members = [...new Set([...listed, ...rest])].map((uid) => withItems(uid, { name: nameOf(uid), amountMinor: e.shares[uid] }));
  return [...members, ...guestRows(e).map(({ id, name, amountMinor }) => withItems(id, { name, amountMinor }))];
}

/**
 * Each person's items from a saved item breakdown, with their part of each item price (before tax,
 * service and discount). Null when the breakdown no longer splits to `totalMinor` exactly.
 */
export function itemsByPerson(
  d: ExpenseItemsDoc,
  totalMinor: number,
  people: string[],
): Record<string, { label: string; amountMinor: number }[]> | null {
  const r = splitReceipt({ lines: d.lines, assignments: d.assignments, adjustments: d.adjustments, totalMinor, people });
  if (!r.ok) return null;
  const lines = new Map(d.lines.map((l) => [l.id, l]));
  const byLine = new Map(d.assignments.map((a) => [a.lineId, a]));
  const out: Record<string, { label: string; amountMinor: number }[]> = {};
  for (const [person, parts] of Object.entries(r.items)) {
    out[person] = parts.map(({ lineId, amountMinor }) => {
      const line = lines.get(lineId)!;
      const a = byLine.get(lineId)!;
      let label = line.name;
      if (a.mode === 'units' && (line.qty ?? 1) > 1) label = `${a.portions[person]}× ${line.name}`;
      if (a.mode === 'equal') {
        const holders = Object.entries(a.portions).filter(([p, v]) => v > 0 && people.includes(p)).length;
        if (holders > 1) label = `${line.name} (dibagi ${holders})`;
      }
      return { label, amountMinor };
    });
  }
  return out;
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
