import { readFileSync } from 'node:fs';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  Bytes,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { MAX_GUESTS } from '../../src/lib/receiptPeople';

let env: RulesTestEnvironment;

// o owner, a admin, e editor, m and n members, x outsider; all verified. o is also an organizer.
type Who = 'o' | 'a' | 'e' | 'm' | 'n' | 'x';
const roles: Record<Exclude<Who, 'x'>, string> = { o: 'owner', a: 'admin', e: 'editor', m: 'member', n: 'member' };

function email(who: Who) {
  return `${who}@contoh.test`;
}

function db(who: Who): Firestore {
  return env.authenticatedContext(who, { email: email(who), email_verified: true }).firestore() as unknown as Firestore;
}

function member(uid: string, role: string) {
  return { uid, email: email(uid as Who), displayName: uid, role, rsvp: 'ikut', checkin: null, checkinAt: null, joinedAt: Timestamp.now(), inviteId: null };
}

function media(by: string, bytes = 1000, extra: Record<string, unknown> = {}) {
  return {
    data: Bytes.fromUint8Array(new Uint8Array(bytes)),
    mime: 'image/jpeg',
    width: 1200,
    height: 800,
    size: bytes,
    updatedBy: by,
    updatedAt: serverTimestamp(),
    ...extra,
  };
}

function booking(extra: Record<string, unknown> = {}) {
  return {
    type: 'hotel',
    title: 'Villa Senggigi',
    ref: '',
    startAt: null,
    endAt: null,
    checkInAt: null,
    tz: 'Asia/Makassar',
    address: '',
    mapsUrl: '',
    driveUrl: '',
    notes: '',
    forUids: [],
    createdBy: 'a',
    required: true,
    payerUid: 'e',
    currency: 'IDR',
    shares: { m: 500000 },
    paid: {},
    updatedAt: serverTimestamp(),
    ...extra,
  };
}

function expense(extra: Record<string, unknown> = {}) {
  return {
    title: 'Makan malam',
    category: 'Makan',
    amountMinor: 300000,
    currency: 'IDR',
    payerUid: 'e',
    participants: ['m', 'e'],
    splitMode: 'equal',
    shares: { m: 150000, e: 150000 },
    receiptUrl: '',
    date: '2027-03-02',
    createdBy: 'a',
    version: 1,
    updatedAt: serverTimestamp(),
    hasReceipt: true,
    receiptVersion: 1,
    hasAccount: true,
    ...extra,
  };
}

async function seed(fn: (d: Firestore) => Promise<void>) {
  await env.withSecurityRulesDisabled(async (ctx) => fn(ctx.firestore() as unknown as Firestore));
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
    await setDoc(doc(d, 'trips/t1'), { name: 'Lombok', ownerUid: 'o', archived: false, tz: 'Asia/Makassar', prepRequired: true });
    for (const [uid, role] of Object.entries(roles)) {
      await setDoc(doc(d, `trips/t1/members/${uid}`), member(uid, role));
    }
    await setDoc(doc(d, 'organizers/o'), { note: 'pemilik' });
  });
});

describe('trip admins', () => {
  it('owner grants and revokes admin; admin cannot grant admin; member cannot change roles', async () => {
    await assertSucceeds(updateDoc(doc(db('o'), 'trips/t1/members/m'), { role: 'admin' }));
    await assertSucceeds(updateDoc(doc(db('o'), 'trips/t1/members/m'), { role: 'member' }));
    await assertFails(updateDoc(doc(db('o'), 'trips/t1/members/m'), { role: 'owner' }));
    await assertFails(updateDoc(doc(db('a'), 'trips/t1/members/m'), { role: 'admin' }));
    await assertFails(updateDoc(doc(db('a'), 'trips/t1/members/e'), { role: 'member' }));
    await assertFails(updateDoc(doc(db('a'), 'trips/t1/members/a'), { role: 'owner' }));
    await assertFails(updateDoc(doc(db('m'), 'trips/t1/members/m'), { role: 'admin' }));
    await assertFails(updateDoc(doc(db('m'), 'trips/t1/members/n'), { role: 'editor' }));
  });

  it('an admin cannot demote the owner or remove anyone; the owner removes others', async () => {
    await assertFails(updateDoc(doc(db('a'), 'trips/t1/members/o'), { role: 'member' }));
    await assertFails(updateDoc(doc(db('a'), 'trips/t1/members/o'), { role: 'admin' }));
    await assertFails(deleteDoc(doc(db('a'), 'trips/t1/members/m')));
    await assertFails(deleteDoc(doc(db('a'), 'trips/t1/members/o')));
    await assertFails(deleteDoc(doc(db('a'), 'trips/t1/members/e')));
    await assertSucceeds(deleteDoc(doc(db('o'), 'trips/t1/members/m')));
    await assertSucceeds(deleteDoc(doc(db('o'), 'trips/t1/members/a')));
  });
});

