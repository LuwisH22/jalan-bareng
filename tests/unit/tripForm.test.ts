import { describe, expect, it } from 'vitest';
import { meetupInstant, validateTripForm, whatsappLinkError, type TripFormValue } from '../../src/lib/tripForm';
import { MAX_TRIP_DAYS } from '../../src/lib/time';

function form(over: Partial<TripFormValue> = {}, target: Partial<TripFormValue['target']> = {}): TripFormValue {
  return {
    name: 'Tokyo Januari',
    destination: 'Tokyo',
    tz: 'Asia/Tokyo',
    startDate: '2027-01-15',
    endDate: '2027-01-20',
    ...over,
    target: { date: '2027-01-15', time: '13:00', tz: 'Asia/Tokyo', place: 'Terminal 3 Soekarno-Hatta', ...target },
  };
}

describe('validateTripForm', () => {
  it('accepts a complete form', () => {
    expect(validateTripForm(form())).toBeNull();
  });

  it('rejects an empty Nama trip, Tujuan trip and Nama tempat titik kumpul', () => {
    expect(validateTripForm(form({ name: '  ' }))).toBe('Isi nama trip.');
    expect(validateTripForm(form({ destination: '' }))).toBe('Isi tujuan trip.');
    expect(validateTripForm(form({}, { place: ' ' }))).toBe('Isi nama tempat titik kumpul.');
  });

  it('rejects a Hari terakhir before Hari pertama', () => {
    expect(validateTripForm(form({ endDate: '2027-01-14' }))).toBe('Hari terakhir tidak boleh sebelum hari pertama.');
  });

  it('rejects more than MAX_TRIP_DAYS', () => {
    expect(validateTripForm(form({ endDate: '2027-03-15' }, { date: '2027-03-15' }))).toBeNull();
    expect(validateTripForm(form({ endDate: '2027-03-16' }, { date: '2027-03-15' }))).toBe(`Trip paling lama ${MAX_TRIP_DAYS} hari.`);
  });

  it('accepts a meetup the evening before Hari pertama', () => {
    expect(validateTripForm(form({}, { date: '2027-01-14', time: '19:00' }))).toBeNull();
  });

  it('rejects a meetup more than 7 days before Hari pertama', () => {
    expect(validateTripForm(form({}, { date: '2027-01-08', time: '00:00' }))).toBeNull();
    expect(validateTripForm(form({}, { date: '2027-01-07', time: '23:59' }))).toBe('Titik kumpul paling awal 7 hari sebelum hari pertama.');
  });

  it('rejects a meetup after Hari terakhir ends in the trip zone', () => {
    expect(validateTripForm(form({}, { date: '2027-01-20', time: '23:59' }))).toBeNull();
    expect(validateTripForm(form({}, { date: '2027-01-21', time: '00:00' }))).toBe('Titik kumpul tidak boleh setelah hari terakhir.');
  });

  it('measures the meetup against the zone, not the device', () => {
    // 2027-01-20 23:30 in Jakarta is still the last day there but already the 21st in Tokyo.
    expect(validateTripForm(form({ tz: 'Asia/Jakarta' }, { tz: 'Asia/Jakarta', date: '2027-01-20', time: '23:30' }))).toBeNull();
    expect(validateTripForm(form({}, { date: '2027-01-21', time: '00:30' }))).not.toBeNull();
  });

  it('asks for the meetup date and time', () => {
    expect(validateTripForm(form({}, { time: '' }))).toBe('Isi tanggal dan jam titik kumpul.');
  });
});

describe('meetupInstant', () => {
  it('saves 13:00 on 2027-01-15 in Tokyo as 04:00Z', () => {
    expect(meetupInstant({ date: '2027-01-15', time: '13:00', tz: 'Asia/Tokyo' }).toISOString()).toBe('2027-01-15T04:00:00.000Z');
  });
  it('saves 13:00 on 2027-01-15 in Jakarta as 06:00Z', () => {
    expect(meetupInstant({ date: '2027-01-15', time: '13:00', tz: 'Asia/Jakarta' }).toISOString()).toBe('2027-01-15T06:00:00.000Z');
  });
});

describe('validateTripForm without the meetup window', () => {
  it('lets an untouched older meetup through but still checks the basics', () => {
    const old = form({}, { date: '2027-03-01' });
    expect(validateTripForm(old)).not.toBeNull();
    expect(validateTripForm(old, { meetupWindow: false })).toBeNull();
    expect(validateTripForm({ ...old, name: '' }, { meetupWindow: false })).toBe('Isi nama trip.');
  });
});

describe('defaultTripZone', () => {
  it('is a valid IANA zone', async () => {
    const { defaultTripZone } = await import('../../src/lib/tripForm');
    const { isValidTimeZone } = await import('../../src/lib/time');
    expect(isValidTimeZone(defaultTripZone())).toBe(true);
  });
});

describe('whatsappLinkError', () => {
  it('lets an empty field and a group link through, and explains anything else', () => {
    expect(whatsappLinkError('')).toBeNull();
    expect(whatsappLinkError('   ')).toBeNull();
    expect(whatsappLinkError(' https://chat.whatsapp.com/AbCdEf123456?mode=ac_t ')).toBeNull();
    expect(whatsappLinkError('https://wa.me/628123')).toMatch(/link undangan grup/);
  });
});
