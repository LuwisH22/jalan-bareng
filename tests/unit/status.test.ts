import { describe, expect, it } from 'vitest';
import { checkinChoices, normalizeStatus, statusPatch, statusSummary } from '../../src/lib/status';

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

describe('statusPatch', () => {
  const now = () => 'NOW';
  it('stamps checkinAt when the check-in changes to a value', () => {
    expect(statusPatch('ikut', 'otw', null, now)).toEqual({ rsvp: 'ikut', checkin: 'otw', checkinAt: 'NOW' });
    expect(statusPatch('ikut', 'sampai', 'otw', now)).toEqual({ rsvp: 'ikut', checkin: 'sampai', checkinAt: 'NOW' });
  });
  it('clears checkinAt when the check-in is cleared', () => {
    expect(statusPatch('ikut', null, 'otw', now)).toEqual({ rsvp: 'ikut', checkin: null, checkinAt: null });
  });
  it('leaves checkinAt out when the check-in is unchanged', () => {
    const same = statusPatch('tentatif', 'otw', 'otw', now);
    expect(same).toEqual({ rsvp: 'tentatif', checkin: 'otw' });
    expect('checkinAt' in same).toBe(false);
    expect('checkinAt' in statusPatch('ikut', null, null, now)).toBe(false);
  });
  it('forces a null check-in for Nggak ikut and clears checkinAt if there was one', () => {
    expect(statusPatch('tidak', 'siap', 'siap', now)).toEqual({ rsvp: 'tidak', checkin: null, checkinAt: null });
  });
});
