import { describe, expect, it } from 'vitest';
import {
  balances,
  convertToIdr,
  formatAmount,
  formatRate,
  parseAmount,
  parseRate,
  splitEqual,
  suggestTransfers,
  guestTotal,
  isGuestId,
  validateShares,
  type MoneyExpense,
  type MoneySettlement,
} from '../../src/lib/money';

describe('parseAmount', () => {
  it('reads Indonesian thousands separators for IDR', () => {
    expect(parseAmount('1.250.000', 'IDR')).toBe(1250000);
    expect(parseAmount('Rp 75.000', 'IDR')).toBe(75000);
  });
  it('reads decimal comma and decimal point for THB', () => {
    expect(parseAmount('45,50', 'THB')).toBe(4550);
    expect(parseAmount('1.200,5', 'THB')).toBe(120050);
    expect(parseAmount('45.5', 'THB')).toBe(4550);
    expect(parseAmount('1.200', 'THB')).toBe(120000);
  });
  it('rejects empty, negative and too many decimals', () => {
    expect(parseAmount('', 'IDR')).toBeNull();
    expect(parseAmount('-5', 'IDR')).toBeNull();
    expect(parseAmount('1,234', 'THB')).toBeNull();
    expect(parseAmount('abc', 'THB')).toBeNull();
  });
});

describe('formatAmount', () => {
  it('formats IDR without decimals', () => {
    expect(formatAmount(1250000, 'IDR').replace(/\s/g, ' ')).toBe('Rp 1.250.000');
  });
  it('formats THB with two decimals', () => {
    expect(formatAmount(4550, 'THB').replace(/\s/g, ' ')).toBe('THB 45,50');
  });
});

describe('splitEqual', () => {
  it('gives the remainder to participants in uid order', () => {
    expect(splitEqual(10000, ['c', 'a', 'b'])).toEqual({ a: 3334, b: 3333, c: 3333 });
  });
  it('is deterministic regardless of input order', () => {
    expect(splitEqual(5, ['b', 'a'])).toEqual(splitEqual(5, ['a', 'b']));
  });
});

describe('validateShares', () => {
  it('accepts an uneven custom split that sums exactly', () => {
    expect(validateShares(100000, { a: 50000, b: 30000, c: 20000 })).toEqual({ ok: true, diff: 0 });
  });
  it('reports how far off a custom split is', () => {
    expect(validateShares(100000, { a: 50000, b: 30000, c: 19999 })).toEqual({ ok: false, diff: -1 });
  });
  it('rejects negative or fractional shares', () => {
    expect(validateShares(10, { a: 11, b: -1 }).ok).toBe(false);
    expect(validateShares(10, { a: 9.5, b: 0.5 }).ok).toBe(false);
  });
  it('counts guest shares toward the total for item expenses', () => {
    const guests = { g_abc123: { name: 'Budi', share: 30000 } };
    expect(validateShares(100000, { a: 50000, b: 20000 }, guests)).toEqual({ ok: true, diff: 0 });
    expect(validateShares(100000, { a: 50000, b: 20000 }, {})).toEqual({ ok: false, diff: -30000 });
    expect(validateShares(100000, { a: 50000, b: 20001 }, guests)).toEqual({ ok: false, diff: 1 });
    // Only guests is still a split; an empty one is not.
    expect(validateShares(30000, {}, guests).ok).toBe(true);
    expect(validateShares(0, {}, {}).ok).toBe(false);
  });
  it('refuses bad guest shares and a guest id among the member shares', () => {
    expect(validateShares(100, { a: 100 }, { g_abc123: { name: 'Budi', share: -1 } }).ok).toBe(false);
    expect(validateShares(100, { a: 99 }, { g_abc123: { name: 'Budi', share: 0.5 } }).ok).toBe(false);
    expect(validateShares(100, { a: 50, g_abc123: 0 }, { g_abc123: { name: 'Budi', share: 50 } }).ok).toBe(false);
    // Only the guests' own keys count, never inherited object properties.
    expect(validateShares(100, { constructor: 60, toString: 40 }, { g_abc123: { name: 'Budi', share: 0 } }).ok).toBe(true);
  });
});

describe('guest ids', () => {
  it('matches only expense-local guest ids', () => {
    expect(isGuestId('g_abc123')).toBe(true);
    expect(isGuestId('g_' + 'a'.repeat(20))).toBe(true);
    expect(isGuestId('g_ab12')).toBe(false);
    expect(isGuestId('g_' + 'a'.repeat(21))).toBe(false);
    expect(isGuestId('Xc9fKq2Lm0PzR8sT4vW6yB1nD3hJ')).toBe(false);
    expect(isGuestId('g_abc-123')).toBe(false);
  });
  it('adds up guest shares, zero without guests', () => {
    expect(guestTotal({})).toBe(0);
    expect(guestTotal({ guests: { g_abc123: { name: 'Budi', share: 30000 }, g_def456: { name: 'Ani', share: 5000 } } })).toBe(35000);
  });
});

