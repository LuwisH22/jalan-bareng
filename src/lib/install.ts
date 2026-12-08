import { isIosUa } from '../push/support';

export type InstallPlatform = 'ios' | 'android' | 'desktop';

/** Phones get the install step first; computers (and anything unknown) keep the plain steps. */
export function devicePlatform(ua: string, maxTouchPoints: number): InstallPlatform {
  if (isIosUa(ua, maxTouchPoints)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'desktop';
}

/** Chrome, Firefox, Edge and the like on iPhone: the guide sends them to Safari first. */
export function isIosOtherBrowser(ua: string): boolean {
  return /CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(ua);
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
