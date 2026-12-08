import { readFileSync } from 'node:fs';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  Bytes,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runTripDeletion } from '../../src/lib/tripDeletion';

let env: RulesTestEnvironment;

// app: app admin, not in the trip. o owner (an organizer), a trip admin, e editor, m member, x outsider.
type Who = 'app' | 'o' | 'a' | 'e' | 'm' | 'x';

function db(who: Who): Firestore {
  return env.authenticatedContext(who, { email: `${who}@contoh.test`, email_verified: true }).firestore() as unknown as Firestore;
}

async function seed(fn: (d: Firestore) => Promise<void>) {
  await env.withSecurityRulesDisabled(async (ctx) => fn(ctx.firestore() as unknown as Firestore));
}

function member(uid: string, role: string) {
  return { uid, email: `${uid}@contoh.test`, displayName: uid, role, rsvp: 'ikut', checkin: null, checkinAt: null, joinedAt: Timestamp.now(), inviteId: null };
}

const bytes = () => Bytes.fromUint8Array(new Uint8Array(10));

/** One doc in every place a trip can hold data, private docs included. */
const TRIP_DOCS: Record<string, Record<string, unknown>> = {
  'trips/t1/items/i1': { title: 'Pantai', date: '2027-03-01', order: 1 },
  'trips/t1/items/i1/comments/c1': { authorUid: 'm', text: 'Ikut', at: Timestamp.now() },
  'trips/t1/activity/ac1': { uid: 'o', itemId: 'i1' },
  'trips/t1/notices/n1': { createdBy: 'o', kind: 'meetup_change' },
  'trips/t1/polls/p1': { question: 'Makan di mana?', status: 'open' },
  'trips/t1/polls/p1/votes/m': { uid: 'm', option: 0 },
  'trips/t1/wishes/w1': { createdBy: 'm', text: 'Snorkeling' },
  'trips/t1/bookings/b1': { title: 'Villa', payerUid: 'o', shares: { m: 1000 } },
  'trips/t1/bookings/b1/private/pay': { account: '0081234567', note: '' },
  'trips/t1/tasks/k1': { createdBy: 'm', title: 'Beli tiket' },
  'trips/t1/budget/g1': { uid: 'm', amountMinor: 1000 },
  'trips/t1/expenses/e1': { title: 'Makan', payerUid: 'm', createdBy: 'm', participants: ['m', 'o'], version: 1, amountMinor: 2000 },
  'trips/t1/expenses/e1/private/pay': { account: '0011223344' },
  'trips/t1/expenses/e1/private/receipt': { data: bytes(), mime: 'image/jpeg', width: 1, height: 1, size: 10, updatedBy: 'm' },
  'trips/t1/expenses/e1/private/items': { lines: [] },
  'trips/t1/settlements/s1': { createdBy: 'm', fromUid: 'm', toUid: 'o', status: 'dicatat', amountMinor: 1000 },
  'trips/t1/settlements/s2': { createdBy: 'o', fromUid: 'o', toUid: 'm', status: 'dikonfirmasi', amountMinor: 500 },
  'trips/t1/albums/al1': { createdBy: 'm', url: 'https://contoh.test/album' },
  'trips/t1/highlights/h1': { uid: 'm', text: 'Seru' },
  'trips/t1/media/cover': { data: bytes(), mime: 'image/jpeg', width: 1, height: 1, size: 10, updatedBy: 'o' },
  'trips/t1/packing/pk1': { ownerUid: 'm', text: 'Sunblock' },
  'trips/t1/testSends/ts1': { targetUid: 'm', channel: 'push', requestedBy: 'o', createdAt: Timestamp.now() },
  'trips/t1/invites/inv1': { emailLower: 'teman@contoh.test', status: 'pending', role: 'member', createdBy: 'o' },
};

const MEMBERS: Record<string, string> = { o: 'owner', a: 'admin', e: 'editor', m: 'member' };

