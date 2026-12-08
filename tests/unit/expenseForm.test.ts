import { describe, expect, it } from 'vitest';
import type { Expense, ExpenseItemsDoc, WithId } from '../../src/data/types';
import {
  accountSource,
  accountToSend,
  buildExpense,
  canReadPrivate,
  formFromExpense,
  itemsByPerson,
  myShare,
  shareCheck,
  summaryRows,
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
    bank: '',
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
    if (r.ok) expect(r.account).toEqual({ account: '0081234', bank: null });

    const blank = buildExpense(form({ account: '   ' }), TZ);
    expect(blank.ok).toBe(true);
    if (blank.ok) expect(blank.account).toBeNull();
  });

  it('saves the bank trimmed with the account, and the account without spaces so it pastes as one number', () => {
    const r = buildExpense(form({ account: ' 0012 3456 78 ', bank: '  BCA ' }), TZ);
    expect(r.ok && r.account).toEqual({ account: '0012345678', bank: 'BCA' });
    // A blank bank is no bank.
    const noBank = buildExpense(form({ account: '0012345678', bank: '   ' }), TZ);
    expect(noBank.ok && noBank.account).toEqual({ account: '0012345678', bank: null });
  });

  it('a bank without an account number is refused', () => {
    const r = buildExpense(form({ account: '  ', bank: 'BCA' }), TZ);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('Isi juga nomor rekeningnya, atau kosongkan Bank.');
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
  const pay = (account: string, bank = '') => ({ account, bank });
  it('new expense sends only a typed account; edits keep, replace or clear it', () => {
    expect(accountToSend({ isEdit: false, status: 'idle', typed: null, payerChanged: false })).toBeNull();
    expect(accountToSend({ isEdit: false, status: 'idle', typed: pay('0081234'), payerChanged: false })).toEqual({ account: '0081234', bank: null });
    // Untouched edit: the stored account stays.
    expect(accountToSend({ isEdit: true, status: 'ok', typed: null, payerChanged: false })).toBe('keep');
    // Emptied on edit: delete the pay doc.
    expect(accountToSend({ isEdit: true, status: 'ok', typed: pay(''), payerChanged: false })).toBeNull();
    expect(accountToSend({ isEdit: true, status: 'missing', typed: pay('0011'), payerChanged: false })).toEqual({ account: '0011', bank: null });
    // A detail that failed to load is never overwritten.
    expect(accountToSend({ isEdit: true, status: 'error', typed: pay('0011'), payerChanged: false })).toBe('keep');
    // The account belongs to the payer: a new payer without a typed account clears the old one.
    expect(accountToSend({ isEdit: true, status: 'denied', typed: null, payerChanged: true })).toBeNull();
    expect(accountToSend({ isEdit: true, status: 'ok', typed: pay('777'), payerChanged: true })).toEqual({ account: '777', bank: null });
    // The old payer's stored number is irrelevant to the new payer, loaded or not.
    expect(accountToSend({ isEdit: true, status: 'denied', typed: pay('0555'), payerChanged: true })).toEqual({ account: '0555', bank: null });
  });

  it('sends the bank with the account, trimmed, leading zeros and all', () => {
    expect(accountToSend({ isEdit: false, status: 'idle', typed: pay('0012345678', ' BCA '), payerChanged: false })).toEqual({ account: '0012345678', bank: 'BCA' });
    // Editing only the bank still rewrites the pay doc with both fields.
    expect(accountToSend({ isEdit: true, status: 'ok', typed: pay('0012345678', 'Jago'), payerChanged: false })).toEqual({ account: '0012345678', bank: 'Jago' });
    // No account means no pay doc, whatever the bank says.
    expect(accountToSend({ isEdit: true, status: 'ok', typed: pay('', 'BCA'), payerChanged: false })).toBeNull();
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

  it('a guest share never lands in anyone\'s total', () => {
    const e = exp('g1', { amountMinor: 120000, splitMode: 'items', participants: ['a', 'b'], shares: { a: 45000, b: 45000 }, guests: { g_abc123: { name: 'Budi', share: 30000 } } });
    expect(myShare([e], 'a', {})).toEqual({ idr: 45000, other: {}, converted: [] });
    expect(myShare([e], 'b', {})).toEqual({ idr: 45000, other: {}, converted: [] });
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
    expect(f).toMatchObject({ title: 'old', amount: '45,50', currency: 'THB', mode: 'custom', members: ['a', 'b'], account: '', bank: '', receiptUrl: 'https://x.test/s' });
    expect(f.custom).toEqual({ a: '40,00', b: '5,50' });
    // Saving it unchanged gives back the same shares.
    const r = buildExpense(f, TZ);
    expect(r.ok && r.input.shares).toEqual({ a: 4000, b: 550 });
  });
});

describe('item expenses with guests in the sheet', () => {
  const items = exp('it1', {
    amountMinor: 120000,
    splitMode: 'items',
    participants: ['a', 'b'],
    shares: { a: 50000, b: 40000 },
    guests: { g_abc123: { name: 'Budi', share: 30000 } },
  });

  it('opens with the amount and split locked to what the receipt saved', () => {
    const f = formFromExpense(items);
    expect(f.locked).toEqual({ amountMinor: 120000, currency: 'IDR', splitMode: 'items', participants: ['a', 'b'], shares: { a: 50000, b: 40000 }, guests: { g_abc123: { name: 'Budi', share: 30000 } } });
    // An ordinary expense is not locked.
    expect(formFromExpense(exp('plain')).locked).toBeUndefined();
  });

  it('saving keeps the guests, the shares and the total, whatever the other fields say', () => {
    const f: ExpenseFormState = { ...formFromExpense(items), title: 'Makan siang', amount: '1', members: ['a'], mode: 'custom', payerUid: 'b' };
    const r = buildExpense(f, TZ);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.input).toMatchObject({
      title: 'Makan siang',
      payerUid: 'b',
      amountMinor: 120000,
      currency: 'IDR',
      splitMode: 'items',
      participants: ['a', 'b'],
      shares: { a: 50000, b: 40000 },
      guests: { g_abc123: { name: 'Budi', share: 30000 } },
    });
  });

  it('a whole-receipt equal split with guests stays an equal split when edited', () => {
    const eq = exp('eq1', { ...items, splitMode: 'equal', shares: { a: 40000, b: 40000 }, guests: { g_abc123: { name: 'Budi', share: 40000 } } });
    const r = buildExpense({ ...formFromExpense(eq), title: 'Makan siang' }, TZ);
    expect(r.ok && r.input.splitMode).toBe('equal');
  });

  it('a manual expense carries no guests key', () => {
    const r = buildExpense(form(), TZ);
    expect(r.ok && 'guests' in r.input).toBe(false);
  });
});

describe('itemsByPerson', () => {
  const doc: ExpenseItemsDoc = {
    lines: [
      { id: 'l1', name: 'Nasi goreng', qty: 1, amountMinor: 40000, flagged: false },
      { id: 'l2', name: 'Es teh', qty: 3, amountMinor: 30000, flagged: false },
      { id: 'l3', name: 'Pisang goreng', qty: 1, amountMinor: 30000, flagged: false },
    ],
    adjustments: [{ id: 'a1', kind: 'tax', amountMinor: 10000, mode: 'proportional' }],
    assignments: [
      { lineId: 'l1', portions: { a: 1 }, mode: 'units' },
      { lineId: 'l2', portions: { a: 1, b: 1, g_abc123: 1 }, mode: 'units' },
      { lineId: 'l3', portions: { b: 1, g_abc123: 1 }, mode: 'equal' },
    ],
    guests: { g_abc123: 'Budi' },
  };

  it('lists what each person ordered with their part of the price', () => {
    const out = itemsByPerson(doc, 110000, ['a', 'b', 'g_abc123']);
    expect(out).toEqual({
      a: [{ label: 'Nasi goreng', amountMinor: 40000 }, { label: '1× Es teh', amountMinor: 10000 }],
      b: [{ label: '1× Es teh', amountMinor: 10000 }, { label: 'Pisang goreng (dibagi 2)', amountMinor: 15000 }],
      g_abc123: [{ label: '1× Es teh', amountMinor: 10000 }, { label: 'Pisang goreng (dibagi 2)', amountMinor: 15000 }],
    });
  });

  it('gives nothing for a breakdown that no longer adds up', () => {
    expect(itemsByPerson(doc, 999, ['a', 'b', 'g_abc123'])).toBeNull();
  });

  it('has no per-person items for a receipt split equally (no assignments)', () => {
    expect(itemsByPerson({ ...doc, assignments: [] }, 110000, ['a', 'b', 'g_abc123'])).toEqual({});
  });
});

describe('summaryRows', () => {
  const names: Record<string, string> = { a: 'Dewi', b: 'Luwis', c: 'Rafi' };
  const nameOf = (uid: string | null | undefined) => (uid ? names[uid] ?? 'Mantan member' : '');

  it('lists the shares in the order the form saved the members, with display names', () => {
    expect(summaryRows(exp('e1', { participants: ['c', 'a', 'b'], shares: { a: 30000, b: 30000, c: 30000 } }), nameOf)).toEqual([
      { name: 'Rafi', amountMinor: 30000 },
      { name: 'Dewi', amountMinor: 30000 },
      { name: 'Luwis', amountMinor: 30000 },
    ]);
  });

  it('puts shares of people missing from the member list last, sorted by name', () => {
    const e = exp('e4', { participants: ['b'], shares: { z: 10000, b: 50000, a: 20000, c: 10000 } });
    const names2: Record<string, string> = { ...names, z: 'Ani' };
    const nameOf2 = (uid: string | null | undefined) => (uid ? names2[uid] ?? '' : '');
    expect(summaryRows(e, nameOf2).map((r) => r.name)).toEqual(['Luwis', 'Ani', 'Dewi', 'Rafi']);
  });

  it('keeps custom and rounded shares exactly as saved, and skips members outside the split', () => {
    const rows = summaryRows(exp('e2', { amountMinor: 100000, splitMode: 'custom', participants: ['a', 'b'], shares: { a: 66667, b: 33333 } }), nameOf);
    expect(rows).toEqual([{ name: 'Dewi', amountMinor: 66667 }, { name: 'Luwis', amountMinor: 33333 }]);
    expect(rows.reduce((s, r) => s + r.amountMinor, 0)).toBe(100000);
  });

  it('adds guests after the members, marked (tamu), with their exact share; the rows sum to the total', () => {
    const e = exp('g1', {
      amountMinor: 100000,
      splitMode: 'items',
      participants: ['b', 'a'],
      shares: { a: 40000, b: 30001 },
      guests: { g_zzz999: { name: 'Budi', share: 19999 }, g_abc123: { name: 'Ani', share: 10000 }, g_dup111: { name: 'Dewi', share: 0 } },
    });
    const rows = summaryRows(e, nameOf);
    expect(rows).toEqual([
      { name: 'Luwis', amountMinor: 30001 },
      { name: 'Dewi', amountMinor: 40000 },
      { name: 'Ani (tamu)', amountMinor: 10000 },
      { name: 'Budi (tamu)', amountMinor: 19999 },
      { name: 'Dewi (tamu)', amountMinor: 0 },
    ]);
    expect(rows.reduce((s, r) => s + r.amountMinor, 0)).toBe(100000);
  });

  it('names a former member through nameOf and works without any guest data', () => {
    expect(summaryRows(exp('e3', { participants: ['gone'], shares: { gone: 90000 } }), nameOf)).toEqual([{ name: 'Mantan member', amountMinor: 90000 }]);
  });
});
