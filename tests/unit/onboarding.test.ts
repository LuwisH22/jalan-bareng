import { describe, expect, it } from 'vitest';
import {
  attemptEnable,
  channelToWrite,
  isOfflineFailure,
  onboardingChecking,
  onboardingFailed,
  onboardingState,
  readinessFailure,
  readinessPart,
  readinessPassed,
  safeNext,
  type OnboardingInput,
} from '../../src/onboarding/state';

const fresh: OnboardingInput = {
  uid: 'u1',
  channel: undefined,
  support: 'ok',
  permission: 'default',
  pushUid: null,
  deviceRegistered: false,
  trustedUid: null,
  persistentCacheOn: false,
  platform: 'desktop',
  standalone: false,
};
const ready: OnboardingInput = {
  ...fresh,
  channel: 'push',
  permission: 'granted',
  pushUid: 'u1',
  deviceRegistered: true,
  trustedUid: 'u1',
  persistentCacheOn: true,
};

describe('onboardingState', () => {
  it('fresh account: nothing done, Lanjut off', () => {
    const s = onboardingState(fresh);
    expect(s).toMatchObject({ channel: false, push: false, offline: false, done: false, blocker: null });
  });

  it('push counts only for this uid', () => {
    const s = onboardingState({ ...ready, pushUid: 'someone-else' });
    expect(s.push).toBe(false);
    expect(s.done).toBe(false);
  });

  it('push also needs the device doc and a granted permission', () => {
    expect(onboardingState({ ...ready, deviceRegistered: false }).push).toBe(false);
    expect(onboardingState({ ...ready, permission: 'default' }).push).toBe(false);
  });

  it('denied permission gives blocker denied', () => {
    expect(onboardingState({ ...fresh, permission: 'denied' }).blocker).toBe('denied');
  });

  it('iPhone Safari not installed gives blocker ios-install', () => {
    const s = onboardingState({ ...fresh, support: 'ios-needs-install', permission: 'unsupported' });
    expect(s.blocker).toBe('ios-install');
    expect(s.push).toBe(false);
  });

  it('other capability blockers and checking', () => {
    expect(onboardingState({ ...fresh, support: 'unsupported' }).blocker).toBe('unsupported');
    expect(onboardingState({ ...fresh, support: 'not-configured' }).blocker).toBe('not-configured');
    expect(onboardingState({ ...fresh, support: null }).blocker).toBe('checking');
    expect(onboardingState({ ...fresh, deviceRegistered: null }).blocker).toBe('checking');
  });

  it('offline needs both trusted for this uid and the persistent cache at boot', () => {
    expect(onboardingState({ ...ready, persistentCacheOn: false }).offline).toBe(false);
    expect(onboardingState({ ...ready, trustedUid: 'other' }).offline).toBe(false);
    expect(onboardingState({ ...ready, trustedUid: null }).offline).toBe(false);
    expect(onboardingState({ ...ready }).offline).toBe(true);
  });

  it('already set up: done true', () => {
    const s = onboardingState(ready);
    expect(s).toEqual({ install: true, channel: true, push: true, offline: true, done: true, step: 'done', blocker: null });
  });

  it('channel step is done for Push or Keduanya, not for Email or Nonaktif', () => {
    expect(onboardingState({ ...ready, channel: 'push' }).channel).toBe(true);
    expect(onboardingState({ ...ready, channel: 'both' })).toMatchObject({ channel: true, done: true });
    expect(onboardingState({ ...ready, channel: 'email' })).toMatchObject({ channel: false, done: false });
    expect(onboardingState({ ...ready, channel: 'off' })).toMatchObject({ channel: false, done: false });
    expect(onboardingState({ ...ready, channel: undefined }).channel).toBe(false);
  });
});

