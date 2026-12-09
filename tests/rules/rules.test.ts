import { readFileSync } from 'node:fs';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

let env: RulesTestEnvironment;
const future = Timestamp.fromMillis(Date.now() + 7 * 86400000);
const past = Timestamp.fromMillis(Date.now() - 86400000);

type Who = 'owner' | 'ed' | 'mem' | 'org' | 'outsider' | 'teman' | 'temanUnverified' | 'other';
const users: Record<Who, { uid: string; email: string; verified: boolean }> = {
  owner: { uid: 'owner', email: 'owner@contoh.test', verified: true },
  ed: { uid: 'ed', email: 'ed@contoh.test', verified: true },
  mem: { uid: 'mem', email: 'mem@contoh.test', verified: true },
  org: { uid: 'org', email: 'penyelenggara@contoh.test', verified: true },
  outsider: { uid: 'outsider', email: 'luar@contoh.test', verified: true },
  teman: { uid: 'teman', email: 'Teman@Gmail.com', verified: true },
  temanUnverified: { uid: 'teman2', email: 'teman@gmail.com', verified: false },
  other: { uid: 'other', email: 'forwarded@contoh.test', verified: true },
};

function db(who: Who): Firestore {
  const u = users[who];
  return env.authenticatedContext(u.uid, { email: u.email, email_verified: u.verified }).firestore() as unknown as Firestore;
}

function member(uid: string, role: string, email: string) {
  return { uid, email, displayName: uid, role, rsvp: 'ikut', checkin: null, checkinAt: null, joinedAt: Timestamp.now(), inviteId: null };
}

function invite(emailLower: string, extra: Record<string, unknown> = {}) {
  return { emailLower, role: 'member', tripName: 'Bangkok', createdBy: 'owner', createdAt: Timestamp.now(), expiresAt: future, status: 'pending', acceptedBy: null, acceptedAt: null, emailRequested: false, ...extra };
}

/** A link invite: no address, for whoever opens it (once: the first account; many: anyone until it ends). */
function linkInvite(uses: 'once' | 'many', extra: Record<string, unknown> = {}) {
  return { kind: 'link', uses, role: 'member', tripName: 'Bangkok', createdBy: 'owner', createdAt: Timestamp.now(), expiresAt: future, status: 'pending', acceptedBy: null, acceptedAt: null, emailRequested: false, ...extra };
}

/** Joining through a many-use link writes the membership only; the invite is not touched. */
function joinOnly(d: Firestore, who: Who, inviteId: string, role = 'member') {
  const u = users[who];
  return setDoc(doc(d, `trips/t1/members/${u.uid}`), { ...member(u.uid, role, u.email.toLowerCase()), inviteId, joinedAt: serverTimestamp() });
}

function acceptBatch(d: Firestore, who: Who, inviteId: string, role = 'member') {
  const u = users[who];
  const b = writeBatch(d);
  b.set(doc(d, `trips/t1/members/${u.uid}`), { ...member(u.uid, role, u.email.toLowerCase()), inviteId, joinedAt: serverTimestamp() });
  b.update(doc(d, `trips/t1/invites/${inviteId}`), { status: 'accepted', acceptedBy: u.uid, acceptedAt: serverTimestamp() });
  return b.commit();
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
  await env.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore() as unknown as Firestore;
    await setDoc(doc(d, 'trips/t1'), { name: 'Bangkok', ownerUid: 'owner', archived: false, tz: 'Asia/Bangkok' });
    await setDoc(doc(d, 'trips/t1/members/owner'), member('owner', 'owner', 'owner@contoh.test'));
    await setDoc(doc(d, 'trips/t1/members/ed'), member('ed', 'editor', 'ed@contoh.test'));
    await setDoc(doc(d, 'trips/t1/members/mem'), member('mem', 'member', 'mem@contoh.test'));
    await setDoc(doc(d, 'trips/t1/items/i1'), { title: 'Wat Arun', date: '2027-01-17', order: 1000, status: 'fix', version: 1 });
    await setDoc(doc(d, 'trips/t1/invites/inv1'), invite('teman@gmail.com'));
    await setDoc(doc(d, 'trips/t1/invites/invExpired'), invite('teman@gmail.com', { expiresAt: past }));
    await setDoc(doc(d, 'trips/t1/invites/invRevoked'), invite('teman@gmail.com', { status: 'revoked' }));
    await setDoc(doc(d, 'trips/t1/invites/invEditor'), invite('teman@gmail.com', { role: 'editor' }));
    await setDoc(doc(d, 'trips/t1/invites/linkOnce'), linkInvite('once'));
    await setDoc(doc(d, 'trips/t1/invites/linkMany'), linkInvite('many'));
    await setDoc(doc(d, 'trips/t1/invites/linkManyRevoked'), linkInvite('many', { status: 'revoked' }));
    await setDoc(doc(d, 'trips/t1/invites/linkManyExpired'), linkInvite('many', { expiresAt: past }));
    await setDoc(doc(d, 'trips/t1/packing/p1'), { ownerUid: 'mem', title: 'Paspor', done: false });
    await setDoc(doc(d, 'users/mem'), { notifyChannel: 'push' });
    await setDoc(doc(d, 'users/mem/devices/d1'), { fcmToken: 'tok' });
    await setDoc(doc(d, 'dispatch/k1'), { status: 'sent' });
    // Organizer allowlist: managed in the Firebase console, never by clients.
    await setDoc(doc(d, 'organizers/owner'), { note: 'pemilik trip t1' });
    await setDoc(doc(d, 'organizers/org'), { note: 'penyelenggara' });
  });
});

