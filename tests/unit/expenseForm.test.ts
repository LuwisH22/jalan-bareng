import { describe, expect, it } from 'vitest';
import type { Expense, WithId } from '../../src/data/types';
import {
  accountSource,
  accountToSend,
  buildExpense,
  canReadPrivate,
  formFromExpense,
  myShare,
  shareCheck,
  type ExpenseFormState,
} from '../../src/lib/expenseForm';

const TZ = 'Asia/Bangkok';

function form(extra: Partial<ExpenseFormState> = {}): ExpenseFormState {
  return {
    title: 'Makan malam',
    amount: '100.000',
    currency: 'IDR',
    category: 'Makan',
    date: '2027-03-02',
    payerUid: 'a',
    mode: 'equal',
    account: '',
    members: ['a', 'b', 'c'],
    custom: {},
    ...extra,
  };
}

const nbsp = (s: string) => s.replace(/\s/g, ' ');

describe('buildExpense', () => {
  it('Rata 100.000 over 3 members gives 33.334/33.333/33.333', () => {
    const r = buildExpense(form(), TZ);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.input.shares).toEqual({ a: 33334, b: 33333, c: 33333 });
    expect(r.input.amountMinor).toBe(100000);
    expect(r.input.splitMode).toBe('equal');
    expect(r.input.participants).toEqual(['a', 'b', 'c']);
  });

  it('Pembagian must total the amount', () => {
    const short = buildExpense(form({ mode: 'custom', custom: { a: '50.000', b: '20.000', c: '10.000' } }), TZ);
    expect(short.ok).toBe(false);
    if (!short.ok) expect(nbsp(short.error)).toBe('Pembagian belum pas: kurang Rp 20.000');

    const over = buildExpense(form({ mode: 'custom', custom: { a: '50.000', b: '40.000', c: '20.000' } }), TZ);
    expect(over.ok).toBe(false);
    if (!over.ok) expect(nbsp(over.error)).toBe('Pembagian belum pas: lebih Rp 10.000');

    const missing = buildExpense(form({ mode: 'custom', custom: { a: '50.000', b: '50.000' } }), TZ);
    expect(missing.ok).toBe(false);

    const exact = buildExpense(form({ mode: 'custom', custom: { a: '50.000', b: '30.000', c: '20.000' } }), TZ);
    expect(exact.ok).toBe(true);
    if (exact.ok) {
      expect(exact.input.shares).toEqual({ a: 50000, b: 30000, c: 20000 });
      expect(exact.input.splitMode).toBe('custom');
    }
  });

  it('members not selected owe zero', () => {
    const r = buildExpense(form({ members: ['a', 'c'] }), TZ);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.input.shares).toEqual({ a: 50000, c: 50000 });
    expect('b' in r.input.shares).toBe(false);
    expect(r.input.participants).toEqual(['a', 'c']);

    // A custom amount typed for someone who was later deselected is dropped, not charged.
    const c = buildExpense(form({ mode: 'custom', members: ['a', 'c'], custom: { a: '60.000', b: '99.000', c: '40.000' } }), TZ);
    expect(c.ok).toBe(true);
    if (c.ok) expect(c.input.shares).toEqual({ a: 60000, c: 40000 });

    expect(buildExpense(form({ members: [] }), TZ).ok).toBe(false);
  });

  it("account keeps leading zeros '0081234'", () => {
    const r = buildExpense(form({ account: '0081234' }), TZ);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.account).toBe('0081234');

    const blank = buildExpense(form({ account: '   ' }), TZ);
    expect(blank.ok).toBe(true);
    if (blank.ok) expect(blank.account).toBeNull();
  });

  it('amount parsing per currency (IDR no decimals, USD cents)', () => {
    const idr = buildExpense(form({ amount: '125.000' }), TZ);
    expect(idr.ok && idr.input.amountMinor).toBe(125000);

    const usd = buildExpense(form({ amount: '45,50', currency: 'USD', members: ['a'] }), TZ);
    expect(usd.ok && usd.input.amountMinor).toBe(4550);
    expect(usd.ok && usd.input.currency).toBe('USD');

    const bad = buildExpense(form({ amount: '12,345', currency: 'USD' }), TZ);
    expect(bad.ok).toBe(false);
    expect(buildExpense(form({ amount: '0' }), TZ).ok).toBe(false);
    expect(buildExpense(form({ amount: '' }), TZ).ok).toBe(false);
  });

  it('empty Nama pengeluaran rejected', () => {
    const r = buildExpense(form({ title: '   ' }), TZ);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('Isi nama pengeluaran.');
  });

  it('trims title and category, keeps the legacy receipt link, defaults an empty date to today in the trip zone', () => {
    const now = new Date('2027-03-02T20:00:00Z'); // 03:00 on 3 March in Bangkok
    const r = buildExpense(form({ title: '  Taksi ', category: '  ', date: '', receiptUrl: 'https://drive.google.com/x' }), TZ, now);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.input.title).toBe('Taksi');
    expect(r.input.category).toBe('Lainnya');
    expect(r.input.date).toBe('2027-03-03');
    expect(r.input.receiptUrl).toBe('https://drive.google.com/x');
  });
});

