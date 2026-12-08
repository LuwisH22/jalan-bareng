import { describe, expect, it } from 'vitest';
import { attemptEnable, isOfflineFailure, onboardingState, safeNext, type OnboardingInput } from '../../src/onboarding/state';

const fresh: OnboardingInput = {
  uid: 'u1',
  channel: undefined,
  support: 'ok',
  permission: 'default',
  pushUid: null,
  deviceRegistered: false,
  trustedUid: null,
  persistentCacheOn: false,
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
    expect(s).toEqual({ channel: true, push: true, offline: true, done: true, blocker: null });
  });

  it('channel step is done for Push or Keduanya, not for Email or Nonaktif', () => {
    expect(onboardingState({ ...ready, channel: 'push' }).channel).toBe(true);
    expect(onboardingState({ ...ready, channel: 'both' })).toMatchObject({ channel: true, done: true });
    expect(onboardingState({ ...ready, channel: 'email' })).toMatchObject({ channel: false, done: false });
    expect(onboardingState({ ...ready, channel: 'off' })).toMatchObject({ channel: false, done: false });
    expect(onboardingState({ ...ready, channel: undefined }).channel).toBe(false);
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