describe('outsiders', () => {
  it('cannot read the trip, members or itinerary', async () => {
    const d = db('outsider');
    await assertFails(getDoc(doc(d, 'trips/t1')));
    await assertFails(getDocs(collection(d, 'trips/t1/members')));
    await assertFails(getDocs(collection(d, 'trips/t1/items')));
  });
  it('cannot write an item or add themselves as a member', async () => {
    const d = db('outsider');
    await assertFails(setDoc(doc(d, 'trips/t1/items/x'), { title: 'hack' }));
    await assertFails(setDoc(doc(d, 'trips/t1/members/outsider'), member('outsider', 'member', 'luar@contoh.test')));
  });
  it('signed-out users cannot read anything', async () => {
    const d = env.unauthenticatedContext().firestore() as unknown as Firestore;
    await assertFails(getDoc(doc(d, 'trips/t1')));
  });
});

describe('trip creation', () => {
  it('an approved organizer creates a trip and their owner membership in one batch', async () => {
    const d = db('org');
    const b = writeBatch(d);
    b.set(doc(d, 'trips/t2'), { name: 'Baru', ownerUid: 'org', archived: false });
    b.set(doc(d, 'trips/t2/members/org'), member('org', 'owner', 'penyelenggara@contoh.test'));
    await assertSucceeds(b.commit());
  });
  it('a verified account that is not on the organizer list cannot create a trip', async () => {
    const d = db('outsider');
    const b = writeBatch(d);
    b.set(doc(d, 'trips/t6'), { name: 'Baru', ownerUid: 'outsider', archived: false });
    b.set(doc(d, 'trips/t6/members/outsider'), member('outsider', 'owner', 'luar@contoh.test'));
    await assertFails(b.commit());
  });
  it('a verified outsider cannot bootstrap an owner membership without the trip either', async () => {
    const d = db('outsider');
    await assertFails(setDoc(doc(d, 'trips/t7/members/outsider'), member('outsider', 'owner', 'luar@contoh.test')));
  });
  it('an unverified account cannot create a trip', async () => {
    const d = db('temanUnverified');
    const b = writeBatch(d);
    b.set(doc(d, 'trips/t4'), { name: 'Baru', ownerUid: 'teman2', archived: false });
    b.set(doc(d, 'trips/t4/members/teman2'), member('teman2', 'owner', 'teman@gmail.com'));
    await assertFails(b.commit());
  });
  it('cannot claim ownership of an existing trip', async () => {
    const d = db('outsider');
    const b = writeBatch(d);
    b.update(doc(d, 'trips/t1'), { ownerUid: 'outsider' });
    b.set(doc(d, 'trips/t1/members/outsider'), member('outsider', 'owner', 'luar@contoh.test'));
    await assertFails(b.commit());
  });
  it('ownership cannot be handed to another account, not even by the owner', async () => {
    await assertFails(updateDoc(doc(db('owner'), 'trips/t1'), { ownerUid: 'mem' }));
  });
  it('the owner membership carries the verified sign-in email', async () => {
    const d = db('org');
    const b = writeBatch(d);
    b.set(doc(d, 'trips/t5'), { name: 'Baru', ownerUid: 'org', archived: false });
    b.set(doc(d, 'trips/t5/members/org'), member('org', 'owner', 'korban@contoh.test'));
    await assertFails(b.commit());
  });
  it('cannot create a membership for someone else', async () => {
    const d = db('org');
    const b = writeBatch(d);
    b.set(doc(d, 'trips/t3'), { name: 'Baru', ownerUid: 'org', archived: false });
    b.set(doc(d, 'trips/t3/members/mem'), member('mem', 'owner', 'mem@contoh.test'));
    await assertFails(b.commit());
  });
});

