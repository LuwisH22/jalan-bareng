import type { Booking, Expense, ExpenseItemsDoc, WithId } from '../data/types';
import { guestRows, itemsByPerson, summaryRows } from './expenseForm';
import { formatAmount } from './money';
import { obligations, requiredBookings } from './prep';
import { formatDateShort } from './time';

/**
 * WhatsApp group messages, built only from saved records. Plain text: single asterisks for bold
 * headings, a blank line between sections, rows written `- Name : Rp80.000`. Dynamic names and
 * titles pass through sanitizeWa. The inputs carry names and amounts only, so an account number,
 * email, receipt, Drive link or invite token has no way into a group message.
 */

const GROUP_URL = /^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]{10,40}$/;

/** A WhatsApp group invite link without its query or hash, or null for anything else. */
export function normalizeWhatsappGroupUrl(raw: string): string | null {
  const url = raw.trim().split(/[?#]/)[0];
  return GROUP_URL.test(url) ? url : null;
}

/**
 * Drops WhatsApp formatting marks and folds line breaks, so a name cannot break the layout. A value
 * that would open a line as a quote or a list (`>`, `-`, `•`, `2. `) loses that marker; a leading
 * number keeps its digits as `2)`.
 */
export function sanitizeWa(s: string): string {
  return s
    .replace(/[*_~`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:[>•-]\s*)+/, '')
    .replace(/^(\d+)\.(?= )/, '$1)');
}

/** formatAmount without the space after the symbol: `Rp240.000`, `THB45,50`. */
export function waAmount(minor: number, currency: string): string {
  return formatAmount(minor, currency).replace(/^(\D*?)\s+/, '$1');
}

function header(emoji: string, tripName: string, label: string): string {
  return `${emoji} *${sanitizeWa(tripName).toLocaleUpperCase('id')} · ${label}*`;
}

function row(r: WaRow, currency: string): string {
  return `- ${sanitizeWa(r.name)} : ${waAmount(r.amountMinor, currency)}${r.paid ? ' (lunas)' : ''}`;
}

/** `paid` marks a share already ticked Lunas in Persiapan. */
export type WaRow = { name: string; amountMinor: number; paid?: boolean };
export type WaBooking = { title: string; payerName: string; currency: string; rows: WaRow[] };

/**
 * The bookings part of a booking update from saved bookings: required bookings in Persiapan order,
 * rows from the same obligations Persiapan shows (current members, payer's own share left out).
 */
export function bookingUpdateBookings(
  bookings: WithId<Booking>[],
  memberUids: string[],
  nameOf: (uid: string | null | undefined) => string,
): WaBooking[] {
  const obs = obligations(bookings, memberUids);
  return requiredBookings(bookings).map((b) => ({
    title: b.title,
    payerName: nameOf(b.payerUid),
    currency: b.currency ?? 'IDR',
    rows: obs
      .filter((o) => o.bookingId === b.id)
      .map((o) => ({ name: nameOf(o.uid), amountMinor: o.amountMinor, paid: o.paid })),
  }));
}

export function bookingUpdateText(i: {
  tripName: string;
  destination: string;
  dateRange: string;
  meetup: string | null;
  bookings: WaBooking[];
}): string {
  const lines = [header('🧳', i.tripName, 'UPDATE BOOKING'), `${sanitizeWa(i.destination)} · ${sanitizeWa(i.dateRange)}`];
  if (i.meetup) lines.push(`Kumpul: ${sanitizeWa(i.meetup)}`);
  for (const b of i.bookings) {
    lines.push('', `*${sanitizeWa(b.title)}*`, `Dibayar oleh ${sanitizeWa(b.payerName)}`);
    if (b.rows.length === 0) lines.push('Tidak ada yang perlu transfer.');
    for (const r of b.rows) lines.push(row(r, b.currency));
  }
  return lines.join('\n');
}

export function expenseSummaryText(i: {
  tripName: string;
  title: string;
  dateLabel: string;
  currency: string;
  totalMinor: number;
  payerName: string;
  rows: (WaRow & { items?: string[] })[];
  transfer?: { payerName: string; bank: string };
  /** An edit of an expense the group already heard about. */
  edited?: boolean;
}): string {
  const lines = [
    header('💸', i.tripName, i.edited ? 'PENGELUARAN DIUBAH' : 'PENGELUARAN BARU'),
    `*${sanitizeWa(i.title)}* · ${sanitizeWa(i.dateLabel)}`,
    `Total ${waAmount(i.totalMinor, i.currency)} · Dibayar oleh ${sanitizeWa(i.payerName)}`,
    '',
    '*Pembagian*',
  ];
  for (const r of i.rows) {
    lines.push(row(r, i.currency));
    for (const item of r.items ?? []) lines.push(`  · ${sanitizeWa(item)}`);
  }
  if (i.transfer) lines.push('', `Transfer ke ${sanitizeWa(i.transfer.payerName)} · ${sanitizeWa(i.transfer.bank)}`);
  return lines.join('\n');
}

/**
 * The account-number message: exactly the saved string, so the chat bubble holds the number alone and a
 * long press copies just that. Never joined with the summary.
 */
export function accountPayload(account: string): string {
  return account;
}

/**
 * The two WhatsApp messages of one expense. `pay` is that expense's saved pay doc (null while unknown).
 * Nothing of it is used unless the viewer may read it (`mayRead`) and the server has the expense
 * (`saved`, no pending local writes). Only when both bank and account are saved does the summary get
 * `Transfer ke <payer> · <bank>` and the number become a message of its own.
 */
export function expenseMessages(i: {
  tripName: string;
  expense: Expense;
  nameOf: (uid: string | null | undefined) => string;
  pay: { account: string | null; bank: string | null } | null;
  mayRead: boolean;
  saved: boolean;
  edited?: boolean;
  /** The saved private/items doc of an item split; used only when the viewer may read it. */
  items?: ExpenseItemsDoc | null;
}): { summary: string; account: string | null } {
  const e = i.expense;
  const payerName = i.nameOf(e.payerUid);
  const pay = i.mayRead && i.saved && i.pay?.account && i.pay.bank ? { account: i.pay.account, bank: i.pay.bank } : null;
  // Same people order as the detail view, so each label sits under the share it belongs to.
  const byPerson =
    i.mayRead && i.saved && i.items && e.splitMode === 'items'
      ? itemsByPerson(i.items, e.amountMinor, [...e.participants, ...guestRows(e).map((g) => g.id)])
      : null;
  const summary = expenseSummaryText({
    tripName: i.tripName,
    title: e.title,
    dateLabel: formatDateShort(e.date),
    currency: e.currency,
    totalMinor: e.amountMinor,
    payerName,
    rows: summaryRows(e, i.nameOf, byPerson ? (id) => (byPerson[id] ?? []).map((x) => x.label) : undefined),
    transfer: pay ? { payerName, bank: pay.bank } : undefined,
    edited: i.edited,
  });
  return { summary, account: pay ? accountPayload(pay.account) : null };
}

/** One member's combined transfer to one payer, unpaid shares only. */
export type RecapGroup = { from: string; to: string; currency: string; items: { title: string; amountMinor: number }[] };

/**
 * The combined booking recap: per member and payer, each booking on its own line and the total to
 * transfer. Names and amounts only, never an account number.
 */
export function bookingRecapText(tripName: string, groups: RecapGroup[]): string {
  const lines = ['*REKAP BOOKING*', sanitizeWa(tripName)];
  for (const g of groups) {
    lines.push('', `*${sanitizeWa(g.from)} → ${sanitizeWa(g.to)}*`);
    for (const it of g.items) lines.push(`- ${sanitizeWa(it.title)} — ${waAmount(it.amountMinor, g.currency)}`);
    const total = g.items.reduce((n, it) => n + it.amountMinor, 0);
    lines.push('', `*Total transfer: ${waAmount(total, g.currency)}*`);
  }
  return lines.join('\n');
}

/**
 * One saved booking: its facts one per line, then who pays what. The payer's own share is listed as
 * theirs, a share marked Lunas says so. No ticket, Drive or map link and no account number.
 */
export function bookingDetailText(i: {
  tripName: string;
  title: string;
  typeLabel: string;
  facts: { label: string; value: string }[];
  pay: { payerName: string; currency: string; rows: (WaRow & { payer?: boolean })[] } | null;
}): string {
  const lines = ['*DETAIL BOOKING*', sanitizeWa(i.tripName), '', `*${sanitizeWa(i.title)}*`, sanitizeWa(i.typeLabel)];
  for (const f of i.facts) lines.push(`${f.label}: ${sanitizeWa(f.value)}`);
  if (i.pay) {
    const { currency } = i.pay;
    lines.push('', `*Pembagian · dibayar ${sanitizeWa(i.pay.payerName)}*`);
    for (const r of i.pay.rows) {
      const tag = r.payer ? ' (yang bayar)' : r.paid ? ' (lunas)' : '';
      lines.push(`- ${sanitizeWa(r.name)} — ${waAmount(r.amountMinor, currency)}${tag}`);
    }
    const total = i.pay.rows.reduce((n, r) => n + r.amountMinor, 0);
    lines.push('', `*Total: ${waAmount(total, currency)}*`);
  }
  return lines.join('\n');
}
