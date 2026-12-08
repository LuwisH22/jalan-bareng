import { describe, expect, it } from 'vitest';
import { classifyPush, type PushEnv } from '../../src/push/support';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
const IPAD_DESKTOP_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';

const full: PushEnv = { configured: true, ua: ANDROID, maxTouchPoints: 5, standalone: false, hasServiceWorker: true, hasPushManager: true, hasNotification: true, sdkSupported: true };

describe('classifyPush', () => {
  it('is not-configured without a VAPID key, before anything else', () => {
    expect(classifyPush({ ...full, configured: false, ua: IPHONE })).toBe('not-configured');
  });
  it('asks iPhone Safari users to add to the Home Screen', () => {
    expect(classifyPush({ ...full, ua: IPHONE, hasPushManager: false, sdkSupported: false })).toBe('ios-needs-install');
  });
  it('treats an iPad presenting a desktop UA with touch as iOS', () => {
    expect(classifyPush({ ...full, ua: IPAD_DESKTOP_UA, maxTouchPoints: 5, hasPushManager: false })).toBe('ios-needs-install');
  });
  it('a desktop Mac without touch is not treated as iOS', () => {
    expect(classifyPush({ ...full, ua: IPAD_DESKTOP_UA, maxTouchPoints: 0 })).toBe('ok');
  });
  it('an installed iPhone app with push support is ok', () => {
    expect(classifyPush({ ...full, ua: IPHONE, standalone: true })).toBe('ok');
  });
  it('is unsupported when the browser lacks push or the SDK says no', () => {
    expect(classifyPush({ ...full, hasPushManager: false })).toBe('unsupported');
    expect(classifyPush({ ...full, sdkSupported: false })).toBe('unsupported');
  });
  it('is ok on a capable Android browser', () => {
    expect(classifyPush(full)).toBe('ok');
  });
});
