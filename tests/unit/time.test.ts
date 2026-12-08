import { describe, expect, it } from 'vitest';
import {
  countdownParts,
  dayIndex,
  formatStub,
  todayInTz,
  tripPhase,
  tzShortLabel,
  zonedParts,
  zonedToInstant,
} from '../../src/lib/time';

describe('zonedToInstant', () => {
  it('converts a Jakarta meetup to UTC', () => {
    expect(zonedToInstant('2027-01-16', '07:00', 'Asia/Jakarta').toISOString()).toBe('2027-01-16T00:00:00.000Z');
  });
  it('crosses the UTC date boundary for a Bangkok activity after midnight', () => {
    expect(zonedToInstant('2027-01-18', '00:30', 'Asia/Bangkok').toISOString()).toBe('2027-01-17T17:30:00.000Z');
  });
  it('resolves a time just after a DST jump', () => {
    expect(zonedToInstant('2027-03-28', '03:30', 'Europe/Amsterdam').toISOString()).toBe('2027-03-28T01:30:00.000Z');
  });
});

describe('zonedParts and todayInTz', () => {
  it('reads destination wall time', () => {
    expect(zonedParts(new Date('2027-01-17T17:30:00Z'), 'Asia/Bangkok')).toEqual({ date: '2027-01-18', time: '00:30', weekday: 1 });
  });
  it('uses destination date, not UTC date', () => {
    expect(todayInTz(new Date('2027-01-17T17:30:00Z'), 'Asia/Bangkok')).toBe('2027-01-18');
  });
  it('uses destination date when the device is in Tokyo', () => {
    expect(todayInTz(new Date('2027-01-18T00:30:00+09:00'), 'Asia/Bangkok')).toBe('2027-01-17');
  });
});

describe('labels', () => {
  it('names Indonesian zones', () => {
    const at = new Date('2027-01-16T00:00:00Z');
    expect(tzShortLabel('Asia/Jakarta', at)).toBe('WIB');
    expect(tzShortLabel('Asia/Makassar', at)).toBe('WITA');
    expect(tzShortLabel('Asia/Jayapura', at)).toBe('WIT');
    expect(tzShortLabel('Asia/Bangkok', at)).toBe('GMT+7');
  });
  it('formats a ticket-stub line in Indonesian', () => {
    expect(formatStub(new Date('2027-01-16T00:00:00Z'), 'Asia/Jakarta')).toBe('Sab, 16 Jan 2027 · 07.00 WIB');
  });
});

describe('countdownParts', () => {
  it('splits remaining time', () => {
    const now = Date.parse('2027-01-14T22:58:57Z');
    const target = Date.parse('2027-01-16T00:00:00Z');
    expect(countdownParts(target, now)).toEqual({ days: 1, hours: 1, minutes: 1, seconds: 3, done: false });
  });
  it('clamps at zero once the target passes', () => {
    expect(countdownParts(1000, 5000)).toEqual({ days: 0, hours: 0, minutes: 0, seconds: 0, done: true });
  });
  it('rounds partial seconds up so it never shows 0 early', () => {
    expect(countdownParts(10_500, 10_000)).toEqual({ days: 0, hours: 0, minutes: 0, seconds: 1, done: false });
  });
});

describe('tripPhase', () => {
  const trip = { targetAt: new Date('2027-01-16T00:00:00Z'), startDate: '2027-01-16', endDate: '2027-01-20', tz: 'Asia/Bangkok' };
  it('is sebelum before the meetup', () => {
    expect(tripPhase(trip, new Date('2027-01-15T23:59:59Z'))).toBe('sebelum');
  });
  it('is berlangsung once the target is reached on the start date', () => {
    expect(tripPhase(trip, new Date('2027-01-16T00:00:00Z'))).toBe('berlangsung');
  });
  it('is kumpul when the target passed but the trip starts later', () => {
    const early = { ...trip, targetAt: new Date('2027-01-15T12:00:00Z') };
    expect(tripPhase(early, new Date('2027-01-15T13:00:00Z'))).toBe('kumpul');
  });
  it('is selesai after the end date in destination time', () => {
    expect(tripPhase(trip, new Date('2027-01-20T16:59:59Z'))).toBe('berlangsung');
    expect(tripPhase(trip, new Date('2027-01-20T17:00:00Z'))).toBe('selesai');
  });
});

describe('dayIndex', () => {
  it('counts Hari ke-N from the start date', () => {
    expect(dayIndex('2027-01-16', '2027-01-16')).toBe(1);
    expect(dayIndex('2027-01-16', '2027-01-18')).toBe(3);
    expect(dayIndex('2027-01-30', '2027-02-02')).toBe(4);
  });
});

describe('calendar helpers', () => {
  it('lists trip days across a month boundary', async () => {
    const { dateRange, formatDateLong } = await import('../../src/lib/time');
    expect(dateRange('2027-01-30', '2027-02-02')).toEqual(['2027-01-30', '2027-01-31', '2027-02-01', '2027-02-02']);
    expect(formatDateLong('2027-01-16')).toBe('Sabtu, 16 Januari 2027');
  });
});
