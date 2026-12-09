import { describe, expect, it } from 'vitest';
import { firstAppearance } from '../../src/ui/motion';

describe('firstAppearance', () => {
  it('is true the first time a key is seen and false after that', () => {
    const seen = new Set<string>();
    expect(firstAppearance(seen, 'route')).toBe(true);
    expect(firstAppearance(seen, 'route')).toBe(false);
    expect(firstAppearance(seen, 'route')).toBe(false);
  });

  it('treats a new key as a first appearance', () => {
    const seen = new Set<string>(['route']);
    expect(firstAppearance(seen, 'receipt')).toBe(true);
    expect(firstAppearance(seen, 'route')).toBe(false);
  });
});
