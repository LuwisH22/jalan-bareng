import type { Booking, WithId } from '../data/types';
import { formatAmount } from './money';
import { obligations, requiredBookings } from './prep';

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

/** Drops WhatsApp formatting marks and folds line breaks, so a name cannot break the layout. */
export function sanitizeWa(s: string): string {
  return s.replace(/[*_~`]/g, '').replace(/\s+/g, ' ').trim();
}

/** formatAmount without the space after the symbol: `Rp240.000`, `THB45,50`. */
export function waAmount(minor: number, currency: string): string {
  return formatAmount(minor, currency).replace(/^(\D*?)\s+/, '$1');
}

function header(emoji: string, tripName: string, label: string): string {
  return `${emoji} *${sanitizeWa(tripName).toLocaleUpperCase('id')} · ${label}*`;
}

function row(name: string, amountMinor: number, currency: string): string {
  return `- ${sanitizeWa(name)} : ${waAmount(amountMinor, currency)}`;
}

export type WaRow = { name: string; amountMinor: number };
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
    rows: obs.filter((o) => o.bookingId === b.id).map((o) => ({ name: nameOf(o.uid), amountMinor: o.amountMinor })),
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
    for (const r of b.rows) lines.push(row(r.name, r.amountMinor, b.currency));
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
}): string {
  const lines = [
    header('💸', i.tripName, 'PENGELUARAN BARU'),
    `*${sanitizeWa(i.title)}* · ${sanitizeWa(i.dateLabel)}`,
    `Total ${waAmount(i.totalMinor, i.currency)} · Dibayar oleh ${sanitizeWa(i.payerName)}`,
    '',
    '*Pembagian*',
  ];
  for (const r of i.rows) {
    lines.push(row(r.name, r.amountMinor, i.currency));
    for (const item of r.items ?? []) lines.push(`  · ${sanitizeWa(item)}`);
  }
  if (i.transfer) lines.push('', `Transfer ke ${sanitizeWa(i.transfer.payerName)} · ${sanitizeWa(i.transfer.bank)}`);
  return lines.join('\n');
}
