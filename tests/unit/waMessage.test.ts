import { afterEach, describe, expect, it, vi } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import type { Booking, Expense, ExpenseItemsDoc, WithId } from '../../src/data/types';
import { copyText, shareText } from '../../src/lib/share';
import {
  accountPayload,
  bookingDetailText,
  bookingRecapText,
  bookingUpdateBookings,
  bookingUpdateText,
  expenseMessages,
  expenseSummaryText,
  normalizeWhatsappGroupUrl,
  sanitizeWa,
  waAmount,
} from '../../src/lib/waMessage';

describe('normalizeWhatsappGroupUrl', () => {
  it('accepts a group invite link and trims it', () => {
    expect(normalizeWhatsappGroupUrl('  https://chat.whatsapp.com/AbCdEf123456  ')).toBe('https://chat.whatsapp.com/AbCdEf123456');
  });

  it('drops a query string and a hash', () => {
    expect(normalizeWhatsappGroupUrl('https://chat.whatsapp.com/AbCdEf123456?mode=ac_t')).toBe('https://chat.whatsapp.com/AbCdEf123456');
    expect(normalizeWhatsappGroupUrl('https://chat.whatsapp.com/AbCdEf123456#x')).toBe('https://chat.whatsapp.com/AbCdEf123456');
  });

  it('rejects http, another host, a too short or too long code, and anything else', () => {
    expect(normalizeWhatsappGroupUrl('http://chat.whatsapp.com/AbCdEf123456')).toBeNull();
    expect(normalizeWhatsappGroupUrl('https://wa.me/AbCdEf123456')).toBeNull();
    expect(normalizeWhatsappGroupUrl('https://chat.whatsapp.com.evil.test/AbCdEf123456')).toBeNull();
    expect(normalizeWhatsappGroupUrl('https://chat.whatsapp.com/Abc123')).toBeNull();
    expect(normalizeWhatsappGroupUrl(`https://chat.whatsapp.com/${'a'.repeat(41)}`)).toBeNull();
    expect(normalizeWhatsappGroupUrl('https://chat.whatsapp.com/AbCdEf123456/extra')).toBeNull();
    expect(normalizeWhatsappGroupUrl('https://chat.whatsapp.com/AbCd-Ef123456')).toBeNull();
    expect(normalizeWhatsappGroupUrl('')).toBeNull();
  });
});

describe('sanitizeWa', () => {
  it('removes WhatsApp formatting marks', () => {
    expect(sanitizeWa('*bold* _x_ ~coret~ `kode`')).toBe('bold x coret kode');
  });

  it('collapses line breaks and runs of spaces to one space, then trims', () => {
    expect(sanitizeWa('  Villa\nSenggigi \r\n\t baru  ')).toBe('Villa Senggigi baru');
  });

  it('keeps a value from opening a quote or a list at the start of a line', () => {
    expect(sanitizeWa('> Lombok')).toBe('Lombok');
    expect(sanitizeWa('- Lombok')).toBe('Lombok');
    expect(sanitizeWa('• Lombok')).toBe('Lombok');
    expect(sanitizeWa(' >- Lombok')).toBe('Lombok');
    expect(sanitizeWa('2. Lombok')).toBe('2) Lombok');
    expect(sanitizeWa('Lombok - Gili 2. hari')).toBe('Lombok - Gili 2. hari');
    expect(sanitizeWa('2.5 jam')).toBe('2.5 jam');
  });
});

describe('waAmount', () => {
  it('writes rupiah without a space after the symbol', () => {
    expect(waAmount(240000, 'IDR')).toBe('Rp240.000');
    expect(waAmount(1250000, 'IDR')).toBe('Rp1.250.000');
  });

  it('writes baht with its code and two decimals', () => {
    expect(waAmount(4550, 'THB')).toBe('THB45,50');
  });
});

