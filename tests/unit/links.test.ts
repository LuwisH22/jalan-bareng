import { describe, expect, it } from 'vitest';
import { isDriveUrl, mapsHref, safeHttpUrl } from '../../src/lib/links';

describe('isDriveUrl', () => {
  it('recognises Drive and Docs links', () => {
    expect(isDriveUrl('https://drive.google.com/file/d/abc/view?usp=sharing')).toBe(true);
    expect(isDriveUrl('https://docs.google.com/document/d/abc')).toBe(true);
    expect(isDriveUrl('https://photos.app.goo.gl/xyz')).toBe(false);
    expect(isDriveUrl('')).toBe(false);
  });
});

describe('mapsHref', () => {
  it('prefers the saved Maps link', () => {
    expect(mapsHref('Bandara', 'https://maps.app.goo.gl/abc')).toBe('https://maps.app.goo.gl/abc');
  });
  it('falls back to a search for the place name', () => {
    expect(mapsHref('Terminal 3 Soekarno-Hatta', '')).toBe('https://www.google.com/maps/search/?api=1&query=Terminal%203%20Soekarno-Hatta');
  });
  it('adds the destination to the search when given', () => {
    expect(mapsHref('Terminal 3', '', 'Tokyo')).toBe('https://www.google.com/maps/search/?api=1&query=Terminal%203%2C%20Tokyo');
  });
  it('lets an explicit link win over the destination', () => {
    expect(mapsHref('Terminal 3', 'https://maps.app.goo.gl/abc', 'Tokyo')).toBe('https://maps.app.goo.gl/abc');
  });
  it('ignores an unsafe saved link and searches instead', () => {
    expect(mapsHref('Bandara', 'javascript:alert(1)')).toBe('https://www.google.com/maps/search/?api=1&query=Bandara');
  });
  it('returns null with nothing to search', () => {
    expect(mapsHref('  ', '', 'Tokyo')).toBeNull();
    expect(mapsHref('  ', '')).toBeNull();
  });
});

describe('safeHttpUrl', () => {
  it('only lets http and https through', () => {
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('https://example.com/a')).toBe('https://example.com/a');
    expect(safeHttpUrl('example.com')).toBeNull();
  });
});
