import { describe, expect, it } from 'vitest';
import type { ExpenseItemsDoc } from '../../src/data/types';
import { itemsByPerson, receiptLineRows, shareRows, summaryRows } from '../../src/lib/expenseForm';
import { formatAmount } from '../../src/lib/money';
import { draftFromScan } from '../../src/lib/receiptDraft';
import { flowReducer, initialFlow, type FlowState } from '../../src/lib/receiptFlow';
import { parseReceipt, type ReceiptDraft } from '../../src/lib/receiptParse';
import { buildReceiptExpense, stepGate } from '../../src/lib/receiptSave';

const NOW = new Date('2027-03-02T05:00:00Z');
const TZ = 'Asia/Jakarta';
const TEXT = ['WARUNG CONTOH', 'Nasi Goreng 2 x 25.000 50.000', 'Es Teh 3 @ 5.000 15.000', 'Sate Ayam 30.000', 'Diskon -5.000', 'PB1 10% 9.000', 'Total 99.000'].join('\n');

function scanned(text = TEXT, run = 1, from?: FlowState): FlowState {
  let s = from ?? initialFlow({ me: 'u1', currency: 'IDR', today: '2027-03-02' });
  s = flowReducer(s, { type: 'accept-photo', run });
  return flowReducer(s, { type: 'ocr-done', run, scan: parseReceipt(text, 'IDR'), title: '' });
}

function equalFlow(): FlowState {
  let s = scanned();
  s = flowReducer(s, { type: 'toggle-member', uid: 'u2' });
  s = flowReducer(s, { type: 'add-guest', name: 'Budi', id: 'g_budi01', memberNames: [] });
  s = flowReducer(s, { type: 'whole-equal', on: true });
  return flowReducer(s, { type: 'set-field', field: 'title', value: 'Makan siang' });
}

describe('Bagi rata semua', () => {
  it('stops on lines that do not add up to the total, until fixed or the printed total is chosen', () => {
    let s = flowReducer(equalFlow(), { type: 'set-total', value: '100.000' });
    const reason = `Item, pajak, servis, dan diskon kurang ${formatAmount(1000, 'IDR')} dari total struk. Cek lagi di Cek hasil scan, atau bagi rata total struk ${formatAmount(100000, 'IDR')}.`;
    expect(stepGate(s, 'split')).toEqual({ ok: false, reason, fix: 'total' });
    expect(buildReceiptExpense(s, TZ, NOW)).toEqual({ ok: false, error: reason });
    s = flowReducer(s, { type: 'confirm-total' });
    expect(stepGate(s, 'review').ok).toBe(true);
    const b = buildReceiptExpense(s, TZ, NOW);
    if (!b.ok) throw new Error(b.error);
    expect(b.input.amountMinor).toBe(100000);
    // Changing the lines again takes the confirmation back.
    s = flowReducer(s, { type: 'edit-line', id: s.draft!.lines[2].id, patch: { amount: '31.000' } });
    expect(s.totalConfirmed).toBe(false);
    expect(stepGate(s, 'split').ok).toBe(true);
  });

  it('asks for a title on Review like the item split', () => {
    const s = flowReducer(equalFlow(), { type: 'set-field', field: 'title', value: ' ' });
    expect(stepGate(s, 'split').ok).toBe(true);
    expect(stepGate(s, 'review')).toEqual({ ok: false, reason: 'Isi nama pengeluaran.' });
  });

  it('keeps the checked lines privately, with no assignments', () => {
    const b = buildReceiptExpense(equalFlow(), TZ, NOW);
    if (!b.ok) throw new Error(b.error);
    expect(b.input.splitMode).toBe('equal');
    expect(b.input.shares).toEqual({ u1: 33000, u2: 33000 });
    expect(b.input.guests).toEqual({ g_budi01: { name: 'Budi', share: 33000 } });
    expect(b.items?.lines.map((l) => l.name)).toEqual(['Nasi Goreng', 'Es Teh', 'Sate Ayam']);
    expect(b.items?.adjustments).toHaveLength(2);
    expect(b.items?.assignments).toEqual([]);
    expect(b.items?.guests).toEqual({ g_budi01: 'Budi' });
  });

  it('saves no items doc when nothing was itemised', () => {
    let s = initialFlow({ me: 'u1', currency: 'IDR', today: '2027-03-02' });
    s = flowReducer(s, { type: 'accept-photo', run: 1 });
    s = flowReducer(s, { type: 'ocr-failed', run: 1, reason: 'read' });
    s = flowReducer(s, { type: 'manual-draft' });
    s = flowReducer(s, { type: 'remove-line', id: s.draft!.lines[0].id });
    s = flowReducer(s, { type: 'set-total', value: '20.000' });
    s = flowReducer(s, { type: 'whole-equal', on: true });
    s = flowReducer(s, { type: 'set-field', field: 'title', value: 'Kopi' });
    const b = buildReceiptExpense(s, TZ, NOW);
    if (!b.ok) throw new Error(b.error);
    expect(b.items).toBeNull();
  });
});

