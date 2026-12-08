// Renders scripts/icon.html to the PNG icons the manifest and iOS use. Run: npm run icons
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';

const require = createRequire(import.meta.url);
const font = require.resolve('@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2');
const html = readFileSync('scripts/icon.html', 'utf8').replace(
  '__JAKARTA__',
  `data:font/woff2;base64,${readFileSync(font).toString('base64')}`,
);

const sizes = [
  ['public/icon-512.png', 512],
  ['public/icon-192.png', 192],
  ['public/apple-touch-icon.png', 180],
  ['public/favicon-32.png', 32],
];

const browser = await chromium.launch({ channel: process.env.E2E_CHANNEL ?? 'msedge' });
for (const [file, size] of sizes) {
  const page = await browser.newPage({ viewport: { width: 512, height: 512 }, deviceScaleFactor: size / 512 });
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  await page.locator('.icon').screenshot({ path: file });
  await page.close();
  console.log(`wrote ${file}`);
}
await browser.close();
