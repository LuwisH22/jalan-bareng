/** Turning and cropping a receipt photo before it is used; shared by the preview, the OCR copy and the stored copy. */

/** Fractions of the (rotated) photo cut away from each side by Potong. */
export type Crop = { top: number; right: number; bottom: number; left: number };
export type Rotation = 0 | 90 | 180 | 270;

export const NO_CROP: Crop = { top: 0, right: 0, bottom: 0, left: 0 };
/** At least this much of each side stays, so a crop can never empty the photo. */
export const MIN_KEEP = 0.1;

/** Keeps every side in 0..1 and at least MIN_KEEP of the photo between opposite sides. */
export function clampCrop(c: Crop): Crop {
  const f = (v: number) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
  let { top, right, bottom, left } = { top: f(c.top), right: f(c.right), bottom: f(c.bottom), left: f(c.left) };
  if (top + bottom > 1 - MIN_KEEP) bottom = Math.max(0, 1 - MIN_KEEP - top);
  if (top + bottom > 1 - MIN_KEEP) top = 1 - MIN_KEEP;
  if (left + right > 1 - MIN_KEEP) right = Math.max(0, 1 - MIN_KEEP - left);
  if (left + right > 1 - MIN_KEEP) left = 1 - MIN_KEEP;
  return { top, right, bottom, left };
}

/** The kept rectangle in pixels of a w x h image (after rotation). */
export function cropRect(w: number, h: number, crop: Crop): { x: number; y: number; w: number; h: number } {
  const c = clampCrop(crop);
  const x = Math.round(w * c.left);
  const y = Math.round(h * c.top);
  return { x, y, w: Math.max(1, Math.round(w * (1 - c.right)) - x), h: Math.max(1, Math.round(h * (1 - c.bottom)) - y) };
}

/** Scale that brings the long edge to `edge`, at most `maxUp` times larger. */
export function fitScale(w: number, h: number, edge: number, maxUp = 1): number {
  return Math.min(maxUp, edge / Math.max(w, h));
}

export function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export function toBlob(c: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), type, quality));
}

/**
 * The photo as the person set it up: EXIF orientation applied, turned by `rotation`, cropped, long edge
 * at most `maxEdge`. JPEG at high quality: this copy feeds both the OCR and the stored (compressed) receipt.
 */
export async function renderEdits(file: Blob, rotation: Rotation, crop: Crop, maxEdge = 3000): Promise<Blob> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const turned = rotation === 90 || rotation === 270;
    const rw = turned ? bmp.height : bmp.width;
    const rh = turned ? bmp.width : bmp.height;
    const r = cropRect(rw, rh, crop);
    const s = fitScale(r.w, r.h, maxEdge);
    const out = canvas(Math.max(1, Math.round(r.w * s)), Math.max(1, Math.round(r.h * s)));
    const ctx = out.getContext('2d');
    if (!ctx) throw new Error('no 2d context');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.imageSmoothingQuality = 'high';
    // Draw the rotated photo shifted so the kept rectangle lands at the origin, scaled by s.
    ctx.scale(s, s);
    ctx.translate(-r.x, -r.y);
    ctx.translate(rw / 2, rh / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(bmp, -bmp.width / 2, -bmp.height / 2);
    return await toBlob(out, 'image/jpeg', 0.92);
  } finally {
    bmp.close();
  }
}