describe('organizer allowlist', () => {
  it('an account can see whether it is an organizer, but not who else is', async () => {
    await assertSucceeds(getDoc(doc(db('org'), 'organizers/org')));
    await assertSucceeds(getDoc(doc(db('outsider'), 'organizers/outsider')));
    await assertFails(getDoc(doc(db('outsider'), 'organizers/org')));
    await assertFails(getDocs(collection(db('org'), 'organizers')));
  });
  it('nobody can add themselves or anyone else to the list from the app', async () => {
    await assertFails(setDoc(doc(db('outsider'), 'organizers/outsider'), { note: 'saya' }));
    await assertFails(setDoc(doc(db('org'), 'organizers/outsider'), { note: 'teman' }));
    await assertFails(deleteDoc(doc(db('org'), 'organizers/org')));
  });
  it('invited members who are not organizers keep using their trip', async () => {
    // mem and ed were invited earlier; neither is on the organizer list.
    await assertSucceeds(getDoc(doc(db('mem'), 'trips/t1')));
    await assertSucceeds(getDocs(collection(db('mem'), 'trips/t1/items')));
    await assertSucceeds(updateDoc(doc(db('mem'), 'trips/t1/members/mem'), { rsvp: 'tentatif' }));
    await assertSucceeds(setDoc(doc(db('ed'), 'trips/t1/items/i2'), { title: 'Chatuchak', date: '2027-01-18', order: 2000, status: 'rencana', version: 1 }));
  });
  it('a newly invited non-organizer can accept and then use the trip', async () => {
    const d = db('teman');
    await assertSucceeds(acceptBatch(d, 'teman', 'inv1'));
    await assertSucceeds(getDoc(doc(d, 'trips/t1')));
    await assertSucceeds(getDocs(collection(d, 'trips/t1/items')));
    await assertSucceeds(updateDoc(doc(d, 'trips/t1/members/teman'), { rsvp: 'ikut', checkin: 'siap', checkinAt: serverTimestamp() }));
  });
});

describe('invites', () => {
  it('invitee with matching verified email (different case) can read and accept', async () => {
    const d = db('teman');
    await assertSucceeds(getDoc(doc(d, 'trips/t1/invites/inv1')));
    await assertSucceeds(acceptBatch(d, 'teman', 'inv1'));
    await assertSucceeds(getDoc(doc(d, 'trips/t1')));
  });
  it('invitee can list their own pending invites across trips', async () => {
    const d = db('teman');
    await assertSucceeds(getDocs(query(collectionGroup(d, 'invites'), where('emailLower', '==', 'teman@gmail.com'), where('status', '==', 'pending'))));
  });
  it('a forwarded link grants nothing to another account', async () => {
    const d = db('other');
    await assertFails(getDoc(doc(d, 'trips/t1/invites/inv1')));
    await assertFails(acceptBatch(d, 'other', 'inv1'));
    await assertFails(getDoc(doc(d, 'trips/t1')));
  });
  it('unverified email cannot accept', async () => {
    await assertFails(acceptBatch(db('temanUnverified'), 'temanUnverified', 'inv1'));
  });
  it('expired or revoked invites cannot be accepted', async () => {
    await assertFails(acceptBatch(db('teman'), 'teman', 'invExpired'));
    await assertFails(acceptBatch(db('teman'), 'teman', 'invRevoked'));
  });
  it('accepting cannot upgrade the role beyond the invite', async () => {
    await assertFails(acceptBatch(db('teman'), 'teman', 'inv1', 'owner'));
    await assertFails(acceptBatch(db('teman'), 'teman', 'inv1', 'editor'));
    await assertSucceeds(acceptBatch(db('teman'), 'teman', 'invEditor', 'editor'));
  });
  it('member creation without flipping the invite is refused', async () => {
    const d = db('teman');
    await assertFails(setDoc(doc(d, 'trips/t1/members/teman'), { ...member('teman', 'member', 'teman@gmail.com'), inviteId: 'inv1' }));
  });
  it('an invite address must be one plausible lowercase email', async () => {
    const d = db('owner');
    await assertFails(setDoc(doc(d, 'trips/t1/invites/many'), invite('a@contoh.test,b@contoh.test')));
    await assertFails(setDoc(doc(d, 'trips/t1/invites/semi'), invite('a@contoh.test;b@contoh.test')));
    await assertFails(setDoc(doc(d, 'trips/t1/invites/space'), invite('a@contoh.test b@contoh.test')));
    await assertFails(setDoc(doc(d, 'trips/t1/invites/angle'), invite('Teman <a@contoh.test>')));
    await assertFails(setDoc(doc(d, 'trips/t1/invites/nodot'), invite('a@localhost')));
    await assertFails(setDoc(doc(d, 'trips/t1/invites/upper'), invite('A@contoh.test')));
    await assertSucceeds(setDoc(doc(d, 'trips/t1/invites/ok'), invite('a.b+trip@contoh.co.id')));
  });
  it('only the owner creates and revokes invites', async () => {
    await assertFails(setDoc(doc(db('ed'), 'trips/t1/invites/x'), invite('baru@contoh.test', { createdBy: 'ed' })));
    await assertSucceeds(setDoc(doc(db('owner'), 'trips/t1/invites/x'), invite('baru@contoh.test')));
    await assertSucceeds(updateDoc(doc(db('owner'), 'trips/t1/invites/inv1'), { status: 'revoked' }));
    await assertFails(acceptBatch(db('teman'), 'teman', 'inv1'));
  });
});