describe('bookings and payments', () => {
  beforeEach(async () => {
    await seed(async (d) => {
      await setDoc(doc(d, 'trips/t1/bookings/b1'), booking());
      await setDoc(doc(d, 'trips/t1/bookings/b1/private/pay'), { account: '0081234567', note: 'BCA a.n. Editor' });
    });
  });

  it('only managers create, edit, delete bookings and mark paid', async () => {
    await assertFails(setDoc(doc(db('m'), 'trips/t1/bookings/b2'), booking({ createdBy: 'm', forUids: ['m'] })));
    await assertFails(setDoc(doc(db('e'), 'trips/t1/bookings/b2'), booking({ createdBy: 'e' })));
    await assertSucceeds(setDoc(doc(db('a'), 'trips/t1/bookings/b2'), booking()));
    await assertSucceeds(setDoc(doc(db('o'), 'trips/t1/bookings/b3'), booking({ createdBy: 'o' })));

    await assertFails(updateDoc(doc(db('e'), 'trips/t1/bookings/b1'), { title: 'Villa lain' }));
    await assertSucceeds(updateDoc(doc(db('a'), 'trips/t1/bookings/b1'), { title: 'Villa Senggigi Indah' }));

    await assertFails(updateDoc(doc(db('e'), 'trips/t1/bookings/b1'), { 'paid.m': { at: serverTimestamp(), by: 'e' } }));
    await assertSucceeds(updateDoc(doc(db('a'), 'trips/t1/bookings/b1'), { 'paid.m': { at: serverTimestamp(), by: 'a' } }));
    await assertSucceeds(updateDoc(doc(db('o'), 'trips/t1/bookings/b1'), { 'paid.m': deleteField() }));

    await assertFails(deleteDoc(doc(db('e'), 'trips/t1/bookings/b1')));
    await assertFails(deleteDoc(doc(db('m'), 'trips/t1/bookings/b1')));
    await assertSucceeds(deleteDoc(doc(db('a'), 'trips/t1/bookings/b1')));
  });

  it('a member cannot mark their own payment as paid', async () => {
    // Even on a booking the member once created for themself (allowed before trip admins existed).
    await seed(async (d) => {
      await setDoc(doc(d, 'trips/t1/bookings/mine'), booking({ createdBy: 'm', forUids: ['m'] }));
    });
    await assertFails(updateDoc(doc(db('m'), 'trips/t1/bookings/b1'), { 'paid.m': { at: serverTimestamp(), by: 'm' } }));
    await assertFails(updateDoc(doc(db('m'), 'trips/t1/bookings/mine'), { 'paid.m': { at: serverTimestamp(), by: 'm' } }));
  });

  it('booking pay detail is readable by payer and members in shares and managers, not by other members or outsiders', async () => {
    const path = 'trips/t1/bookings/b1/private/pay';
    await assertSucceeds(getDoc(doc(db('e'), path)));
    await assertSucceeds(getDoc(doc(db('m'), path)));
    await assertSucceeds(getDoc(doc(db('o'), path)));
    await assertSucceeds(getDoc(doc(db('a'), path)));
    await assertFails(getDoc(doc(db('n'), path)));
    await assertFails(getDoc(doc(db('x'), path)));

    await assertFails(setDoc(doc(db('e'), path), { account: '1', note: '' }));
    await assertFails(setDoc(doc(db('m'), path), { account: '1', note: '' }));
    await assertSucceeds(setDoc(doc(db('a'), path), { account: '0081234567', note: 'Mandiri' }));

    const d = db('a');
    const b = writeBatch(d);
    b.set(doc(d, 'trips/t1/bookings/b4'), booking());
    b.set(doc(d, 'trips/t1/bookings/b4/private/pay'), { account: '0099', note: '' });
    await assertSucceeds(b.commit());
  });

  it('Persiapan edit batch: admin drops a deselected paid entry and clears pay with empty strings; delete removes both', async () => {
    await seed(async (d) => {
      await updateDoc(doc(d, 'trips/t1/bookings/b1'), { shares: { m: 500000, n: 500000 }, forUids: ['m', 'n'], 'paid.n': { at: Timestamp.now(), by: 'o' } });
    });
    const d = db('a');
    const edit = writeBatch(d);
    edit.update(doc(d, 'trips/t1/bookings/b1'), { shares: { m: 600000 }, forUids: ['m'], updatedAt: serverTimestamp(), 'paid.n': deleteField() });
    edit.set(doc(d, 'trips/t1/bookings/b1/private/pay'), { account: '', note: '' });
    await assertSucceeds(edit.commit());
    await assertFails(getDoc(doc(db('n'), 'trips/t1/bookings/b1/private/pay')));

    // The same batch from an editor or a member is refused as a whole.
    const e = db('e');
    const denied = writeBatch(e);
    denied.update(doc(e, 'trips/t1/bookings/b1'), { 'paid.m': deleteField() });
    denied.set(doc(e, 'trips/t1/bookings/b1/private/pay'), { account: '1', note: '' });
    await assertFails(denied.commit());

    const del = writeBatch(d);
    del.delete(doc(d, 'trips/t1/bookings/b1/private/pay'));
    del.delete(doc(d, 'trips/t1/bookings/b1'));
    await assertSucceeds(del.commit());
  });

  it('booking pay strings are capped: account 64, note 500', async () => {
    const path = 'trips/t1/bookings/b1/private/pay';
    await assertSucceeds(setDoc(doc(db('a'), path), { account: '1'.repeat(64), note: 'n'.repeat(500) }));
    await assertFails(setDoc(doc(db('a'), path), { account: '1'.repeat(65), note: '' }));
    await assertFails(setDoc(doc(db('a'), path), { account: '1', note: 'n'.repeat(501) }));
  });

  it('a non-required booking without payer or shares saves; members still cannot write it', async () => {
    const plain = booking({ required: false, payerUid: null, shares: {}, paid: {}, forUids: ['m'], driveUrl: 'https://drive.google.com/x' });
    await assertSucceeds(setDoc(doc(db('a'), 'trips/t1/bookings/lain'), plain));
    await assertSucceeds(updateDoc(doc(db('o'), 'trips/t1/bookings/lain'), { title: 'Sewa motor', updatedAt: serverTimestamp() }));
    await assertFails(setDoc(doc(db('m'), 'trips/t1/bookings/lain2'), plain));
    // A required booking switched to non-required in one batch, its pay detail removed.
    const d = db('a');
    const b = writeBatch(d);
    b.update(doc(d, 'trips/t1/bookings/b1'), { required: false, payerUid: null, shares: {}, paid: {}, updatedAt: serverTimestamp() });
    b.delete(doc(d, 'trips/t1/bookings/b1/private/pay'));
    await assertSucceeds(b.commit());
  });

  it('legacy booking without required/shares stays readable by members', async () => {
    await seed(async (d) => {
      await setDoc(doc(d, 'trips/t1/bookings/old'), { type: 'flight', title: 'LOP-CGK', forUids: ['m'], createdBy: 'm' });
    });
    await assertSucceeds(getDoc(doc(db('m'), 'trips/t1/bookings/old')));
    await assertSucceeds(getDoc(doc(db('n'), 'trips/t1/bookings/old')));
    await assertFails(getDoc(doc(db('m'), 'trips/t1/bookings/old/private/pay')));
    await assertSucceeds(getDoc(doc(db('a'), 'trips/t1/bookings/old/private/pay')));
  });
});

