// Copies the on-device OCR files from npm packages into public/ocr/, so the app serves them itself and
// nothing is fetched from a CDN at runtime. Runs on postinstall, predev and prebuild; copies only what
// changed. Sources: tesseract.js (worker), tesseract.js-core (LSTM cores, wasm inlined, with and
// without SIMD) and @tesseract.js-data/{ind,eng,tha} (4.0.0_best_int, the LSTM-only data that
// tesseract.js itself uses by default).
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'package.json'));
const out = join(root, 'public', 'ocr');
const pkgDir = (name) => dirname(require.resolve(`${name}/package.json`));

const LANGS = ['ind', 'eng', 'tha'];
const CORES = ['tesseract-core-relaxedsimd-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-lstm.wasm.js'];

const files = [
  [join(pkgDir('tesseract.js'), 'dist', 'worker.min.js'), join(out, 'worker.min.js')],
  ...CORES.map((f) => [join(pkgDir('tesseract.js-core'), f), join(out, 'core', f)]),
  ...LANGS.map((l) => [
    join(pkgDir(`@tesseract.js-data/${l}`), '4.0.0_best_int', `${l}.traineddata.gz`),
    join(out, 'lang', `${l}.traineddata.gz`),
  ]),
];

const wanted = new Set(files.map(([, to]) => to));
let copied = 0;
let total = 0;
for (const [from, to] of files) {
  if (!existsSync(from)) {
    console.error(`copy-ocr-assets: missing ${from}. Run npm install.`);
    process.exit(1);
  }
  const src = statSync(from);
  total += src.size;
  if (existsSync(to) && statSync(to).size === src.size && statSync(to).mtimeMs >= src.mtimeMs) continue;
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
  copied++;
}
// Drop leftovers from an older layout so nothing stale is served.
for (const dir of [out, join(out, 'core'), join(out, 'lang')]) {
  if (!existsSync(dir)) continue;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isFile() && !wanted.has(p)) rmSync(p);
  }
}
console.log(`copy-ocr-assets: ${files.length} files in public/ocr (${(total / 1048576).toFixed(1)} MB), ${copied} copied.`);