describe('expenseSummaryText', () => {
  const base = {
    tripName: 'Lesgow',
    title: 'Taksi bandara',
    dateLabel: '9 Des',
    currency: 'IDR',
    totalMinor: 240000,
    payerName: 'Dewi',
  };

  it('matches the brief example with "- Name : amount" rows', () => {
    const text = expenseSummaryText({
      ...base,
      rows: [
        { name: 'Dewi', amountMinor: 80000 },
        { name: 'Luwis', amountMinor: 80000 },
        { name: 'Rafi', amountMinor: 80000 },
      ],
    });
    expect(text).toBe(
      [
        '💸 *LESGOW · PENGELUARAN BARU*',
        '*Taksi bandara* · 9 Des',
        'Total Rp240.000 · Dibayar oleh Dewi',
        '',
        '*Pembagian*',
        '- Dewi : Rp80.000',
        '- Luwis : Rp80.000',
        '- Rafi : Rp80.000',
      ].join('\n'),
    );
    expect(text).not.toContain('\u2014');
  });

  it('keeps uneven custom shares exactly as saved', () => {
    const text = expenseSummaryText({
      ...base,
      totalMinor: 100000,
      rows: [
        { name: 'Dewi', amountMinor: 33334 },
        { name: 'Luwis', amountMinor: 33333 },
        { name: 'Rafi', amountMinor: 33333 },
      ],
    });
    expect(text).toContain('Total Rp100.000');
    expect(text).toContain('- Dewi : Rp33.334\n- Luwis : Rp33.333\n- Rafi : Rp33.333');
  });

  it('lists a guest row like any other name', () => {
    const text = expenseSummaryText({ ...base, rows: [{ name: 'Dewi', amountMinor: 120000 }, { name: 'Sari (tamu)', amountMinor: 120000 }] });
    expect(text).toContain('- Sari (tamu) : Rp120.000');
  });

  it('puts items under their row as indented lines', () => {
    const text = expenseSummaryText({
      ...base,
      rows: [
        { name: 'Dewi', amountMinor: 150000, items: ['Nasi goreng', 'Es *teh*'] },
        { name: 'Rafi', amountMinor: 90000, items: [] },
      ],
    });
    expect(text).toContain('- Dewi : Rp150.000\n  · Nasi goreng\n  · Es teh\n- Rafi : Rp90.000');
  });

  it('says PENGELUARAN DIUBAH for an edit and PENGELUARAN BARU by default', () => {
    const rows = [{ name: 'Luwis', amountMinor: 240000 }];
    expect(expenseSummaryText({ ...base, rows, edited: true }).split('\n')[0]).toBe('💸 *LESGOW · PENGELUARAN DIUBAH*');
    expect(expenseSummaryText({ ...base, rows, edited: false }).split('\n')[0]).toBe('💸 *LESGOW · PENGELUARAN BARU*');
    expect(expenseSummaryText({ ...base, rows }).split('\n')[0]).toBe('💸 *LESGOW · PENGELUARAN BARU*');
  });

  it('adds the transfer line only when given, after a blank line', () => {
    const rows = [{ name: 'Luwis', amountMinor: 240000 }];
    const without = expenseSummaryText({ ...base, rows });
    expect(without).not.toContain('Transfer');
    const withTransfer = expenseSummaryText({ ...base, rows, transfer: { payerName: 'Dewi', bank: 'BCA' } });
    expect(withTransfer.endsWith('- Luwis : Rp240.000\n\nTransfer ke Dewi · BCA')).toBe(true);
  });

  it('sanitizes names and titles so they cannot break the formatting', () => {
    const text = expenseSummaryText({
      ...base,
      tripName: 'Les*gow*',
      title: 'Taksi\n_bandara_',
      payerName: '~Dewi~',
      rows: [{ name: 'Lu*wis\nX', amountMinor: 240000 }],
    });
    expect(text).toContain('💸 *LESGOW · PENGELUARAN BARU*');
    expect(text).toContain('*Taksi bandara* · 9 Des');
    expect(text).toContain('Dibayar oleh Dewi');
    expect(text).toContain('- Luwis X : Rp240.000');
  });
});

function ts() {
  return Timestamp.fromMillis(0);
}

function booking(id: string, extra: Partial<Booking>): WithId<Booking> {
  return {
    id,
    type: 'hotel',
    title: 'Villa',
    ref: 'KODE123',
    startAt: null,
    endAt: null,
    checkInAt: null,
    tz: 'Asia/Makassar',
    address: '',
    mapsUrl: '',
    driveUrl: 'https://drive.google.com/file/d/rahasia',
    notes: '',
    forUids: [],
    createdBy: 'o',
    required: true,
    payerUid: 'dewi',
    currency: 'IDR',
    shares: {},
    paid: {},
    updatedAt: ts(),
    ...extra,
  };
}

