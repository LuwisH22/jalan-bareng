// Seeds the local emulators with demo trips. Never points at a live project.
// Usage: node scripts/seed.mjs [--phase=sebelum|imminent|berlangsung|selesai] [--long-title]
// demo-bangkok is a legacy trip (no Persiapan); demo-lombok uses Persiapan with one unpaid booking.
// --phase and --long-title only shape demo-bangkok.
const PROJECT = 'demo-jalan-bareng';
const AUTH = 'http://127.0.0.1:9099';
const FS = `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents`;
const ADMIN = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
export const PASSWORD = 'jalan-bareng-123';

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? true]));
const phase = args.phase ?? 'sebelum';

function value(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(value) } };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'object') return { mapValue: { fields: fields(v) } };
  return { stringValue: String(v) };
}
function fields(obj) {
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, value(v)]));
}
async function put(path, data) {
  const res = await fetch(`${FS}/${path}`, { method: 'PATCH', headers: ADMIN, body: JSON.stringify({ fields: fields(data) }) });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
}
async function user(email, displayName, notifyChannel = 'off') {
  const res = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD, displayName, returnSecureToken: true }),
  });
  let body = await res.json();
  if (!res.ok) {
    if (!String(body.error?.message).includes('EMAIL_EXISTS')) throw new Error(JSON.stringify(body));
    const r2 = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true }),
    });
    body = await r2.json();
  }
  await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:update`, {
    method: 'POST',
    headers: ADMIN,
    body: JSON.stringify({ localId: body.localId, emailVerified: true }),
  });
  // The profile the app merges in on sign-in (displayName, emailLower), so Admin aplikasi lists every account.
  await put(`users/${body.localId}`, { email, emailLower: email.toLowerCase(), displayName, notifyChannel });
  return body.localId;
}

const pad = (n) => String(n).padStart(2, '0');
function bangkokDate(d) {
  const t = new Date(d.getTime() + 7 * 3600000);
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}
function addDays(date, n) {
  const t = new Date(`${date}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}
// Asia/Jakarta and Asia/Bangkok are both UTC+7 with no DST.
const at = (date, time) => new Date(`${date}T${time}:00+07:00`);

const now = new Date();
const today = bangkokDate(now);
let start;
let target;
if (phase === 'berlangsung') {
  start = addDays(today, -1);
  target = at(addDays(start, -1), '05:00');
} else if (phase === 'selesai') {
  start = addDays(today, -6);
  target = at(addDays(start, -1), '05:00');
} else if (phase === 'imminent') {
  start = addDays(today, 1);
  target = new Date(now.getTime() + 42 * 60000);
} else {
  start = addDays(today, 3);
  target = at(addDays(start, -1), '19:30');
}
const end = addDays(start, 4);

