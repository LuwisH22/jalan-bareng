import { describe, expect, it } from 'vitest';
import { describeScheduleChange, nextUpcoming } from '../../src/lib/schedule';

const base = { title: 'Wat Arun', date: '2027-01-17', startLocal: '08:00', status: 'fix' as const };

describe('describeScheduleChange', () => {
  it('reports a time change on a Fix item', () => {
    expect(describeScheduleChange(base, { ...base, startLocal: '09:30' })).toBe('Jam "Wat Arun" pindah ke 09.30');
  });
  it('reports a day change', () => {
    expect(describeScheduleChange(base, { ...base, date: '2027-01-18' })).toBe('"Wat Arun" pindah ke Sen 18 Jan, 08.00');
  });
  it('reports a cancellation', () => {
    expect(describeScheduleChange(base, { ...base, status: 'batal' })).toBe('"Wat Arun" dibatalkan');
  });
  it('reports an idea becoming Fix', () => {
    expect(describeScheduleChange({ ...base, status: 'wacana' }, base)).toBe('"Wat Arun" jadi Fix: Min 17 Jan, 08.00');
  });
  it('ignores edits to ideas and to text only', () => {
    const idea = { ...base, status: 'wacana' as const };
    expect(describeScheduleChange(idea, { ...idea, startLocal: '10:00' })).toBeNull();
    expect(describeScheduleChange(base, { ...base, title: 'Wat Arun (pagi)' })).toBeNull();
  });
  it('treats a new Fix item as no change', () => {
    expect(describeScheduleChange(null, base)).toBeNull();
  });
});

describe('nextUpcoming', () => {
  const at = (iso: string) => ({ toMillis: () => Date.parse(iso) });
  const item = (id: string, iso: string | null, status: 'wacana' | 'fix' | 'batal' = 'fix') => ({ id, status, startAt: iso ? at(iso) : null });
  const now = Date.parse('2027-01-17T03:00:00Z');
  it('picks the earliest future start, not the first in manual order', () => {
    const items = [item('sore', '2027-01-17T10:00:00Z'), item('siang', '2027-01-17T05:00:00Z'), item('pagi', '2027-01-17T02:00:00Z')];
    expect(nextUpcoming(items, now)?.id).toBe('siang');
  });
  it('compares instants, so an item in another zone sorts by when it really starts', () => {
    // 11.00 in Bali (UTC+8) is 10.00 in Bangkok, earlier than 10.30 Bangkok.
    const items = [item('bkk', '2027-01-17T03:30:00Z'), item('bali', '2027-01-17T03:00:01Z')];
    expect(nextUpcoming(items, now)?.id).toBe('bali');
  });
  it('skips cancelled plans and plans without a time', () => {
    const items = [item('batal', '2027-01-17T04:00:00Z', 'batal'), item('bebas', null), item('ide', '2027-01-17T06:00:00Z', 'wacana')];
    expect(nextUpcoming(items, now)?.id).toBe('ide');
    expect(nextUpcoming([item('lewat', '2027-01-17T02:59:00Z')], now)).toBeNull();
  });
});
