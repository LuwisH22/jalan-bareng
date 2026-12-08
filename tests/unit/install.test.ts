import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { devicePlatform, openInsteadIn } from '../../src/lib/install';
import { onboardingState } from '../../src/onboarding/state';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
const IPHONE_CHROME = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1';
const MAC_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15';
const IPHONE_INSTAGRAM = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 360.0.0.30.109 (iPhone15,2; iOS 18_2; id_ID; id; scale=3.00; 1179x2556; 673428474)';
const IPHONE_FACEBOOK = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/490.0.0.40.107;FBBV/662123456;FBDV/iPhone15,2;FBMD/iPhone;FBSN/iOS;FBSV/18.2;FBSS/3;FBID/phone;FBLC/id_ID;FBOP/5]';
const IPHONE_LINE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.20.0';
const ANDROID_WEBVIEW = 'Mozilla/5.0 (Linux; Android 15; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.81 Mobile Safari/537.36';
const ANDROID_INSTAGRAM = 'Mozilla/5.0 (Linux; Android 15; SM-S921B Build/AP3A.240905.015; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.81 Mobile Safari/537.36 Instagram 360.0.0.52.192 Android';
const SAMSUNG = 'Mozilla/5.0 (Linux; Android 15; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
const WINDOWS_EDGE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';

describe('devicePlatform', () => {
  it('iPhone is ios', () => {
    expect(devicePlatform(IPHONE, 5)).toBe('ios');
  });
  it('iPad presenting a Mac UA with touch is ios', () => {
    expect(devicePlatform(MAC_SAFARI, 5)).toBe('ios');
  });
  it('Android Chrome is android', () => {
    expect(devicePlatform(ANDROID, 5)).toBe('android');
  });
  it('Windows Edge is desktop, even with a touch screen', () => {
    expect(devicePlatform(WINDOWS_EDGE, 0)).toBe('desktop');
    expect(devicePlatform(WINDOWS_EDGE, 10)).toBe('desktop');
  });
  it('Mac Safari without touch is desktop', () => {
    expect(devicePlatform(MAC_SAFARI, 0)).toBe('desktop');
  });
});

describe('openInsteadIn', () => {
  it('sends other iPhone browsers and in-app webviews to Safari, not Safari itself', () => {
    expect(openInsteadIn(IPHONE_CHROME, 'ios')).toBe('safari');
    expect(openInsteadIn(IPHONE_INSTAGRAM, 'ios')).toBe('safari');
    expect(openInsteadIn(IPHONE_FACEBOOK, 'ios')).toBe('safari');
    expect(openInsteadIn(IPHONE_LINE, 'ios')).toBe('safari');
    expect(openInsteadIn(IPHONE, 'ios')).toBeNull();
    expect(openInsteadIn(MAC_SAFARI, 'ios')).toBeNull();
  });
  it('sends Android webviews to Chrome, not Chrome or Samsung Internet', () => {
    expect(openInsteadIn(ANDROID_WEBVIEW, 'android')).toBe('chrome');
    expect(openInsteadIn(ANDROID_INSTAGRAM, 'android')).toBe('chrome');
    expect(openInsteadIn(ANDROID, 'android')).toBeNull();
    expect(openInsteadIn(SAMSUNG, 'android')).toBeNull();
  });
  it('computers are never redirected', () => {
    expect(openInsteadIn(WINDOWS_EDGE, 'desktop')).toBeNull();
  });
});

type FakePrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };
function fakePrompt(outcome: 'accepted' | 'dismissed'): FakePrompt {
  return Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt: async () => undefined,
    userChoice: Promise.resolve({ outcome }),
  });
}

describe('install prompt store', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    vi.stubGlobal('navigator', {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function freshStore() {
    const m = await import('../../src/lib/install');
    m.captureInstallPrompt();
    return m;
  }

  it('a dismissed prompt clears canPrompt, so the menu steps show instead', async () => {
    const m = await freshStore();
    expect(m.canPromptInstall()).toBe(false);
    window.dispatchEvent(fakePrompt('dismissed'));
    expect(m.canPromptInstall()).toBe(true);
    expect(await m.promptInstall()).toBe('dismissed');
    expect(m.canPromptInstall()).toBe(false);
    expect(m.installedThisVisit()).toBe(false);
  });

  it('an accepted prompt marks installed-this-visit but does not complete the install step', async () => {
    const m = await freshStore();
    window.dispatchEvent(fakePrompt('accepted'));
    expect(await m.promptInstall()).toBe('accepted');
    expect(m.installedThisVisit()).toBe(true);
    expect(m.isStandaloneNow()).toBe(false);
    const s = onboardingState({
      uid: 'u1',
      channel: 'push',
      support: 'ok',
      permission: 'granted',
      pushUid: 'u1',
      deviceRegistered: true,
      trustedUid: 'u1',
      persistentCacheOn: true,
      platform: 'android',
      standalone: m.isStandaloneNow(),
    });
    expect(s).toMatchObject({ install: false, step: 'install', done: false });
  });

  it('appinstalled alone only changes the wording', async () => {
    const m = await freshStore();
    window.dispatchEvent(new Event('appinstalled'));
    expect(m.installedThisVisit()).toBe(true);
    expect(m.isStandaloneNow()).toBe(false);
  });
});
