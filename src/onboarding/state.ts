import type { SnapStatus } from '../data/store';
import type { NotifyChannel } from '../data/types';
import type { InstallPlatform } from '../lib/install';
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
  platform: InstallPlatform;
  /** Whether this page runs as the installed app right now. */
  standalone: boolean;
};

export type OnboardingBlocker = 'ios-install' | 'denied' | 'unsupported' | 'not-configured' | 'checking';

export type OnboardingStep = 'install' | 'channel' | 'push' | 'offline' | 'done';

export type OnboardingState = {
  /** Phones must run as the installed app; computers skip this step. */
  install: boolean;
  channel: boolean;
  push: boolean;
  offline: boolean;
  done: boolean;
  /** The first step still open, in the order the phone shows them. */
  step: OnboardingStep;
  blocker: OnboardingBlocker | null;
};

/**
 * Derived on every load from the profile, this browser's storage and the device document.
 * Nothing is stored as "done", so a refresh, another account or a wiped browser cannot fake it.
 * A phone browser tab stays on the install step even when the installed app finished everything.
 */
export function onboardingState(i: OnboardingInput): OnboardingState {
  const install = i.platform === 'desktop' || i.standalone;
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
  const step: OnboardingStep = !install ? 'install' : !channel ? 'channel' : !push ? 'push' : !offline ? 'offline' : 'done';
  return { install, channel, push, offline, done: step === 'done', step, blocker };
}

/**
 * Whether onboarding must still wait before showing a step. On a fresh cache (after signing out, or
 * the iPhone Home Screen app with its own storage) the sign-in merge of name and email fires the
 * profile listener at once, before the server answers: a snapshot that is only local ('pending' or
 * 'cache') and has no channel says nothing about the saved channel, so it does not count yet.
 */
export function onboardingChecking(i: ReadinessInput): boolean {
  if (onboardingFailed(i.profileStatus)) return false;
  return profilePending(i) || i.deviceRegistered === null;
}

type ReadinessInput = {
  profileStatus: SnapStatus;
  channel: NotifyChannel | undefined;
  deviceRegistered: boolean | null;
};

function profilePending(i: ReadinessInput): boolean {
  const localOnly = (i.profileStatus === 'pending' || i.profileStatus === 'cache') && i.channel === undefined;
  return i.profileStatus === 'loading' || localOnly;
}

/**
 * The profile read itself failed (no permission, or another error), so nothing can be decided and
 * the page must not fall through to the channel step as if the profile were empty. A cached profile
 * is not a failure: a set-up phone opening offline still goes straight in.
 */
export function onboardingFailed(profileStatus: SnapStatus): boolean {
  return profileStatus === 'error' || profileStatus === 'denied';
}

/**
 * What the failed check says, or null when it did not fail. Worded for a read (the write-oriented
 * explainError lines would claim a save or a change that never happened).
 */
export function readinessFailure(profileStatus: SnapStatus, code?: string): string | null {
  if (!onboardingFailed(profileStatus)) return null;
  if (profileStatus === 'denied' || code === 'permission-denied') return 'Data akunmu tidak bisa dibaca saat ini.';
  return 'Gagal mengecek akun. Periksa koneksimu.';
}

/**
 * The guard's latch: once the check has passed in this mount, a later profile error keeps the open
 * page (the store keeps the last data, so the channel stays known). Before that, failure blocks.
 */
export function readinessPassed(prev: boolean, i: { checking: boolean; failed: boolean }): boolean {
  return prev || (!i.checking && !i.failed);
}

export type ReadinessPart = 'account' | 'device' | null;

/** Which part of the check is still pending, for the loader's status line. */
export function readinessPart(i: ReadinessInput): ReadinessPart {
  if (profilePending(i)) return 'account';
  if (i.deviceRegistered === null) return 'device';
  return null;
}

/**
 * The channel to write when the person picks `chosen`, given what the server holds now, or null to
 * leave it. Push and Keduanya both count for onboarding, so picking Push never narrows Keduanya.
 */
export function channelToWrite(saved: NotifyChannel | undefined, chosen: 'push'): NotifyChannel | null {
  if (saved === 'push' || saved === 'both') return null;
  return chosen;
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
