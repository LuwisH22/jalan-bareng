import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseReceipt, type ReceiptDraft } from '../../src/lib/receiptParse';
import { receiptDiff, splitReceipt } from '../../src/lib/receiptSplit';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/receipts/${name}`, import.meta.url), 'utf8');
const brief = (d: ReceiptDraft) => d.lines.map((l) => [l.name, l.qty, l.amountMinor, l.flagged]);

describe('parseReceipt: Indonesian cafe', () => {
  const draft = parseReceipt(fixture('idr-cafe.txt'), 'IDR');

  it('reads item lines, joining a name with the price line under it', () => {
    expect(draft.currency).toBe('IDR');
    expect(brief(draft)).toEqual([
      ['Es Kopi Susu Aren', 2, 56000, false],
      ['Nasi Goreng Kampung', null, 45000, true],
      ['Mie Ayam Jamur', 2, 64000, false],
      ['Pisang Goreng Keju', null, 22000, false],
      ['Teh Tarik', null, 18000, true],
      ['Kerupuk Udang', null, 0, true],
      ['Air Mineral', null, 8000, false],
    ]);
  });

  it('reads discount, service and PB1 as proportional adjustments and the printed total', () => {
    expect(draft.adjustments.map((a) => [a.kind, a.amountMinor, a.mode])).toEqual([
      ['discount', 20000, 'proportional'],
      ['service', 10000, 'proportional'],
      ['tax', 21000, 'proportional'],
    ]);
    expect(draft.totalMinor).toBe(231000);
  });

  it('never turns subtotal, payment, change or header lines into items', () => {
    const names = draft.lines.map((l) => l.name.toLowerCase()).join('|');
    expect(names).not.toMatch(/total|tunai|kembali|kasir|meja|telp|terima/);
  });

  it('flags the mismatch caused by the unreadable price', () => {
    expect(draft.flags).toEqual(['total-mismatch']);
    expect(receiptDiff(draft.lines, draft.adjustments, draft.totalMinor ?? 0)).toBe(-7000);
  });

  it('an edited draft clears the mismatch, survives a JSON round trip and splits exactly', () => {
    const edited: ReceiptDraft = {
      ...draft,
      lines: draft.lines.map((l) => (l.name === 'Kerupuk Udang' ? { ...l, amountMinor: 7000, flagged: false } : l)),
    };
    expect(receiptDiff(edited.lines, edited.adjustments, 231000)).toBe(0);
    const stored = JSON.parse(JSON.stringify(edited)) as ReceiptDraft;
    expect(stored).toEqual(edited);

    const [kopi, nasi, mie, pisang, teh, kerupuk, air] = stored.lines.map((l) => l.id);
    const result = splitReceipt({
      lines: stored.lines,
      adjustments: stored.adjustments,
      totalMinor: 231000,
      people: ['u_ani', 'u_budi', 'g_k3x9'],
      assignments: [
        { lineId: kopi, mode: 'units', portions: { u_ani: 1, g_k3x9: 1 } },
        { lineId: nasi, mode: 'equal', portions: { u_budi: 1 } },
        { lineId: mie, mode: 'units', portions: { u_budi: 1, g_k3x9: 1 } },
        { lineId: pisang, mode: 'equal', portions: { u_ani: 1, u_budi: 1, g_k3x9: 1 } },
        { lineId: teh, mode: 'equal', portions: { u_ani: 1 } },
        { lineId: kerupuk, mode: 'equal', portions: { u_ani: 1, u_budi: 1, g_k3x9: 1 } },
        { lineId: air, mode: 'equal', portions: { g_k3x9: 1 } },
      ],
    });
    if (!result.ok) throw new Error(result.reason);
    expect(Object.values(result.shares).reduce((a, b) => a + b, 0)).toBe(231000);
  });
});

describe('parseReceipt: Thai restaurant', () => {
  const text = fixture('thb-restaurant.txt');

  it('reads comma thousands, dot decimals, the baht sign, Thai names and quantities', () => {
    const draft = parseReceipt(text, 'THB');
    expect(draft.currency).toBe('THB');
    expect(brief(draft)).toEqual([
      ['Pad Thai Goong', 2, 24000, false],
      ['ต้มยำกุ้ง', null, 18000, false],
      ['Som Tam Thai', null, 9000, true],
      ['Khao Niao', 3, 6000, false],
      ['Chang Beer', 2, 17000, false],
      ['Mango Sticky Rice', null, 12000, false],
    ]);
    expect(draft.adjustments.map((a) => [a.kind, a.amountMinor, a.mode])).toEqual([
      ['service', 8600, 'proportional'],
      ['tax', 6622, 'proportional'],
    ]);
    expect(draft.totalMinor).toBe(101222);
    expect(draft.flags).toEqual([]);
  });

  it('switches to the printed currency and says it guessed', () => {
    const draft = parseReceipt(text, 'IDR');
    expect(draft.currency).toBe('THB');
    expect(draft.totalMinor).toBe(101222);
    expect(draft.flags).toEqual(['currency-guess']);
  });

  it('guesses VAT is included when the items alone make the total, and says so', () => {
    const draft = parseReceipt(['Green Curry   150.00', 'Thai Tea   50.00', 'VAT 7%   13.08', 'Total   200.00'].join('\n'), 'THB');
    expect(draft.adjustments).toEqual([{ id: 'a1', kind: 'tax', amountMinor: 1308, mode: 'included' }]);
    expect(draft.flags).toEqual(['tax-included-guess']);
    const idr = parseReceipt(['Nasi   100.000', 'PB1 10%   10.000', 'Total   100.000'].join('\n'), 'IDR');
    expect(idr.adjustments[0].mode).toBe('included');
    expect(idr.flags).toEqual(['tax-included-guess']);
  });

  it('takes the last total-like line, including net totals, as the bill total', () => {
    const thai = parseReceipt(['Pad Thai   120.00', 'รวม   120.00', 'VAT 7%   8.40', 'ยอดสุทธิ   128.40'].join('\n'), 'THB');
    expect(thai.totalMinor).toBe(12840);
    expect(thai.adjustments[0].mode).toBe('proportional');
    expect(thai.flags).toEqual([]);
    const idr = parseReceipt(['Nasi   100.000', 'Total   100.000', 'PB1 10%   10.000', 'Grand Total   110.000'].join('\n'), 'IDR');
    expect(idr.totalMinor).toBe(110000);
    expect(parseReceipt(['Pasta   200.00', 'Net Total   200.00'].join('\n'), 'THB').totalMinor).toBe(20000);
  });

  it('reads net and netto as a total only when they are the whole label', () => {
    for (const item of ['Net Burger   45.000', 'Susu Netto 1L   45.000']) {
      const draft = parseReceipt(['Nasi   20.000', item, 'Total   65.000'].join('\n'), 'IDR');
      expect(draft.lines).toHaveLength(2);
      expect(draft.totalMinor).toBe(65000);
    }
    expect(parseReceipt(['Nasi   20.000', 'Netto :   20.000'].join('\n'), 'IDR').totalMinor).toBe(20000);
  });

  it('ignores total-like lines after payment and net lines below the total', () => {
    const total = (ls: string[], cur = 'IDR') => parseReceipt(ls.join('\n'), cur).totalMinor;
    expect(total(['Latte   80.00', 'Total   80.00', 'Cash   100.00', 'Change   20.00', 'Balance Due   0.00'], 'THB')).toBe(8000);
    expect(total(['Latte   80.00', 'Total   80.00', 'Cash', 'Change', 'Balance Due   0.00'], 'THB')).toBe(8000);
    expect(total(['Nasi   100.000', 'Total   100.000', 'Tunai   100.000', 'Total Hemat   5.000'])).toBe(100000);
    expect(total(['Nasi   100.000', 'PB1   10.000', 'Total Bayar   110.000', 'Bayar   150.000', 'Kembali   40.000'])).toBe(110000);
    for (const net of ['Net Amount   100.00', 'Net Sales   100.00']) {
      const draft = parseReceipt(['Latte   107.00', 'Total   107.00', net, 'VAT 7%   7.00'].join('\n'), 'THB');
      expect(draft.totalMinor).toBe(10700);
      expect(draft.flags).toEqual(['tax-included-guess']);
    }
    expect(total(['Nasi   100.000', 'Total   100.000', 'Diskon   -10.000', 'Grand Total   90.000'])).toBe(90000);
  });

  it('does not read "belum termasuk" as tax included', () => {
    const draft = parseReceipt(['Nasi   100.000', 'PB1 belum termasuk   10.000', 'Total   110.000'].join('\n'), 'IDR');
    expect(draft.adjustments[0].mode).toBe('proportional');
    expect(draft.flags).toEqual([]);
  });
});

describe('parseReceipt: quantities', () => {
  const draft = parseReceipt(fixture('qty-items.txt'), 'IDR');

  it('reads 2 x, x3, 2 @ and column quantities, and flags a qty times price that does not add up', () => {
    expect(brief(draft)).toEqual([
      ['Es Teh Manis', 2, 10000, false],
      ['Sate Ayam', 3, 60000, false],
      ['Nasi Putih', 3, 15000, false],
      ['Tempe Mendoan', 2, 8000, false],
      ['Sayur Asem', 1, 12000, false],
      ['Kopi Hitam', 2, 12000, false],
      ['Jeruk Panas', 2, 15000, true],
    ]);
  });

  it('ties a discount printed under an item to that item', () => {
    const sate = draft.lines[1].id;
    expect(draft.adjustments).toEqual([{ id: 'a1', kind: 'discount', amountMinor: 6000, mode: { lineId: sate } }]);
    expect(draft.totalMinor).toBe(126000);
    expect(draft.flags).toEqual([]);
  });

  it('does not tie a discount bigger than the item above it', () => {
    const draft = parseReceipt(
      ['Nasi Goreng   45.000', 'Es Teh   5.000', 'Diskon Member   -20.000', 'Subtotal   30.000', 'Total   30.000'].join('\n'),
      'IDR',
    );
    expect(draft.adjustments).toEqual([{ id: 'a1', kind: 'discount', amountMinor: 20000, mode: 'proportional' }]);
  });

  it('keeps a leading number without a marker in the name and flags it', () => {
    const draft = parseReceipt(['7 Up   15.000', '3 Sate Ayam   60.000', 'Total  75.000'].join('\n'), 'IDR');
    expect(brief(draft)).toEqual([
      ['7 Up', null, 15000, true],
      ['3 Sate Ayam', null, 60000, true],
    ]);
  });
});

describe('parseReceipt: noise and layout', () => {
  it('returns an empty flagged draft for unreadable text', () => {
    expect(parseReceipt(fixture('garbage.txt'), 'IDR')).toEqual({
      currency: 'IDR',
      lines: [],
      adjustments: [],
      totalMinor: null,
      flags: ['no-total', 'no-lines'],
    });
  });

  it('reads a label and its amount split over two lines', () => {
    const draft = parseReceipt(['Bakso Urat   30.000', 'Es Jeruk   12.000', 'TOTAL', '42.000'].join('\n'), 'IDR');
    expect(draft.totalMinor).toBe(42000);
    expect(draft.flags).toEqual([]);
  });

  it('keeps a priceless item line as a flagged line instead of dropping it', () => {
    const draft = parseReceipt(['Bakso Urat   30.000', 'Tahu Isi', 'Es Jeruk   12.000'].join('\n'), 'IDR');
    expect(brief(draft)).toEqual([
      ['Bakso Urat', null, 30000, false],
      ['Tahu Isi', null, 0, true],
      ['Es Jeruk', null, 12000, false],
    ]);
  });

  it('keeps a priceless first item after the header boundary, but not the shop name above it', () => {
    const draft = parseReceipt(['WARUNG X', 'Jl. A No. 1', '------', 'Nasi Goreng', 'Es Teh   5.000', 'Total   30.000'].join('\n'), 'IDR');
    expect(brief(draft)).toEqual([
      ['Nasi Goreng', null, 0, true],
      ['Es Teh', null, 5000, false],
    ]);
  });

  it('keeps header lines ending in a short number out of the items', () => {
    const items = (ls: string[], cur = 'IDR') => parseReceipt(ls.join('\n'), cur).lines.map((l) => l.name);
    expect(items(['KOPI SENJA', 'Cabang 12', 'Ruko Melati Blok B 5', 'Pelanggan Umum', 'Kopi Susu   25.000', 'Total   25.000'])).toEqual([
      'Kopi Susu',
    ]);
    expect(items(['KOPI SENJA', 'POS 01', 'Shift 1', 'Kopi Susu   25.000', 'Total   25.000'])).toEqual(['Kopi Susu']);
    expect(items(['ร้านอาหาร', 'สาขา 12', 'Pad Thai   120.00', 'Total   120.00'], 'THB')).toEqual(['Pad Thai']);
    expect(items(['KOPI SENJA', 'No. 123456', 'No. Struk : 12345', 'Kopi Susu   25.000', 'Total   25.000'])).toEqual(['Kopi Susu']);
    expect(items(['CAFE', 'Bill No 4521', 'Latte   80.00', 'Total   80.00'], 'THB')).toEqual(['Latte']);
    expect(items(['KOPI SENJA', 'Jl. Melati 5', '--------', 'Description', 'Item  Qty  Harga', 'Dine In', 'Kopi Susu   25.000'])).toEqual([
      'Kopi Susu',
    ]);
  });

  it('flags a priced line that starts with a weak info word', () => {
    const draft = parseReceipt(['KOPI SENJA', 'Order 125', 'Kopi Susu   25.000', 'Total   25.000'].join('\n'), 'IDR');
    expect(brief(draft)[0]).toEqual(['Order', null, 125, true]);
  });

  it('keeps a first item whose price cannot be read once the header has ended', () => {
    const draft = parseReceipt(['CAFE', '-----', 'Thai Tea   60', 'Pad Thai   120.00', 'Total   180.00'].join('\n'), 'THB');
    expect(brief(draft)).toEqual([
      ['Thai Tea', null, 0, true],
      ['Pad Thai', null, 12000, false],
    ]);
  });

  it('keeps (flagged) priced items that start like info words, and still skips real info lines', () => {
    const draft = parseReceipt(
      ['No. 00123', 'Table 12', 'Order #4521', 'Kopi   Rp 25.000', 'No Sugar Latte   30.000', 'Bill Burger   45.000', 'Total  Rp 100.000'].join('\n'),
      'IDR',
    );
    expect(brief(draft)).toEqual([
      ['Kopi', null, 25000, false],
      ['No Sugar Latte', null, 30000, true],
      ['Bill Burger', null, 45000, true],
    ]);
    expect(draft.flags).toEqual([]);
  });

  it('keeps promo and voucher items as flagged items unless printed with a minus', () => {
    const draft = parseReceipt(
      ['Nasi Ayam   25.000', 'Paket Promo Kopi   30.000', 'Voucher   -5.000', 'Subtotal  50.000', 'Total   50.000'].join('\n'),
      'IDR',
    );
    expect(brief(draft)).toEqual([
      ['Nasi Ayam', null, 25000, false],
      ['Paket Promo Kopi', null, 30000, true],
    ]);
    expect(draft.adjustments).toEqual([{ id: 'a1', kind: 'discount', amountMinor: 5000, mode: { lineId: 'l2' } }]);
  });

  it('flags a line whose amount reads as zero', () => {
    const draft = parseReceipt(['Bakso Urat   30.000', 'Nasi Goreng   25 000'].join('\n'), 'IDR');
    expect(draft.lines[1]).toMatchObject({ name: 'Nasi Goreng', amountMinor: 0, flagged: true });
  });

  it('reads a negative line without a keyword as a discount', () => {
    const draft = parseReceipt(['Bakso Urat   30.000', 'Member Hemat   -3.000', 'Total   27.000'].join('\n'), 'IDR');
    expect(draft.lines).toHaveLength(1);
    expect(draft.adjustments).toEqual([{ id: 'a1', kind: 'discount', amountMinor: 3000, mode: 'proportional' }]);
    expect(draft.flags).toEqual([]);
  });

  it('accepts IDR printed with comma thousands and zero decimals', () => {
    const draft = parseReceipt(['Rawon   35,000', 'Es Teh   5.000,00', 'Total  Rp40,000'].join('\n'), 'IDR');
    expect(draft.lines.map((l) => l.amountMinor)).toEqual([35000, 5000]);
    expect(draft.totalMinor).toBe(40000);
  });
});
