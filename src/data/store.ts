import { useCallback, useSyncExternalStore } from 'react';
import {
  onSnapshot,
  type DocumentReference,
  type DocumentSnapshot,
  type Query,
  type QuerySnapshot,
} from 'firebase/firestore';

export type SnapStatus = 'loading' | 'live' | 'cache' | 'pending' | 'denied' | 'error';
export type Snap<T> = { data: T | undefined; status: SnapStatus; error?: string; code?: string };

type Source = Query | DocumentReference;
type Entry = {
  snap: Snap<unknown>;
  listeners: Set<() => void>;
  unsub: (() => void) | null;
  stopTimer: ReturnType<typeof setTimeout> | null;
};

const entries = new Map<string, Entry>();
const LOADING: Snap<never> = { data: undefined, status: 'loading' };
// Keeps a listener alive briefly so a view switch or StrictMode remount does not tear it down and re-read.
const GRACE_MS = 1500;

function isDocRef(s: Source): s is DocumentReference {
  return s.type === 'document';
}

function read(source: Source, snapshot: DocumentSnapshot | QuerySnapshot): unknown {
  if (isDocRef(source)) {
    const d = snapshot as DocumentSnapshot;
    return d.exists() ? { id: d.id, ...d.data({ serverTimestamps: 'estimate' }) } : null;
  }
  return (snapshot as QuerySnapshot).docs.map((d) => ({ id: d.id, path: d.ref.path, ...d.data({ serverTimestamps: 'estimate' }) }));
}

function publish(entry: Entry, snap: Snap<unknown>) {
  entry.snap = snap;
  entry.listeners.forEach((l) => l());
}

function start(key: string, entry: Entry, make: () => Source) {
  const source = make();
  const onNext = (s: DocumentSnapshot | QuerySnapshot) => {
    const status: SnapStatus = s.metadata.hasPendingWrites ? 'pending' : s.metadata.fromCache ? 'cache' : 'live';
    publish(entry, { data: read(source, s), status });
  };
  const onError = (e: { code?: string; message: string }) => {
    publish(entry, { data: entry.snap.data, status: e.code === 'permission-denied' ? 'denied' : 'error', error: e.message, code: e.code });
    entry.unsub = null;
    if (entry.listeners.size === 0) entries.delete(key);
  };
  entry.unsub = isDocRef(source)
    ? onSnapshot(source, { includeMetadataChanges: true }, onNext, onError)
    : onSnapshot(source, { includeMetadataChanges: true }, onNext, onError);
}

function subscribe(key: string, make: () => Source, listener: () => void): () => void {
  let entry = entries.get(key);
  if (!entry) {
    entry = { snap: LOADING, listeners: new Set(), unsub: null, stopTimer: null };
    entries.set(key, entry);
  }
  if (entry.stopTimer) {
    clearTimeout(entry.stopTimer);
    entry.stopTimer = null;
  }
  entry.listeners.add(listener);
  if (!entry.unsub && entry.snap.status !== 'denied') start(key, entry, make);
  const e = entry;
  return () => {
    e.listeners.delete(listener);
    if (e.listeners.size > 0) return;
    // A listener that already failed has nothing to keep alive: drop it now, so the next page to ask
    // (after a Coba lagi on another key, say) starts a fresh read instead of inheriting the old denial.
    if (!e.unsub) {
      if (entries.get(key) === e) entries.delete(key);
      return;
    }
    e.stopTimer = setTimeout(() => {
      if (e.listeners.size > 0) return;
      e.unsub?.();
      entries.delete(key);
    }, GRACE_MS);
  };
}

/**
 * One Firestore listener per key, shared by every component that asks for it.
 * Pass key null to subscribe to nothing (e.g. while an id is unknown).
 */
export function useSnap<T>(key: string | null, make: () => Source): Snap<T> {
  const sub = useCallback(
    (listener: () => void) => (key ? subscribe(key, make, listener) : () => undefined),
    // make is derived from key by callers; key fully identifies the source.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );
  const get = useCallback(() => (key ? ((entries.get(key)?.snap as Snap<T>) ?? LOADING) : LOADING), [key]);
  return useSyncExternalStore(sub, get, get);
}

/** Stops every listener immediately. Used on sign-out and account switch. */
export function stopAllListeners(): void {
  for (const e of entries.values()) {
    if (e.stopTimer) clearTimeout(e.stopTimer);
    e.unsub?.();
  }
  entries.clear();
}

export function activeListenerKeys(): string[] {
  return [...entries.keys()].filter((k) => entries.get(k)?.unsub);
}
