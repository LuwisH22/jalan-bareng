import { useEffect, useRef, useState } from 'react';
import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  limit,
  orderBy,
  query,
  where,
  type QueryConstraint,
} from 'firebase/firestore';
import { getDb } from '../firebase/app';
import type { AccountInfo } from '../lib/payGroups';
import { useSnap } from './store';
import type {
  Activity,
  AlbumLink,
  Booking,
  BudgetLine,
  Comment,
  Expense,
  ExpenseItemsDoc,
  ExpensePayDetail,
  Highlight,
  Invite,
  Item,
  Member,
  PayDetail,
  Poll,
  Settlement,
  Task,
  Trip,
  UserProfile,
  Vote,
  WithId,
} from './types';

type ColSpec = { orderBy?: [field: string, dir?: 'asc' | 'desc'][]; limit: number };

/**
 * The listener key is the collection path plus the whole query shape, so two screens asking
 * for the same collection in different ways never share one listener.
 */
function useTripCol<T>(tripId: string | undefined, name: string, spec: ColSpec) {
  const key = tripId ? `trips/${tripId}/${name}?${JSON.stringify(spec)}` : null;
  return useSnap<WithId<T>[]>(key, () => {
    const constraints: QueryConstraint[] = (spec.orderBy ?? []).map(([f, dir]) => orderBy(f, dir ?? 'asc'));
    return query(collection(getDb(), 'trips', tripId!, name), ...constraints, limit(spec.limit));
  });
}

export function useTrip(tripId: string | undefined) {
  return useSnap<WithId<Trip> | null>(tripId ? `trip:${tripId}` : null, () => doc(getDb(), 'trips', tripId!));
}

export function useMembers(tripId: string | undefined) {
  return useTripCol<Member>(tripId, 'members', { limit: 50 });
}

export function useItems(tripId: string | undefined) {
  return useTripCol<Item>(tripId, 'items', { orderBy: [['date'], ['order']], limit: 500 });
}

export function useBookings(tripId: string | undefined) {
  return useTripCol<Booking>(tripId, 'bookings', { limit: 200 });
}

export type PayDetailState = { status: 'idle' | 'loading' | 'ok' | 'missing' | 'denied' | 'error'; data: PayDetail | null };
/** `pending`: the cached doc still has local writes the server has not confirmed. */
type OnceState<T> = { status: PayDetailState['status']; data: T | null; pending?: boolean };

/**
 * One getDoc of a private doc while `path` is set. No listener and no prefetch: account numbers
 * are fetched when someone asks to see them.
 */
