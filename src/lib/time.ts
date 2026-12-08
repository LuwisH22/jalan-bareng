export type TripPhase = 'sebelum' | 'kumpul' | 'berlangsung' | 'selesai';

const DAY_SHORT = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const DAY_LONG = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const MONTH_LONG = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

const INDONESIAN_ZONES: Record<string, string> = {
  'Asia/Jakarta': 'WIB',
  'Asia/Pontianak': 'WIB',
  'Asia/Makassar': 'WITA',
  'Asia/Jayapura': 'WIT',
};

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(tz: string): Intl.DateTimeFormat {
  let f = formatterCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatterCache.set(tz, f);
  }
  return f;
}

function wallClock(ms: number, tz: string) {
  const out: Record<string, number> = {};
  for (const p of partsFormatter(tz).formatToParts(new Date(ms))) {
    if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  return { y: out.year, m: out.month, d: out.day, h: out.hour, mi: out.minute, s: out.second };
}

function offsetMs(ms: number, tz: string): number {
  const w = wallClock(ms, tz);
  const asUtc = Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function parseDate(date: string): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number);
  return [y, m, d];
}

export function isValidTimeZone(tz: string): boolean {
  try {
    partsFormatter(tz);
    return true;
  } catch {
    return false;
  }
}

/** Wall-clock date ("YYYY-MM-DD") and time ("HH:mm") in an IANA zone to an absolute instant. */
export function zonedToInstant(date: string, time: string, tz: string): Date {
  const [y, m, d] = parseDate(date);
  const [h, mi] = time.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const first = offsetMs(guess, tz);
  let t = guess - first;
  const second = offsetMs(t, tz);
  if (second !== first) t = guess - second;
  return new Date(t);
}

export function zonedParts(at: Date, tz: string): { date: string; time: string; weekday: number } {
  const w = wallClock(at.getTime(), tz);
  return {
    date: `${w.y}-${pad(w.m)}-${pad(w.d)}`,
    time: `${pad(w.h)}:${pad(w.mi)}`,
    weekday: new Date(Date.UTC(w.y, w.m - 1, w.d)).getUTCDay(),
  };
}

export function todayInTz(now: Date, tz: string): string {
  return zonedParts(now, tz).date;
}

export function tzShortLabel(tz: string, at: Date): string {
  if (INDONESIAN_ZONES[tz]) return INDONESIAN_ZONES[tz];
  const part = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'shortOffset' })
    .formatToParts(at)
    .find((p) => p.type === 'timeZoneName');
  return part?.value ?? tz;
}

/** "07.00" style, as written in Indonesian. */
export function formatClock(time: string): string {
  return time.replace(':', '.');
}

export function formatStub(at: Date, tz: string): string {
  const p = zonedParts(at, tz);
  const [y, m, d] = parseDate(p.date);
  return `${DAY_SHORT[p.weekday]}, ${d} ${MONTH_SHORT[m - 1]} ${y} · ${formatClock(p.time)} ${tzShortLabel(tz, at)}`;
}

/** "Sabtu, 16 Januari 2027" for a calendar date. */
export function formatDateLong(date: string): string {
  const [y, m, d] = parseDate(date);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${DAY_LONG[weekday]}, ${d} ${MONTH_LONG[m - 1]} ${y}`;
}

/** "Rab 9" for day chips. */
export function formatDayChip(date: string): string {
  const [y, m, d] = parseDate(date);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${DAY_SHORT[weekday]} ${d}`;
}

/** "Sab 16 Jan" for compact day tabs. */
export function formatDateShort(date: string): string {
  const [y, m, d] = parseDate(date);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${DAY_SHORT[weekday]} ${d} ${MONTH_SHORT[m - 1]}`;
}

export function countdownParts(targetMs: number, nowMs: number) {
  const diff = targetMs - nowMs;
  if (diff <= 0) return { days: 0, hours: 0, minutes: 0, seconds: 0, done: true };
  const total = Math.ceil(diff / 1000);
  return {
    days: Math.floor(total / 86400),
    hours: Math.floor((total % 86400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
    done: false,
  };
}

export function tripPhase(
  trip: { targetAt: Date; startDate: string; endDate: string; tz: string },
  now: Date,
): TripPhase {
  if (now.getTime() < trip.targetAt.getTime()) return 'sebelum';
  const today = todayInTz(now, trip.tz);
  if (today > trip.endDate) return 'selesai';
  if (today >= trip.startDate) return 'berlangsung';
  return 'kumpul';
}

function dayNumber(date: string): number {
  const [y, m, d] = parseDate(date);
  return Date.UTC(y, m - 1, d) / 86400000;
}

export function dayIndex(startDate: string, date: string): number {
  return dayNumber(date) - dayNumber(startDate) + 1;
}

export function addDays(date: string, n: number): string {
  const t = new Date((dayNumber(date) + n) * 86400000);
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** Most days a trip lists, so a mistyped end date cannot render hundreds of day tabs. */
export const MAX_TRIP_DAYS = 60;

export function dateRange(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end && out.length < MAX_TRIP_DAYS; d = addDays(d, 1)) out.push(d);
  return out;
}
