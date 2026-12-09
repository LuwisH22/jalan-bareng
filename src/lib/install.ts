import { isIosUa } from '../push/support';

export type InstallPlatform = 'ios' | 'android' | 'desktop';

/** Phones get the install step first; computers (and anything unknown) keep the plain steps. */
export function devicePlatform(ua: string, maxTouchPoints: number): InstallPlatform {
  if (isIosUa(ua, maxTouchPoints)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'desktop';
}

/**
 * Where to send the user when this browser cannot install the app: other browsers and in-app
 * webviews (Instagram, Facebook, Line and the like) on iPhone go to Safari, Android webviews to Chrome.
 */
export function openInsteadIn(ua: string, platform: InstallPlatform): 'safari' | 'chrome' | null {
  if (platform === 'ios') {
    // Safari's UA ends in "Safari/<build>"; webviews usually drop it, other browsers name themselves.
    const other = /CriOS|FxiOS|EdgiOS|OPiOS|GSA\/|FBAN|FBAV|FBIOS|Instagram|Line\/|Twitter|TikTok|musical_ly/.test(ua);
    return other || !/Safari\//.test(ua) ? 'safari' : null;
  }
  if (platform === 'android') {
    return /; wv\)|FBAN|FBAV|Instagram|Line\//.test(ua) ? 'chrome' : null;
  }
  return null;
}

/** True only while this page runs as the installed app; an install event alone never says so. */
export function isStandaloneNow(): boolean {
  return matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };

let deferred: InstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

/**
 * Chrome on Android fires beforeinstallprompt once per page load, often before /mulai mounts,
 * so it is caught at startup and kept for the Pasang button.
 */
export function captureInstallPrompt(): void {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    installed = true;
    notify();
  });
}

export function canPromptInstall(): boolean {
  return deferred !== null;
}

/** The browser said it installed the app. Only used for wording: the step still needs standalone. */
export function installedThisVisit(): boolean {
  return installed;
}

export function onInstallPromptChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Shows the browser's install dialog; the event can be used once, so it is dropped afterwards. */
export async function promptInstall(): Promise<'accepted' | 'dismissed'> {
  const e = deferred;
  if (!e) return 'dismissed';
  deferred = null;
  notify();
  await e.prompt();
  const { outcome } = await e.userChoice;
  if (outcome === 'accepted') installed = true;
  notify();
  return outcome;
}

/**
 * Asks the browser to keep this app's storage (the sign-in and the offline copy) instead of clearing
 * it when the phone runs low on space, so the installed app stays signed in. Asked once per start;
 * browsers that decide on their own, or say no, change nothing.
 */
export function keepStorage(): void {
  const storage = navigator.storage;
  if (!storage?.persist || !storage.persisted) return;
  void storage
    .persisted()
    .then((already) => (already ? true : storage.persist()))
    .catch(() => undefined);
}