describe('expense private docs', () => {
  beforeEach(async () => {
    // Created by the admin, paid by the editor, shared by m and e; n is a member outside it.
    await seed(async (d) => {
      await setDoc(doc(d, 'trips/t1/expenses/e1'), expense());
      await setDoc(doc(d, 'trips/t1/expenses/e1/private/pay'), { account: '0081234' });
      await setDoc(doc(d, 'trips/t1/expenses/e1/private/receipt'), media('a'));
      await setDoc(doc(d, 'trips/t1/expenses/e2'), expense({ createdBy: 'n', payerUid: 'n', participants: ['n'], shares: { n: 300000 } }));
    });
  });

  it('expense receipt and account readable by payer, creator, participants, managers; denied to a non-participant member and to outsiders', async () => {
    for (const docName of ['pay', 'receipt']) {
      const path = `trips/t1/expenses/e1/private/${docName}`;
      await assertSucceeds(getDoc(doc(db('e'), path)));
      await assertSucceeds(getDoc(doc(db('m'), path)));
      await assertSucceeds(getDoc(doc(db('a'), path)));
      await assertSucceeds(getDoc(doc(db('o'), path)));
      await assertFails(getDoc(doc(db('n'), path)));
      await assertFails(getDoc(doc(db('x'), path)));
    }
    // The creator reads even when not payer or participant: n created e2 alone, m is outside it.
    await seed(async (d) => {
      await setDoc(doc(d, 'trips/t1/expenses/e2/private/pay'), { account: '123' });
    });
    await assertSucceeds(getDoc(doc(db('n'), 'trips/t1/expenses/e2/private/pay')));
    await assertFails(getDoc(doc(db('m'), 'trips/t1/expenses/e2/private/pay')));

    // A member creates an expense with its receipt and account in one batch.
    const d = db('m');
    const b = writeBatch(d);
    b.set(doc(d, 'trips/t1/expenses/e3'), expense({ createdBy: 'm', payerUid: 'm' }));
    b.set(doc(d, 'trips/t1/expenses/e3/private/pay'), { account: '0011' });
    b.set(doc(d, 'trips/t1/expenses/e3/private/receipt'), media('m'));
    await assertSucceeds(b.commit());

    // Someone who may not update the expense may not write its private docs.
    await assertFails(setDoc(doc(db('m'), 'trips/t1/expenses/e2/private/pay'), { account: '999' }));
    await assertFails(setDoc(doc(db('x'), 'trips/t1/expenses/e1/private/pay'), { account: '999' }));
  });

  it('only the payer writes the account; a creator who is not the payer cannot; a payer change may delete it', async () => {
    const pay = 'trips/t1/expenses/e1/private/pay';
    // a created e1 and is an admin, but e paid: a may not put a number under e's name.
    await assertFails(setDoc(doc(db('a'), pay), { account: '111' }));
    await assertSucceeds(setDoc(doc(db('e'), pay), { account: '0081234' }));

    // A plain member creates an expense paid by someone else: allowed without an account, denied with one.
    const d = db('n');
    const withPay = writeBatch(d);
    withPay.set(doc(d, 'trips/t1/expenses/e5'), expense({ createdBy: 'n', payerUid: 'm', participants: ['n', 'm'] }));
    withPay.set(doc(d, 'trips/t1/expenses/e5/private/pay'), { account: '222' });
    await assertFails(withPay.commit());
    await assertSucceeds(setDoc(doc(d, 'trips/t1/expenses/e5'), expense({ createdBy: 'n', payerUid: 'm', participants: ['n', 'm'], hasAccount: false })));

    // The editor hands e1 to m: deleting the old number goes with the change, writing one for m does not.
    const de = db('e');
    const handOver = writeBatch(de);
    handOver.update(doc(de, 'trips/t1/expenses/e1'), { payerUid: 'm', version: 2, hasAccount: false });
    handOver.set(doc(de, pay), { account: '333' });
    await assertFails(handOver.commit());
    const clear = writeBatch(de);
    clear.update(doc(de, 'trips/t1/expenses/e1'), { payerUid: 'm', version: 2, hasAccount: false });
    clear.delete(doc(de, pay));
    await assertSucceeds(clear.commit());
    // Now m is the payer and sets their own number.
    await assertSucceeds(setDoc(doc(db('m'), pay), { account: '0099' }));
  });

  it('a payer change must take the old pay doc with it', async () => {
    const pay = 'trips/t1/expenses/e1/private/pay';
    // e paid e1 and wrote an account; handing e1 to someone else while the number stays is refused.
    await assertFails(updateDoc(doc(db('e'), 'trips/t1/expenses/e1'), { payerUid: 'm', version: 2, hasAccount: true }));
    await assertFails(updateDoc(doc(db('e'), 'trips/t1/expenses/e1'), { payerUid: 'm', version: 2, hasAccount: false }));
    await assertFails(updateDoc(doc(db('a'), 'trips/t1/expenses/e1'), { payerUid: 'n', version: 2 }));
    // Without a pay doc the payer changes freely.
    await assertSucceeds(updateDoc(doc(db('n'), 'trips/t1/expenses/e2'), { payerUid: 'm', version: 2 }));

    // n pays e1 now and has a number on it. The editor takes over as payer: keeping n's number is
    // refused, replacing it with their own in the same batch is allowed.
    await seed(async (d) => {
      await updateDoc(doc(d, 'trips/t1/expenses/e1'), { payerUid: 'n', participants: ['m', 'e', 'n'] });
      await setDoc(doc(d, pay), { account: '5555' });
    });
    const de = db('e');
    await assertFails(updateDoc(doc(de, 'trips/t1/expenses/e1'), { payerUid: 'e', version: 2 }));
    const toSelf = writeBatch(de);
    toSelf.update(doc(de, 'trips/t1/expenses/e1'), { payerUid: 'e', version: 2, hasAccount: true });
    toSelf.set(doc(de, pay), { account: '0081' });
    await assertSucceeds(toSelf.commit());
  });

  it('expense account is capped at 64 characters', async () => {
    const pay = 'trips/t1/expenses/e1/private/pay';
    await assertSucceeds(setDoc(doc(db('e'), pay), { account: '1'.repeat(64) }));
    await assertFails(setDoc(doc(db('e'), pay), { account: '1'.repeat(65) }));
  });

  it('the payer saves a bank name with the account; nobody else may, and a long bank name is refused', async () => {
    const pay = 'trips/t1/expenses/e1/private/pay';
    // e paid e1: the payer writes both fields, leading zeros kept.
    await assertSucceeds(setDoc(doc(db('e'), pay), { account: '0012345678', bank: 'BCA' }));
    const saved = await getDoc(doc(db('m'), pay));
    if (saved.data()?.account !== '0012345678' || saved.data()?.bank !== 'BCA') throw new Error('pay doc not saved as typed');
    // The admin who created e1 and a participant are not the payer.
    await assertFails(setDoc(doc(db('a'), pay), { account: '0012345678', bank: 'BCA' }));
    await assertFails(setDoc(doc(db('m'), pay), { account: '0012345678', bank: 'BCA' }));
    // Bank up to 40 characters, a string, and nothing else in the doc.
    await assertSucceeds(setDoc(doc(db('e'), pay), { account: '0012345678', bank: 'B'.repeat(40) }));
    await assertFails(setDoc(doc(db('e'), pay), { account: '0012345678', bank: 'B'.repeat(41) }));
    await assertFails(setDoc(doc(db('e'), pay), { account: '0012345678', bank: 123 }));
    await assertFails(setDoc(doc(db('e'), pay), { account: '0012345678', bank: 'BCA', name: 'Editor' }));
    await assertFails(setDoc(doc(db('e'), pay), { bank: 'BCA' }));
  });

  it('a pay doc saved before the bank field stays readable and editable', async () => {
    const pay = 'trips/t1/expenses/e1/private/pay';
    // Seeded as { account: '0081234' } with no bank.
    const old = await getDoc(doc(db('m'), pay));
    if (old.data()?.account !== '0081234' || 'bank' in (old.data() ?? {})) throw new Error('legacy pay doc changed');
    await assertSucceeds(getDoc(doc(db('a'), pay)));
    await assertSucceeds(setDoc(doc(db('e'), pay), { account: '0081234' }));
  });

  it('private docs go with the expense for its creator or an editor; a stranger cannot delete them', async () => {
    await seed(async (d) => {
      // Created by m, paid by n: m is the creator only, e an editor outside it.
      await setDoc(doc(d, 'trips/t1/expenses/e6'), expense({ createdBy: 'm', payerUid: 'n', participants: ['n', 'm'], shares: { n: 150000, m: 150000 } }));
      await setDoc(doc(d, 'trips/t1/expenses/e6/private/pay'), { account: '0011' });
      await setDoc(doc(d, 'trips/t1/expenses/e6/private/receipt'), media('m'));
      await setDoc(doc(d, 'trips/t1/expenses/e7'), expense({ createdBy: 'n', payerUid: 'n', participants: ['n'], shares: { n: 300000 } }));
      await setDoc(doc(d, 'trips/t1/expenses/e7/private/pay'), { account: '0022' });
      await setDoc(doc(d, 'trips/t1/expenses/e7/private/receipt'), media('n'));
    });
    const remove = (who: Who, id: string) => {
      const d = db(who);
      const b = writeBatch(d);
      b.delete(doc(d, `trips/t1/expenses/${id}/private/pay`));
      b.delete(doc(d, `trips/t1/expenses/${id}/private/receipt`));
      b.delete(doc(d, `trips/t1/expenses/${id}`));
      return b.commit();
    };
    await assertFails(deleteDoc(doc(db('x'), 'trips/t1/expenses/e6/private/pay')));
    await assertFails(deleteDoc(doc(db('x'), 'trips/t1/expenses/e6/private/receipt')));
    await assertFails(remove('x', 'e6'));
    await assertFails(deleteDoc(doc(db('m'), 'trips/t1/expenses/e7/private/receipt')));
    await assertSucceeds(remove('m', 'e6'));
    await assertSucceeds(remove('e', 'e7'));
  });

  it('an edit replaces the account and removes the receipt together with the expense update', async () => {
    const edit = (who: Who) => {
      const d = db(who);
      const b = writeBatch(d);
      b.update(doc(d, 'trips/t1/expenses/e1'), { version: 2, hasAccount: true, hasReceipt: false });
      b.set(doc(d, 'trips/t1/expenses/e1/private/pay'), { account: '0099' });
      b.delete(doc(d, 'trips/t1/expenses/e1/private/receipt'));
      return b.commit();
    };
    await assertFails(edit('m'));
    await assertSucceeds(edit('e'));
  });

  it('deleting an expense removes its pay and receipt docs in the same batch; a non-participant member may not', async () => {
    const remove = (who: Who, id: string) => {
      const d = db(who);
      const b = writeBatch(d);
      b.delete(doc(d, `trips/t1/expenses/${id}/private/pay`));
      b.delete(doc(d, `trips/t1/expenses/${id}/private/receipt`));
      b.delete(doc(d, `trips/t1/expenses/${id}`));
      return b.commit();
    };
    // n is a member outside e1: neither the expense nor its private docs go.
    await assertFails(remove('n', 'e1'));
    // The payer of e1 (the editor) deletes it with its private docs.
    await assertSucceeds(remove('e', 'e1'));
    let gone = false;
    await seed(async (d) => {
      const left = await Promise.all(['', '/private/pay', '/private/receipt'].map((p) => getDoc(doc(d, `trips/t1/expenses/e1${p}`))));
      gone = left.every((s) => !s.exists());
    });
    if (!gone) throw new Error('e1 or a private doc survived the batch');

    // A plain member deletes the expense they created, with both private docs.
    await seed(async (d) => {
      await setDoc(doc(d, 'trips/t1/expenses/e4'), expense({ createdBy: 'm', payerUid: 'm' }));
      await setDoc(doc(d, 'trips/t1/expenses/e4/private/pay'), { account: '0011' });
      await setDoc(doc(d, 'trips/t1/expenses/e4/private/receipt'), media('m'));
    });
    await assertSucceeds(remove('m', 'e4'));
    // n created e2 alone and deletes it although it never had private docs.
    await assertSucceeds(remove('n', 'e2'));
  });

  it('receipt over 358400 bytes, wrong mime, or size field mismatch is denied', async () => {
    const path = 'trips/t1/expenses/e1/private/receipt';
    await assertSucceeds(setDoc(doc(db('e'), path), media('e', 358400)));
    await assertFails(setDoc(doc(db('e'), path), media('e', 358401)));
    await assertFails(setDoc(doc(db('e'), path), media('e', 1000, { mime: 'image/png' })));
    await assertFails(setDoc(doc(db('e'), path), media('e', 1000, { size: 999 })));
    await assertFails(setDoc(doc(db('e'), path), media('a')));
  });

  it('media docs with an extra field are denied (cover and receipt)', async () => {
    const extra = { more: Bytes.fromUint8Array(new Uint8Array(1000)) };
    await assertFails(setDoc(doc(db('e'), 'trips/t1/expenses/e1/private/receipt'), media('e', 1000, extra)));
    await assertFails(setDoc(doc(db('e'), 'trips/t1/media/cover'), media('e', 1000, extra)));
    await assertSucceeds(setDoc(doc(db('e'), 'trips/t1/media/cover'), media('e')));
  });
});

