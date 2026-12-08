import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import {
  clearIndexedDbPersistence,
  connectFirestoreEmulator,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
  terminate,
  type Firestore,
} from 'firebase/firestore';

const env = import.meta.env;
export const usingEmulators = env.VITE_USE_EMULATORS !== 'false';
export const projectId: string = env.VITE_FIREBASE_PROJECT_ID ?? 'demo-jalan-bareng';
const emulatorHost: string = env.VITE_EMULATOR_HOST ?? '127.0.0.1';

export const app = initializeApp({
  apiKey: env.VITE_FIREBASE_API_KEY ?? 'demo-key',
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN ?? `${projectId}.firebaseapp.com`,
  projectId,
  appId: env.VITE_FIREBASE_APP_ID ?? 'demo-app',
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID ?? '0',
});

export const auth = getAuth(app);
auth.languageCode = 'id';
if (usingEmulators) connectAuthEmulator(auth, `http://${emulatorHost}:9099`, { disableWarnings: true });

const TRUSTED_KEY = 'jb.trustedUid';
const LAST_UID_KEY = 'jb.lastUid';

/** Persistent cache only when this browser was marked trusted by the account that last signed in here. */
function trustedAtBoot(): boolean {
  try {
    const trusted = localStorage.getItem(TRUSTED_KEY);
    return Boolean(trusted) && trusted === localStorage.getItem(LAST_UID_KEY);
  } catch {
    return false;
  }
}

export const persistentCacheOn = trustedAtBoot();
let db: Firestore | null = null;

export function getDb(): Firestore {
  if (!db) {
    db = initializeFirestore(app, {
      localCache: persistentCacheOn
        ? persistentLocalCache({ tabManager: persistentMultipleTabManager() })
        : memoryLocalCache(),
    });
    if (usingEmulators) connectFirestoreEmulator(db, emulatorHost, 8080);
  }
  return db;
}

export function trustedUid(): string | null {
  return localStorage.getItem(TRUSTED_KEY);
}

export function isTrustedDevice(uid: string): boolean {
  return localStorage.getItem(TRUSTED_KEY) === uid;
}

export function setTrustedDevice(uid: string, on: boolean): void {
  if (on) localStorage.setItem(TRUSTED_KEY, uid);
  else if (isTrustedDevice(uid)) localStorage.removeItem(TRUSTED_KEY);
}

/** Records who is signed in; returns true when the cache in use belongs to someone else and must be wiped. */
export function noteSignedIn(uid: string): boolean {
  localStorage.setItem(LAST_UID_KEY, uid);
  return persistentCacheOn && localStorage.getItem(TRUSTED_KEY) !== uid;
}

export async function wipeLocalData(): Promise<void> {
  if (db) {
    await terminate(db);
    if (persistentCacheOn) await clearIndexedDbPersistence(db).catch(() => undefined);
    db = null;
  }
  localStorage.removeItem(LAST_UID_KEY);
  localStorage.removeItem('jb.lastTrip');
}
