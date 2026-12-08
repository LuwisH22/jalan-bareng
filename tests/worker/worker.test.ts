import { beforeEach, describe, expect, it } from 'vitest';
import { list, makeWorker, PROJECT, put, read, wipe } from './harness';

const H = 3600_000;
const MEET = Date.UTC(2027, 0, 16, 0, 0); // Sab 16 Jan 2027, 07.00 WIB
const APP = 'https://jalan-bareng.web.app';
const props = { FIREBASE_PROJECT_ID: PROJECT, APP_URL: APP, OWNER_UIDS: 'raka' };

async function seed(target: { at: number; version: number } = { at: MEET, version: 1 }) {
  await put('trips/t1', {
    name: 'Bangkok Januari',
    ownerUid: 'raka',
    archived: false,
    startDate: '2027-01-16',
    endDate: '2027-01-20',
    target: { kind: 'meetup', at: new Date(target.at), tz: 'Asia/Jakarta', label: 'Kumpul', place: 'Terminal 3 CGK', mapsUrl: '', version: target.version },
  });
  await put('trips/t1/members/raka', { uid: 'raka', email: 'raka@contoh.test', displayName: 'Raka', role: 'owner', rsvp: 'ikut' });
  await put('trips/t1/members/dewi', { uid: 'dewi', email: 'dewi@contoh.test', displayName: 'Dewi', role: 'member', rsvp: 'ikut' });
  await put('users/raka', { email: 'raka@contoh.test', displayName: 'Raka', notifyChannel: 'push' });
  await put('users/raka/devices/d1', { token: 'tok-raka', label: 'Android' });
  await put('users/dewi', { email: 'dewi@contoh.test', displayName: 'Dewi', notifyChannel: 'email' });
}

beforeEach(async () => {
  await wipe();
  await seed();
});

