import { describe, expect, it } from 'vitest';
import { clampCrop, cropRect, fitScale, MIN_KEEP, NO_CROP } from '../../src/lib/photoEdit';
import { grayStretch } from '../../src/ocr/prepare';

describe('crop', () => {
  it('keeps the whole photo without a crop', () => {
    expect(cropRect(1000, 2000, NO_CROP)).toEqual({ x: 0, y: 0, w: 1000, h: 2000 });
  });

  it('cuts fractions from each side', () => {
    expect(cropRect(1000, 2000, { top: 0.1, right: 0.2, bottom: 0.25, left: 0.05 })).toEqual({ x: 50, y: 200, w: 750, h: 1300 });
  });

  it('never lets opposite sides meet', () => {
    const c = clampCrop({ top: 0.7, right: -1, bottom: 0.7, left: Number.NaN });
    expect(c.top + c.bottom).toBeCloseTo(1 - MIN_KEEP);
    expect(c.left).toBe(0);
    expect(c.right).toBe(0);
    expect(cropRect(100, 100, { top: 1, right: 1, bottom: 1, left: 1 }).w).toBeGreaterThanOrEqual(1);
  });
});

describe('fitScale', () => {
  it('shrinks to the long edge and grows a small photo at most twice', () => {
    expect(fitScale(4000, 3000, 2000)).toBe(0.5);
    expect(fitScale(600, 800, 2000, 2)).toBe(2);
    expect(fitScale(1500, 1000, 2000, 2)).toBeCloseTo(4 / 3);
  });
});

describe('grayStretch', () => {
  it('turns faded print into black on white', () => {
    // Half light gray paper (200), half mid gray ink (120).
    const px = new Uint8ClampedArray(400 * 4);
    for (let i = 0; i < 400; i++) px.set(i < 200 ? [200, 200, 200, 255] : [120, 120, 120, 255], i * 4);
    grayStretch(px);
    expect([px[0], px[1], px[2], px[3]]).toEqual([255, 255, 255, 255]);
    expect([px[1200], px[1201], px[1202]]).toEqual([0, 0, 0]);
  });

  it('uses luminance for color and leaves a flat image alone', () => {
    const px = new Uint8ClampedArray([255, 0, 0, 255, 255, 0, 0, 255]);
    grayStretch(px);
    expect(px[0]).toBe(76);
    expect(px[1]).toBe(76);
  });
});
