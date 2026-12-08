import { describe, expect, it } from 'vitest';
import { compressImage, PhotoError, type Encoder } from '../../src/lib/image';

type Call = { w: number; h: number; mime: string; quality: number };

/** Fake encoder: the output size is a function of pixels and quality, so tests control when it fits. */
function fakeEncoder(opts: {
  width: number;
  height: number;
  webp?: boolean;
  size: (call: Call) => number;
  calls?: Call[];
}): Encoder {
  return {
    async decode() {
      return { width: opts.width, height: opts.height, source: {} };
    },
    async encode(_src, w, h, mime, quality) {
      const call = { w, h, mime, quality };
      opts.calls?.push(call);
      const type = mime === 'image/webp' && !opts.webp ? 'image/jpeg' : mime;
      return new Blob([new Uint8Array(opts.size(call))], { type });
    },
  };
}

const file = new Blob(['x'], { type: 'image/jpeg' });

describe('compressImage', () => {
  it('shrinks a 4000x3000 photo to at most 2000 on the long edge', async () => {
    const enc = fakeEncoder({ width: 4000, height: 3000, webp: true, size: () => 1000 });
    const out = await compressImage(file, { maxEdge: 2000 }, enc);
    expect(out.width).toBe(2000);
    expect(out.height).toBe(1500);
    expect(out.bytes.byteLength).toBe(1000);
  });

  it('keeps lowering quality then size until under maxBytes', async () => {
    const calls: Call[] = [];
    // Fits only below 1200px on the long edge and at quality 0.62 or lower.
    const enc = fakeEncoder({
      width: 4000,
      height: 3000,
      webp: true,
      calls,
      size: (c) => (Math.max(c.w, c.h) <= 1280 && c.quality <= 0.62 ? 100 : 999999),
    });
    const out = await compressImage(file, { maxEdge: 2000, maxBytes: 5000 }, enc);
    expect(Math.max(out.width, out.height)).toBeLessThanOrEqual(1280);
    expect(calls.slice(0, 4).map((c) => c.quality)).toEqual([0.82, 0.72, 0.62, 0.5]);
    expect(calls.at(-1)?.quality).toBe(0.62);
    expect(out.bytes.byteLength).toBe(100);
  });

  it('throws PhotoError too-big when even 640px is over the limit', async () => {
    const calls: Call[] = [];
    const enc = fakeEncoder({ width: 4000, height: 3000, webp: true, calls, size: () => 999999 });
    const err = await compressImage(file, { maxEdge: 2000, maxBytes: 5000 }, enc).catch((e) => e);
    expect(err).toBeInstanceOf(PhotoError);
    expect(err.kind).toBe('too-big');
    expect(err.message).toBe('Foto ini tidak bisa dikecilkan sampai di bawah 350 KB. Coba potong fotonya dulu.');
    expect(Math.min(...calls.map((c) => Math.max(c.w, c.h)))).toBeGreaterThanOrEqual(640);
  });

  it('throws PhotoError decode when decode rejects', async () => {
    const enc: Encoder = {
      decode: () => Promise.reject(new Error('nope')),
      encode: () => Promise.reject(new Error('unreachable')),
    };
    const err = await compressImage(file, { maxEdge: 2000 }, enc).catch((e) => e);
    expect(err).toBeInstanceOf(PhotoError);
    expect(err.kind).toBe('decode');
    expect(err.message).toBe(
      'Foto ini tidak bisa dibaca. Pilih foto JPG atau PNG, atau ambil screenshot fotonya lalu pilih screenshot itu.',
    );
  });

  it('prefers webp when the encoder returns webp, else jpeg', async () => {
    const withWebp = await compressImage(
      file,
      { maxEdge: 1600 },
      fakeEncoder({ width: 800, height: 600, webp: true, size: () => 10 }),
    );
    expect(withWebp.mime).toBe('image/webp');
    const withoutWebp = await compressImage(
      file,
      { maxEdge: 1600 },
      fakeEncoder({ width: 800, height: 600, webp: false, size: () => 10 }),
    );
    expect(withoutWebp.mime).toBe('image/jpeg');
  });

  it('does not enlarge a photo smaller than maxEdge', async () => {
    const out = await compressImage(file, { maxEdge: 1600 }, fakeEncoder({ width: 800, height: 600, webp: true, size: () => 10 }));
    expect([out.width, out.height]).toEqual([800, 600]);
  });
});
