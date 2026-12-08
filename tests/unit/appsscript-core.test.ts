import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { beforeAll, describe, expect, it } from 'vitest';

// Core.js is plain Apps Script (global functions). Load it the way Apps Script does: as one script.
type Ctx = Record<string, (...args: never[]) => unknown> & { MAX_ATTEMPTS: number; LEASE_MS: number };
let core: Ctx;
beforeAll(() => {
  const ctx = vm.createContext({});
  vm.runInContext(readFileSync('apps-script/Core.js', 'utf8'), ctx);
  core = ctx as unknown as Ctx;
});

const hash = (s: string) => createHash('sha256').update(s).digest('hex');
/** Stand-in for Utilities.formatDate: parts of an instant in a zone. */
function when(atMs: number, tz: string) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, weekday: 'short', day: 'numeric', month: 'numeric', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset',
  }).formatToParts(new Date(atMs));
  const g = (t: string) => f.find((p) => p.type === t)!.value;
  const dow = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(g('weekday')) + 1;
  const off = g('timeZoneName').replace('GMT', '') || '+00:00';
  return { dow, day: Number(g('day')), month: Number(g('month')), year: Number(g('year')), hm: `${g('hour')}.${g('minute')}`, offset: off };
}
const deps = { hash, when };

const H = 3600_000;
const AT = Date.UTC(2027, 0, 16, 0, 0); // Sat 16 Jan 2027, 07.00 in Jakarta
const APP = 'https://jalan-bareng.web.app';

function snapshot(over: Record<string, unknown> = {}, users: Record<string, unknown> = {}) {
  return {
    appUrl: APP,
    trips: [{
      id: 't1',
      name: 'Bangkok Januari',
      archived: false,
      target: { atMs: AT, tz: 'Asia/Jakarta', place: 'Terminal 3 CGK', label: 'Kumpul', version: 1 },
      members: [
        { uid: 'raka', displayName: 'Raka', email: 'raka@contoh.test', rsvp: 'ikut' },
        { uid: 'dewi', displayName: 'Dewi', email: 'dewi@contoh.test', rsvp: 'tentatif' },
        { uid: 'budi', displayName: 'Budi', email: 'budi@contoh.test', rsvp: 'tidak' },
      ],
      notices: [],
      testSends: [],
      invites: [],
      ...over,
    }],
    users: {
      raka: { email: 'raka@contoh.test', notifyChannel: 'push', devices: [{ id: 'd1', token: 'tok-raka' }] },
      dewi: { email: 'dewi@contoh.test', notifyChannel: 'email', devices: [] },
      budi: { email: 'budi@contoh.test', notifyChannel: 'both', devices: [{ id: 'd2', token: 'tok-budi' }] },
      ...users,
    },
  };
}

type Delivery = { key: string; kind: string; uid: string | null; channel: string; email?: string; tokens?: { deviceId: string; token: string }[]; title: string; body: string; link: string };
const plan = (snap: unknown, now: number) => core.planDeliveries(snap as never, now as never, deps as never) as Delivery[];