function allTripPaths(tripId = 't1') {
  return [
    `trips/${tripId}`,
    ...Object.keys(MEMBERS).map((uid) => `trips/${tripId}/members/${uid}`),
    ...Object.keys(TRIP_DOCS).map((p) => p.replace('trips/t1', `trips/${tripId}`)),
  ];
}

/** What runTripDeletion does first, done directly for tests that delete docs one by one. */
async function markDeleting(tripId = 't1') {
  await seed(async (d) => {
    await updateDoc(doc(d, `trips/${tripId}`), { deleting: true });
  });
}

async function remaining(paths: string[]) {
  const left: string[] = [];
  await seed(async (d) => {
    for (const p of paths) if ((await getDoc(doc(d, p))).exists()) left.push(p);
  });
  return left;
}

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-jalan-bareng',
    firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});

afterAll(async () => {
  await env.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await seed(async (d) => {
    await setDoc(doc(d, 'admins/app'), {});
    await setDoc(doc(d, 'organizers/o'), { note: 'pemilik' });
    for (const who of ['app', 'o', 'a', 'e', 'm', 'x']) {
      await setDoc(doc(d, `users/${who}`), { email: `${who}@contoh.test`, displayName: who, notifyChannel: 'push' });
      await setDoc(doc(d, `users/${who}/devices/d1`), { token: 'tok' });
    }
    for (const tripId of ['t1', 't2']) {
      await setDoc(doc(d, `trips/${tripId}`), { name: `Trip ${tripId}`, ownerUid: 'o', archived: false });
      for (const [uid, role] of Object.entries(MEMBERS)) await setDoc(doc(d, `trips/${tripId}/members/${uid}`), member(uid, role));
    }
    for (const [p, data] of Object.entries(TRIP_DOCS)) await setDoc(doc(d, p), data);
  });
});

describe('app admins', () => {
  it('each account reads only its own admins doc; nobody writes or lists admins', async () => {
    await assertSucceeds(getDoc(doc(db('app'), 'admins/app')));
    await assertSucceeds(getDoc(doc(db('m'), 'admins/m')));
    await assertFails(getDoc(doc(db('m'), 'admins/app')));
    await assertFails(getDocs(collection(db('app'), 'admins')));
    await assertFails(setDoc(doc(db('app'), 'admins/m'), {}));
    await assertFails(setDoc(doc(db('m'), 'admins/m'), {}));
    await assertFails(deleteDoc(doc(db('app'), 'admins/app')));
  });

  it('an app admin gets and lists profiles but never devices; others cannot', async () => {
    await assertSucceeds(getDocs(collection(db('app'), 'users')));
    await assertSucceeds(getDoc(doc(db('app'), 'users/m')));
    await assertFails(getDoc(doc(db('app'), 'users/m/devices/d1')));
    await assertFails(getDocs(collection(db('app'), 'users/m/devices')));
    await assertFails(setDoc(doc(db('app'), 'users/m'), { displayName: 'Diubah' }, { merge: true }));
    await assertFails(getDocs(collection(db('m'), 'users')));
    await assertFails(getDocs(collection(db('o'), 'users')));
    await assertFails(getDoc(doc(db('o'), 'users/m')));
  });

  it('each account merges its own name and email into its profile', async () => {
    await assertSucceeds(setDoc(doc(db('m'), 'users/m'), { displayName: 'Mira', emailLower: 'm@contoh.test' }, { merge: true }));
    await assertFails(setDoc(doc(db('m'), 'users/x'), { displayName: 'Mira', emailLower: 'm@contoh.test' }, { merge: true }));
  });

  it("nobody can put someone else's email in their profile", async () => {
    await assertFails(setDoc(doc(db('m'), 'users/m'), { emailLower: 'o@contoh.test' }, { merge: true }));
    await assertFails(setDoc(doc(db('m'), 'users/m'), { emailLower: 'M@contoh.test' }, { merge: true }));
    await assertFails(setDoc(doc(db('m'), 'users/m'), { email: 'm@contoh.test', emailLower: 'x@contoh.test', displayName: 'm', notifyChannel: 'off' }));
    // Profile writes without emailLower (the notification choice) keep working.
    await assertSucceeds(setDoc(doc(db('m'), 'users/m'), { notifyChannel: 'off' }, { merge: true }));
  });

  it('an app admin marks accounts Admin or Member through organizers; others cannot', async () => {
    const entry = (by: string) => ({ by, at: serverTimestamp() });
    await assertSucceeds(getDocs(collection(db('app'), 'organizers')));
    await assertSucceeds(getDoc(doc(db('app'), 'organizers/o')));
    await assertFails(setDoc(doc(db('app'), 'organizers/m'), { ...entry('app'), note: 'x' }));
    await assertFails(setDoc(doc(db('app'), 'organizers/m'), entry('o')));
    await assertSucceeds(setDoc(doc(db('app'), 'organizers/m'), entry('app')));
    await assertSucceeds(deleteDoc(doc(db('app'), 'organizers/m')));

    await assertFails(setDoc(doc(db('o'), 'organizers/m'), entry('o')));
    await assertFails(deleteDoc(doc(db('o'), 'organizers/o')));
    await assertFails(getDocs(collection(db('o'), 'organizers')));
    await assertFails(getDocs(collection(db('m'), 'organizers')));
  });

  it("an app admin cannot remove their own right to create trips", async () => {
    await seed(async (d) => {
      await setDoc(doc(d, 'organizers/app'), { note: 'pemilik aplikasi' });
    });
    await assertFails(deleteDoc(doc(db('app'), 'organizers/app')));
  });

  it('an app admin lists every trip; nobody else lists trips', async () => {
    await assertSucceeds(getDocs(collection(db('app'), 'trips')));
    await assertFails(getDocs(collection(db('o'), 'trips')));
    await assertFails(getDocs(collection(db('m'), 'trips')));
  });
});