describe('link invites', () => {
  it('any verified account with the link can read it; an unverified one cannot', async () => {
    await assertSucceeds(getDoc(doc(db('other'), 'trips/t1/invites/linkOnce')));
    await assertSucceeds(getDoc(doc(db('outsider'), 'trips/t1/invites/linkMany')));
    await assertFails(getDoc(doc(db('temanUnverified'), 'trips/t1/invites/linkMany')));
  });
  it('a one-use link lets the first account join, and nobody after', async () => {
    await assertSucceeds(acceptBatch(db('other'), 'other', 'linkOnce'));
    await assertSucceeds(getDoc(doc(db('other'), 'trips/t1')));
    await assertFails(acceptBatch(db('outsider'), 'outsider', 'linkOnce'));
    await assertFails(joinOnly(db('outsider'), 'outsider', 'linkOnce'));
  });
  it('a one-use link cannot be joined without using it up', async () => {
    await assertFails(joinOnly(db('other'), 'other', 'linkOnce'));
  });
  it('a group link lets several accounts join and stays open', async () => {
    await assertSucceeds(joinOnly(db('other'), 'other', 'linkMany'));
    await assertSucceeds(joinOnly(db('outsider'), 'outsider', 'linkMany'));
    await assertSucceeds(getDoc(doc(db('outsider'), 'trips/t1')));
  });
  it('nobody but the owner changes a group link', async () => {
    await assertFails(acceptBatch(db('other'), 'other', 'linkMany'));
    await assertFails(updateDoc(doc(db('other'), 'trips/t1/invites/linkMany'), { status: 'revoked' }));
  });
  it('a cancelled or expired group link lets nobody in', async () => {
    await assertFails(joinOnly(db('other'), 'other', 'linkManyRevoked'));
    await assertFails(joinOnly(db('other'), 'other', 'linkManyExpired'));
  });
  it('an unverified account cannot join through a link', async () => {
    await assertFails(joinOnly(db('temanUnverified'), 'temanUnverified', 'linkMany'));
    await assertFails(acceptBatch(db('temanUnverified'), 'temanUnverified', 'linkOnce'));
  });
  it('joining through a link cannot raise the role', async () => {
    await assertFails(joinOnly(db('other'), 'other', 'linkMany', 'editor'));
    await assertFails(joinOnly(db('other'), 'other', 'linkMany', 'owner'));
    await assertFails(acceptBatch(db('other'), 'other', 'linkOnce', 'admin'));
  });
  it('only the owner creates link invites, of a known kind, never mailed', async () => {
    await assertSucceeds(setDoc(doc(db('owner'), 'trips/t1/invites/l1'), linkInvite('once')));
    await assertSucceeds(setDoc(doc(db('owner'), 'trips/t1/invites/l2'), linkInvite('many', { role: 'editor' })));
    await assertFails(setDoc(doc(db('ed'), 'trips/t1/invites/l3'), linkInvite('many', { createdBy: 'ed' })));
    await assertFails(setDoc(doc(db('owner'), 'trips/t1/invites/l4'), linkInvite('forever' as 'many')));
    await assertFails(setDoc(doc(db('owner'), 'trips/t1/invites/l5'), linkInvite('many', { emailRequested: true })));
    await assertFails(setDoc(doc(db('owner'), 'trips/t1/invites/l6'), linkInvite('many', { emailLower: 'a@contoh.test' })));
    await assertFails(setDoc(doc(db('owner'), 'trips/t1/invites/l7'), linkInvite('many', { role: 'admin' })));
  });
  it('the owner can cancel or renew a link but never ask to mail it', async () => {
    await assertSucceeds(updateDoc(doc(db('owner'), 'trips/t1/invites/linkMany'), { expiresAt: future }));
    await assertFails(updateDoc(doc(db('owner'), 'trips/t1/invites/linkMany'), { emailRequested: true }));
    await assertSucceeds(updateDoc(doc(db('owner'), 'trips/t1/invites/linkMany'), { status: 'revoked' }));
  });
});