describe('balances and transfers', () => {
  const lunch: MoneyExpense = { amountMinor: 90000, currency: 'IDR', payerUid: 'c', shares: { a: 45000, b: 45000 } };
  it('credits the payer even when excluded from the split', () => {
    expect(balances([lunch], [])).toEqual({ IDR: { a: -45000, b: -45000, c: 90000 } });
  });
  it('keeps foreign currency separate', () => {
    const boat: MoneyExpense = { amountMinor: 45000, currency: 'THB', payerUid: 'a', shares: splitEqual(45000, ['a', 'b', 'c']) };
    const b = balances([lunch, boat], []);
    expect(b.THB).toEqual({ a: 30000, b: -15000, c: -15000 });
    expect(b.IDR.c).toBe(90000);
  });
  it('suggests transfers that clear every balance', () => {
    const t = suggestTransfers({ a: -45000, b: -45000, c: 90000 });
    expect(t).toEqual([
      { from: 'a', to: 'c', amount: 45000 },
      { from: 'b', to: 'c', amount: 45000 },
    ]);
  });
  it('guest share credited off the payer: members keep only their own shares', () => {
    // c paid 120.000: a and b had 45.000 each, the guest Budi 30.000.
    const withGuest: MoneyExpense = { ...lunch, amountMinor: 120000, guests: { g_abc123: { name: 'Budi', share: 30000 } } };
    const b = balances([withGuest], []);
    expect(b).toEqual({ IDR: { a: -45000, b: -45000, c: 90000 } });
    // The same as the expense without the guest: only the payer's credit changes.
    expect(b).toEqual(balances([lunch], []));
    expect(Object.keys(b.IDR)).not.toContain('g_abc123');
    // Balances still clear to zero, so transfers never involve the guest.
    expect(Object.values(b.IDR).reduce((s, v) => s + v, 0)).toBe(0);
    expect(suggestTransfers(b.IDR).flatMap((t) => [t.from, t.to])).not.toContain('g_abc123');
  });
  it('a guest share never moves to a member who is the payer or a participant', () => {
    // a paid 100.000 and also ate 40.000; b 30.000; guest 30.000.
    const e: MoneyExpense = { amountMinor: 100000, currency: 'IDR', payerUid: 'a', shares: { a: 40000, b: 30000 }, guests: { g_abc123: { name: 'Budi', share: 30000 } } };
    expect(balances([e], []).IDR).toEqual({ a: 30000, b: -30000 });
  });
  it('an older expense without guests is unchanged', () => {
    const legacy: MoneyExpense = { amountMinor: 90000, currency: 'IDR', payerUid: 'c', shares: { a: 45000, b: 45000 } };
    expect(balances([legacy], [])).toEqual({ IDR: { a: -45000, b: -45000, c: 90000 } });
    expect(balances([{ ...legacy, guests: {} }], [])).toEqual(balances([legacy], []));
  });
  it('zeroes a balance after a recorded settlement', () => {
    const paid: MoneySettlement = { fromUid: 'a', toUid: 'c', amountMinor: 45000, currency: 'IDR' };
    expect(balances([lunch], [paid]).IDR).toEqual({ a: 0, b: -45000, c: 45000 });
  });
});

describe('convertToIdr', () => {
  it('converts with a user supplied rate, rounding half up', () => {
    expect(convertToIdr(45000, 'THB', { THB: '445.50' })).toBe(200475);
    expect(convertToIdr(1, 'THB', { THB: '450' })).toBe(5);
    expect(convertToIdr(-1, 'THB', { THB: '450' })).toBe(-5);
  });
  it('passes IDR through', () => {
    expect(convertToIdr(1234, 'IDR', {})).toBe(1234);
  });
  it('returns null when the rate is missing or invalid', () => {
    expect(convertToIdr(45000, 'THB', {})).toBeNull();
    expect(convertToIdr(45000, 'THB', { THB: 'abc' })).toBeNull();
  });
});

describe('parseRate', () => {
  it('reads Indonesian thousands dots and decimal comma', () => {
    expect(parseRate('16.000')).toBe('16000');
    expect(parseRate('16.250,5')).toBe('16250.5');
    expect(parseRate('445,50')).toBe('445.5');
    expect(parseRate('1.234.567,123456')).toBe('1234567.123456');
    expect(parseRate(' 470 ')).toBe('470');
  });
  it('still reads a dot followed by other than three digits as a decimal point', () => {
    expect(parseRate('445.50')).toBe('445.5');
    expect(parseRate('0.0115')).toBe('0.0115');
  });
  it('rejects zero, negatives and malformed input', () => {
    expect(parseRate('0')).toBeNull();
    expect(parseRate('0,000')).toBeNull();
    expect(parseRate('-5')).toBeNull();
    expect(parseRate('')).toBeNull();
    expect(parseRate('16.00.0')).toBeNull();
    expect(parseRate('1,2,3')).toBeNull();
    expect(parseRate('1,1234567')).toBeNull();
    expect(parseRate('abc')).toBeNull();
  });
  it('the stored value converts as expected', () => {
    expect(convertToIdr(100, 'USD', { USD: parseRate('16.000')! })).toBe(16000);
  });
});

describe('formatRate', () => {
  it('shows a stored rate the Indonesian way', () => {
    expect(formatRate('16250.5')).toBe('16.250,5');
    expect(formatRate('16000')).toBe('16.000');
    expect(formatRate('445.50')).toBe('445,5');
  });
});
