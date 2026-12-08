import type { NotifyChannel } from '../data/types';
import type { PushSupport } from '../push/support';

export type OnboardingInput = {
  uid: string;
  channel: NotifyChannel | undefined;
  /** null while the browser capability check is still running. */
  support: PushSupport | null;
  permission: NotificationPermission | 'unsupported';
  pushUid: string | null;
  /** null while the device document has not been read yet. */
  deviceRegistered: boolean | null;
  trustedUid: string | null;
  persistentCacheOn: boolean;
};

export type OnboardingBlocker = 'ios-install' | 'denied' | 'unsupported' | 'not-configured' | 'checking';

export type OnboardingState = {
  channel: boolean;
  push: boolean;
  offline: boolean;
  done: boolean;
  blocker: OnboardingBlocker | null;
};

/**
 * Derived on every load from the profile, this browser's storage and the device document.
 * Nothing is stored as "done", so a refresh, another account or a wiped browser cannot fake it.
 */
export function onboardingState(i: OnboardingInput): OnboardingState {
  // Keduanya also sends push, so it counts; Email-only and Nonaktif do not.
  const channel = i.channel === 'push' || i.channel === 'both';
  const push = i.permission === 'granted' && i.pushUid === i.uid && i.deviceRegistered === true;
  const offline = i.trustedUid === i.uid && i.persistentCacheOn;

  let blocker: OnboardingBlocker | null = null;
  if (!push) {
    if (i.support === null || i.deviceRegistered === null) blocker = 'checking';
    else if (i.support === 'ios-needs-install') blocker = 'ios-install';
    else if (i.support === 'not-configured') blocker = 'not-configured';
    else if (i.support === 'unsupported') blocker = 'unsupported';
    else if (i.permission === 'denied') blocker = 'denied';
  }
  return { channel, push, offline, done: channel && push && offline, blocker };
}

/** Only same-site paths are followed after onboarding; anything else (or /mulai itself) goes Home. */
export function safeNext(raw: string | null): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return '/';
  if (raw === '/mulai' || raw.startsWith('/mulai?') || raw.startsWith('/mulai/')) return '/';
  return raw;
}

/** Only a connectivity failure may fall back to "already set up"; denials and other errors must not. */
export function isOfflineFailure(e: unknown, online: boolean): boolean {
  return (e as { code?: string } | null)?.code === 'unavailable' || !online;
}

/**
 * Runs the push registration and says what happened. Success is reported only when it resolved;
 * a refused or dismissed permission is 'not-granted'; anything else is thrown to the caller.
 */
export async function attemptEnable(run: () => Promise<void>, isDenied: (e: unknown) => boolean): Promise<'registered' | 'not-granted'> {
  try {
    await run();
    return 'registered';
  } catch (e) {
    if (isDenied(e)) return 'not-granted';
    throw e;
  }
}
