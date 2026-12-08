import { describe, expect, it } from 'vitest';
import { checkinChoices, normalizeStatus, statusSummary } from '../../src/lib/status';

describe('checkinChoices', () => {
  it('offers all three check-ins to people who are joining', () => {
    expect(checkinChoices('ikut')).toEqual(['siap', 'otw', 'sampai']);
    expect(checkinChoices('tentatif')).toEqual(['siap', 'otw', 'sampai']);
  });
  it('offers none to people who are not coming', () => {
    expect(checkinChoices('tidak')).toEqual([]);
  });
});

describe('normalizeStatus', () => {
  it('keeps a valid pair', () => {
    expect(normalizeStatus('ikut', 'otw')).toEqual({ rsvp: 'ikut', checkin: 'otw' });
    expect(normalizeStatus('tentatif', null)).toEqual({ rsvp: 'tentatif', checkin: null });
  });
  it('forces checkin to null for Nggak ikut', () => {
    expect(normalizeStatus('tidak', 'siap')).toEqual({ rsvp: 'tidak', checkin: null });
  });
  it('drops a checkin that is not a known choice', () => {
    expect(normalizeStatus('ikut', 'hilang' as never)).toEqual({ rsvp: 'ikut', checkin: null });
  });
});

describe('statusSummary', () => {
  it('joins rsvp and check-in with a middle dot', () => {
    expect(statusSummary('ikut', 'siap')).toBe('Ikut · Siap');
    expect(statusSummary('ikut', 'sampai')).toBe('Ikut · Udah sampai');
  });
  it('shows only the rsvp when there is no check-in', () => {
    expect(statusSummary('ikut', null)).toBe('Ikut');
    expect(statusSummary('tentatif', null)).toBe('Tentatif');
  });
  it('shows Nggak ikut alone, even with a stale check-in', () => {
    expect(statusSummary('tidak', null)).toBe('Nggak ikut');
    expect(statusSummary('tidak', 'siap')).toBe('Nggak ikut');
  });
});
