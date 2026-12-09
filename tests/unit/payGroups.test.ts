import { describe, expect, it } from 'vitest';
import type { Obligation } from '../../src/lib/prep';
import { accountKey, payGroups, type AccountInfo } from '../../src/lib/payGroups';

const ob = (bookingId: string, uid: string, amountMinor: number, paid = false, currency = 'IDR'): Obligation => ({
  bookingId,
  title: bookingId.toUpperCase(),
  uid,
  amountMinor,
  currency,
  paid,
});

const known = (account: string, note = ''): AccountInfo => ({ status: 'ok', account, note });

describe('accountKey', () => {
  it('ignores spaces, dots and dashes in the number', () => {
    expect(accountKey(known('123 456-78.9'))).toBe(accountKey(known('123456789')));
  });

  it('keeps a saved but empty account apart from an unknown one', () => {
    expect(accountKey({ status: 'missing', account: '', note: '' })).toBe('none');
    expect(accountKey({ status: 'unknown', account: '', note: '' })).toBe('*');
    expect(accountKey(undefined)).toBe('*');
  });
});

describe('payGroups', () => {
  const payer: Record<string, string> = { bensin: 'dinda', kapal: 'dinda', hotel: 'raka', baht: 'dinda' };
  const payerOf = (id: string) => payer[id] ?? null;

  it('combines one member’s bookings to the same payer, currency and account', () => {
    const acc = (id: string) => (id === 'hotel' ? known('999') : known('123'));
    const groups = payGroups([ob('bensin', 'luwis', 25_000), ob('kapal', 'luwis', 450_000)], ['luwis'], payerOf, acc);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ uid: 'luwis', payerUid: 'dinda', currency: 'IDR', totalMinor: 475_000, unpaidMinor: 475_000 });
    expect(groups[0].items.map((o) => o.bookingId)).toEqual(['bensin', 'kapal']);
  });

  it('splits by payer, by currency and by account', () => {
    const acc = (id: string) => (id === 'kapal' ? known('555') : known('123'));
    const groups = payGroups(
      [ob('bensin', 'luwis', 25_000), ob('kapal', 'luwis', 450_000), ob('hotel', 'luwis', 300_000), ob('baht', 'luwis', 50_00, false, 'THB')],
      ['luwis'],
      payerOf,
      acc,
    );
    expect(groups.map((g) => g.items.map((o) => o.bookingId))).toEqual([['bensin'], ['kapal'], ['hotel'], ['baht']]);
  });

  it('merges bookings whose account it cannot read, but never with a known account', () => {
    const acc = (id: string): AccountInfo | undefined => (id === 'bensin' ? known('123') : undefined);
    const groups = payGroups([ob('bensin', 'luwis', 25_000), ob('kapal', 'luwis', 450_000)], ['luwis'], payerOf, acc);
    expect(groups).toHaveLength(2);
    const unknown = payGroups([ob('bensin', 'luwis', 25_000), ob('kapal', 'luwis', 450_000)], ['luwis'], payerOf, () => undefined);
    expect(unknown).toHaveLength(1);
  });

  it('counts only unpaid shares in what is left to transfer', () => {
    const groups = payGroups([ob('bensin', 'luwis', 25_000, true), ob('kapal', 'luwis', 450_000)], ['luwis'], payerOf, () => known('123'));
    expect(groups[0].totalMinor).toBe(475_000);
    expect(groups[0].unpaidMinor).toBe(450_000);
    expect(groups[0].unpaid.map((o) => o.bookingId)).toEqual(['kapal']);
  });

  it('lists members in member order and keeps each member’s groups apart', () => {
    const groups = payGroups(
      [ob('bensin', 'sari', 25_000), ob('bensin', 'luwis', 25_000), ob('kapal', 'sari', 450_000)],
      ['luwis', 'sari'],
      payerOf,
      () => known('123'),
    );
    expect(groups.map((g) => [g.uid, g.totalMinor])).toEqual([
      ['luwis', 25_000],
      ['sari', 475_000],
    ]);
  });
});