// Start from an empty database so runs never inherit each other's data. Emulator-only endpoint.
const wipe = await fetch(`http://127.0.0.1:8080/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
if (!wipe.ok) throw new Error(`Could not clear the Firestore emulator: ${wipe.status}`);

const raka = await user('raka@contoh.test', 'Raka');
const dewi = await user('dewi@contoh.test', 'Dewi');
await user('luar@contoh.test', 'Orang Luar');
const sari = await user('admin@contoh.test', 'Sari');
// Already chose Keduanya (push and email): onboarding on a fresh phone must never narrow it to Push.
await user('keduanya@contoh.test', 'Bima', 'both');

const tripId = 'demo-bangkok';
// Raka is the only organizer in the fixture; Dewi and Luar can join trips but not start one.
await put(`organizers/${raka}`, { note: 'Raka (fixture)' });
// Raka is also the app admin: Admin aplikasi (who may create trips) and deleting any trip.
await put(`admins/${raka}`, {});
await put(`trips/${tripId}`, {
  name: args['long-title'] ? 'Bangkok, Ayutthaya, dan Pattaya bareng anak-anak kantor lama' : 'Bangkok bareng',
  destination: 'Bangkok',
  tz: 'Asia/Bangkok',
  startDate: start,
  endDate: end,
  ownerUid: raka,
  archived: false,
  cover: {
    url: 'https://commons.wikimedia.org/wiki/Special:FilePath/Templo_Wat_Arun,_Bangkok,_Tailandia,_2013-08-22,_DD_05.jpg?width=1600',
    credit: 'Diego Delso, CC BY-SA 3.0',
    creditUrl: 'https://commons.wikimedia.org/wiki/File:Templo_Wat_Arun,_Bangkok,_Tailandia,_2013-08-22,_DD_05.jpg',
  },
  target: {
    kind: 'meetup',
    at: target,
    tz: 'Asia/Jakarta',
    label: 'Kumpul di Terminal 3',
    place: 'Terminal 3 Bandara Soekarno-Hatta',
    mapsUrl: '',
    version: 1,
  },
  extraCountdowns: [
    { id: 'fl1', kind: 'flight', label: 'CGK ke DMK', at: at(addDays(start, -1), '22:15'), tz: 'Asia/Jakarta' },
  ],
  fxRates: { THB: '470.00' },
  createdAt: now,
});
const member = (uid, email, displayName, role, rsvp, checkin) => ({
  uid, email, displayName, role, rsvp, checkin, checkinAt: checkin ? now : null, joinedAt: now, inviteId: null,
});
await put(`trips/${tripId}/members/${raka}`, member(raka, 'raka@contoh.test', 'Raka', 'owner', 'ikut', 'siap'));
await put(`trips/${tripId}/members/${dewi}`, member(dewi, 'dewi@contoh.test', 'Dewi', 'member', 'tentatif', null));

const items = [
  [0, '09:00', 'Check-in hotel, taruh tas', 'Hotel di Silom', 'fix'],
  [0, '13:00', 'Makan siang di Jodd Fairs', 'Jodd Fairs Rama 9', 'fix'],
  [0, '17:30', 'Perahu sore ke Wat Arun', 'Dermaga Tha Tien', 'fix'],
  [1, '00:30', 'Jalan malam di Khao San', 'Khao San Road', 'wacana'],
  [1, '08:00', 'Kereta ke Ayutthaya', 'Stasiun Krung Thep Aphiwat', 'fix'],
  [2, '10:00', 'Chatuchak', 'Chatuchak Weekend Market', 'wacana'],
];
let n = 0;
for (const [d, time, title, location, status] of items) {
  const date = addDays(start, d);
  await put(`trips/${tripId}/items/seed${n}`, {
    date, order: 1000 * (n + 1), title, startLocal: time, endLocal: null, tz: 'Asia/Bangkok',
    startAt: at(date, time), location, mapsUrl: '', notes: '', status, version: 1, updatedBy: raka, updatedAt: now,
  });
  n++;
}
// During-trip fixture: an activity a little later today so "Berikutnya" has something to show.
if (phase === 'berlangsung') {
  const soon = new Date(now.getTime() + 95 * 60000);
  const hhmm = `${pad((soon.getUTCHours() + 7) % 24)}:${pad(soon.getUTCMinutes())}`;
  await put(`trips/${tripId}/items/seedSoon`, {
    date: bangkokDate(soon), order: 99999, title: 'Pijat kaki dekat hotel', startLocal: hhmm, endLocal: null, tz: 'Asia/Bangkok',
    startAt: soon, location: 'Silom Soi 4', mapsUrl: '', notes: '', status: 'fix', version: 1, updatedBy: raka, updatedAt: now,
  });
}

// Item split with a guest: Raka paid 220.000 for himself, Dewi and Budi (a guest, not a member).
// Budi's 44.000 never reaches anyone's balance; Dewi already transferred her 88.000, so balances
// stay as they were without this expense.
const guestId = 'g_budi0001';
await put(`trips/${tripId}/expenses/seedItems`, {
  title: 'Makan malam Thipsamai', category: 'Makan', amountMinor: 220000, currency: 'IDR', payerUid: raka,
  participants: [raka, dewi], splitMode: 'items', shares: { [raka]: 88000, [dewi]: 88000 },
  guests: { [guestId]: { name: 'Budi', share: 44000 } },
  receiptUrl: '', date: start, createdBy: raka, version: 1, updatedAt: now, hasReceipt: false, hasAccount: false,
});
await put(`trips/${tripId}/expenses/seedItems/private/items`, {
  lines: [
    { id: 'l1', name: 'Pad thai', qty: 2, amountMinor: 120000, flagged: false },
    { id: 'l2', name: 'Tom yum', qty: 1, amountMinor: 60000, flagged: false },
    { id: 'l3', name: 'Es teh Thai', qty: 1, amountMinor: 20000, flagged: false },
  ],
  adjustments: [{ id: 'a1', kind: 'tax', amountMinor: 20000, mode: 'proportional' }],
  assignments: [
    { lineId: 'l1', portions: { [raka]: 1, [dewi]: 1 }, mode: 'units' },
    { lineId: 'l2', portions: { [raka]: 1, [dewi]: 1, [guestId]: 1 }, mode: 'equal' },
    { lineId: 'l3', portions: { [guestId]: 1 }, mode: 'units' },
  ],
  guests: { [guestId]: 'Budi' },
});
await put(`trips/${tripId}/settlements/seedItemsPaid`, {
  fromUid: dewi, toUid: raka, amountMinor: 88000, currency: 'IDR', status: 'dikonfirmasi',
  createdBy: dewi, createdAt: now, confirmedAt: now,
});

// Persiapan fixture: a new-style trip whose Home stays closed until Dewi's share of the villa is paid.
// Sari joins as a plain member so the owner can delegate Admin trip to her.
const lombokId = 'demo-lombok';
const lombokStart = addDays(today, 14);
// Lombok is on Asia/Makassar time, UTC+8 with no DST.
const wita = (date, time) => new Date(`${date}T${time}:00+08:00`);
await put(`trips/${lombokId}`, {
  name: 'Lombok bareng',
  destination: 'Lombok',
  tz: 'Asia/Makassar',
  startDate: lombokStart,
  endDate: addDays(lombokStart, 3),
  ownerUid: raka,
  archived: false,
  cover: null,
  prepRequired: true,
  target: {
    kind: 'meetup',
    at: wita(lombokStart, '09:00'),
    tz: 'Asia/Makassar',
    label: 'Titik kumpul',
    place: 'Bandara Lombok',
    mapsUrl: '',
    version: 1,
  },
  extraCountdowns: [],
  fxRates: {},
  createdAt: now,
});
await put(`trips/${lombokId}/members/${raka}`, member(raka, 'raka@contoh.test', 'Raka', 'owner', 'ikut', 'siap'));
await put(`trips/${lombokId}/members/${dewi}`, member(dewi, 'dewi@contoh.test', 'Dewi', 'member', 'tentatif', null));
await put(`trips/${lombokId}/members/${sari}`, member(sari, 'admin@contoh.test', 'Sari', 'member', 'tentatif', null));
await put(`trips/${lombokId}/bookings/villa`, {
  type: 'hotel',
  title: 'Villa Senggigi',
  ref: 'SGG-2412',
  startAt: wita(lombokStart, '14:00'),
  endAt: wita(addDays(lombokStart, 3), '12:00'),
  checkInAt: null,
  tz: 'Asia/Makassar',
  address: 'Senggigi, Lombok Barat',
  mapsUrl: '',
  driveUrl: '',
  notes: '',
  forUids: [raka, dewi],
  createdBy: raka,
  required: true,
  payerUid: raka,
  currency: 'IDR',
  // Raka paid the villa and covers his own share; Dewi still owes hers.
  shares: { [raka]: 1250000, [dewi]: 1250000 },
  paid: {},
  updatedAt: now,
});
await put(`trips/${lombokId}/bookings/villa/private/pay`, { account: '0081234567', note: 'BCA a.n. Raka (contoh)' });

console.log(`Seeded trip ${tripId} (${phase}). Start ${start}, end ${end}, meetup ${target.toISOString()}`);
console.log(`Seeded trip ${lombokId} (Persiapan, Dewi unpaid). Start ${lombokStart}`);
console.log(`Accounts (password ${PASSWORD}): raka@contoh.test (owner, app admin), dewi@contoh.test (member), admin@contoh.test (Sari, member of ${lombokId}), luar@contoh.test (not in any trip), keduanya@contoh.test (Bima, reminders on Keduanya, not in any trip)`);