describe('saved receipt lines', () => {
  const doc: ExpenseItemsDoc = {
    lines: [
      { id: 'a', name: 'Nasi Goreng', qty: 2, amountMinor: 50000, flagged: false },
      { id: 'b', name: 'Sate Ayam', qty: null, amountMinor: 30000, flagged: false },
    ],
    adjustments: [
      { id: 'd', kind: 'discount', amountMinor: 5000, mode: 'proportional' },
      { id: 't', kind: 'tax', amountMinor: 8000, mode: 'included' },
    ],
    assignments: [],
    guests: {},
  };

  it('lists the receipt for an equal split, with no per-person items', () => {
    expect(itemsByPerson(doc, 75000, ['u1', 'u2'])).toEqual({});
    expect(receiptLineRows(doc)).toEqual([
      { label: '2× Nasi Goreng', amountMinor: 50000 },
      { label: 'Sate Ayam', amountMinor: 30000 },
      { label: 'Diskon', amountMinor: -5000 },
      { label: 'Pajak (sudah termasuk)', amountMinor: 8000 },
    ]);
  });

  it('orders rows the same way for Review and the WhatsApp recap', () => {
    const e = { participants: ['u2', 'u1'], shares: { u1: 10, u2: 20 }, guests: { g_zz: { name: 'Wati', share: 5 }, g_aa: { name: 'Andi', share: 5 } } };
    const nameOf = (id: string | null | undefined) => ({ u1: 'Raka', u2: 'Dewi' })[id ?? ''] ?? '';
    expect(shareRows(e, nameOf).map((r) => r.id)).toEqual(['u2', 'u1', 'g_aa', 'g_zz']);
    expect(summaryRows(e, nameOf).map((r) => r.name)).toEqual(['Dewi', 'Raka', 'Andi (tamu)', 'Wati (tamu)']);
  });
});

describe('flow fixes', () => {
  it('a retake after Bagi menu taps waits as a new result instead of clearing them', () => {
    let s = scanned();
    const nasi = s.draft!.lines[0].id;
    s = flowReducer(s, { type: 'step-units', lineId: nasi, person: 'u1', delta: 1 });
    expect(s.touched).toBe(false);
    s = scanned('Kopi 10.000\nTotal 10.000', 2, s);
    expect(s.assignments[nasi]?.portions).toEqual({ u1: 1 });
    expect(s.pendingScan?.lines).toHaveLength(1);
    expect(s.ocr.source).toBe('photo');
  });

  it('tells a Thai re-read from a new photo', () => {
    let s = scanned();
    s = flowReducer(s, { type: 'accept-photo', run: 2, rescan: true });
    expect(s.ocr.source).toBe('rescan');
  });

  it('drops the no-lines notice once a line is added', () => {
    let s = scanned('Total 20.000');
    expect(s.draft!.flags).toContain('no-lines');
    s = flowReducer(s, { type: 'add-line' });
    expect(s.draft!.flags).not.toContain('no-lines');
  });

  it('flags only the tax the parser moved into the prices', () => {
    const scan: ReceiptDraft = {
      currency: 'IDR',
      lines: [{ id: 'l1', name: 'Kopi', qty: null, amountMinor: 10000, flagged: false }],
      adjustments: [
        { id: 'a1', kind: 'tax', amountMinor: 1000, mode: 'included' },
        { id: 'a2', kind: 'tax', amountMinor: 500, mode: 'proportional' },
      ],
      totalMinor: 10500,
      flags: ['tax-included-guess'],
    };
    expect(draftFromScan(scan, 's1').adjustments.map((a) => a.flagged)).toEqual([true, false]);
  });

  it('ignores Bank and Nomor rekening typed before the payment went to someone else', () => {
    let s = equalFlow();
    s = flowReducer(s, { type: 'set-field', field: 'bank', value: 'Bank Contoh' });
    s = flowReducer(s, { type: 'set-payer', uid: 'u2' });
    const b = buildReceiptExpense(s, TZ, NOW);
    if (!b.ok) throw new Error(b.error);
    expect(b.account).toBeNull();
    s = flowReducer(s, { type: 'set-payer', uid: 'u1' });
    expect(buildReceiptExpense(s, TZ, NOW)).toEqual({ ok: false, error: 'Isi juga nomor rekeningnya, atau kosongkan Bank.' });
  });
});