const names: Record<string, string> = { dewi: 'Dewi', luwis: 'Luwis', rafi: 'Rafi' };
const nameOf = (uid: string | null | undefined) => (uid ? names[uid] ?? 'Mantan anggota' : 'Belum ada');

describe('bookingUpdateBookings', () => {
  it('uses the saved obligations: required bookings only, the payer own share left out', () => {
    const list = [
      booking('b1', { title: 'Villa Senggigi', payerUid: 'dewi', shares: { dewi: 500000, luwis: 500000, rafi: 500000 } }),
      booking('b2', { title: 'Kapal cepat', payerUid: 'luwis', currency: 'THB', shares: { dewi: 4550, luwis: 4550 }, paid: { dewi: { at: ts(), by: 'o' } } }),
      booking('b3', { title: 'Sewa motor', required: false, payerUid: null, shares: {} }),
    ];
    expect(bookingUpdateBookings(list, ['dewi', 'luwis', 'rafi'], nameOf)).toEqual([
      { title: 'Kapal cepat', payerName: 'Luwis', currency: 'THB', rows: [{ name: 'Dewi', amountMinor: 4550, paid: true }] },
      {
        title: 'Villa Senggigi',
        payerName: 'Dewi',
        currency: 'IDR',
        rows: [
          { name: 'Luwis', amountMinor: 500000, paid: false },
          { name: 'Rafi', amountMinor: 500000, paid: false },
        ],
      },
    ]);
  });
});

describe('bookingUpdateText', () => {
  const input = {
    tripName: 'Lesgow',
    destination: 'Lombok',
    dateRange: 'Sab 16 Jan sampai Rab 20 Jan',
    meetup: 'Sab, 16 Jan 2027 · 07.00 WIB di Terminal 3',
    bookings: [
      {
        title: 'Villa Senggigi',
        payerName: 'Dewi',
        currency: 'IDR',
        rows: [
          { name: 'Luwis', amountMinor: 500000 },
          { name: 'Rafi', amountMinor: 500000 },
        ],
      },
      { title: 'Kapal cepat', payerName: 'Luwis', currency: 'THB', rows: [{ name: 'Dewi', amountMinor: 4550, paid: true }] },
    ],
  };

  it('writes the trip, the meetup and each booking with who paid and who owes what', () => {
    expect(bookingUpdateText(input)).toBe(
      [
        '🧳 *LESGOW · UPDATE BOOKING*',
        'Lombok · Sab 16 Jan sampai Rab 20 Jan',
        'Kumpul: Sab, 16 Jan 2027 · 07.00 WIB di Terminal 3',
        '',
        '*Villa Senggigi*',
        'Dibayar oleh Dewi',
        '- Luwis : Rp500.000',
        '- Rafi : Rp500.000',
        '',
        '*Kapal cepat*',
        'Dibayar oleh Luwis',
        '- Dewi : THB45,50 (lunas)',
      ].join('\n'),
    );
  });

  it('starts the destination line with plain text even when the destination looks like a quote', () => {
    expect(bookingUpdateText({ ...input, destination: '> Lombok' }).split('\n')[1]).toBe('Lombok · Sab 16 Jan sampai Rab 20 Jan');
  });

  it('skips the meetup line when there is none and says so when nobody owes anything', () => {
    const text = bookingUpdateText({
      ...input,
      meetup: null,
      bookings: [{ title: 'Villa', payerName: 'Dewi', currency: 'IDR', rows: [] }],
    });
    expect(text).not.toContain('Kumpul');
    expect(text).toContain('*Villa*\nDibayar oleh Dewi\nTidak ada yang perlu transfer.');
  });
});

