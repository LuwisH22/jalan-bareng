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
  it('rejects anything that is more than one address, matching the Rules', () => {
    expect(isPlausibleEmail('a@contoh.test,b@contoh.test')).toBe(false);
    expect(isPlausibleEmail('a@contoh.test;b@contoh.test')).toBe(false);
    expect(isPlausibleEmail('Teman <a@contoh.test>')).toBe(false);
    expect(isPlausibleEmail('a,b@contoh.test')).toBe(false);
    expect(isPlausibleEmail('a@contoh.test>')).toBe(false);
    expect(isPlausibleEmail(' a.b+trip@contoh.co.id ')).toBe(true);
  });
});
