import { describe, expect, it } from 'vitest';
import { isPlausibleEmail, normalizeEmail } from '../../src/lib/email';

describe('normalizeEmail', () => {
  it('trims and lowercases so invites match regardless of casing', () => {
    expect(normalizeEmail(' Teman@Gmail.COM ')).toBe('teman@gmail.com');
  });
});

describe('isPlausibleEmail', () => {
  it('accepts normal addresses and rejects obvious typos', () => {
    expect(isPlausibleEmail('teman@gmail.com')).toBe(true);
    expect(isPlausibleEmail('teman@gmail')).toBe(false);
    expect(isPlausibleEmail('teman gmail.com')).toBe(false);
  });
});