describe('meetup reminders', () => {
  it('plans H-1 once inside its window, with the same keys on every run', () => {
    const now = AT - 23 * H;
    const first = plan(snapshot(), now);
    expect(first.map((d) => [d.kind, d.uid, d.channel])).toEqual([
      ['h1', 'raka', 'push'],
      ['h1', 'dewi', 'email'],
    ]);
    expect(plan(snapshot(), now + 10 * 60_000).map((d) => d.key)).toEqual(first.map((d) => d.key));
    expect(first[0].tokens).toEqual([{ deviceId: 'd1', token: 'tok-raka' }]);
    expect(first[1].email).toBe('dewi@contoh.test');
    expect(first[0].title).toBe('Besok kumpul: Bangkok Januari');
    expect(first[0].body).toContain('Sab, 16 Jan 2027 · 07.00 WIB');
    expect(first[0].body).toContain('Terminal 3 CGK');
    expect(first[0].link).toBe(`${APP}/t/t1`);
  });
  it('plans nothing before the H-1 window opens', () => {
    expect(plan(snapshot(), AT - 25 * H)).toEqual([]);
  });
  it('switches to the one-hour reminder in the last hour and nothing after the meetup', () => {
    expect(plan(snapshot(), AT - 90 * 60_000)).toEqual([]);
    expect(plan(snapshot(), AT - 59 * 60_000).map((d) => d.kind)).toEqual(['jam1', 'jam1']);
    expect(plan(snapshot(), AT + 60_000)).toEqual([]);
  });
  it('a rescheduled meetup (version 2) gets new keys and the version 1 keys are no longer planned', () => {
    const v1 = plan(snapshot(), AT - 21 * H).map((d) => d.key);
    const moved = snapshot({ target: { atMs: AT + 2 * H, tz: 'Asia/Jakarta', place: 'Terminal 3 CGK', label: 'Kumpul', version: 2 } });
    const v2 = plan(moved, AT - 21 * H).map((d) => d.key);
    expect(v2).toHaveLength(2);
    expect(v2.some((k) => v1.includes(k))).toBe(false);
  });
  it('a removed member gets nothing', () => {
    const snap = snapshot({ members: [{ uid: 'raka', displayName: 'Raka', email: 'raka@contoh.test', rsvp: 'ikut' }] });
    expect(plan(snap, AT - 23 * H).map((d) => d.uid)).toEqual(['raka']);
  });
  it('channel off sends nothing, and push without a registered device is skipped', () => {
    const snap = snapshot({}, { raka: { email: 'raka@contoh.test', notifyChannel: 'off', devices: [{ id: 'd1', token: 'x' }] }, dewi: { email: 'dewi@contoh.test', notifyChannel: 'push', devices: [] } });
    expect(plan(snap, AT - 23 * H)).toEqual([]);
  });
  it('both gives two deliveries with different keys', () => {
    const snap = snapshot({}, { raka: { email: 'raka@contoh.test', notifyChannel: 'both', devices: [{ id: 'd1', token: 'tok-raka' }] } });
    const raka = plan(snap, AT - 23 * H).filter((d) => d.uid === 'raka');
    expect(raka.map((d) => d.channel)).toEqual(['push', 'email']);
    expect(new Set(raka.map((d) => d.key)).size).toBe(2);
  });
  it('archived trips are skipped', () => {
    expect(plan(snapshot({ archived: true }), AT - 23 * H)).toEqual([]);
  });
  it('uses the GMT offset outside Indonesian zones', () => {
    const snap = snapshot({ target: { atMs: AT, tz: 'Asia/Bangkok', place: '', label: 'Kumpul', version: 1 } });
    expect(plan(snap, AT - 23 * H)[0].body).toContain('07.00 GMT+7');
  });
});

describe('schedule changes, test sends and invites', () => {
  const notice = { id: 'n1', kind: 'schedule_change', summary: 'Raka memindahkan "Perahu sore" ke 18.00', createdBy: 'raka', createdAtMs: AT - 30 * H };
  it('a recent change notice goes to everyone going except its author', () => {
    const out = plan(snapshot({ notices: [notice] }), AT - 29 * H);
    expect(out.map((d) => [d.kind, d.uid])).toEqual([['change', 'dewi']]);
    expect(out[0].body).toBe(notice.summary);
    expect(out[0].link).toBe(`${APP}/t/t1/jadwal`);
  });
  it('old notices are not planned', () => {
    expect(plan(snapshot({ notices: [notice] }), AT - 30 * H + 49 * H)).toEqual([]);
  });
  it('a test send goes only to the chosen member through the chosen channel', () => {
    const t = { id: 's1', targetUid: 'dewi', channel: 'both', createdAtMs: AT - 26 * H, status: null };
    const out = plan(snapshot({ testSends: [t] }, { dewi: { email: 'dewi@contoh.test', notifyChannel: 'off', devices: [{ id: 'd9', token: 'tok-dewi' }] } }), AT - 26 * H + 60_000);
    expect(out.map((d) => [d.kind, d.uid, d.channel])).toEqual([['test', 'dewi', 'push'], ['test', 'dewi', 'email']]);
  });
  it('a finished test send or one for an ex-member is not planned', () => {
    const done = { id: 's1', targetUid: 'dewi', channel: 'email', createdAtMs: AT - 26 * H, status: 'terkirim' };
    const gone = { id: 's2', targetUid: 'eko', channel: 'email', createdAtMs: AT - 26 * H, status: null };
    expect(plan(snapshot({ testSends: [done, gone] }), AT - 26 * H + 60_000)).toEqual([]);
  });
  it('a requested invite email is planned until it is sent or expires', () => {
    const inv = { id: 'i1', emailLower: 'teman@gmail.com', tripName: 'Bangkok Januari', expiresAtMs: AT, status: 'pending', emailRequested: true, emailSentAtMs: null };
    const out = plan(snapshot({ invites: [inv] }), AT - 26 * H);
    expect(out.map((d) => [d.kind, d.uid, d.channel, d.email])).toEqual([['invite', null, 'email', 'teman@gmail.com']]);
    expect(out[0].link).toBe(`${APP}/undangan/t1/i1`);
    expect(plan(snapshot({ invites: [{ ...inv, emailSentAtMs: AT - 27 * H }] }), AT - 26 * H)).toEqual([]);
    expect(plan(snapshot({ invites: [{ ...inv, status: 'revoked' }] }), AT - 26 * H)).toEqual([]);
    expect(plan(snapshot({ invites: [inv] }), AT + 1)).toEqual([]);
  });
});

