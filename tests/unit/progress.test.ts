import { describe, expect, it } from 'vitest';
import { clampProgress } from '../../src/lib/progress';

describe('clampProgress', () => {
  it('keeps an in-range count', () => {
    expect(clampProgress(3, 5)).toEqual({ shown: 3, total: 5 });
  });
  it('never shows more done than the total', () => {
    expect(clampProgress(6, 5)).toEqual({ shown: 5, total: 5 });
  });
  it('never goes below zero', () => {
    expect(clampProgress(-1, 5)).toEqual({ shown: 0, total: 5 });
    expect(clampProgress(2, -3)).toEqual({ shown: 0, total: 0 });
  });
});