describe('shareCheck', () => {
  it('reports the live remaining or over amount for Pembagian', () => {
    expect(shareCheck(form({ mode: 'custom', custom: { a: '50.000', b: '30.000', c: '20.000' } }))).toEqual({ kind: 'ok' });
    expect(shareCheck(form({ mode: 'custom', custom: { a: '50.000', b: '20.000', c: '10.000' } }))).toEqual({ kind: 'short', diff: 20000 });
    expect(shareCheck(form({ mode: 'custom', custom: { a: '50.000', b: '40.000', c: '20.000' } }))).toEqual({ kind: 'over', diff: 10000 });
    expect(shareCheck(form({ mode: 'custom', custom: { a: '50.000' } }))).toEqual({ kind: 'incomplete' });
    expect(shareCheck(form({ mode: 'custom', amount: 'abc' }))).toEqual({ kind: 'incomplete' });
  });
});

describe('accountToSend', () => {
  it('new expense sends only a typed account; edits keep, replace or clear it', () => {
    expect(accountToSend({ isEdit: false, status: 'idle', typed: null, payerChanged: false })).toBeNull();
    expect(accountToSend({ isEdit: false, status: 'idle', typed: '0081234', payerChanged: false })).toBe('0081234');
    // Untouched edit: the stored account stays.
    expect(accountToSend({ isEdit: true, status: 'ok', typed: null, payerChanged: false })).toBe('keep');
    // Emptied on edit: delete the pay doc.
    expect(accountToSend({ isEdit: true, status: 'ok', typed: '', payerChanged: false })).toBeNull();
    expect(accountToSend({ isEdit: true, status: 'missing', typed: '0011', payerChanged: false })).toBe('0011');
    // A detail that failed to load is never overwritten.
    expect(accountToSend({ isEdit: true, status: 'error', typed: '0011', payerChanged: false })).toBe('keep');
    // The account belongs to the payer: a new payer without a typed account clears the old one.
    expect(accountToSend({ isEdit: true, status: 'denied', typed: null, payerChanged: true })).toBeNull();
    expect(accountToSend({ isEdit: true, status: 'ok', typed: '777', payerChanged: true })).toBe('777');
    // The old payer's stored number is irrelevant to the new payer, loaded or not.
    expect(accountToSend({ isEdit: true, status: 'denied', typed: '0555', payerChanged: true })).toBe('0555');
  });
});

function exp(id: string, extra: Partial<Expense> = {}): WithId<Expense> {
  return {
    id,
    title: id,
    category: 'Makan',
    amountMinor: 90000,
    currency: 'IDR',
    payerUid: 'a',
    participants: ['a', 'b', 'c'],
    splitMode: 'equal',
    shares: { a: 30000, b: 30000, c: 30000 },
    receiptUrl: '',
    date: '2027-03-02',
    createdBy: 'a',
    version: 1,
    updatedAt: {} as Expense['updatedAt'],
    ...extra,
  };
}