describe('roles', () => {
  it('a member cannot promote themselves', async () => {
    await assertFails(updateDoc(doc(db('mem'), 'trips/t1/members/mem'), { role: 'editor' }));
    await assertFails(updateDoc(doc(db('ed'), 'trips/t1/members/ed'), { role: 'owner' }));
  });
  it('a member can update their own RSVP and check-in only', async () => {
    await assertSucceeds(updateDoc(doc(db('mem'), 'trips/t1/members/mem'), { rsvp: 'tentatif', checkin: 'otw', checkinAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db('mem'), 'trips/t1/members/ed'), { rsvp: 'tidak' }));
    await assertFails(updateDoc(doc(db('mem'), 'trips/t1/members/mem'), { checkin: 'terbang' }));
  });
  it('owner can change roles of others', async () => {
    await assertSucceeds(updateDoc(doc(db('owner'), 'trips/t1/members/mem'), { role: 'editor' }));
  });
  it('members cannot edit the itinerary, editors can', async () => {
    await assertFails(updateDoc(doc(db('mem'), 'trips/t1/items/i1'), { title: 'x' }));
    await assertSucceeds(updateDoc(doc(db('ed'), 'trips/t1/items/i1'), { title: 'Wat Arun pagi' }));
    await assertSucceeds(getDocs(collection(db('mem'), 'trips/t1/items')));
  });
  it('members cannot change owner-only trip fields', async () => {
    await assertFails(updateDoc(doc(db('ed'), 'trips/t1'), { archived: true }));
    await assertSucceeds(updateDoc(doc(db('ed'), 'trips/t1'), { name: 'Bangkok Januari' }));
    await assertSucceeds(updateDoc(doc(db('owner'), 'trips/t1'), { archived: true }));
  });
});

describe('removal', () => {
  it('a removed member loses read and write access', async () => {
    await assertSucceeds(deleteDoc(doc(db('owner'), 'trips/t1/members/mem')));
    const d = db('mem');
    await assertFails(getDoc(doc(d, 'trips/t1')));
    await assertFails(getDocs(collection(d, 'trips/t1/items')));
    await assertFails(updateDoc(doc(d, 'trips/t1/members/mem'), { rsvp: 'ikut' }));
  });
  it('non-owners cannot remove others', async () => {
    await assertFails(deleteDoc(doc(db('ed'), 'trips/t1/members/mem')));
  });
});

describe('private data', () => {
  it('packing items are visible only to their owner', async () => {
    await assertSucceeds(getDoc(doc(db('mem'), 'trips/t1/packing/p1')));
    await assertFails(getDoc(doc(db('ed'), 'trips/t1/packing/p1')));
    await assertSucceeds(getDocs(query(collection(db('mem'), 'trips/t1/packing'), where('ownerUid', '==', 'mem'))));
    await assertFails(getDocs(collection(db('ed'), 'trips/t1/packing')));
  });
  it('user profile and devices are self-only', async () => {
    await assertSucceeds(getDoc(doc(db('mem'), 'users/mem/devices/d1')));
    await assertFails(getDoc(doc(db('owner'), 'users/mem')));
    await assertFails(getDoc(doc(db('owner'), 'users/mem/devices/d1')));
  });
  it('dispatch state is closed to every client', async () => {
    await assertFails(getDoc(doc(db('owner'), 'dispatch/k1')));
    await assertFails(setDoc(doc(db('owner'), 'dispatch/k2'), { status: 'sent' }));
  });
  it('members can list their own memberships across trips', async () => {
    await assertSucceeds(getDocs(query(collectionGroup(db('mem'), 'members'), where('uid', '==', 'mem'))));
    await assertFails(getDocs(collectionGroup(db('mem'), 'members')));
  });
});