describe('group messages carry no private data', () => {
  // Whole records as they come from Firestore, private fields included, spread into the inputs.
  const secrets = {
    account: '0012345678',
    email: 'dewi@contoh.test',
    driveUrl: 'https://drive.google.com/file/d/rahasia',
    receiptUrl: 'https://drive.google.com/struk',
    inviteToken: 'inv_9f8e7d6c5b4a',
  };
  const leaks = (text: string) => [
    text.includes('0012345678'),
    /\d{6,}/.test(text),
    text.includes('@'),
    /https?:/.test(text),
    text.includes('inv_'),
  ];

  it('expense summary', () => {
    const input = {
      ...secrets,
      tripName: 'Lesgow',
      title: 'Makan malam',
      dateLabel: '9 Des',
      currency: 'IDR',
      totalMinor: 1250000,
      payerName: 'Dewi',
      rows: [{ ...secrets, name: 'Luwis', amountMinor: 1250000 }],
      transfer: { ...secrets, payerName: 'Dewi', bank: 'BCA' },
    };
    expect(leaks(expenseSummaryText(input))).toEqual([false, false, false, false, false]);
  });

  it('booking update', () => {
    const list = [booking('b1', { title: 'Villa', shares: { dewi: 1250000, luwis: 1250000 } })];
    const text = bookingUpdateText({
      ...secrets,
      tripName: 'Lesgow',
      destination: 'Lombok',
      dateRange: 'Sab 16 Jan sampai Rab 20 Jan',
      meetup: null,
      bookings: bookingUpdateBookings(list, ['dewi', 'luwis'], nameOf).map((b) => ({ ...secrets, ...b })),
    });
    expect(text).toContain('- Luwis : Rp1.250.000');
    expect(text).not.toContain('KODE123');
    expect(leaks(text)).toEqual([false, false, false, false, false]);
  });
});

describe('accountPayload', () => {
  it('is the saved account string, unchanged', () => {
    expect(accountPayload('0012345678')).toBe('0012345678');
    expect(accountPayload('0000')).toBe('0000');
  });
});

