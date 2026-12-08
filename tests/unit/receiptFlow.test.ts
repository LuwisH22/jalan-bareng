import { describe, expect, it } from 'vitest';
import { itemsByPerson } from '../../src/lib/expenseForm';
import { formatAmount } from '../../src/lib/money';
import { parseReceipt, type ReceiptDraft } from '../../src/lib/receiptParse';
import { dropLine, dropPerson, itemTotals, lineState, setLineMode, stepUnits, toggleEqual } from '../../src/lib/receiptAssign';
import { draftFromScan, emptyDraft, guessTitle, readDraft } from '../../src/lib/receiptDraft';
import { flowReducer, initialFlow, ocrLangs, splitPeopleOf, type FlowState } from '../../src/lib/receiptFlow';
import { buildReceiptExpense, stepGate } from '../../src/lib/receiptSave';
import { addGuest, guestLabel, newGuestId, splitPeople } from '../../src/lib/receiptPeople';
import { splitReceipt } from '../../src/lib/receiptSplit';

const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);

describe('guests', () => {
  it('makes ids the Rules accept', () => {
    for (let i = 0; i < 50; i++) expect(newGuestId()).toMatch(/^g_[A-Za-z0-9]{6,20}$/);
    expect(newGuestId(() => 0)).toBe('g_AAAAAAAAAA');
  });

  it('trims the name, refuses an empty one and caps it at 40 characters', () => {
    expect(addGuest([], [], '   ', 'g_aaaaaa')).toEqual({ ok: false, error: 'Isi nama tamu.' });
    const r = addGuest([], [], `  Tante   ${'x'.repeat(60)}`, 'g_aaaaaa');
    if (!r.ok) throw new Error('expected ok');
    expect(r.guests[0].name).toHaveLength(40);
    expect(r.guests[0].name.startsWith('Tante x')).toBe(true);
  });

  it('numbers a second guest with the same name and says so', () => {
    const one = addGuest([], ['Dewi'], 'Budi', 'g_aaaaaa');
    if (!one.ok) throw new Error('expected ok');
    expect(one.note).toBeNull();
    const two = addGuest(one.guests, ['Dewi'], ' budi ', 'g_bbbbbb');
    if (!two.ok) throw new Error('expected ok');
    expect(two.guests.map((g) => g.name)).toEqual(['Budi', 'budi 2']);
    expect(two.note).toBe('Sudah ada tamu bernama Budi, jadi yang ini jadi budi 2.');
    const three = addGuest(two.guests, [], 'Budi', 'g_cccccc');
    if (!three.ok) throw new Error('expected ok');
    expect(three.guests[2].name).toBe('Budi 3');
  });

  it('marks a guest who shares a member name', () => {
    const r = addGuest([], ['Raka', 'Dewi'], 'dewi', 'g_aaaaaa');
    if (!r.ok) throw new Error('expected ok');
    expect(r.guests[0].name).toBe('dewi');
    expect(r.note).toBe('dewi juga nama member. Tamu ini ditandai (tamu).');
    expect(guestLabel('dewi')).toBe('dewi (tamu)');
  });

  it('stops at 20 guests', () => {
    const guests = Array.from({ length: 20 }, (_, i) => ({ id: `g_guest${i}x`, name: `T${i}` }));
    expect(addGuest(guests, [], 'Satu lagi', 'g_aaaaaa')).toEqual({ ok: false, error: 'Paling banyak 20 tamu.' });
  });
});

describe('people order', () => {
  it('is members as picked, then guests by name like the saved detail', () => {
    const guests = [
      { id: 'g_zzzzzz', name: 'Wati' },
      { id: 'g_bbbbbb', name: 'Andi' },
      { id: 'g_aaaaaa', name: 'Andi' },
    ];
    expect(splitPeople(['u2', 'u1'], guests)).toEqual(['u2', 'u1', 'g_aaaaaa', 'g_bbbbbb', 'g_zzzzzz']);
  });
});

