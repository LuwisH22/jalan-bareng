import { describe, expect, it } from 'vitest';
import { describeScheduleChange } from '../../src/lib/schedule';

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