describe('expenseMessages', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // Saved as Firestore returns it: Dewi paid, a custom split over three members.
  const expense: Expense = {
    title: 'Taksi bandara',
    category: 'Transport',
    amountMinor: 100000,
    currency: 'IDR',
    payerUid: 'dewi',
    participants: ['dewi', 'luwis', 'rafi'],
    splitMode: 'custom',
    shares: { dewi: 33334, luwis: 33333, rafi: 33333 },
    receiptUrl: '',
    date: '2026-12-09',
    createdBy: 'dewi',
    version: 2,
    updatedAt: ts(),
    hasAccount: true,
  };
  const saved = { account: '0012345678', bank: 'BCA' };
  const build = (pay: { account: string | null; bank: string | null } | null, mayRead = true, saved = true) =>
    expenseMessages({ tripName: 'Lesgow', expense, nameOf, pay, mayRead, saved });

  it('with bank and account saved: the summary gets a transfer line and the number is its own message', () => {
    const m = build(saved);
    expect(m.summary).toBe(
      [
        '💸 *LESGOW · PENGELUARAN BARU*',
        '*Taksi bandara* · Rab 9 Des',
        'Total Rp100.000 · Dibayar oleh Dewi',
        '',
        '*Pembagian*',
        '- Dewi : Rp33.334',
        '- Luwis : Rp33.333',
        '- Rafi : Rp33.333',
        '',
        'Transfer ke Dewi · BCA',
      ].join('\n'),
    );
    expect(m.account).toBe('0012345678');
  });

  it('a guest gets their own row after the members, and the rows add up to the total', () => {
    const withGuest: Expense = {
      ...expense,
      amountMinor: 130000,
      splitMode: 'items',
      shares: { dewi: 40000, luwis: 30000, rafi: 30000 },
      guests: { g_abc123: { name: 'Budi', share: 30000 } },
    };
    const m = expenseMessages({ tripName: 'Lesgow', expense: withGuest, nameOf, pay: saved, mayRead: true, saved: true });
    const rows = m.summary.split('\n').filter((l) => l.startsWith('- '));
    expect(rows).toEqual(['- Dewi : Rp40.000', '- Luwis : Rp30.000', '- Rafi : Rp30.000', '- Budi (tamu) : Rp30.000']);
    const sum = rows.reduce((s, r) => s + Number(r.replace(/\D/g, '')), 0);
    expect(sum).toBe(130000);
    expect(m.summary).not.toContain('0012345678');
    expect(m.summary).not.toContain('g_abc123');
  });

  describe('with a saved item breakdown', () => {
    const itemExpense: Expense = {
      ...expense,
      amountMinor: 110000,
      splitMode: 'items',
      participants: ['dewi', 'luwis'],
      shares: { dewi: 55000, luwis: 30000 },
      guests: { g_abc123: { name: 'Budi', share: 25000 } },
    };
    const items: ExpenseItemsDoc = {
      lines: [
        { id: 'l1', name: 'Nasi Goreng', qty: 2, amountMinor: 50000, flagged: false },
        { id: 'l2', name: 'Teko Teh', qty: null, amountMinor: 20000, flagged: false },
        { id: 'l3', name: 'Ayam *Bakar*', qty: null, amountMinor: 40000, flagged: false },
      ],
      adjustments: [],
      assignments: [
        { lineId: 'l1', mode: 'units', portions: { dewi: 1, g_abc123: 1 } },
        { lineId: 'l2', mode: 'equal', portions: { luwis: 1, dewi: 1 } },
        { lineId: 'l3', mode: 'equal', portions: { luwis: 1, dewi: 1 } },
      ],
      guests: { g_abc123: 'Budi' },
    };
    const run = (o: { mayRead?: boolean; saved?: boolean; withItems?: boolean } = {}) =>
      expenseMessages({
        tripName: 'Lesgow',
        expense: itemExpense,
        nameOf,
        pay: null,
        mayRead: o.mayRead ?? true,
        saved: o.saved ?? true,
        items: o.withItems === false ? null : items,
      }).summary;

    it('lists each person their items under their row, guests marked (tamu)', () => {
      expect(run().split('\n').slice(4)).toEqual([
        '*Pembagian*',
        '- Dewi : Rp55.000',
        '  · 1× Nasi Goreng',
        '  · Teko Teh (dibagi 2)',
        '  · Ayam Bakar (dibagi 2)',
        '- Luwis : Rp30.000',
        '  · Teko Teh (dibagi 2)',
        '  · Ayam Bakar (dibagi 2)',
        '- Budi (tamu) : Rp25.000',
        '  · 1× Nasi Goreng',
      ]);
    });

    it('leaves the items out for a viewer without access, before the save is on the server, or without the doc', () => {
      for (const summary of [run({ mayRead: false }), run({ saved: false }), run({ withItems: false })]) {
        expect(summary).not.toContain('·  ');
        expect(summary).not.toContain('Nasi');
        expect(summary).toContain('- Budi (tamu) : Rp25.000');
      }
    });
  });

  it('never puts the account number in the summary', () => {
    for (const pay of [saved, { account: '0012345678', bank: null }, null]) {
      for (const mayRead of [true, false]) {
        const { summary } = build(pay, mayRead);
        expect(summary).not.toContain('0012345678');
        expect(summary).not.toMatch(/\d{6,}/);
      }
    }
  });

  it('a saved number with leading zeros survives the preview, the share and the copy', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { share, clipboard: { writeText } });
    const m = build({ account: '0012345678', bank: 'Jago' });
    expect(m.account).toBe('0012345678');
    expect(await shareText(m.account!)).toBe('shared');
    expect(await copyText(m.account!)).toBe(true);
    expect(share).toHaveBeenCalledWith({ text: '0012345678' });
    expect(writeText).toHaveBeenCalledWith('0012345678');
  });

  it('an expense missing a bank name: no transfer line and no number message', () => {
    const m = build({ account: '0012345678', bank: null });
    expect(m.summary).not.toContain('Transfer');
    expect(m.account).toBeNull();
  });

  it('an expense missing the account: no transfer line and no number message', () => {
    const m = build({ account: null, bank: 'BCA' });
    expect(m.summary).not.toContain('Transfer');
    expect(m.account).toBeNull();
  });

  it('an expense still waiting for the server: no transfer line and no number, whatever the cache says', () => {
    const m = build(saved, true, false);
    expect(m.summary).toBe(build(null).summary);
    expect(m.account).toBeNull();
  });

  it('heads an edited expense PENGELUARAN DIUBAH', () => {
    const m = expenseMessages({ tripName: 'Lesgow', expense, nameOf, pay: saved, mayRead: true, saved: true, edited: true });
    expect(m.summary.split('\n')[0]).toBe('💸 *LESGOW · PENGELUARAN DIUBAH*');
    expect(m.summary).toContain('Transfer ke Dewi · BCA');
    expect(build(saved).summary.split('\n')[0]).toBe('💸 *LESGOW · PENGELUARAN BARU*');
  });

  it('a member who may not read the pay detail gets the summary only', () => {
    const m = build(saved, false);
    expect(m.summary).toBe(build(null).summary);
    expect(m.summary).not.toContain('Transfer');
    expect(m.summary).not.toContain('BCA');
    expect(m.account).toBeNull();
  });
});