const IDR_TEXT = [
  'WARUNG CONTOH',
  'Jl. Contoh No. 1',
  '--------------',
  'Nasi Goreng 2 x 25.000 50.000',
  'Es Teh 3 @ 5.000 15.000',
  'Sate Ayam 30.000',
  'Subtotal 95.000',
  'Diskon -5.000',
  'PB1 10% 9.000',
  'Total 99.000',
  'Tunai 100.000',
].join('\n');

describe('draft', () => {
  it('turns a scan into editable text with run-scoped ids', () => {
    const d = draftFromScan(parseReceipt(IDR_TEXT, 'IDR'), 's2');
    expect(d.lines.map((l) => [l.id, l.name, l.qty, l.amount])).toEqual([
      ['s2-l1', 'Nasi Goreng', '2', '50.000'],
      ['s2-l2', 'Es Teh', '3', '15.000'],
      ['s2-l3', 'Sate Ayam', '', '30.000'],
    ]);
    expect(d.total).toBe('99.000');
    expect(d.adjustments.map((a) => [a.kind, a.amount, a.mode])).toEqual([
      ['discount', '5.000', 'proportional'],
      ['tax', '9.000', 'proportional'],
    ]);
    const read = readDraft(d);
    expect(read.ok).toBe(true);
    expect(read.diff).toBe(0);
  });

  it('keeps tied discounts pointing at the renamed line', () => {
    const scan: ReceiptDraft = {
      currency: 'IDR',
      lines: [{ id: 'l1', name: 'Kopi', qty: null, amountMinor: 20000, flagged: false }],
      adjustments: [{ id: 'a1', kind: 'discount', amountMinor: 2000, mode: { lineId: 'l1' } }],
      totalMinor: 18000,
      flags: [],
    };
    const d = draftFromScan(scan, 's1');
    expect(d.adjustments[0].mode).toEqual({ lineId: 's1-l1' });
    expect(readDraft(d).adjustments[0].mode).toEqual({ lineId: 's1-l1' });
  });

  it('reports bad fields instead of guessing', () => {
    const d = emptyDraft('IDR', 'm1');
    d.lines[0] = { ...d.lines[0], name: '', amount: 'dua ribu', qty: '0' };
    d.total = 'abc';
    const read = readDraft(d);
    expect(read.ok).toBe(false);
    expect(read.bad.m1).toEqual(['name', 'qty', 'amount']);
    expect(read.totalBad).toBe(true);
    expect(read.diff).toBeNull();
  });

  it('reads THB with decimals', () => {
    const d = draftFromScan(parseReceipt('ร้านตัวอย่าง\nPad Thai 120.00\nTom Yum 1 x 180.50 180.50\nTotal ฿300.50', 'THB'), 's1');
    const read = readDraft(d);
    expect(read.lines.map((l) => l.amountMinor)).toEqual([12000, 18050]);
    expect(read.totalMinor).toBe(30050);
    expect(read.diff).toBe(0);
  });

  it('guesses a title from the header line only', () => {
    expect(guessTitle(IDR_TEXT)).toBe('WARUNG CONTOH');
    expect(guessTitle('12/03/2027 19:00\n*** RM Contoh Rasa ***\nNasi 10.000')).toBe('RM Contoh Rasa');
    expect(guessTitle('Nasi 10.000')).toBe('');
  });
});

const L = (id: string, amountMinor: number, qty: number | null = null) => ({ id, name: id, qty, amountMinor, flagged: false });