describe('install step on phones', () => {
  it('phone tab without standalone is on install step', () => {
    for (const platform of ['ios', 'android'] as const) {
      const s = onboardingState({ ...fresh, platform, standalone: false });
      expect(s).toMatchObject({ install: false, step: 'install', done: false });
    }
  });

  it('tab stays on install even when push and offline are done', () => {
    const s = onboardingState({ ...ready, platform: 'android', standalone: false });
    expect(s).toMatchObject({ install: false, channel: true, push: true, offline: true, step: 'install', done: false });
  });

  it('desktop skips install', () => {
    expect(onboardingState({ ...fresh, platform: 'desktop', standalone: false })).toMatchObject({ install: true, step: 'channel' });
    expect(onboardingState({ ...ready, platform: 'desktop', standalone: false })).toMatchObject({ install: true, step: 'done', done: true });
  });

  it('installed phone proceeds to channel', () => {
    const s = onboardingState({ ...fresh, platform: 'ios', standalone: true });
    expect(s).toMatchObject({ install: true, step: 'channel', done: false });
  });

  it('step order install → channel → push → offline → done', () => {
    const phone = { ...fresh, platform: 'android' as const };
    expect(onboardingState(phone).step).toBe('install');
    const installed = { ...phone, standalone: true };
    expect(onboardingState(installed).step).toBe('channel');
    const channel = { ...installed, channel: 'push' as const };
    expect(onboardingState(channel).step).toBe('push');
    const push = { ...channel, permission: 'granted' as const, pushUid: 'u1', deviceRegistered: true };
    expect(onboardingState(push).step).toBe('offline');
    const offline = { ...push, trustedUid: 'u1', persistentCacheOn: true };
    expect(onboardingState(offline)).toMatchObject({ step: 'done', done: true });
  });
});

describe('safeNext', () => {
  it('follows same-site paths only', () => {
    expect(safeNext('/t/abc/jadwal?x=1')).toBe('/t/abc/jadwal?x=1');
    expect(safeNext('//evil.test')).toBe('/');
    expect(safeNext('https://evil.test')).toBe('/');
    expect(safeNext('/\\evil.test')).toBe('/');
    expect(safeNext('/mulai?lanjut=%2F')).toBe('/');
    expect(safeNext(null)).toBe('/');
  });
});

describe('attemptEnable', () => {
  const denied = (e: unknown) => e instanceof Error && e.message === 'denied';
  it('reports registered only when the registration resolved', async () => {
    expect(await attemptEnable(async () => undefined, denied)).toBe('registered');
  });
  it('a refused or dismissed permission is not-granted, never registered', async () => {
    expect(await attemptEnable(async () => { throw new Error('denied'); }, denied)).toBe('not-granted');
  });
  it('other failures are thrown, not reported as success', async () => {
    await expect(attemptEnable(async () => { throw new Error('boom'); }, denied)).rejects.toThrow('boom');
  });
});

describe('isOfflineFailure', () => {
  it('only connectivity failures count', () => {
    expect(isOfflineFailure({ code: 'unavailable' }, true)).toBe(true);
    expect(isOfflineFailure({ code: 'permission-denied' }, true)).toBe(false);
    expect(isOfflineFailure({ code: 'permission-denied' }, false)).toBe(true);
    expect(isOfflineFailure(new Error('x'), true)).toBe(false);
  });
});

describe('onboardingChecking', () => {
  it('waits while the profile is loading or the device doc is unread', () => {
    expect(onboardingChecking({ profileStatus: 'loading', channel: undefined, deviceRegistered: false })).toBe(true);
    expect(onboardingChecking({ profileStatus: 'live', channel: 'push', deviceRegistered: null })).toBe(true);
  });

  it('a local-only profile snapshot (the sign-in merge, not yet from the server) is still checking', () => {
    // A fresh cache: the merge of name and email fires the listener before the server answers.
    expect(onboardingChecking({ profileStatus: 'pending', channel: undefined, deviceRegistered: false })).toBe(true);
    // Acknowledged but the listener has not heard from the server yet.
    expect(onboardingChecking({ profileStatus: 'cache', channel: undefined, deviceRegistered: false })).toBe(true);
  });

  it('so a Keduanya account on a fresh phone never gets the channel step from that snapshot', () => {
    const checking = onboardingChecking({ profileStatus: 'pending', channel: undefined, deviceRegistered: false });
    const s = onboardingState({ ...fresh, platform: 'android', standalone: true, channel: undefined });
    // The page shows no step while checking; once the server snapshot lands, Keduanya skips the channel.
    expect(checking ? null : s.step).toBeNull();
    expect(onboardingState({ ...fresh, platform: 'android', standalone: true, channel: 'both' }).step).not.toBe('channel');
  });

  it('decides once the server answered, or a local snapshot already holds a channel', () => {
    expect(onboardingChecking({ profileStatus: 'live', channel: undefined, deviceRegistered: false })).toBe(false);
    expect(onboardingChecking({ profileStatus: 'pending', channel: 'push', deviceRegistered: false })).toBe(false);
    expect(onboardingChecking({ profileStatus: 'cache', channel: 'both', deviceRegistered: true })).toBe(false);
    expect(onboardingChecking({ profileStatus: 'denied', channel: undefined, deviceRegistered: false })).toBe(false);
  });
});

