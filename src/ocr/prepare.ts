import { canvas, fitScale, toBlob } from '../lib/photoEdit';

/**
 * Grayscale with a contrast stretch, in place on RGBA pixels: luminance, then the 1st..99th percentile
 * mapped to 0..255 so faded thermal print turns dark on white. A flat image is left gray.
 */
export function grayStretch(px: Uint8ClampedArray): void {
  const n = px.length / 4;
  const hist = new Uint32Array(256);
  for (let i = 0; i < px.length; i += 4) {
    const y = Math.round(0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]);
    px[i] = y;
    hist[y]++;
  }
  const pick = (q: number) => {
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= q * n) return v;
    }
    return 255;
  };
  const lo = pick(0.01);
  const hi = pick(0.99);
  const span = hi - lo;
  for (let i = 0; i < px.length; i += 4) {
    const v = span > 0 ? Math.round(((Math.min(hi, Math.max(lo, px[i])) - lo) * 255) / span) : px[i];
    px[i] = v;
    px[i + 1] = v;
    px[i + 2] = v;
    px[i + 3] = 255;
  }
}

/**
 * A copy made for reading, never stored: orientation from EXIF, long edge about 2000px (small photos
 * up to twice their size), grayscale and a contrast stretch. Lossless PNG so no new artifacts appear.
 */
export async function prepareForOcr(file: File | Blob): Promise<Blob> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const s = fitScale(bmp.width, bmp.height, 2000, 2);
    const out = canvas(Math.max(1, Math.round(bmp.width * s)), Math.max(1, Math.round(bmp.height * s)));
    const ctx = out.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('no 2d context');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, out.width, out.height);
    const img = ctx.getImageData(0, 0, out.width, out.height);
    grayStretch(img.data);
    ctx.putImageData(img, 0, 0);
    return await toBlob(out, 'image/png');
  } finally {
    bmp.close();
  }
}
