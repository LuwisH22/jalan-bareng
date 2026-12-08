import { useEffect, useState } from 'react';
import { onIdTokenChanged, signOut, type User } from 'firebase/auth';
import { auth, noteSignedIn, wipeLocalData } from './app';
import { stopAllListeners } from '../data/store';
import { saveOwnProfile } from '../data/settings';

type AuthState = { user: User | null; loading: boolean };
let current: AuthState = { user: null, loading: true };
const listeners = new Set<(s: AuthState) => void>();
// One profile write per account per app start, not one per token refresh; a failed write is retried
// on the next token change.
let profileSavedFor: string | null = null;
let profileSaving: string | null = null;

onIdTokenChanged(auth, async (user) => {
  if (user && noteSignedIn(user.uid)) {
    // The offline cache on this browser belongs to another account: wipe it before showing anything.
    await wipeLocalData();
    location.reload();
    return;
  }
  current = { user, loading: false };
  listeners.forEach((l) => l(current));
  if (user?.email && profileSavedFor !== user.uid && profileSaving !== user.uid) {
    const uid = user.uid;
    profileSaving = uid;
    saveOwnProfile(user)
      .then(() => {
        profileSavedFor = uid;
      })
      .catch((e) => console.warn('Gagal menyimpan profil', e))
      .finally(() => {
        if (profileSaving === uid) profileSaving = null;
      });
  }
});

export function useAuthUser(): AuthState {
  const [state, setState] = useState(current);
  useEffect(() => {
    listeners.add(setState);
    setState(current);
    return () => {
      listeners.delete(setState);
    };
  }, []);
  return state;
}

type BeforeSignOut = () => Promise<void>;
const beforeSignOut: BeforeSignOut[] = [];

/** Lets other modules (push) detach device state while the user is still authenticated. */
export function registerBeforeSignOut(fn: BeforeSignOut): void {
  beforeSignOut.push(fn);
}

/**
 * Signs out and leaves nothing private behind: device push token, live listeners,
 * the optional offline cache, then a hard navigation so no React state survives.
 */
export async function signOutClean(next = '/masuk'): Promise<void> {
  for (const fn of beforeSignOut) {
    await fn().catch((e) => console.warn('Gagal melepas perangkat', e));
  }
  stopAllListeners();
  await signOut(auth);
  await wipeLocalData();
  location.replace(next);
}

export function switchAccount(): Promise<void> {
  return signOutClean('/masuk?ganti=1');
}
