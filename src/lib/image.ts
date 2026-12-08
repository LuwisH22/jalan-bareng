import { MAX_MEDIA_BYTES } from '../data/types';

export type PhotoMime = 'image/jpeg' | 'image/webp';

export type CompressedImage = { bytes: Uint8Array; mime: PhotoMime; width: number; height: number };

export type Encoder = {
  decode(b: Blob): Promise<{ width: number; height: number; source: unknown }>;
  encode(source: unknown, w: number, h: number, mime: PhotoMime, quality: number): Promise<Blob>;
};

const MESSAGES = {
  decode: 'Foto ini tidak bisa dibaca. Pilih foto JPG atau PNG, atau ambil screenshot fotonya lalu pilih screenshot itu.',
  'too-big': 'Foto ini tidak bisa dikecilkan sampai di bawah 350 KB. Coba potong fotonya dulu.',
} as const;

export class PhotoError extends Error {
  kind: 'decode' | 'too-big';
  constructor(kind: 'decode' | 'too-big') {
    super(MESSAGES[kind]);
    this.name = 'PhotoError';
    this.kind = kind;
  }
}

const QUALITIES = [0.82, 0.72, 0.62, 0.5];
const MIN_EDGE = 640;
const SHRINK = 0.8;

/** Downscaling with high-quality smoothing keeps small receipt text readable. */
function smooth(ctx: { imageSmoothingEnabled: boolean; imageSmoothingQuality: ImageSmoothingQuality }) {
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
}

/** Browser encoder. Redrawing onto a canvas drops all EXIF and GPS metadata. */
export const canvasEncoder: Encoder = {
  async decode(b) {
    const bitmap = await createImageBitmap(b, { imageOrientation: 'from-image' });
    return { width: bitmap.width, height: bitmap.height, source: bitmap };
  },
  async encode(source, w, h, mime, quality) {
    const bitmap = source as ImageBitmap;
    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(w, h);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('no 2d context');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
      smooth(ctx);
      ctx.drawImage(bitmap, 0, 0, w, h);
      return canvas.convertToBlob({ type: mime, quality });
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2d context');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    smooth(ctx);
    ctx.drawImage(bitmap, 0, 0, w, h);
    return new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('toBlob failed'))), mime, quality),
    );
  },
};

function fit(width: number, height: number, edge: number) {
  const scale = Math.min(1, edge / Math.max(width, height));
  return { w: Math.max(1, Math.round(width * scale)), h: Math.max(1, Math.round(height * scale)) };
}

/**
 * Shrinks a photo until it fits `maxBytes`: quality steps first, then a smaller long edge (x0.8),
 * down to 640px. Prefers webp when the browser can encode it, otherwise jpeg.
 */
export async function compressImage(
  file: Blob,
  opts: { maxEdge: number; maxBytes?: number },
  enc: Encoder = canvasEncoder,
): Promise<CompressedImage> {
  const maxBytes = opts.maxBytes ?? MAX_MEDIA_BYTES;
  let decoded: Awaited<ReturnType<Encoder['decode']>>;
  try {
    decoded = await enc.decode(file);
  } catch {
    throw new PhotoError('decode');
  }
  if (!(decoded.width > 0 && decoded.height > 0)) throw new PhotoError('decode');

  let mime: PhotoMime | null = null;
  let edge = Math.min(opts.maxEdge, Math.max(decoded.width, decoded.height));
  for (;;) {
    const { w, h } = fit(decoded.width, decoded.height, edge);
    for (const quality of QUALITIES) {
      let blob: Blob;
      try {
        if (mime === null) {
          const tryWebp = await enc.encode(decoded.source, w, h, 'image/webp', quality);
          if (tryWebp.type === 'image/webp') {
            mime = 'image/webp';
            blob = tryWebp;
          } else {
            mime = 'image/jpeg';
            blob = await enc.encode(decoded.source, w, h, 'image/jpeg', quality);
          }
        } else {
          blob = await enc.encode(decoded.source, w, h, mime, quality);
        }
      } catch {
        throw new PhotoError('decode');
      }
      if (blob.size > 0 && blob.size <= maxBytes) {
        return { bytes: new Uint8Array(await blob.arrayBuffer()), mime, width: w, height: h };
      }
    }
    const next = Math.floor(edge * SHRINK);
    if (next < MIN_EDGE) throw new PhotoError('too-big');
    edge = next;
  }
}
