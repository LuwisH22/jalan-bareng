// The on-device OCR files the app serves from /ocr/, and where each comes from in node_modules. Shared by
// scripts/copy-ocr-assets.mjs (copies them) and vite.config.ts (their sizes and versions go into the build:
// the download note before a first scan and the service worker's cache name).
import { readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

export const OCR_LANGS = ['ind', 'eng', 'tha'];
export const OCR_CORES = ['tesseract-core-relaxedsimd-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-lstm.wasm.js'];
const DATA = '4.0.0_best_int';
const PACKAGES = ['tesseract.js', 'tesseract.js-core', ...OCR_LANGS.map((l) => `@tesseract.js-data/${l}`)];

/** Every file under public/ocr: `rel` is its path below /ocr/, `from` its source in node_modules. */
export function ocrFiles(root) {
  const require = createRequire(join(resolve(root), 'package.json'));
  const pkgDir = (name) => dirname(require.resolve(`${name}/package.json`));
  return [
    { rel: 'worker.min.js', from: join(pkgDir('tesseract.js'), 'dist', 'worker.min.js') },
    ...OCR_CORES.map((f) => ({ rel: `core/${f}`, from: join(pkgDir('tesseract.js-core'), f) })),
    ...OCR_LANGS.map((l) => ({ rel: `lang/${l}.traineddata.gz`, from: join(pkgDir(`@tesseract.js-data/${l}`), DATA, `${l}.traineddata.gz`) })),
  ];
}

/** Installed versions of the packages the files come from, as one string, e.g. "7.0.0-7.0.0-1.0.0-1.0.0-1.0.0". */
export function ocrVersion(root) {
  const require = createRequire(join(resolve(root), 'package.json'));
  return PACKAGES.map((name) => JSON.parse(readFileSync(require.resolve(`${name}/package.json`), 'utf8')).version).join('-');
}

/** Bytes of each file by `rel`. */
export function ocrSizes(root) {
  return Object.fromEntries(ocrFiles(root).map((f) => [f.rel, statSync(f.from).size]));
}
