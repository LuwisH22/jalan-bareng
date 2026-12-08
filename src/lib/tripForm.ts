import { addDays, dayIndex, isValidTimeZone, MAX_TRIP_DAYS, zonedToInstant } from './time';
import { normalizeWhatsappGroupUrl } from './waMessage';

export type TripFormValue = {
  name: string;
  destination: string;
  tz: string;
  startDate: string;
  endDate: string;
  target: { date: string; time: string; tz: string; place: string };
};

/** A meetup may start this many days before Hari pertama (an early departure), no earlier. */
export const MAX_MEETUP_LEAD_DAYS = 7;

export function meetupInstant(t: { date: string; time: string; tz: string }): Date {
  return zonedToInstant(t.date, t.time, t.tz);
}

/** The device zone when the runtime knows it as an IANA zone, otherwise Jakarta. */
export function defaultTripZone(): string {
  const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return device && isValidTimeZone(device) ? device : 'Asia/Jakarta';
}

/**
 * Returns one short Indonesian sentence for the first problem, or null when the form can be saved.
 * `meetupWindow: false` skips the early/late bounds, so an older trip whose meetup was never touched
 * can still save an unrelated edit.
 */
export function validateTripForm(v: TripFormValue, opts: { meetupWindow?: boolean } = {}): string | null {
  if (!v.name.trim()) return 'Isi nama trip.';
  if (!v.destination.trim()) return 'Isi tujuan trip.';
  if (!v.startDate || !v.endDate) return 'Isi hari pertama dan hari terakhir.';
  if (v.endDate < v.startDate) return 'Hari terakhir tidak boleh sebelum hari pertama.';
  if (dayIndex(v.startDate, v.endDate) > MAX_TRIP_DAYS) return `Trip paling lama ${MAX_TRIP_DAYS} hari.`;
  if (!v.target.place.trim()) return 'Isi nama tempat titik kumpul.';
  if (!v.target.date || !v.target.time) return 'Isi tanggal dan jam titik kumpul.';
  if (opts.meetupWindow === false) return null;
  const at = meetupInstant(v.target).getTime();
  if (at < zonedToInstant(addDays(v.startDate, -MAX_MEETUP_LEAD_DAYS), '00:00', v.target.tz).getTime()) {
    return `Titik kumpul paling awal ${MAX_MEETUP_LEAD_DAYS} hari sebelum hari pertama.`;
  }
  if (at >= zonedToInstant(addDays(v.endDate, 1), '00:00', v.target.tz).getTime()) {
    return 'Titik kumpul tidak boleh setelah hari terakhir.';
  }
  return null;
}

/** The optional Link grup WhatsApp: empty is fine, anything else must be a group invite link. */
export function whatsappLinkError(raw: string): string | null {
  if (!raw.trim() || normalizeWhatsappGroupUrl(raw)) return null;
  return 'Pakai link undangan grup, contoh https://chat.whatsapp.com/AbCd1234Ef.';
}
