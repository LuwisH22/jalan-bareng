import { describe, expect, it } from 'vitest';
import { orderBetween } from '../../src/lib/order';

describe('orderBetween', () => {
  it('starts an empty day at 1000', () => {
    expect(orderBetween(null, null)).toBe(1000);
  });
  it('places between two neighbours', () => {
    expect(orderBetween(1000, 2000)).toBe(1500);
  });
  it('places before the first item', () => {
    expect(orderBetween(null, 1000)).toBe(0);
  });
  it('places after the last item', () => {
    expect(orderBetween(1000, null)).toBe(2000);
  });
  it('still separates very close neighbours', () => {
    const o = orderBetween(1, 1.0000001);
    expect(o).toBeGreaterThan(1);
    expect(o).toBeLessThan(1.0000001);
  });
});