describe('dispatch state', () => {
  const now = AT;
  it('attempts a delivery with no dispatch record', () => {
    expect(core.shouldAttempt(null as never, now as never)).toBe(true);
  });
  it('never re-attempts a sent or permanently failed delivery', () => {
    expect(core.shouldAttempt({ status: 'sent', attempts: 1 } as never, now as never)).toBe(false);
    expect(core.shouldAttempt({ status: 'failed', attempts: 2 } as never, now as never)).toBe(false);
  });
  it('drops a retry that already used three attempts', () => {
    expect(core.MAX_ATTEMPTS).toBe(3);
    expect(core.shouldAttempt({ status: 'retry', attempts: 3, nextAttemptMs: now - 1 } as never, now as never)).toBe(false);
  });
  it('waits for the retry time', () => {
    expect(core.shouldAttempt({ status: 'retry', attempts: 1, nextAttemptMs: now + 60_000 } as never, now as never)).toBe(false);
    expect(core.shouldAttempt({ status: 'retry', attempts: 1, nextAttemptMs: now - 1 } as never, now as never)).toBe(true);
  });
  it('skips a delivery another run is still sending, and takes over an expired lease', () => {
    expect(core.shouldAttempt({ status: 'sending', attempts: 1, leaseUntilMs: now + 60_000 } as never, now as never)).toBe(false);
    expect(core.shouldAttempt({ status: 'sending', attempts: 1, leaseUntilMs: now - 1 } as never, now as never)).toBe(true);
    expect(core.shouldAttempt({ status: 'sending', attempts: 3, leaseUntilMs: now - 1 } as never, now as never)).toBe(false);
  });
  it('schedules retries with growing gaps and gives up at the limit or on a permanent error', () => {
    expect(core.afterFailure(1 as never, now as never, false as never)).toEqual({ status: 'retry', nextAttemptMs: now + 10 * 60_000 });
    expect(core.afterFailure(2 as never, now as never, false as never)).toEqual({ status: 'retry', nextAttemptMs: now + 20 * 60_000 });
    expect(core.afterFailure(3 as never, now as never, false as never)).toEqual({ status: 'failed', nextAttemptMs: null });
    expect(core.afterFailure(1 as never, now as never, true as never)).toEqual({ status: 'failed', nextAttemptMs: null });
  });
  it('builds keys as hex SHA-256 of the parts', () => {
    expect(core.deliveryKey(['h1', 't1', 'target', 1, 'raka', 'push'] as never, hash as never)).toBe(hash('h1|t1|target|1|raka|push'));
  });
});

describe('read budget', () => {
  const trip = (over: Record<string, unknown> = {}) => snapshot(over).trips[0];
  it('a quiet trip needs no member or user reads', () => {
    expect(core.tripNeedsPeople(trip() as never, (AT - 30 * H) as never)).toBe(false);
  });
  it('an open reminder window, a recent notice or a pending test needs them', () => {
    expect(core.tripNeedsPeople(trip() as never, (AT - 23 * H) as never)).toBe(true);
    expect(core.tripNeedsPeople(trip({ notices: [{ id: 'n', createdAtMs: AT - 31 * H }] }) as never, (AT - 30 * H) as never)).toBe(true);
    expect(core.tripNeedsPeople(trip({ testSends: [{ id: 's', targetUid: 'dewi', createdAtMs: AT - 31 * H, status: null }] }) as never, (AT - 30 * H) as never)).toBe(true);
    expect(core.tripNeedsPeople(trip({ archived: true }) as never, (AT - 23 * H) as never)).toBe(false);
  });
});