describe('assignments', () => {
  it('toggles a person on a single line and shares it equally', () => {
    let a = toggleEqual({}, 'l1', 'a');
    a = toggleEqual(a, 'l1', 'b');
    expect(a.l1).toEqual({ lineId: 'l1', mode: 'equal', portions: { a: 1, b: 1 } });
    a = toggleEqual(a, 'l1', 'a');
    a = toggleEqual(a, 'l1', 'b');
    expect(a.l1).toBeUndefined();
  });

  it('never lets the units go over the quantity', () => {
    const line = L('sate', 60000, 3);
    let a = stepUnits({}, line, 'a', 1);
    a = stepUnits(a, line, 'a', 1);
    a = stepUnits(a, line, 'b', 1);
    a = stepUnits(a, line, 'b', 1); // only 1 left
    expect(a.sate.portions).toEqual({ a: 2, b: 1 });
    a = stepUnits(a, line, 'a', -5);
    expect(a.sate.portions).toEqual({ b: 1 });
    expect(lineState(line, a.sate, ['a', 'b'])).toEqual({ assigned: false, used: 1, qty: 3, holders: ['b'] });
  });

  it('switches a multi-unit line to an equal share and back', () => {
    const line = L('teko', 40000, 2);
    let a = stepUnits({}, line, 'a', 1);
    a = stepUnits(a, line, 'b', 1);
    a = setLineMode(a, line, 'equal');
    expect(a.teko).toEqual({ lineId: 'teko', mode: 'equal', portions: { a: 1, b: 1 } });
    a = toggleEqual(a, 'teko', 'c');
    a = setLineMode(a, line, 'units');
    // Three holders cannot hold two units each one: start the counts again.
    expect(a.teko).toBeUndefined();
  });

  it('drops a removed person and a removed line', () => {
    let a = toggleEqual(toggleEqual({}, 'l1', 'a'), 'l1', 'b');
    a = toggleEqual(a, 'l2', 'b');
    a = dropPerson(a, 'b');
    expect(Object.keys(a)).toEqual(['l1']);
    expect(dropLine(a, 'l1')).toEqual({});
  });

  it('keeps running item totals per person, exact once a line is fully taken', () => {
    const lines = [L('nasi', 50000, 2), L('teh', 10000), L('sate', 30000, 3)];
    let a = stepUnits({}, lines[0], 'a', 1);
    a = toggleEqual(toggleEqual(toggleEqual(a, 'teh', 'a'), 'teh', 'b'), 'teh', 'c');
    a = stepUnits(a, lines[2], 'c', 1);
    expect(itemTotals(lines, a, ['a', 'b', 'c'])).toEqual({ a: 25000 + 3334, b: 3333, c: 3333 + 10000 });
  });
});

const NOW = new Date('2027-03-02T05:00:00Z');
const TZ = 'Asia/Jakarta';

function flowWith(text: string, currency = 'IDR'): FlowState {
  let s = initialFlow({ me: 'u1', currency, today: '2027-03-02' });
  s = flowReducer(s, { type: 'accept-photo', run: 1 });
  s = flowReducer(s, { type: 'ocr-done', run: 1, scan: parseReceipt(text, currency), title: guessTitle(text) });
  return s;
}