describe('trip cover and prep', () => {
  it('cover media: members read, canEdit writes, outsiders denied; created in the same batch as a new trip by an organizer', async () => {
    await seed(async (d) => {
      await setDoc(doc(d, 'trips/t1/media/cover'), media('o'));
    });
    const path = 'trips/t1/media/cover';
    await assertSucceeds(getDoc(doc(db('m'), path)));
    await assertFails(getDoc(doc(db('x'), path)));
    await assertFails(setDoc(doc(db('m'), path), media('m')));
    await assertFails(setDoc(doc(db('x'), path), media('x')));
    await assertSucceeds(setDoc(doc(db('e'), path), media('e')));
    await assertSucceeds(setDoc(doc(db('a'), path), media('a')));
    await assertFails(setDoc(doc(db('e'), path), media('e', 1000, { width: 5000 })));
    await assertFails(setDoc(doc(db('e'), 'trips/t1/media/other'), media('e')));
    await assertSucceeds(updateDoc(doc(db('e'), 'trips/t1'), { coverPhoto: { version: 2, width: 1200, height: 800 } }));

    const d = db('o');
    const b = writeBatch(d);
    b.set(doc(d, 'trips/t2'), { name: 'Baru', ownerUid: 'o', archived: false, prepRequired: true, coverPhoto: { version: 1, width: 1200, height: 800 } });
    b.set(doc(d, 'trips/t2/members/o'), member('o', 'owner'));
    b.set(doc(d, 'trips/t2/media/cover'), media('o'));
    await assertSucceeds(b.commit());
  });

  it('rsvp tidak with a checkin is denied; rsvp tidak with checkin null allowed', async () => {
    await assertFails(updateDoc(doc(db('m'), 'trips/t1/members/m'), { rsvp: 'tidak', checkin: 'siap', checkinAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(db('m'), 'trips/t1/members/m'), { rsvp: 'tidak', checkin: null, checkinAt: null }));
  });

  it('prepRequired can be changed by managers only, editors cannot', async () => {
    await assertFails(updateDoc(doc(db('e'), 'trips/t1'), { prepRequired: false }));
    await assertFails(updateDoc(doc(db('m'), 'trips/t1'), { prepRequired: false }));
    await assertSucceeds(updateDoc(doc(db('o'), 'trips/t1'), { prepRequired: false }));
    await assertFails(updateDoc(doc(db('e'), 'trips/t1'), { prepRequired: true }));
    await assertSucceeds(updateDoc(doc(db('o'), 'trips/t1'), { prepRequired: true }));
    await assertSucceeds(updateDoc(doc(db('e'), 'trips/t1'), { name: 'Lombok Maret' }));
  });

  it('only the owner turns prepRequired on or off; an admin cannot opt a legacy trip in', async () => {
    await assertFails(updateDoc(doc(db('a'), 'trips/t1'), { prepRequired: false }));
    await assertFails(updateDoc(doc(db('o'), 'trips/t1'), { prepRequired: 'off' }));
    await assertSucceeds(updateDoc(doc(db('o'), 'trips/t1'), { prepRequired: false }));
    // A legacy trip has no prepRequired at all.
    await seed(async (d) => {
      await setDoc(doc(d, 'trips/legacy'), { name: 'Lama', ownerUid: 'o', archived: false, tz: 'Asia/Makassar' });
      for (const [uid, role] of Object.entries(roles)) await setDoc(doc(d, `trips/legacy/members/${uid}`), member(uid, role));
    });
    await assertFails(updateDoc(doc(db('a'), 'trips/legacy'), { prepRequired: true }));
    await assertFails(updateDoc(doc(db('a'), 'trips/t1'), { prepRequired: true }));
    await assertSucceeds(updateDoc(doc(db('o'), 'trips/legacy'), { prepRequired: true }));
    await assertSucceeds(updateDoc(doc(db('a'), 'trips/legacy'), { name: 'Lama sekali' }));
  });

  it('the owner still creates a new trip with prepRequired true', async () => {
    const d = db('o');
    const b = writeBatch(d);
    b.set(doc(d, 'trips/t3'), { name: 'Baru', ownerUid: 'o', archived: false, prepRequired: true });
    b.set(doc(d, 'trips/t3/members/o'), member('o', 'owner'));
    await assertSucceeds(b.commit());
  });
});

describe('whatsapp group link', () => {
  const url = 'https://chat.whatsapp.com/AbCdEf123456';

  it('owner and admin set and remove it; editors, members and outsiders cannot', async () => {
    await assertSucceeds(updateDoc(doc(db('o'), 'trips/t1'), { whatsappUrl: url }));
    await assertSucceeds(updateDoc(doc(db('a'), 'trips/t1'), { whatsappUrl: 'https://chat.whatsapp.com/ZyXwVu987654' }));
    await assertFails(updateDoc(doc(db('e'), 'trips/t1'), { whatsappUrl: url }));
    await assertFails(updateDoc(doc(db('m'), 'trips/t1'), { whatsappUrl: url }));
    await assertFails(updateDoc(doc(db('x'), 'trips/t1'), { whatsappUrl: url }));
    await assertFails(updateDoc(doc(db('m'), 'trips/t1'), { whatsappUrl: deleteField() }));
    await assertFails(updateDoc(doc(db('e'), 'trips/t1'), { whatsappUrl: deleteField() }));
    await assertSucceeds(updateDoc(doc(db('a'), 'trips/t1'), { whatsappUrl: deleteField() }));
    await assertSucceeds(updateDoc(doc(db('o'), 'trips/t1'), { whatsappUrl: url }));
    await assertSucceeds(updateDoc(doc(db('o'), 'trips/t1'), { whatsappUrl: deleteField() }));
    // Other trip edits by an editor still go through while a link is set.
    await assertSucceeds(updateDoc(doc(db('o'), 'trips/t1'), { whatsappUrl: url }));
    await assertSucceeds(updateDoc(doc(db('e'), 'trips/t1'), { name: 'Lombok Maret' }));
  });

  it('only a group invite link is accepted', async () => {
    for (const bad of [
      'http://chat.whatsapp.com/AbCdEf123456',
      'https://wa.me/AbCdEf123456',
      'https://chat.whatsapp.com/Abc123',
      'https://chat.whatsapp.com/AbCdEf123456?mode=x',
      '',
      null,
      42,
    ]) {
      await assertFails(updateDoc(doc(db('o'), 'trips/t1'), { whatsappUrl: bad }));
    }
  });

  it('a new trip may carry a valid link, never a bad one', async () => {
    const create = (id: string, whatsappUrl: unknown) => {
      const d = db('o');
      const b = writeBatch(d);
      b.set(doc(d, `trips/${id}`), { name: 'Baru', ownerUid: 'o', archived: false, prepRequired: true, whatsappUrl });
      b.set(doc(d, `trips/${id}/members/o`), member('o', 'owner'));
      return b.commit();
    };
    await assertSucceeds(create('t4', url));
    await assertFails(create('t5', 'https://example.test/grup'));
  });
});

describe('expense guests and item breakdown', () => {
  const guest = (name: string, share: number) => ({ name, share });
  // e paid 300.000: m 100.000, e 100.000, the guest Budi 100.000. Created by the admin.
  const withGuests = (extra: Record<string, unknown> = {}) =>
    expense({ splitMode: 'items', shares: { m: 100000, e: 100000 }, guests: { g_budi01: guest('Budi', 100000) }, ...extra });
  const itemsDoc = (extra: Record<string, unknown> = {}) => ({
    lines: [{ id: 'l1', name: 'Nasi goreng', qty: 3, amountMinor: 300000, flagged: false }],
    adjustments: [],
    assignments: [{ lineId: 'l1', portions: { m: 1, e: 1, g_budi01: 1 }, mode: 'units' }],
    guests: { g_budi01: 'Budi' },
    ...extra,
  });

  beforeEach(async () => {
    await seed(async (d) => {
      await setDoc(doc(d, 'trips/t1/expenses/g1'), withGuests());
      await setDoc(doc(d, 'trips/t1/expenses/g1/private/items'), itemsDoc());
      // x is an app admin who is not in the trip.
      await setDoc(doc(d, 'admins/x'), {});
    });
  });

  it('a member saves an expense with guests of the right shape', async () => {
    await assertSucceeds(setDoc(doc(db('m'), 'trips/t1/expenses/g2'), withGuests({ createdBy: 'm' })));
    const many = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`g_tamu${String(i).padStart(2, '0')}`, guest(`Tamu ${i}`, 0)]));
    await assertSucceeds(setDoc(doc(db('m'), 'trips/t1/expenses/g3'), withGuests({ createdBy: 'm', guests: many })));
    // Twenty guests stay within the Rules' expression budget on an update too (payer change included).
    await assertSucceeds(updateDoc(doc(db('m'), 'trips/t1/expenses/g3'), { version: 2, title: 'Makan siang', payerUid: 'm' }));
    // Guests are fixed once the split is saved: an edit keeps them exactly, never swaps or drops them.
    await assertFails(updateDoc(doc(db('m'), 'trips/t1/expenses/g3'), { version: 3, 'guests.g_tamu00.share': 5 }));
    await assertFails(updateDoc(doc(db('m'), 'trips/t1/expenses/g3'), { version: 3, 'guests.g_lain001': guest('Lain', 0) }));
    await assertFails(updateDoc(doc(db('m'), 'trips/t1/expenses/g3'), { version: 3, guests: deleteField() }));
    // An expense without guests cannot gain them in an edit either.
    await assertSucceeds(setDoc(doc(db('m'), 'trips/t1/expenses/plain'), expense({ createdBy: 'm' })));
    await assertFails(updateDoc(doc(db('m'), 'trips/t1/expenses/plain'), { version: 2, guests: { g_budi01: guest('Budi', 0) } }));
    await assertSucceeds(setDoc(doc(db('m'), 'trips/t1/expenses/g8'), withGuests({ createdBy: 'm', guests: {} })));
    await assertSucceeds(setDoc(doc(db('m'), 'trips/t1/expenses/g4'), withGuests({ createdBy: 'm', guests: { g_budi01: guest('B'.repeat(40), 0) } })));
  });

  it('a receipt save with the most guests commits as one batch, as createExpense writes it', async () => {
    // Bagi menu with MAX_GUESTS guests: the expense, its item breakdown, the receipt photo and the
    // payer's account in one batch. Each private doc reads the expense after the batch.
    const d = db('m');
    const people = ['o', 'a', 'e', 'm', 'n'];
    const guestIds = Array.from({ length: MAX_GUESTS }, (_, i) => `g_tamu${String(i).padStart(2, '0')}`);
    const lines = Array.from({ length: 100 }, (_, i) => ({ id: `l${i + 1}`, name: `Menu ${i + 1}`, qty: 1, amountMinor: 10000, flagged: false }));
    const everyone = [...people, ...guestIds];
    const assignments = lines.map((l, i) => ({ lineId: l.id, mode: 'units', portions: { [everyone[i % everyone.length]]: 1 } }));
    const total = lines.length * 10000;
    const shareOf = (id: string) => lines.filter((_, i) => everyone[i % everyone.length] === id).length * 10000;
    const b = writeBatch(d);
    const ref = doc(d, 'trips/t1/expenses/struk');
    b.set(ref, {
      title: 'Makan rombongan',
      category: 'Makan',
      amountMinor: total,
      currency: 'IDR',
      payerUid: 'm',
      participants: people,
      splitMode: 'items',
      shares: Object.fromEntries(people.map((u) => [u, shareOf(u)])),
      receiptUrl: '',
      date: '2027-03-02',
      guests: Object.fromEntries(guestIds.map((g, i) => [g, guest(`Tamu ${i + 1}`, shareOf(g))])),
      hasReceipt: true,
      receiptVersion: Date.now(),
      hasAccount: true,
      createdBy: 'm',
      version: 1,
      updatedAt: serverTimestamp(),
    });
    b.set(doc(d, 'trips/t1/expenses/struk/private/pay'), { account: '0012345678', bank: 'Bank Contoh' });
    b.set(doc(d, 'trips/t1/expenses/struk/private/receipt'), media('m', 350 * 1024));
    b.set(doc(d, 'trips/t1/expenses/struk/private/items'), {
      lines,
      adjustments: [
        { id: 'a1', kind: 'tax', amountMinor: 0, mode: 'included' },
        { id: 'a2', kind: 'discount', amountMinor: 0, mode: 'proportional' },
      ],
      assignments,
      guests: Object.fromEntries(guestIds.map((g, i) => [g, `Tamu ${i + 1}`])),
    });
    await assertSucceeds(b.commit());
  });

  it('refuses a badly shaped guests map', async () => {
    const bad: Record<string, unknown>[] = [
      { guests: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`g_tamu${String(i).padStart(2, '0')}`, guest('Tamu', 0)])) },
      { guests: { g_budi01: guest('', 0) } },
      { guests: { g_budi01: guest('B'.repeat(41), 0) } },
      { guests: { g_budi01: guest('Budi', -1) } },
      { guests: { g_budi01: guest('Budi', 1.5) } },
      { guests: { g_budi01: { name: 'Budi', share: '100' } } },
      { guests: { g_budi01: { name: 'Budi' } } },
      { guests: { g_budi01: { name: 'Budi', share: 1, uid: 'm' } } },
      { guests: { budi: guest('Budi', 1) } },
      { guests: { g_bud: guest('Budi', 1) } },
      { guests: { 'g_budi-01': guest('Budi', 1) } },
      // A comma inside one key would read as two valid ids once the keys are joined.
      { guests: { 'g_abcdef,g_ghijkl': guest('Budi', 1) } },
      { guests: { 'g_abcdef,': guest('Budi', 1) } },
      { guests: ['Budi'] },
      { guests: 'Budi' },
    ];
    for (const [i, extra] of bad.entries()) {
      await assertFails(setDoc(doc(db('m'), `trips/t1/expenses/bad${i}`), withGuests({ createdBy: 'm', ...extra })));
    }
  });

  it('a guest id never joins participants or member shares, on create or update', async () => {
    await assertFails(setDoc(doc(db('m'), 'trips/t1/expenses/g5'), withGuests({ createdBy: 'm', participants: ['m', 'e', 'g_budi01'] })));
    await assertFails(setDoc(doc(db('m'), 'trips/t1/expenses/g6'), withGuests({ createdBy: 'm', shares: { m: 100000, e: 100000, g_budi01: 0 } })));
    await assertFails(updateDoc(doc(db('e'), 'trips/t1/expenses/g1'), { version: 2, participants: ['m', 'e', 'g_budi01'] }));
    await assertFails(updateDoc(doc(db('e'), 'trips/t1/expenses/g1'), { version: 2, 'shares.g_budi01': 1 }));
    // The payer edits the title; the guests stay. Dropping them would raise the payer's credit: refused.
    await assertSucceeds(updateDoc(doc(db('e'), 'trips/t1/expenses/g1'), { version: 2, title: 'Makan siang' }));
    await assertFails(updateDoc(doc(db('e'), 'trips/t1/expenses/g1'), { version: 3, guests: deleteField() }));
    // No guest-like id anywhere in participants or shares, with or without a guests map.
    await assertFails(setDoc(doc(db('m'), 'trips/t1/expenses/g9'), expense({ createdBy: 'm', participants: ['m', 'g_fakeid01'], shares: { m: 1, g_fakeid01: 299999 } })));
    await assertFails(setDoc(doc(db('m'), 'trips/t1/expenses/g10'), expense({ createdBy: 'm', participants: ['m'], shares: { m: 1, g_fakeid01: 299999 } })));
    await assertFails(setDoc(doc(db('m'), 'trips/t1/expenses/g11'), expense({ createdBy: 'm', participants: ['g_fakeid01', 'm'], shares: { m: 300000 } })));
    await assertFails(setDoc(doc(db('m'), 'trips/t1/expenses/g12'), withGuests({ createdBy: 'm', participants: ['m', 'e', 'g_other01'] })));
    await assertFails(updateDoc(doc(db('e'), 'trips/t1/expenses/g1'), { version: 3, participants: ['m', 'e', 'g_other01'] }));
    await assertFails(updateDoc(doc(db('e'), 'trips/t1/expenses/g1'), { version: 3, 'shares.g_other01': 0 }));
  });

  it('an older expense without guests still saves and updates', async () => {
    await assertSucceeds(setDoc(doc(db('m'), 'trips/t1/expenses/old1'), expense({ createdBy: 'm' })));
    await assertSucceeds(updateDoc(doc(db('m'), 'trips/t1/expenses/old1'), { version: 2, title: 'Makan pagi' }));
  });

  it('a settlement never names a guest', async () => {
    const s = (fromUid: string, toUid: string) => ({
      fromUid, toUid, amountMinor: 100000, currency: 'IDR', status: 'dicatat', createdBy: 'e', createdAt: serverTimestamp(), confirmedAt: null,
    });
    await assertFails(setDoc(doc(db('e'), 'trips/t1/settlements/s1'), s('g_budi01', 'e')));
    await assertFails(setDoc(doc(db('e'), 'trips/t1/settlements/s2'), s('e', 'g_budi01')));
    await assertSucceeds(setDoc(doc(db('e'), 'trips/t1/settlements/s3'), s('e', 'm')));
  });

  it('the item breakdown is read like the receipt: participants, payer, creator, managers; not others or the app admin', async () => {
    const path = 'trips/t1/expenses/g1/private/items';
    for (const who of ['m', 'e', 'a', 'o'] as const) await assertSucceeds(getDoc(doc(db(who), path)));
    await assertFails(getDoc(doc(db('n'), path)));
    await assertFails(getDoc(doc(db('x'), path)));
    // The creator reads even outside the split.
    await seed(async (d) => {
      await setDoc(doc(d, 'trips/t1/expenses/g7'), withGuests({ createdBy: 'n', payerUid: 'e', participants: ['m', 'e'] }));
      await setDoc(doc(d, 'trips/t1/expenses/g7/private/items'), itemsDoc());
    });
    await assertSucceeds(getDoc(doc(db('n'), 'trips/t1/expenses/g7/private/items')));
  });

  it('the breakdown is written with its expense by whoever may update it, in the right shape', async () => {
    const create = (who: Who, id: string, items: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
      const d = db(who);
      const b = writeBatch(d);
      b.set(doc(d, `trips/t1/expenses/${id}`), withGuests({ createdBy: who, payerUid: who, ...extra }));
      b.set(doc(d, `trips/t1/expenses/${id}/private/items`), items);
      return b.commit();
    };
    await assertSucceeds(create('m', 'i1', itemsDoc()));
    // A participant who neither created nor paid it, and is no editor, may not.
    await assertFails(setDoc(doc(db('m'), 'trips/t1/expenses/g1/private/items'), itemsDoc()));
    await assertSucceeds(setDoc(doc(db('e'), 'trips/t1/expenses/g1/private/items'), itemsDoc()));
    await assertFails(setDoc(doc(db('x'), 'trips/t1/expenses/g1/private/items'), itemsDoc()));
    // Shape: only the four keys, at most 100 lines.
    const line = (i: number) => ({ id: `l${i}`, name: 'Es teh', qty: 1, amountMinor: 1000, flagged: false });
    await assertSucceeds(create('m', 'i2', itemsDoc({ lines: Array.from({ length: 100 }, (_, i) => line(i)) })));
    await assertFails(create('m', 'i3', itemsDoc({ lines: Array.from({ length: 101 }, (_, i) => line(i)) })));
    await assertFails(create('m', 'i4', itemsDoc({ photo: 'x' })));
    await assertFails(create('m', 'i5', itemsDoc({ lines: 'Nasi goreng' })));
    await assertFails(create('m', 'i6', itemsDoc({ guests: [] })));
    await assertFails(create('m', 'i7', { lines: [], adjustments: [], assignments: [] }));
    // Any other private doc id stays refused.
    await assertFails(setDoc(doc(db('e'), 'trips/t1/expenses/g1/private/other'), itemsDoc()));
  });

  it('deleting the expense takes the breakdown with it; a stranger cannot remove it', async () => {
    await assertFails(deleteDoc(doc(db('n'), 'trips/t1/expenses/g1/private/items')));
    await assertFails(deleteDoc(doc(db('x'), 'trips/t1/expenses/g1/private/items')));
    const d = db('e');
    const b = writeBatch(d);
    for (const p of ['private/pay', 'private/receipt', 'private/items', '']) b.delete(doc(d, `trips/t1/expenses/g1${p ? `/${p}` : ''}`));
    await assertSucceeds(b.commit());
    let gone = false;
    await seed(async (s) => {
      gone = !(await getDoc(doc(s, 'trips/t1/expenses/g1/private/items'))).exists();
    });
    if (!gone) throw new Error('private/items survived the delete batch');
  });
});