describe('outside a deletion', () => {
  it('the owner keeps only the powers they had: no wiping others\' records, no reading private lists', async () => {
    const d = db('o');
    await assertFails(deleteDoc(doc(d, 'trips/t1/settlements/s2')));
    await assertFails(deleteDoc(doc(d, 'trips/t1/polls/p1/votes/m')));
    await assertFails(deleteDoc(doc(d, 'trips/t1/highlights/h1')));
    await assertFails(deleteDoc(doc(d, 'trips/t1/activity/ac1')));
    await assertFails(deleteDoc(doc(d, 'trips/t1/notices/n1')));
    await assertFails(deleteDoc(doc(d, 'trips/t1/invites/inv1')));
    // The owner edits expenses, so private/items goes like the receipt; an unknown private doc does not.
    await assertFails(deleteDoc(doc(d, 'trips/t1/expenses/e1/private/other')));
    await assertFails(getDocs(collection(d, 'trips/t1/packing')));
    await assertFails(deleteDoc(doc(d, 'trips/t1')));
  });

  it('an app admin cannot remove people, delete the trip doc or list its contents', async () => {
    const d = db('app');
    await assertFails(deleteDoc(doc(d, 'trips/t1/members/m')));
    await assertFails(deleteDoc(doc(d, 'trips/t1/members/o')));
    await assertFails(deleteDoc(doc(d, 'trips/t1')));
    await assertFails(getDocs(collection(d, 'trips/t1/members')));
    await assertFails(getDocs(collection(d, 'trips/t1/expenses')));
    await assertFails(getDocs(collection(d, 'trips/t1/invites')));
    await assertFails(deleteDoc(doc(d, 'trips/t1/expenses/e1/private/pay')));
  });

  it('only the owner or an app admin starts a deletion, and it cannot be undone', async () => {
    for (const who of ['a', 'e', 'm', 'x'] as const) {
      await assertFails(updateDoc(doc(db(who), 'trips/t1'), { deleting: true }));
    }
    await assertFails(updateDoc(doc(db('app'), 'trips/t1'), { deleting: true, name: 'Lain' }));
    await assertFails(updateDoc(doc(db('app'), 'trips/t1'), { deleting: false }));
    await assertSucceeds(updateDoc(doc(db('app'), 'trips/t1'), { deleting: true }));
    await assertFails(updateDoc(doc(db('o'), 'trips/t1'), { deleting: false }));
    await assertFails(updateDoc(doc(db('app'), 'trips/t1'), { deleting: false }));
    await assertSucceeds(updateDoc(doc(db('o'), 'trips/t2'), { deleting: true }));
    // Members still read the trip, so their screens can say it is being deleted.
    await assertSucceeds(getDoc(doc(db('m'), 'trips/t1')));
  });
});

