import { describe, expect, it } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import type { Booking, WithId } from '../../src/data/types';
import {
  bookingUpdateBookings,
  bookingUpdateText,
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