function useDocOnce<T>(path: string[] | null, present: (d: T) => boolean, rev?: number): OnceState<T> {
  const docPath = path ? path.join('/') : null;
  // `rev` only tells reads apart: the same doc at a later revision is fetched again.
  const key = docPath && (rev === undefined ? docPath : `${docPath}#${rev}`);
  const [res, setRes] = useState<(OnceState<T> & { key: string }) | null>(null);
  useEffect(() => {
    if (!key || !docPath) return;
    let live = true;
    getDoc(doc(getDb(), docPath)).then(
      (s) => {
        if (!live) return;
        const d = s.data() as T | undefined;
        setRes({ key, status: d && present(d) ? 'ok' : 'missing', data: d ?? null, pending: s.metadata.hasPendingWrites });
      },
      (e: { code?: string }) => {
        if (live) setRes({ key, status: e.code === 'permission-denied' ? 'denied' : 'error', data: null });
      },
    );
    return () => {
      live = false;
    };
    // `present` is a pure check; the key (path plus rev) alone decides when to read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (!key) return { status: 'idle', data: null };
  if (!res || res.key !== key) return { status: 'loading', data: null };
  return { status: res.status, data: res.data, pending: res.pending };
}

/** trips/{t}/bookings/{b}/private/pay, read once while `enabled` (the sheet is open). */
export function usePayDetail(tripId: string, bookingId: string | null, enabled: boolean): PayDetailState {
  return useDocOnce<PayDetail>(
    enabled && tripId && bookingId ? ['trips', tripId, 'bookings', bookingId, 'private', 'pay'] : null,
    (d) => Boolean(d.account || d.note),
  );
}

/**
 * The pay docs of several bookings, for grouping transfers by account. Each is read once, again only
 * when its booking changes (updatedAt), and the last answer stays while a new read is on its way.
 * Pass only bookings the viewer may read (payer, a share, or a manager): the rest stay unknown.
 */
export function usePayAccounts(tripId: string, bookings: WithId<Booking>[]): Map<string, AccountInfo> {
  const [got, setGot] = useState<Map<string, AccountInfo & { rev: string }>>(() => new Map());
  const asked = useRef(new Map<string, string>());
  const want = bookings.map((b) => [b.id, String(b.updatedAt?.toMillis?.() ?? 0)] as const);
  const sig = want.map(([id, rev]) => `${id}@${rev}`).join('|');
  useEffect(() => {
    if (!tripId) return;
    for (const [id, rev] of want) {
      if (asked.current.get(id) === rev) continue;
      asked.current.set(id, rev);
      // An answer for a revision that was asked again later is dropped; the later read decides.
      const put = (a: AccountInfo) => asked.current.get(id) === rev && setGot((m) => new Map(m).set(id, { ...a, rev }));
      getDoc(doc(getDb(), 'trips', tripId, 'bookings', id, 'private', 'pay')).then(
        (s) => {
          const d = s.data() as PayDetail | undefined;
          put({ status: d && (d.account || d.note) ? 'ok' : 'missing', account: d?.account ?? '', note: d?.note ?? '' });
        },
        () => {
          put({ status: 'unknown', account: '', note: '' });
          // Asked again on the next change, so an offline miss is not final.
          if (asked.current.get(id) === rev) asked.current.delete(id);
        },
      );
    }
    // `sig` captures `want`: the ids and their revisions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId, sig]);
  return got;
}

export type ExpensePayState = { status: PayDetailState['status']; account: string | null; bank: string | null; pending: boolean };

/**
 * trips/{t}/expenses/{e}/private/pay, read once while `enabled` (someone asked to see or edit it).
 * Pass the expense `version` to read again after every save: the pay doc only changes with a new version.
 */
export function useExpensePay(tripId: string, expenseId: string | null, enabled: boolean, version?: number): ExpensePayState {
  const r = useDocOnce<ExpensePayDetail>(
    enabled && tripId && expenseId ? ['trips', tripId, 'expenses', expenseId, 'private', 'pay'] : null,
    (d) => Boolean(d.account),
    version,
  );
  return { status: r.status, account: r.data?.account ?? null, bank: r.data?.bank ?? null, pending: r.pending === true };
}

/**
 * trips/{t}/expenses/{e}/private/items, read once while `enabled` (an item expense is open and the
 * viewer may read it), again for every new `version`.
 */
export function useExpenseItems(tripId: string, expenseId: string | null, enabled: boolean, version?: number) {
  return useDocOnce<ExpenseItemsDoc>(
    enabled && tripId && expenseId ? ['trips', tripId, 'expenses', expenseId, 'private', 'items'] : null,
    (d) => Array.isArray(d.lines) && Array.isArray(d.assignments),
    version,
  );
}

/** One expense, live. Its status is 'pending' while this device holds writes the server has not confirmed. */
export function useExpense(tripId: string, expenseId: string | null) {
  return useSnap<WithId<Expense> | null>(expenseId ? `expense:${tripId}/${expenseId}` : null, () =>
    doc(getDb(), 'trips', tripId, 'expenses', expenseId!),
  );
}

export function useExpenses(tripId: string | undefined) {
  return useTripCol<Expense>(tripId, 'expenses', { orderBy: [['date', 'desc']], limit: 500 });
}

export function useSettlements(tripId: string | undefined) {
  return useTripCol<Settlement>(tripId, 'settlements', { limit: 300 });
}

export function useBudget(tripId: string | undefined) {
  return useTripCol<BudgetLine>(tripId, 'budget', { limit: 200 });
}

export function useTasks(tripId: string | undefined) {
  return useTripCol<Task>(tripId, 'tasks', { limit: 200 });
}

export function usePolls(tripId: string | undefined) {
  return useTripCol<Poll>(tripId, 'polls', { limit: 50 });
}

export function useAlbums(tripId: string | undefined) {
  return useTripCol<AlbumLink>(tripId, 'albums', { limit: 200 });
}

export function useHighlights(tripId: string | undefined) {
  return useTripCol<Highlight>(tripId, 'highlights', { limit: 300 });
}

export function useInvites(tripId: string | undefined, enabled: boolean) {
  return useTripCol<Invite>(enabled ? tripId : undefined, 'invites', { orderBy: [['createdAt', 'desc']], limit: 50 });
}

export function useVotes(tripId: string | undefined, pollId: string) {
  return useSnap<WithId<Vote>[]>(tripId ? `votes:${tripId}:${pollId}` : null, () =>
    query(collection(getDb(), 'trips', tripId!, 'polls', pollId, 'votes'), limit(50)),
  );
}

export function useComments(tripId: string, itemId: string | null) {
  return useSnap<WithId<Comment>[]>(itemId ? `comments:${tripId}:${itemId}` : null, () =>
    query(collection(getDb(), 'trips', tripId, 'items', itemId!, 'comments'), orderBy('at'), limit(100)),
  );
}

export function useItemHistory(tripId: string, itemId: string | null) {
  return useSnap<WithId<Activity>[]>(itemId ? `history:${tripId}:${itemId}` : null, () =>
    query(collection(getDb(), 'trips', tripId, 'activity'), where('itemId', '==', itemId), orderBy('at', 'desc'), limit(10)),
  );
}

export function useMyMemberships(uid: string | undefined) {
  return useSnap<WithId<Member>[]>(uid ? `memberships:${uid}` : null, () =>
    query(collectionGroup(getDb(), 'members'), where('uid', '==', uid), limit(50)),
  );
}

export function usePendingInvites(emailLower: string | null) {
  return useSnap<WithId<Invite>[]>(emailLower ? `myInvites:${emailLower}` : null, () =>
    query(collectionGroup(getDb(), 'invites'), where('emailLower', '==', emailLower), where('status', '==', 'pending'), limit(20)),
  );
}

/** Present only for accounts the owner listed in the Firebase console; see README "Who can create trips". */
export function useOrganizer(uid: string | undefined) {
  return useSnap<WithId<{ note?: string }> | null>(uid ? `organizer:${uid}` : null, () => doc(getDb(), 'organizers', uid!));
}

/** true for app admins (admins/{uid}, added in the Firebase console), false otherwise, null while loading. */
export function useIsAppAdmin(uid: string | undefined): boolean | null {
  const s = useSnap<WithId<Record<string, unknown>> | null>(uid ? `appAdmin:${uid}` : null, () => doc(getDb(), 'admins', uid!));
  if (!uid) return false;
  if (s.status === 'loading') return null;
  return Boolean(s.data);
}

/** Every account's profile (name and email). App admins only; pass enabled once that is known. */
export function useUsersDirectory(enabled: boolean) {
  return useSnap<WithId<UserProfile>[]>(enabled ? 'admin:users' : null, () => query(collection(getDb(), 'users'), limit(500)));
}

/** Accounts that may create trips. App admins only. */
export function useOrganizerList(enabled: boolean) {
  return useSnap<WithId<{ by?: string }>[]>(enabled ? 'admin:organizers' : null, () => query(collection(getDb(), 'organizers'), limit(500)));
}

/** Every trip, for deleting one from Admin aplikasi. App admins only. */
export function useAllTrips(enabled: boolean) {
  return useSnap<WithId<Trip>[]>(enabled ? 'admin:trips' : null, () => query(collection(getDb(), 'trips'), limit(300)));
}

/** `attempt` above 0 opens a fresh listener under its own key, so Coba lagi re-subscribes after a failed read. */
export function useProfile(uid: string | undefined, attempt = 0) {
  const key = uid ? `profile:${uid}${attempt ? `:${attempt}` : ''}` : null;
  return useSnap<WithId<UserProfile> | null>(key, () => doc(getDb(), 'users', uid!));
}

export type Device = { token: string; label: string; createdAt: import('firebase/firestore').Timestamp; updatedAt: import('firebase/firestore').Timestamp };
export function useDevices(uid: string | undefined) {
  return useSnap<WithId<Device>[]>(uid ? `devices:${uid}` : null, () => query(collection(getDb(), 'users', uid!, 'devices'), limit(20)));
}

export type TestSend = {
  targetUid: string;
  channel: 'push' | 'email' | 'both';
  requestedBy: string;
  createdAt: import('firebase/firestore').Timestamp;
  status?: 'terkirim' | 'gagal';
  detail?: string;
};
export function useTestSends(tripId: string | undefined, enabled: boolean) {
  return useSnap<WithId<TestSend>[]>(tripId && enabled ? `testSends:${tripId}` : null, () =>
    query(collection(getDb(), 'trips', tripId!, 'testSends'), orderBy('createdAt', 'desc'), limit(5)),
  );
}