describe('myShare', () => {
  it('adds my shares in IDR and lists currencies without a rate separately', () => {
    const list = [
      exp('e1'),
      exp('e2', { currency: 'THB', amountMinor: 30000, shares: { b: 10000, c: 20000 } }),
      exp('e3', { currency: 'USD', amountMinor: 1000, shares: { b: 1000 } }),
      exp('e4', { shares: { a: 90000 } }),
    ];
    expect(myShare(list, 'b', { THB: '470' })).toEqual({ idr: 30000 + 47000, other: { USD: 1000 }, converted: ['THB'] });
    expect(myShare(list, 'z', {})).toEqual({ idr: 0, other: {}, converted: [] });
  });
});

describe('private detail readers', () => {
  it('payer, creator, participants and managers read; others do not', () => {
    const e = exp('e1', { payerUid: 'p', createdBy: 'k', participants: ['b'] });
    expect(canReadPrivate(e, 'p', false)).toBe(true);
    expect(canReadPrivate(e, 'k', false)).toBe(true);
    expect(canReadPrivate(e, 'b', false)).toBe(true);
    expect(canReadPrivate(e, 'n', true)).toBe(true);
    expect(canReadPrivate(e, 'n', false)).toBe(false);
  });

  it('accountSource uses only readable expenses the receiver paid with an account and the debtor shares in, latest first', () => {
    const list = [
      exp('old', { payerUid: 'd', hasAccount: true, date: '2027-03-01', shares: { b: 1 } }),
      exp('new', { payerUid: 'd', hasAccount: true, date: '2027-03-05', shares: { c: 1 }, participants: ['c'] }),
      exp('noacc', { payerUid: 'd', date: '2027-03-09' }),
      exp('thb', { payerUid: 'd', hasAccount: true, currency: 'THB', date: '2027-03-10' }),
    ];
    // b owes d in IDR: "old" is the one b shares in.
    expect(accountSource(list, { from: 'b', to: 'd' }, 'IDR', 'b', false)?.id).toBe('old');
    // c owes d: "new".
    expect(accountSource(list, { from: 'c', to: 'd' }, 'IDR', 'c', false)?.id).toBe('new');
    // Merged in IDR (currency null): any currency counts, latest first.
    expect(accountSource(list, { from: 'b', to: 'd' }, null, 'b', false)?.id).toBe('thb');
    // Someone who may not read any of them gets nothing.
    expect(accountSource(list, { from: 'b', to: 'd' }, 'IDR', 'zz', false)).toBeNull();
    // The debtor shares in none of the receiver's expenses: no account, even for a manager who may read them all.
    expect(accountSource(list, { from: 'zz', to: 'd' }, 'IDR', 'zz', true)).toBeNull();
    // Nobody paid with an account.
    expect(accountSource(list, { from: 'd', to: 'a' }, 'IDR', 'a', false)).toBeNull();
  });
});

describe('formFromExpense', () => {
  it('opens a legacy expense with its shares as typed amounts and an empty account', () => {
    const f = formFromExpense(exp('old', { currency: 'THB', amountMinor: 4550, splitMode: 'custom', shares: { a: 4000, b: 550 }, participants: ['a', 'b'], receiptUrl: 'https://x.test/s' }));
    expect(f).toMatchObject({ title: 'old', amount: '45,50', currency: 'THB', mode: 'custom', members: ['a', 'b'], account: '', receiptUrl: 'https://x.test/s' });
    expect(f.custom).toEqual({ a: '40,00', b: '5,50' });
    // Saving it unchanged gives back the same shares.
    const r = buildExpense(f, TZ);
    expect(r.ok && r.input.shares).toEqual({ a: 4000, b: 550 });
  });
});
