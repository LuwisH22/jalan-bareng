// Set by vite.config.ts from scripts/ocr-assets.mjs: installed package versions, and bytes per file.
declare const __OCR_VERSION__: string;
declare const __OCR_SIZES__: Record<string, number>;

/**
 * Where the on-device OCR files live: copied from npm into public/ocr by scripts/copy-ocr-assets.mjs and
 * served by our own Hosting. Never precached; the service worker keeps them in OCR_CACHE after first use.
 * The cache name follows the installed tesseract packages, so an upgrade drops the old files by itself.
 * Kept outside src/ocr so Foto struk can read it without loading anything of the OCR itself.
 */
export const OCR_DIR = 'ocr/';
export const OCR_CACHE = `ocr-tesseract-${__OCR_VERSION__}`;
/** Built chunk name prefix of tesseract.js and src/ocr (see vite.config.ts). */
export const OCR_CHUNK_PREFIX = 'ocr-';
export const OCR_SIZES: Record<string, number> = __OCR_SIZES__;

/** Languages the app ships: Indonesian, English and Thai. */
export type OcrLang = 'ind' | 'eng' | 'tha';

/**
 * Bytes a scan in `langs` still has to download: the worker, one core (the browser picks one; the
 * largest is counted) and each language file, minus whatever `cached` (paths below /ocr/) already holds.
 */
export function ocrDownloadBytes(langs: OcrLang[], cached: ReadonlySet<string>, sizes: Record<string, number> = OCR_SIZES): number {
  const cores = Object.keys(sizes).filter((p) => p.startsWith('core/'));
  let bytes = cached.has('worker.min.js') ? 0 : sizes['worker.min.js'] ?? 0;
  if (!cores.some((p) => cached.has(p))) bytes += Math.max(0, ...cores.map((p) => sizes[p]));
  for (const l of langs) {
    const p = `lang/${l}.traineddata.gz`;
    if (!cached.has(p)) bytes += sizes[p] ?? 0;
  }
  return bytes;
}

/**
 * Whether the service worker may keep a response for an OCR file. Hosting answers a missing file with the
 * app page (index.html, 200), and the OCR cache name only changes with the tesseract versions, so a page
 * stored there would break OCR on that phone for good: only a plain 200 that is not HTML is kept.
 */
export function isCacheableOcrResponse(res: Pick<Response, 'ok' | 'status' | 'headers'>): boolean {
  const type = res.headers.get('content-type') ?? '';
  return res.ok && res.status === 200 && !type.toLowerCase().includes('text/html');
}

/** "7,8 MB", "0,9 MB": one decimal, Indonesian comma. */
export function formatMb(bytes: number): string {
  return `${(bytes / 1048576).toFixed(1).replace('.', ',')} MB`;
}

/**
 * Paths below /ocr/ this device already has in the OCR cache. Does not create the cache and fetches
 * nothing; empty where there is no Cache API (or no service worker has stored anything yet).
 */
export async function cachedOcrFiles(baseUrl: string): Promise<Set<string>> {
  try {
    if (typeof caches === 'undefined' || !(await caches.has(OCR_CACHE))) return new Set();
    const prefix = new URL(`${baseUrl}${OCR_DIR}`, window.location.origin).pathname;
    const keys = await (await caches.open(OCR_CACHE)).keys();
    return new Set(keys.map((r) => new URL(r.url).pathname).filter((p) => p.startsWith(prefix)).map((p) => p.slice(prefix.length)));
  } catch {
    return new Set();
  }
}