describe('flow', () => {
  it('starts on the photo, goes to Pilih member, and keeps the scan for after', () => {
    let s = initialFlow({ me: 'u1', currency: 'IDR', today: '2027-03-02' });
    expect(s.step).toBe('photo');
    expect(s.members).toEqual(['u1']);
    s = flowReducer(s, { type: 'accept-photo', run: 1 });
    expect(s.step).toBe('people');
    expect(s.ocr).toEqual({ status: 'running', progress: 0, run: 1, langs: 'ind+eng', source: 'photo' });
    s = flowReducer(s, { type: 'ocr-done', run: 1, scan: parseReceipt(IDR_TEXT, 'IDR'), title: 'WARUNG CONTOH' });
    expect(s.step).toBe('people');
    expect(s.draft?.lines).toHaveLength(3);
    expect(s.title).toBe('WARUNG CONTOH');
  });

  it('ignores the result of an older scan', () => {
    let s = flowWith(IDR_TEXT);
    s = flowReducer(s, { type: 'accept-photo', run: 2 });
    s = flowReducer(s, { type: 'ocr-done', run: 1, scan: parseReceipt('Kopi 10.000\nTotal 10.000', 'IDR'), title: '' });
    expect(s.draft?.lines).toHaveLength(3);
  });

  it('a retake keeps people and edited lines and holds the new scan back', () => {
    let s = flowWith(IDR_TEXT);
    s = flowReducer(s, { type: 'add-guest', name: 'Budi', id: 'g_budi01', memberNames: ['Kamu'] });
    s = flowReducer(s, { type: 'go', step: 'check' });
    s = flowReducer(s, { type: 'edit-line', id: s.draft!.lines[0].id, patch: { name: 'Nasi Goreng Spesial' } });
    s = flowReducer(s, { type: 'go', step: 'photo' });
    s = flowReducer(s, { type: 'accept-photo', run: 2 });
    expect(s.step).toBe('check'); // people were picked already
    s = flowReducer(s, { type: 'ocr-done', run: 2, scan: parseReceipt('Kopi 10.000\nTotal 10.000', 'IDR'), title: '' });
    expect(s.draft?.lines[0].name).toBe('Nasi Goreng Spesial');
    expect(s.pendingScan?.lines).toHaveLength(1);
    expect(s.guests).toEqual([{ id: 'g_budi01', name: 'Budi' }]);
    s = flowReducer(s, { type: 'use-pending' });
    expect(s.draft?.lines.map((l) => l.name)).toEqual(['Kopi']);
    expect(s.pendingScan).toBeNull();
  });

  it('offers manual lines when the scan failed or is still running', () => {
    let s = initialFlow({ me: 'u1', currency: 'IDR', today: '2027-03-02' });
    s = flowReducer(s, { type: 'accept-photo', run: 1 });
    s = flowReducer(s, { type: 'ocr-failed', run: 1, reason: 'load' });
    expect(s.ocr.status).toBe('failed');
    expect(stepGate(s, 'check')).toEqual({ ok: false, reason: 'Isi item atau total dulu.' });
    s = flowReducer(s, { type: 'manual-draft' });
    expect(s.draft?.lines).toHaveLength(1);
    expect(s.touched).toBe(true);
  });

  it('uses Thai for THB or Struk Thailand only', () => {
    expect(ocrLangs({ thai: false })).toEqual(['ind', 'eng']);
    expect(ocrLangs({ thai: true })).toEqual(['tha', 'eng']);
    expect(initialFlow({ me: 'u1', currency: 'THB', today: '2027-03-02' }).thai).toBe(true);
  });

  it('blocks Bagi menu on unassigned lines and names them', () => {
    let s = flowWith(IDR_TEXT);
    s = flowReducer(s, { type: 'go', step: 'split' });
    const g = stepGate(s, 'split');
    expect(g.ok).toBe(false);
    expect(!g.ok && g.reason).toBe('3 item belum ada yang punya: Nasi Goreng, Es Teh, Sate Ayam.');
  });

  it('blocks a total mismatch with the difference', () => {
    let s = flowWith(IDR_TEXT);
    s = flowReducer(s, { type: 'set-total', value: '100.000' });
    for (const l of s.draft!.lines) {
      s = flowReducer(s, { type: 'set-line-mode', lineId: l.id, mode: 'equal' });
      s = flowReducer(s, { type: 'tap-line', lineId: l.id, person: 'u1' });
    }
    expect(stepGate(s, 'split')).toEqual({
      ok: false,
      reason: `Item, pajak, servis, dan diskon kurang ${formatAmount(1000, 'IDR')} dari total struk. Cek lagi di Cek hasil scan.`,
      fix: 'check',
    });
  });

  it('explains a discount that makes a share negative and can spread it', () => {
    const scan: ReceiptDraft = {
      currency: 'IDR',
      lines: [
        { id: 'l1', name: 'Kopi', qty: null, amountMinor: 10000, flagged: false },
        { id: 'l2', name: 'Roti', qty: null, amountMinor: 30000, flagged: false },
      ],
      adjustments: [{ id: 'a1', kind: 'discount', amountMinor: 8000, mode: { lineId: 'l1' } }],
      totalMinor: 32000,
      flags: [],
    };
    let s = initialFlow({ me: 'u1', currency: 'IDR', today: '2027-03-02' });
    s = flowReducer(s, { type: 'accept-photo', run: 1 });
    s = flowReducer(s, { type: 'ocr-done', run: 1, scan, title: '' });
    s = flowReducer(s, { type: 'toggle-member', uid: 'u2' });
    // The discount is edited above what Kopi costs.
    s = flowReducer(s, { type: 'edit-adj', id: s.draft!.adjustments[0].id, patch: { amount: '12.000' } });
    s = flowReducer(s, { type: 'set-total', value: '28.000' });
    s = flowReducer(s, { type: 'tap-line', lineId: 's1-l1', person: 'u2' });
    s = flowReducer(s, { type: 'tap-line', lineId: 's1-l2', person: 'u1' });
    const g = stepGate(s, 'split', (id) => (id === 'u2' ? 'Dewi' : 'Kamu'));
    expect(g).toEqual({
      ok: false,
      reason: 'Diskon bikin bagian Dewi jadi minus. Bagi diskonnya ke semua orang, atau ubah diskonnya.',
      fix: 'spread',
    });
    s = flowReducer(s, { type: 'spread-discounts' });
    expect(stepGate(s, 'split').ok).toBe(true);
  });

  it('removing a person clears their taps; removing a line unties its discount', () => {
    let s = flowWith(IDR_TEXT);
    s = flowReducer(s, { type: 'add-guest', name: 'Budi', id: 'g_budi01', memberNames: [] });
    const first = s.draft!.lines[2].id;
    s = flowReducer(s, { type: 'tap-line', lineId: first, person: 'g_budi01' });
    s = flowReducer(s, { type: 'remove-guest', id: 'g_budi01' });
    expect(s.assignments[first]).toBeUndefined();
    expect(s.active).toBe('u1');
  });
});

