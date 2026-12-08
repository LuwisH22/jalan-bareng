import { describe, expect, it } from 'vitest';
import { targetChange } from '../../src/lib/target';

const before = { date: '2027-01-16', time: '07:00', tz: 'Asia/Jakarta', place: 'Terminal 3 CGK', label: 'Kumpul', mapsUrl: '' };

describe('targetChange', () => {
  it('a label or maps edit neither re-arms reminders nor tells anyone', () => {
    expect(targetChange(before, { ...before, label: 'Kumpul di gate', mapsUrl: 'https://maps.app.goo.gl/x' })).toEqual({ rearm: false, notify: false });
  });
  it('a place edit tells people but keeps the reminders already sent', () => {
    expect(targetChange(before, { ...before, place: 'Terminal 2 CGK' })).toEqual({ rearm: false, notify: true });
    expect(targetChange(before, { ...before, place: ' Terminal 3 CGK ' })).toEqual({ rearm: false, notify: false });
  });
  it('a new date, time or zone re-arms the reminders and tells people', () => {
    expect(targetChange(before, { ...before, time: '09:00' })).toEqual({ rearm: true, notify: true });
    expect(targetChange(before, { ...before, date: '2027-01-17' })).toEqual({ rearm: true, notify: true });
    expect(targetChange(before, { ...before, tz: 'Asia/Bangkok' })).toEqual({ rearm: true, notify: true });
  });
});
