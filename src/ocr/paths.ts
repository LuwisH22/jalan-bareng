/**
 * Where the on-device OCR files live: copied from npm into public/ocr by scripts/copy-ocr-assets.mjs and
 * served by our own Hosting. Never precached; the service worker keeps them in OCR_CACHE after first use.
 * Bump OCR_CACHE when the tesseract packages change, so phones drop the old files.
 */
export const OCR_DIR = 'ocr/';
export const OCR_CACHE = 'ocr-tesseract-7.0.0';
/** Built chunk name prefix of the tesseract.js library itself (see vite.config.ts). */
export const OCR_CHUNK_PREFIX = 'ocr-';

/** Languages the app ships: Indonesian, English and Thai. */
export type OcrLang = 'ind' | 'eng' | 'tha';
