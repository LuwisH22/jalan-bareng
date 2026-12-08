import { deleteDoc, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { deleteToken, getMessaging, getToken, isSupported, onMessage } from 'firebase/messaging';
import { app, getDb, usingEmulators } from '../firebase/app';
import { classifyPush, isIosUa, type PushSupport } from './support';

export type { PushSupport };

const VAPID: string | undefined = import.meta.env.VITE_FCM_VAPID_KEY;
const DEVICE_KEY = 'jb.deviceId';
export const PUSH_UID_KEY = 'jb.pushUid';

function isIos(): boolean {
  return isIosUa(navigator.userAgent, navigator.maxTouchPoints);
}

function isStandalone(): boolean {
  return matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** What this browser can do; the decision itself lives in support.ts so it can be tested. */
export async function pushSupport(): Promise<PushSupport> {
  // Local emulator runs have no FCM: only the browser pieces are checked and enablePush writes a stand-in token.
  if (usingEmulators) {
    if (isIos() && !isStandalone()) return 'ios-needs-install';
    return 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window ? 'ok' : 'unsupported';
  }
  const configured = !usingEmulators && Boolean(VAPID);
  return classifyPush({
    configured,
    ua: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    standalone: isStandalone(),
    hasServiceWorker: 'serviceWorker' in navigator,
    hasPushManager: 'PushManager' in window,
    hasNotification: 'Notification' in window,
    sdkSupported: configured ? await isSupported().catch(() => false) : false,
  });
}

/** A random id for this browser install. Not derived from the device, so it identifies nothing. */
export function deviceId(): string {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

function deviceLabel(): string {
  if (isIos()) return 'iPhone/iPad';
  if (/Android/.test(navigator.userAgent)) return 'Android';
  return 'Komputer';
}

export function pushEnabledHere(uid: string): boolean {
  return localStorage.getItem(PUSH_UID_KEY) === uid && 'Notification' in window && Notification.permission === 'granted';
}

async function registration(): Promise<ServiceWorkerRegistration> {
  return (await navigator.serviceWorker.getRegistration('/')) ?? navigator.serviceWorker.register('/sw.js', { scope: '/' });
}

export class PushDenied extends Error {
  constructor() {
    super('denied');
  }
}

/** Must run inside a click handler: the permission prompt is only allowed on a user gesture. */
export async function enablePush(uid: string): Promise<void> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new PushDenied();
  let token: string;
  if (usingEmulators) {
    token = `emulator-${deviceId()}`;
  } else {
    const reg = await registration();
    token = await getToken(getMessaging(app), { vapidKey: VAPID, serviceWorkerRegistration: reg });
  }
  await setDoc(doc(getDb(), 'users', uid, 'devices', deviceId()), {
    token,
    label: deviceLabel(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  localStorage.setItem(PUSH_UID_KEY, uid);
  listenInForeground();
}

/** Removes this browser's token from FCM and from the account. */
export async function disablePush(uid: string): Promise<void> {
  if (VAPID && !usingEmulators) await deleteToken(getMessaging(app)).catch(() => undefined);
  await deleteDoc(doc(getDb(), 'users', uid, 'devices', deviceId())).catch(() => undefined);
  if (localStorage.getItem(PUSH_UID_KEY) === uid) localStorage.removeItem(PUSH_UID_KEY);
}

/** Unsubscribes this browser without touching the other account's data (Rules would refuse anyway). */
export async function dropForeignToken(): Promise<void> {
  if (VAPID && !usingEmulators) await deleteToken(getMessaging(app)).catch(() => undefined);
  localStorage.removeItem(PUSH_UID_KEY);
}

export async function removeDevice(uid: string, id: string): Promise<void> {
  if (id === deviceId()) return disablePush(uid);
  await deleteDoc(doc(getDb(), 'users', uid, 'devices', id));
}

let foreground = false;
/** FCM does not show a notification while the app is open; show it ourselves so nothing is missed. */
export function listenInForeground(): void {
  if (foreground || usingEmulators || !VAPID) return;
  foreground = true;
  onMessage(getMessaging(app), async (payload) => {
    const reg = await registration();
    const title = payload.notification?.title ?? payload.data?.title ?? 'Jalan Bareng';
    await reg.showNotification(title, {
      body: payload.notification?.body ?? payload.data?.body ?? '',
      icon: '/icon-192.png',
      data: { link: payload.fcmOptions?.link ?? payload.data?.link ?? '/' },
    });
  });
}
