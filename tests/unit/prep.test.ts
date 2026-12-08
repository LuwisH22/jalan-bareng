import { describe, expect, it } from 'vitest';
import type { Timestamp } from 'firebase/firestore';
import type { Booking, Trip, WithId } from '../../src/data/types';
import { obligations, payEditable, payToSend, prepStatus, stalePaid } from '../../src/lib/prep';

const AT = {} as Timestamp;
const paidBy = (by: string) => ({ at: AT, by });

const trip = (extra: Partial<Trip> = {}) => ({ name: 'Lombok', prepRequired: true, ...extra }) as Trip;

function booking(id: string, extra: Partial<Booking> = {}): WithId<Booking> {
  return {
    id,
    type: 'hotel',
    title: id,
    ref: '',
    startAt: null,
    endAt: null,
    checkInAt: null,
    tz: 'Asia/Makassar',
    address: '',
    mapsUrl: '',
    driveUrl: '',
    notes: '',
    forUids: [],
    createdBy: 'o',
    required: true,
    payerUid: 'o',
    currency: 'IDR',
    shares: {},
    paid: {},
    ...extra,
  };
}

const members = ['o', 'a', 'b', 'c', 'd', 'e'];

describe('prep', () => {
  it('no required booking: not complete', () => {
    const s = prepStatus(trip(), [booking('legacy', { required: undefined, shares: undefined })], members);
    expect(s).toEqual({ applies: true, loading: false, requiredCount: 0, paid: 0, total: 0, complete: false });
    expect(prepStatus(trip(), [], members).complete).toBe(false);
  });

  it('payer in shares owes nothing and is not listed', () => {
    const list = obligations([booking('Villa', { payerUid: 'o', shares: { o: 500000, a: 500000 } })], members);
    expect(list).toEqual([{ bookingId: 'Villa', title: 'Villa', uid: 'a', amountMinor: 500000, currency: 'IDR', paid: false }]);
  });

  it("removed member's share is ignored", () => {
    const b = booking('Villa', { shares: { a: 100, gone: 100 }, paid: { a: paidBy('o') } });
    expect(obligations([b], members).map((o) => o.uid)).toEqual(['a']);
    expect(prepStatus(trip(), [b], members)).toMatchObject({ paid: 1, total: 1, complete: true });
  });

  it('3 of 5 paid gives 3/5', () => {
    const b = booking('Villa', {
      shares: { a: 100, b: 100, c: 100, d: 100, e: 100 },
      paid: { a: paidBy('o'), c: paidBy('o'), e: paidBy('o') },
    });
    const s = prepStatus(trip(), [b], members);
    expect(s).toMatchObject({ requiredCount: 1, paid: 3, total: 5, complete: false });
  });

  it('all paid completes', () => {
    const bs = [
      booking('Kapal', { shares: { a: 100 }, paid: { a: paidBy('o') } }),
      booking('Villa', { shares: { b: 100, c: 0 }, paid: { b: paidBy('o') } }),
    ];
    expect(prepStatus(trip(), bs, members)).toMatchObject({ requiredCount: 2, paid: 2, total: 2, complete: true });
  });

  it('legacy trip without prepRequired is complete and does not apply', () => {
    const s = prepStatus(trip({ prepRequired: undefined }), [], members);
    expect(s.applies).toBe(false);
    expect(s.complete).toBe(true);
    expect(prepStatus(trip({ prepRequired: false }), undefined, members)).toMatchObject({ applies: false, complete: true });
  });

  it('bookings still loading: loading true and complete false', () => {
    expect(prepStatus(trip(), undefined, members)).toEqual({
      applies: true,
      loading: true,
      requiredCount: 0,
      paid: 0,
      total: 0,
      complete: false,
    });
  });

  it('legacy bookings without shares are ignored', () => {
    const legacy = booking('Tiket lama', { required: undefined, shares: undefined, paid: undefined, payerUid: undefined, forUids: ['a'] });
    const reqNoShares = booking('Belum diatur', { shares: undefined, paid: undefined });
    expect(obligations([legacy, reqNoShares], members)).toEqual([]);
    expect(prepStatus(trip(), [legacy], members).requiredCount).toBe(0);
  });

  it('orders by booking title, then member order', () => {
    const bs = [
      booking('z', { title: 'Villa', shares: { c: 1, a: 1 } }),
      booking('y', { title: 'Kapal', shares: { b: 1 }, currency: 'THB' }),
    ];
    expect(obligations(bs, members).map((o) => `${o.title}:${o.uid}:${o.currency}`)).toEqual(['Kapal:b:THB', 'Villa:a:IDR', 'Villa:c:IDR']);
  });

  it('editing keeps paid only for members still selected', () => {
    expect(stalePaid({ a: paidBy('o'), b: paidBy('o') }, { a: 100, c: 100 })).toEqual(['b']);
    expect(stalePaid(undefined, { a: 100 })).toEqual([]);
  });

  it('pay fields are editable on edit only once the stored pay detail is known', () => {
    expect(payEditable(false, 'idle')).toBe(true);
    expect(payEditable(true, 'ok')).toBe(true);
    expect(payEditable(true, 'missing')).toBe(true);
    expect(payEditable(true, 'loading')).toBe(false);
    expect(payEditable(true, 'error')).toBe(false);
    expect(payEditable(true, 'denied')).toBe(false);
  });

  it('a pay detail that failed to load is never overwritten', () => {
    const typed = { account: '', note: 'x' };
    expect(payToSend(true, 'error', typed)).toBeNull();
    expect(payToSend(true, 'denied', typed)).toBeNull();
    expect(payToSend(true, 'loading', typed)).toBeNull();
    expect(payToSend(true, 'ok', null)).toBeNull();
    expect(payToSend(true, 'ok', { account: '', note: '' })).toEqual({ account: '', note: '' });
    expect(payToSend(true, 'missing', { account: '0081', note: '' })).toEqual({ account: '0081', note: '' });
    expect(payToSend(false, 'idle', null)).toBeNull();
    expect(payToSend(false, 'idle', { account: '', note: '' })).toBeNull();
    expect(payToSend(false, 'idle', { account: '0081', note: '' })).toEqual({ account: '0081', note: '' });
  });
});