describe('member contributions', () => {
  it('bookings are written by managers only, not by members or editors', async () => {
    const base = { type: 'flight', title: 'CGK-DMK', createdBy: 'mem' };
    await assertFails(setDoc(doc(db('mem'), 'trips/t1/bookings/b1'), { ...base, forUids: ['mem'] }));
    await assertFails(setDoc(doc(db('ed'), 'trips/t1/bookings/b2'), { ...base, createdBy: 'ed', forUids: ['ed'] }));
    await assertSucceeds(setDoc(doc(db('owner'), 'trips/t1/bookings/b3'), { ...base, createdBy: 'owner', forUids: ['mem'] }));
  });
  it('expense edits must bump the version by one', async () => {
    const e = { title: 'Makan', amountMinor: 90000, currency: 'IDR', payerUid: 'mem', participants: ['mem', 'ed'], shares: { mem: 45000, ed: 45000 }, createdBy: 'mem', version: 1 };
    await assertSucceeds(setDoc(doc(db('mem'), 'trips/t1/expenses/e1'), e));
    await assertFails(updateDoc(doc(db('mem'), 'trips/t1/expenses/e1'), { title: 'Makan siang' }));
    await assertSucceeds(updateDoc(doc(db('mem'), 'trips/t1/expenses/e1'), { title: 'Makan siang', version: 2 }));
    await assertFails(updateDoc(doc(db('outsider'), 'trips/t1/expenses/e1'), { title: 'x', version: 3 }));
  });
  it('a member votes only as themselves', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore() as unknown as Firestore, 'trips/t1/polls/p1'), { question: 'Ke mana?', status: 'open', options: [] });
    });
    await assertSucceeds(setDoc(doc(db('mem'), 'trips/t1/polls/p1/votes/mem'), { uid: 'mem', optionIds: ['a'] }));
    await assertFails(setDoc(doc(db('mem'), 'trips/t1/polls/p1/votes/ed'), { uid: 'ed', optionIds: ['a'] }));
  });
});

describe('notices', () => {
  const n = (createdBy: string) => ({ kind: 'schedule_change', itemId: 'i1', version: 2, summary: 'x', createdBy, createdAt: serverTimestamp() });
  it('an editor leaves a notice only in their own name', async () => {
    await assertSucceeds(setDoc(doc(db('ed'), 'trips/t1/notices/n1'), n('ed')));
    await assertFails(setDoc(doc(db('ed'), 'trips/t1/notices/n2'), n('owner')));
  });
  it('a member cannot leave one', async () => {
    await assertFails(setDoc(doc(db('mem'), 'trips/t1/notices/n3'), n('mem')));
  });
});

describe('test sends', () => {
  const req = (targetUid: string, channel = 'push', requestedBy = 'owner') => ({ targetUid, channel, requestedBy, createdAt: serverTimestamp() });
  it('the owner can request a test for a member of the trip', async () => {
    await assertSucceeds(setDoc(doc(db('owner'), 'trips/t1/testSends/s1'), req('mem', 'both')));
  });
  it('a non-owner cannot request one', async () => {
    await assertFails(setDoc(doc(db('ed'), 'trips/t1/testSends/s2'), req('mem', 'push', 'ed')));
  });
  it('the target must be a member of this trip', async () => {
    await assertFails(setDoc(doc(db('owner'), 'trips/t1/testSends/s3'), req('outsider')));
  });
  it('only known channels and fields are accepted', async () => {
    await assertFails(setDoc(doc(db('owner'), 'trips/t1/testSends/s4'), req('mem', 'sms')));
    await assertFails(setDoc(doc(db('owner'), 'trips/t1/testSends/s5'), { ...req('mem'), email: 'someone@else.test' }));
  });
});
