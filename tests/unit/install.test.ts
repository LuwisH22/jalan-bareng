import { describe, expect, it } from 'vitest';
import { devicePlatform, isIosOtherBrowser } from '../../src/lib/install';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
const IPHONE_CHROME = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1';
const MAC_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15';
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

describe('isIosOtherBrowser', () => {
  it('flags Chrome on iPhone, not Safari', () => {
    expect(isIosOtherBrowser(IPHONE_CHROME)).toBe(true);
    expect(isIosOtherBrowser(IPHONE)).toBe(false);
    expect(isIosOtherBrowser(MAC_SAFARI)).toBe(false);
  });
});