describe('onboardingFailed', () => {
  it('a profile read that errored or was denied is a failed check', () => {
    expect(onboardingFailed('error')).toBe(true);
    expect(onboardingFailed('denied')).toBe(true);
  });

  it('a cached, pending, loading or live profile is not a failure', () => {
    expect(onboardingFailed('cache')).toBe(false);
    expect(onboardingFailed('pending')).toBe(false);
    expect(onboardingFailed('loading')).toBe(false);
    expect(onboardingFailed('live')).toBe(false);
  });

  it('a failed check is no longer "checking", even while the device read is still pending', () => {
    expect(onboardingChecking({ profileStatus: 'error', channel: undefined, deviceRegistered: false })).toBe(false);
    expect(onboardingChecking({ profileStatus: 'error', channel: undefined, deviceRegistered: null })).toBe(false);
    expect(onboardingChecking({ profileStatus: 'denied', channel: undefined, deviceRegistered: null })).toBe(false);
  });

  it('Review Focus 5: a set-up phone offline with a cached profile that has a channel goes straight in', () => {
    expect(onboardingChecking({ profileStatus: 'cache', channel: 'both', deviceRegistered: true })).toBe(false);
    expect(onboardingFailed('cache')).toBe(false);
    expect(onboardingState({ ...ready, channel: 'both', platform: 'android', standalone: true }).done).toBe(true);
  });
});

describe('readinessFailure', () => {
  it('a denied profile read says the account data cannot be read', () => {
    expect(readinessFailure('denied', 'permission-denied')).toBe('Data akunmu tidak bisa dibaca saat ini.');
    expect(readinessFailure('denied')).toBe('Data akunmu tidak bisa dibaca saat ini.');
  });

  it('any other error says the check failed and points at the connection', () => {
    for (const code of ['unavailable', 'internal', 'unauthenticated', undefined]) {
      expect(readinessFailure('error', code)).toBe('Gagal mengecek akun. Periksa koneksimu.');
    }
  });

  it('never uses write wording', () => {
    for (const t of [readinessFailure('denied'), readinessFailure('error', 'internal')]) {
      expect(t).not.toMatch(/menyimpan|perubahan/i);
    }
  });

  it('is null when the check did not fail, a cached profile included', () => {
    for (const status of ['loading', 'live', 'cache', 'pending'] as const) expect(readinessFailure(status)).toBeNull();
  });
});

describe('readinessPassed (the guard latch)', () => {
  it('stays false while checking or failed before the check ever passed', () => {
    expect(readinessPassed(false, { checking: true, failed: false })).toBe(false);
    expect(readinessPassed(false, { checking: false, failed: true })).toBe(false);
  });

  it('turns true once the check has passed', () => {
    expect(readinessPassed(false, { checking: false, failed: false })).toBe(true);
  });

  it('a later failure keeps it true, so an open page is not replaced', () => {
    let passed = readinessPassed(false, { checking: false, failed: false });
    passed = readinessPassed(passed, { checking: false, failed: true });
    expect(passed).toBe(true);
    passed = readinessPassed(passed, { checking: true, failed: false });
    expect(passed).toBe(true);
  });
});

describe('readinessPart', () => {
  it('names the account while the profile is not yet trustworthy', () => {
    expect(readinessPart({ profileStatus: 'loading', channel: undefined, deviceRegistered: null })).toBe('account');
    expect(readinessPart({ profileStatus: 'pending', channel: undefined, deviceRegistered: false })).toBe('account');
    expect(readinessPart({ profileStatus: 'cache', channel: undefined, deviceRegistered: true })).toBe('account');
  });

  it('names the device once the profile is settled and the device read is pending', () => {
    expect(readinessPart({ profileStatus: 'live', channel: 'push', deviceRegistered: null })).toBe('device');
    expect(readinessPart({ profileStatus: 'cache', channel: 'both', deviceRegistered: null })).toBe('device');
  });

  it('is null when nothing is pending', () => {
    expect(readinessPart({ profileStatus: 'live', channel: 'push', deviceRegistered: true })).toBeNull();
    expect(readinessPart({ profileStatus: 'live', channel: undefined, deviceRegistered: false })).toBeNull();
  });
});

describe('channelToWrite', () => {
  it('a first choice, Email or Nonaktif becomes Push', () => {
    expect(channelToWrite(undefined, 'push')).toBe('push');
    expect(channelToWrite('email', 'push')).toBe('push');
    expect(channelToWrite('off', 'push')).toBe('push');
  });

  it('never narrows Keduanya to Push, and does not rewrite Push', () => {
    expect(channelToWrite('both', 'push')).toBeNull();
    expect(channelToWrite('push', 'push')).toBeNull();
  });
});