describe('bookingRecapText', () => {
  it('writes the recap in the agreed WhatsApp layout', () => {
    const text = bookingRecapText('Karimun Jawa 2027', [
      { from: 'Luwis', to: 'Dinda', currency: 'IDR', items: [{ title: 'Bensin motor', amountMinor: 25_000 }, { title: 'Kapal PP', amountMinor: 450_000 }] },
    ]);
    expect(text).toBe(
      ['*REKAP BOOKING*', 'Karimun Jawa 2027', '', '*Luwis → Dinda*', '- Bensin motor — Rp25.000', '- Kapal PP — Rp450.000', '', '*Total transfer: Rp475.000*'].join('\n'),
    );
  });

  it('gives every member and payer a block with its own total, and strips formatting from names', () => {
    const text = bookingRecapText('*Trip*', [
      { from: 'Luwis', to: 'Dinda', currency: 'IDR', items: [{ title: 'Kapal', amountMinor: 450_000 }] },
      { from: '_Sari_', to: 'Raka', currency: 'THB', items: [{ title: 'Hotel', amountMinor: 120_050 }] },
    ]);
    expect(text.split('\n')).toEqual([
      '*REKAP BOOKING*',
      'Trip',
      '',
      '*Luwis → Dinda*',
      '- Kapal — Rp450.000',
      '',
      '*Total transfer: Rp450.000*',
      '',
      '*Sari → Raka*',
      `- Hotel — ${waAmount(120_050, 'THB')}`,
      '',
      `*Total transfer: ${waAmount(120_050, 'THB')}*`,
    ]);
  });
});

describe('bookingDetailText', () => {
  it('lists the facts and the split one per line, with the payer’s share and paid shares marked', () => {
    const text = bookingDetailText({
      tripName: 'Karimun Jawa 2027',
      title: 'Kapal PP',
      typeLabel: 'Kapal',
      facts: [
        { label: 'Kode booking', value: 'KJ123' },
        { label: 'Catatan', value: 'Bawa KTP\nDatang 30 menit sebelumnya' },
      ],
      pay: {
        payerName: 'Dinda',
        currency: 'IDR',
        rows: [
          { name: 'Dinda', amountMinor: 450_000, payer: true },
          { name: 'Luwis', amountMinor: 450_000, paid: true },
          { name: 'Sari', amountMinor: 450_000 },
        ],
      },
    });
    expect(text.split('\n')).toEqual([
      '*DETAIL BOOKING*',
      'Karimun Jawa 2027',
      '',
      '*Kapal PP*',
      'Kapal',
      'Kode booking: KJ123',
      'Catatan: Bawa KTP Datang 30 menit sebelumnya',
      '',
      '*Pembagian · dibayar Dinda*',
      '- Dinda — Rp450.000 (yang bayar)',
      '- Luwis — Rp450.000 (lunas)',
      '- Sari — Rp450.000',
      '',
      '*Total: Rp1.350.000*',
    ]);
  });

  it('leaves the split out for a booking nobody has to pay', () => {
    const text = bookingDetailText({ tripName: 'Trip', title: 'Villa', typeLabel: 'Penginapan', facts: [], pay: null });
    expect(text).toBe(['*DETAIL BOOKING*', 'Trip', '', '*Villa*', 'Penginapan'].join('\n'));
  });
});
