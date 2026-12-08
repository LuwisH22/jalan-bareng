import { describe, expect, it } from 'vitest';
import { isMine, ownPayState } from '../../src/lib/bookingView';

const paidAt = { at: null as never, by: 'x' };

describe('ownPayState', () => {
  it('shows nothing for the payer even when listed in shares', () => {
    expect(ownPayState({ required: true, payerUid: 'me', shares: { me: 500 } }, 'me')).toBeNull();
  });
  it('shows nothing for a zero or missing share', () => {
    expect(ownPayState({ required: true, payerUid: 'p', shares: { me: 0 } }, 'me')).toBeNull();
    expect(ownPayState({ required: true, payerUid: 'p', shares: { other: 500 } }, 'me')).toBeNull();
  });
  it('shows nothing on a non-required booking', () => {
    expect(ownPayState({ required: false, payerUid: 'p', shares: { me: 500 } }, 'me')).toBeNull();
  });
  it('is Belum when unpaid and Lunas when paid', () => {
    expect(ownPayState({ required: true, payerUid: 'p', shares: { me: 500 }, paid: {} }, 'me')).toBe('Belum');
    expect(ownPayState({ required: true, payerUid: 'p', shares: { me: 500 } }, 'me')).toBe('Belum');
    expect(ownPayState({ required: true, payerUid: 'p', shares: { me: 500 }, paid: { me: paidAt } }, 'me')).toBe('Lunas');
  });
  it('treats a legacy booking as no chip', () => {
    expect(ownPayState({}, 'me')).toBeNull();
  });
});

describe('isMine', () => {
  it('matches through forUids, shares and payerUid separately', () => {
    expect(isMine({ forUids: ['me'] }, 'me')).toBe(true);
    expect(isMine({ forUids: [], shares: { me: 100 } }, 'me')).toBe(true);
    expect(isMine({ forUids: [], payerUid: 'me' }, 'me')).toBe(true);
    expect(isMine({ forUids: ['x'], payerUid: 'p', shares: { y: 1 } }, 'me')).toBe(false);
  });
  it('is true for a payer who is also in shares, and for legacy via forUids only', () => {
    expect(isMine({ forUids: [], payerUid: 'me', shares: { me: 500 } }, 'me')).toBe(true);
    expect(isMine({ forUids: ['me'] }, 'me')).toBe(true);
    expect(isMine({ forUids: ['x'] }, 'me')).toBe(false);
  });
});