describe('reminder worker against Firestore', () => {
  it('sends H-1 once per person and channel, and a second run sends nothing', async () => {
    const w = makeWorker(props);
    w.runAt(MEET - 23 * H);
    expect(w.pushes.map((p) => [p.token, p.title])).toEqual([['tok-raka', 'Besok kumpul: Bangkok Januari']]);
    expect(w.pushes[0].body).toBe('Sab, 16 Jan 2027 · 07.00 WIB di Terminal 3 CGK. Cek jadwal dan barang bawaan.');
    expect(w.pushes[0].link).toBe(`${APP}/t/t1`);
    // Quota and API enablement are charged to the Firebase project, not Apps Script's hidden one.
    expect(w.userProjects).toEqual([PROJECT]);
    expect(w.mails.map((m) => [m.to, m.subject])).toEqual([['dewi@contoh.test', 'Besok kumpul: Bangkok Januari']]);
    expect(await list('dispatch')).toHaveLength(2);

    w.runAt(MEET - 23 * H + 10 * 60_000);
    const again = makeWorker(props);
    again.runAt(MEET - 22 * H);
    expect(w.pushes).toHaveLength(1);
    expect(w.mails).toHaveLength(1);
    expect(again.pushes).toHaveLength(0);
    expect(again.mails).toHaveLength(0);
  });

  it('a label-only meetup edit (same version) sends no second H-1', async () => {
    const w = makeWorker(props);
    w.runAt(MEET - 23 * H);
    await put('trips/t1', {
      name: 'Bangkok Januari', ownerUid: 'raka', archived: false, startDate: '2027-01-16', endDate: '2027-01-20',
      target: { kind: 'meetup', at: new Date(MEET), tz: 'Asia/Jakarta', label: 'Kumpul dekat gate 5', place: 'Terminal 3 CGK', mapsUrl: '', version: 1 },
    });
    w.runAt(MEET - 22 * H);
    expect(w.pushes).toHaveLength(1);
    expect(w.mails).toHaveLength(1);
  });

  it('a run that loses the claim race does not send', async () => {
    const first = makeWorker(props);
    first.runAt(MEET - 23 * H);
    // A second worker whose read is stale (it saw no dispatch record) still cannot send:
    // its create-only claim fails because the record now exists.
    const late = makeWorker(props);
    const realGet = late.context.fsGet_;
    (late.context as unknown as { fsGet_: (p: string) => unknown }).fsGet_ = (p: string) => (p.startsWith('dispatch/') ? null : realGet(p));
    late.runAt(MEET - 23 * H);
    expect(late.pushes).toHaveLength(0);
    expect(late.mails).toHaveLength(0);
  });

  it('a moved meetup sends a change notice and fresh reminders', async () => {
    const w = makeWorker(props);
    w.runAt(MEET - 23 * H);
    await seed({ at: MEET + 2 * H, version: 2 });
    await put('trips/t1/notices/n1', { kind: 'meetup_change', itemId: null, summary: 'Raka mengubah titik kumpul: Sab, 16 Jan 2027 · 09.00 WIB di Terminal 3 CGK', createdBy: 'raka', createdAt: new Date(MEET - 22 * H) });
    const w2 = makeWorker(props);
    w2.runAt(MEET - 22 * H + 60_000);
    // Raka made the change, so only Dewi gets the notice; both get the new H-1.
    expect(w2.mails.map((m) => m.subject).sort()).toEqual(['Besok kumpul: Bangkok Januari', 'Titik kumpul berubah: Bangkok Januari']);
    expect(w2.pushes.map((p) => p.title)).toEqual(['Besok kumpul: Bangkok Januari']);
    expect(w2.pushes[0].body).toContain('09.00 WIB');
  });

  it('a dead push token is removed and not retried', async () => {
    await put('users/raka/devices/d1', { token: 'tok-dead', label: 'Android' });
    const w = makeWorker(props, (t) => (t === 'tok-dead' ? { code: 404, body: { error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } } } : { code: 200 }));
    w.runAt(MEET - 23 * H);
    expect(await list('users/raka/devices')).toEqual([]);
    const statuses = await Promise.all((await list('dispatch')).map(async (k) => (await read(`dispatch/${k}`))!.status));
    expect(statuses.sort()).toEqual(['failed', 'sent']);
  });

  it('a temporary FCM error is retried after the backoff, at most three times', async () => {
    let calls = 0;
    const flaky = () => (++calls <= 3 ? { code: 503, body: { error: { status: 'UNAVAILABLE' } } } : { code: 200 });
    const w = makeWorker(props, flaky);
    w.runAt(MEET - 23 * H);
    w.runAt(MEET - 23 * H + 5 * 60_000); // before the 10-minute backoff: no attempt
    expect(calls).toBe(1);
    w.runAt(MEET - 23 * H + 11 * 60_000);
    expect(calls).toBe(2);
    w.runAt(MEET - 23 * H + 32 * 60_000);
    expect(calls).toBe(3);
    w.runAt(MEET - 23 * H + 90 * 60_000);
    expect(calls).toBe(3);
    expect(w.pushes).toHaveLength(0);
  });

  it('an owner test send reaches only the chosen member and is closed', async () => {
    await put('trips/t1/testSends/s1', { targetUid: 'dewi', channel: 'email', requestedBy: 'raka', createdAt: new Date(MEET - 30 * H) });
    await put('trips/t1/testSends/s2', { targetUid: 'dewi', channel: 'push', requestedBy: 'raka', createdAt: new Date(MEET - 30 * H) });
    const w = makeWorker(props);
    w.runAt(MEET - 30 * H + 60_000);
    expect(w.mails.map((m) => [m.to, m.subject])).toEqual([['dewi@contoh.test', 'Tes notifikasi: Bangkok Januari']]);
    expect(w.pushes).toEqual([]);
    expect((await read('trips/t1/testSends/s1'))!.status).toBe('terkirim');
    const s2 = await read('trips/t1/testSends/s2');
    expect(s2!.status).toBe('gagal');
    expect(String(s2!.detail)).toContain('belum punya perangkat push');
  });

  it('a requested invite email is sent once and marked', async () => {
    await put('trips/t1/invites/i1', {
      emailLower: 'teman@gmail.com', role: 'member', tripName: 'Bangkok Januari', createdBy: 'raka',
      expiresAt: new Date(MEET), status: 'pending', emailRequested: true, acceptedBy: null,
    });
    const w = makeWorker(props);
    w.runAt(MEET - 30 * H);
    w.runAt(MEET - 30 * H + 10 * 60_000);
    expect(w.mails.map((m) => m.to)).toEqual(['teman@gmail.com']);
    expect(w.mails[0].body).toContain(`${APP}/undangan/t1/i1`);
    expect(typeof (await read('trips/t1/invites/i1'))!.emailSentAt).toBe('number');
  });

  it('ONLY_SEND_TO keeps everyone else out of a setup run', async () => {
    const w = makeWorker({ ...props, ONLY_SEND_TO: 'dewi@contoh.test' });
    w.runAt(MEET - 23 * H);
    expect(w.pushes).toEqual([]);
    expect(w.mails.map((m) => m.to)).toEqual(['dewi@contoh.test']);
  });

  it('an email in ONLY_SEND_TO also lets that person\'s push through', async () => {
    // A first live rollout lists the owner's own email; their phone must still get push.
    const w = makeWorker({ ...props, ONLY_SEND_TO: 'Raka@Contoh.test' });
    w.runAt(MEET - 23 * H);
    expect(w.pushes.map((p) => p.token)).toEqual(['tok-raka']);
    expect(w.mails).toEqual([]);
  });

  it('a uid in ONLY_SEND_TO covers both channels of that person', async () => {
    await put('users/dewi', { email: 'dewi@contoh.test', displayName: 'Dewi', notifyChannel: 'both' });
    await put('users/dewi/devices/d2', { token: 'tok-dewi', label: 'iPhone' });
    const w = makeWorker({ ...props, ONLY_SEND_TO: 'dewi' });
    w.runAt(MEET - 23 * H);
    expect(w.pushes.map((p) => p.token)).toEqual(['tok-dewi']);
    expect(w.mails.map((m) => m.to)).toEqual(['dewi@contoh.test']);
  });

  it('holds email when the daily quota is used up, without burning an attempt', async () => {
    const w = makeWorker(props);
    w.setQuota(0);
    w.runAt(MEET - 23 * H);
    expect(w.mails).toEqual([]);
    w.setQuota(50);
    w.runAt(MEET - 23 * H + 10 * 60_000);
    expect(w.mails.map((m) => m.to)).toEqual(['dewi@contoh.test']);
  });

  it('refuses to run without OWNER_UIDS', async () => {
    const w = makeWorker({ FIREBASE_PROJECT_ID: PROJECT, APP_URL: APP });
    expect(() => w.runAt(MEET - 23 * H)).toThrow(/OWNER_UIDS/);
    expect(w.pushes).toEqual([]);
    expect(w.mails).toEqual([]);
  });

  it('ignores trips owned by anyone not listed in OWNER_UIDS', async () => {
    await put('trips/asing', {
      name: 'Trip orang lain', ownerUid: 'luar', archived: false, startDate: '2027-01-16', endDate: '2027-01-20',
      target: { kind: 'meetup', at: new Date(MEET), tz: 'Asia/Jakarta', label: 'Kumpul', place: 'X', mapsUrl: '', version: 1 },
    });
    await put('trips/asing/members/luar', { uid: 'luar', email: 'korban@contoh.test', displayName: 'Luar', role: 'owner', rsvp: 'ikut' });
    await put('users/luar', { email: 'korban@contoh.test', notifyChannel: 'email' });
    await put('trips/asing/invites/i1', {
      emailLower: 'korban2@contoh.test', role: 'member', tripName: 'Spam', createdBy: 'luar',
      expiresAt: new Date(MEET), status: 'pending', emailRequested: true, acceptedBy: null,
    });
    const w = makeWorker(props);
    w.runAt(MEET - 23 * H);
    expect(w.mails.map((m) => m.to)).toEqual(['dewi@contoh.test']);
    expect(w.pushes.map((p) => p.token)).toEqual(['tok-raka']);
  });

  it('never emails an invite address that is not one plain address', async () => {
    await put('trips/t1/invites/i1', {
      emailLower: 'a@contoh.test,b@contoh.test', role: 'member', tripName: 'Bangkok Januari', createdBy: 'raka',
      expiresAt: new Date(MEET), status: 'pending', emailRequested: true, acceptedBy: null,
    });
    const w = makeWorker(props);
    w.runAt(MEET - 30 * H);
    w.runAt(MEET - 30 * H + 30 * 60_000);
    expect(w.mails).toEqual([]);
    const recs = await Promise.all((await list('dispatch')).map((k) => read(`dispatch/${k}`)));
    expect(recs.map((r) => [r!.kind, r!.status])).toEqual([['invite', 'failed']]);
  });

  it('three schedule changes in one run arrive as one message per person and channel', async () => {
    await put('users/dewi', { email: 'dewi@contoh.test', displayName: 'Dewi', notifyChannel: 'both' });
    await put('users/dewi/devices/d2', { token: 'tok-dewi', label: 'iPhone' });
    for (const [id, min, text] of [['n1', 1, 'Raka memindahkan "Wat Arun" ke 09.00'], ['n2', 2, '"Perahu sore" dibatalkan'], ['n3', 3, '"Pasar malam" jadi Fix: Sab 16 Jan, 19.00']] as const) {
      await put(`trips/t1/notices/${id}`, { kind: 'schedule_change', itemId: id, summary: text, createdBy: 'raka', createdAt: new Date(MEET - 31 * H + min * 60_000) });
    }
    const w = makeWorker(props);
    w.runAt(MEET - 30 * H);
    // Raka made the changes, so only Dewi hears about them: one push and one email.
    expect(w.pushes.map((p) => [p.token, p.title])).toEqual([['tok-dewi', '3 perubahan di jadwal Bangkok Januari']]);
    expect(w.pushes[0].body).toBe('Raka memindahkan "Wat Arun" ke 09.00\n"Perahu sore" dibatalkan\n"Pasar malam" jadi Fix: Sab 16 Jan, 19.00');
    expect(w.pushes[0].link).toBe(`${APP}/t/t1/jadwal`);
    expect(w.mails.map((m) => [m.to, m.subject])).toEqual([['dewi@contoh.test', '3 perubahan di jadwal Bangkok Januari']]);
    // One dispatch record per notice, person and channel, all sent.
    const recs = await Promise.all((await list('dispatch')).map((k) => read(`dispatch/${k}`)));
    const byChannel = (ch: string) => recs.filter((r) => r!.channel === ch).map((r) => [r!.ref, r!.status]).sort();
    expect(byChannel('push')).toEqual([['n1', 'sent'], ['n2', 'sent'], ['n3', 'sent']]);
    expect(byChannel('email')).toEqual([['n1', 'sent'], ['n2', 'sent'], ['n3', 'sent']]);

    const again = makeWorker(props);
    again.runAt(MEET - 30 * H + 10 * 60_000);
    expect(again.pushes).toEqual([]);
    expect(again.mails).toEqual([]);
  });

  it('a Fix plan gets its own H-1 once, and again after it is rescheduled', async () => {
    const start = MEET + 30 * H; // Min 17 Jan, 13.00 WIB
    const item = (version: number, at: number) => ({
      date: '2027-01-17', order: 1000, title: 'Wat Arun', startLocal: '13:00', endLocal: null, tz: 'Asia/Jakarta',
      startAt: new Date(at), location: 'Bangkok Yai', mapsUrl: '', notes: '', status: 'fix', version,
    });
    await put('trips/t1/items/i1', item(1, start));
    await put('trips/t1/items/i2', { ...item(1, start + H), title: 'Ide saja', status: 'wacana' });
    const w = makeWorker(props);
    w.runAt(start - 20 * H);
    expect(w.pushes.map((p) => [p.token, p.title, p.body])).toEqual([['tok-raka', 'Besok: Wat Arun', 'Bangkok Januari: Min, 17 Jan 2027 · 13.00 WIB di Bangkok Yai.']]);
    expect(w.mails.map((m) => [m.to, m.subject])).toEqual([['dewi@contoh.test', 'Besok: Wat Arun']]);

    w.runAt(start - 19 * H);
    expect(w.pushes).toHaveLength(1);
    expect(w.mails).toHaveLength(1);

    await put('trips/t1/items/i1', item(2, start + 2 * H));
    w.runAt(start - 18 * H);
    expect(w.pushes).toHaveLength(2);
    expect(w.pushes[1].body).toContain('15.00 WIB');
    expect(w.mails).toHaveLength(2);
  });

  it('keeps the last 20 emails of the day for meetup reminders', async () => {
    await put('trips/t1/notices/n1', { kind: 'schedule_change', itemId: 'i1', summary: 'Jam "Wat Arun" pindah ke 09.00', createdBy: 'raka', createdAt: new Date(MEET - 23 * H) });
    const w = makeWorker(props);
    w.setQuota(10);
    w.runAt(MEET - 23 * H + 60_000);
    expect(w.mails.map((m) => m.subject)).toEqual(['Besok kumpul: Bangkok Januari']);
    expect(w.logs.some((l) => /disimpan untuk pengingat kumpul/.test(l))).toBe(true);
    w.setQuota(50);
    w.runAt(MEET - 23 * H + 11 * 60_000);
    expect(w.mails.map((m) => m.subject)).toEqual(['Besok kumpul: Bangkok Januari', 'Jadwal berubah: Bangkok Januari']);
  });

  it('a quiet run reads only trips and their small queries', async () => {
    const w = makeWorker(props);
    w.runAt(MEET - 30 * H);
    expect(w.pushes).toEqual([]);
    expect(w.mails).toEqual([]);
    expect(w.logs.at(-1)).toMatch(/^1 trip, 0 kiriman direncanakan/);
  });
});