describe('trip deletion', () => {
  it('an app admin outside the trip deletes it and everything under it', async () => {
    await assertSucceeds(runTripDeletion(db('app'), 't1', 'app'));
    expect(await remaining(allTripPaths())).toEqual([]);
    // Another trip is untouched.
    expect(await remaining(['trips/t2', 'trips/t2/members/o'])).toHaveLength(2);
  });

  it('the trip owner deletes their own trip', async () => {
    await assertSucceeds(runTripDeletion(db('o'), 't1', 'o'));
    expect(await remaining(allTripPaths())).toEqual([]);
  });

  it('a trip admin, a member and an outsider cannot delete the trip or its docs', async () => {
    for (const who of ['a', 'm', 'x'] as const) {
      await assertFails(runTripDeletion(db(who), 't1', who));
      await assertFails(deleteDoc(doc(db(who), 'trips/t1')));
    }
    await assertFails(deleteDoc(doc(db('a'), 'trips/t1/notices/n1')));
    // A trip admin may edit the expense (so its items doc goes like the receipt), but not an unknown doc;
    // an outsider touches neither.
    await assertFails(deleteDoc(doc(db('a'), 'trips/t1/expenses/e1/private/other')));
    await assertFails(deleteDoc(doc(db('x'), 'trips/t1/expenses/e1/private/items')));
    await assertFails(deleteDoc(doc(db('m'), 'trips/t1/media/cover')));
    await assertFails(getDocs(collection(db('m'), 'trips/t1/packing')));
    // Not even once the owner has started the deletion.
    await markDeleting();
    for (const who of ['a', 'e', 'm', 'x'] as const) {
      await assertFails(runTripDeletion(db(who), 't1', who));
      await assertFails(deleteDoc(doc(db(who), 'trips/t1/members/o')));
    }
    expect(await remaining(allTripPaths())).toHaveLength(allTripPaths().length);
  });

  it('an app admin cannot read private docs but deletes them by id', async () => {
    await markDeleting();
    const d = db('app');
    for (const p of ['expenses/e1/private/pay', 'expenses/e1/private/receipt', 'expenses/e1/private/items', 'bookings/b1/private/pay', 'media/cover']) {
      await assertFails(getDoc(doc(d, `trips/t1/${p}`)));
    }
    await assertFails(getDocs(collection(d, 'trips/t1/expenses/e1/private')));
    await assertFails(getDocs(collection(d, 'trips/t1/bookings/b1/private')));
    for (const p of ['expenses/e1/private/pay', 'expenses/e1/private/receipt', 'expenses/e1/private/items', 'bookings/b1/private/pay', 'media/cover']) {
      await assertSucceeds(deleteDoc(doc(d, `trips/t1/${p}`)));
    }
    await assertFails(deleteDoc(doc(d, 'trips/t1/expenses/e1/private/other')));
    // A delete of private/items that was never written is a no-op, not an error.
    await assertSucceeds(deleteDoc(doc(d, 'trips/t1/expenses/e1/private/items')));
  });

  it('the owner cannot leave the trip without an owner, only delete both together', async () => {
    await markDeleting();
    const d = db('o');
    await assertFails(deleteDoc(doc(d, 'trips/t1/members/o')));
    await assertFails(deleteDoc(doc(d, 'trips/t1')));
    const b = writeBatch(d);
    b.delete(doc(d, 'trips/t1/members/o'));
    b.delete(doc(d, 'trips/t1'));
    await assertSucceeds(b.commit());
  });

  it('a retry after a partial failure finishes the job', async () => {
    let calls = 0;
    const failAfterFirstBatch = () => {
      calls++;
      if (calls === 2) throw new Error('koneksi putus');
    };
    await expect(runTripDeletion(db('app'), 't1', 'app', { batchSize: 3, onProgress: failAfterFirstBatch })).rejects.toThrow('koneksi putus');
    const left = await remaining(allTripPaths());
    expect(left.length).toBeGreaterThan(0);
    expect(left.length).toBeLessThan(allTripPaths().length);
    expect(left).toContain('trips/t1');

    await assertSucceeds(runTripDeletion(db('app'), 't1', 'app', { batchSize: 3 }));
    expect(await remaining(allTripPaths())).toEqual([]);
  });

  it('docs written while the deletion walks the trip are deleted before the trip doc goes', async () => {
    // A member's offline-queued expense with its account, and an activity entry, land after the ids
    // were collected. Once the trip doc is gone no client could remove them.
    const late = ['trips/t1/expenses/late1', 'trips/t1/expenses/late1/private/pay', 'trips/t1/activity/late2'];
    let added = false;
    const addLate = async () => {
      if (added) return;
      added = true;
      await seed(async (d) => {
        const b = writeBatch(d);
        b.set(doc(d, late[0]), { title: 'Bensin', payerUid: 'm', createdBy: 'm', participants: ['m'], version: 1, amountMinor: 1000 });
        b.set(doc(d, late[1]), { account: '0099887766' });
        b.set(doc(d, late[2]), { uid: 'm', itemId: 'i1' });
        await b.commit();
      });
    };
    await assertSucceeds(runTripDeletion(db('o'), 't1', 'o', { batchSize: 5, onProgress: addLate }));
    expect(added).toBe(true);
    expect(await remaining([...allTripPaths(), ...late])).toEqual([]);
  });

  it('a full batch of private docs and votes deletes in one go (the access ordering is not enforced here)', async () => {
    // Each private doc and each of the owner's own votes has a rule that reads its own parent; during
    // a deletion canDeleteTrip answers first, so in production one batch touches only the trip, admins
    // and members docs. The emulator does not enforce the per-request access limit, so this cannot fail
    // on that limit: it checks that such a batch is allowed, removes everything and is planned as expected.
    await seed(async (d) => {
      const b = writeBatch(d);
      for (let i = 0; i < 40; i++) {
        b.set(doc(d, `trips/t1/expenses/x${i}`), { title: 'x', payerUid: 'o', createdBy: 'o', participants: ['o'], version: 1, amountMinor: 1 });
        b.set(doc(d, `trips/t1/expenses/x${i}/private/pay`), { account: '1' });
        b.set(doc(d, `trips/t1/polls/q${i}`), { question: 'q', status: 'open' });
        b.set(doc(d, `trips/t1/polls/q${i}/votes/o`), { uid: 'o', option: 0 });
      }
      await b.commit();
    });
    let batches = 0;
    await assertSucceeds(runTripDeletion(db('o'), 't1', 'o', { onProgress: () => batches++ }));
    expect(await remaining(['trips/t1', 'trips/t1/expenses/x39/private/pay', 'trips/t1/polls/q39/votes/o'])).toEqual([]);
    // progress is reported once before the first batch and once per batch; the body fits in one batch.
    expect(batches).toBe(3);
  });

  it('a trip with more than one batch of docs is deleted in full', async () => {
    await seed(async (d) => {
      for (let start = 0; start < 450; start += 150) {
        const b = writeBatch(d);
        for (let i = start; i < start + 150; i++) b.set(doc(d, `trips/t1/activity/bulk${i}`), { uid: 'o', itemId: 'i1' });
        await b.commit();
      }
    });
    const seen: number[] = [];
    await assertSucceeds(runTripDeletion(db('o'), 't1', 'o', { onProgress: (p) => seen.push(p.done) }));
    expect(seen.length).toBeGreaterThan(1);
    const left = await remaining(['trips/t1', 'trips/t1/activity/bulk0', 'trips/t1/activity/bulk449']);
    expect(left).toEqual([]);
  });
});