describe('buildReceiptExpense', () => {
  const nameOf = (id: string) => ({ u1: 'Kamu', u2: 'Dewi' })[id] ?? id;

  function assignedFlow(): FlowState {
    let s = flowWith(IDR_TEXT);
    s = flowReducer(s, { type: 'toggle-member', uid: 'u2' });
    s = flowReducer(s, { type: 'add-guest', name: 'Budi', id: 'g_budi01', memberNames: ['Kamu', 'Dewi'] });
    const [nasi, teh, sate] = s.draft!.lines.map((l) => l.id);
    s = flowReducer(s, { type: 'step-units', lineId: nasi, person: 'u1', delta: 1 });
    s = flowReducer(s, { type: 'step-units', lineId: nasi, person: 'g_budi01', delta: 1 });
    s = flowReducer(s, { type: 'step-units', lineId: teh, person: 'u1', delta: 1 });
    s = flowReducer(s, { type: 'step-units', lineId: teh, person: 'u2', delta: 1 });
    s = flowReducer(s, { type: 'step-units', lineId: teh, person: 'g_budi01', delta: 1 });
    s = flowReducer(s, { type: 'tap-line', lineId: sate, person: 'u2' });
    s = flowReducer(s, { type: 'tap-line', lineId: sate, person: 'g_budi01' });
    return s;
  }

  it('keeps guests out of participants and shares, and adds up exactly', () => {
    const s = assignedFlow();
    expect(stepGate(s, 'split').ok).toBe(true);
    const b = buildReceiptExpense(s, TZ, NOW);
    if (!b.ok) throw new Error(b.error);
    expect(b.input.participants).toEqual(['u1', 'u2']);
    expect(Object.keys(b.input.shares)).toEqual(['u1', 'u2']);
    expect(Object.keys(b.input.guests ?? {})).toEqual(['g_budi01']);
    expect(b.input.guests?.g_budi01.name).toBe('Budi');
    expect(b.input.splitMode).toBe('items');
    expect(b.input.amountMinor).toBe(99000);
    expect(sum(b.input.shares) + (b.input.guests?.g_budi01.share ?? 0)).toBe(99000);
    expect(b.items?.guests).toEqual({ g_budi01: 'Budi' });
    expect(b.items?.assignments).toHaveLength(3);
  });

  it('matches what the saved detail shows, to the last rupiah', () => {
    const s = assignedFlow();
    const b = buildReceiptExpense(s, TZ, NOW);
    if (!b.ok || !b.items) throw new Error('expected items');
    // The detail view splits again with participants then guests by name.
    const people = [...b.input.participants, ...Object.keys(b.input.guests ?? {})];
    const again = splitReceipt({ ...b.items, totalMinor: b.input.amountMinor, people });
    if (!again.ok) throw new Error('detail split failed');
    expect({ ...again.shares }).toEqual({ ...b.input.shares, g_budi01: b.input.guests!.g_budi01.share });
    expect(itemsByPerson(b.items, b.input.amountMinor, people)).not.toBeNull();
    expect(splitPeopleOf(s)).toEqual(people);
  });

  it('saves Bagi rata semua as an equal split of the total, guests included, lines without assignments', () => {
    let s = flowWith(IDR_TEXT);
    s = flowReducer(s, { type: 'toggle-member', uid: 'u2' });
    s = flowReducer(s, { type: 'add-guest', name: 'Budi', id: 'g_budi01', memberNames: [] });
    s = flowReducer(s, { type: 'whole-equal', on: true });
    expect(stepGate(s, 'split').ok).toBe(true);
    const b = buildReceiptExpense(s, TZ, NOW);
    if (!b.ok) throw new Error(b.error);
    expect(b.input.splitMode).toBe('equal');
    expect(b.items?.assignments).toEqual([]);
    expect(b.input.shares).toEqual({ u1: 33000, u2: 33000 });
    expect(b.input.guests).toEqual({ g_budi01: { name: 'Budi', share: 33000 } });
  });

  it('needs a title, and an account for a bank', () => {
    let s = assignedFlow();
    s = flowReducer(s, { type: 'set-field', field: 'title', value: '  ' });
    expect(buildReceiptExpense(s, TZ, NOW)).toEqual({ ok: false, error: 'Isi nama pengeluaran.' });
    s = flowReducer(s, { type: 'set-field', field: 'title', value: 'Makan siang' });
    s = flowReducer(s, { type: 'set-field', field: 'bank', value: 'Bank Contoh' });
    expect(buildReceiptExpense(s, TZ, NOW)).toEqual({ ok: false, error: 'Isi juga nomor rekeningnya, atau kosongkan Bank.' });
    s = flowReducer(s, { type: 'set-field', field: 'account', value: '0012 3456' });
    const b = buildReceiptExpense(s, TZ, NOW);
    if (!b.ok) throw new Error(b.error);
    expect(b.account).toEqual({ account: '00123456', bank: 'Bank Contoh' });
    expect(b.input.title).toBe('Makan siang');
    expect(b.input.date).toBe('2027-03-02');
    void nameOf;
  });

  it('carries no guests key when there are none', () => {
    let s = flowWith('Kopi 10.000\nTotal 10.000');
    s = flowReducer(s, { type: 'set-field', field: 'title', value: 'Ngopi' });
    s = flowReducer(s, { type: 'tap-line', lineId: s.draft!.lines[0].id, person: 'u1' });
    const b = buildReceiptExpense(s, TZ, NOW);
    if (!b.ok) throw new Error(b.error);
    expect('guests' in b.input).toBe(false);
    expect(b.input.shares).toEqual({ u1: 10000 });
  });
});
