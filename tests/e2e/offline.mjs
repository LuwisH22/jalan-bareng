// Offline check against a production build (service worker + persistent cache).
// Run with: npm run test:offline   (needs the auth and firestore emulators)
// It builds its own copy into dist-offline-test with emulator settings, so dist/ stays deployable.
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { build, preview } from 'vite';
import { useEmulatorEnv } from './emulator-env.mjs';

const PORT = 4174;
const BASE = `http://localhost:${PORT}`;
const PASSWORD = 'jalan-bareng-123';
const results = [];

const OUT = 'dist-offline-test';

useEmulatorEnv();
await build({ build: { outDir: OUT, emptyOutDir: true }, mode: 'production', logLevel: 'warn' });
execFileSync(process.execPath, ['scripts/seed.mjs'], { stdio: 'inherit' });
const server = await preview({ build: { outDir: OUT }, preview: { port: PORT, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ channel: process.env.E2E_CHANNEL ?? 'msedge', headless: process.env.HEADED !== '1' });

async function step(name, fn) {
  try {
    await fn();
    results.push(`PASS ${name}`);
  } catch (e) {
    results.push(`FAIL ${name}: ${e.message.split('\n')[0]}`);
    throw e;
  }
}

async function phone(email) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'id-ID', timezoneId: 'Asia/Jakarta' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => results.push(`PAGE ERROR ${e.message}`));
  await page.goto(`${BASE}/masuk`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Kata sandi').fill(PASSWORD);
  await page.getByRole('button', { name: 'Masuk', exact: true }).click();
  await page.getByRole('heading', { name: 'Trip kamu' }).or(page.locator('#trip-title')).first().waitFor();
  // Wait until the service worker controls the page, so an offline reload is served from precache.
  // The worker does not claim open pages (updates wait for the user), so the first page needs one reload.
  await page.evaluate(() => navigator.serviceWorker.ready);
  if (!(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)))) await page.reload();
  if (!(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)))) throw new Error('service worker never took control');
  return { ctx, page };
}

try {
  await step('a trusted device reads the itinerary offline after a reload and saves offline without hanging', async () => {
    const { ctx, page } = await phone('raka@contoh.test');
    await page.goto(`${BASE}/pengaturan`);
    await Promise.all([page.waitForEvent('load'), page.getByLabel(/Simpan data trip di perangkat ini/).check()]);
    await page.getByText('Sedang aktif: data tersimpan di perangkat ini.').waitFor();
    await page.goto(`${BASE}/t/demo-bangkok/jadwal`);
    await page.getByText('Check-in hotel, taruh tas').waitFor();
    await page.goto(`${BASE}/t/demo-bangkok/booking`);
    await page.getByRole('heading', { name: 'Booking' }).waitFor();
    await ctx.setOffline(true);
    await page.goto(`${BASE}/t/demo-bangkok/jadwal`);
    await page.getByText('Check-in hotel, taruh tas').waitFor({ timeout: 15000 });
    await page.getByText(/Offline\. Kamu melihat data terakhir/).waitFor();

    // Saving offline finishes instead of hanging on "Menyimpan".
    await page.goto(`${BASE}/t/demo-bangkok/daftar`);
    await page.getByLabel('Barang baru').fill('Charger cadangan');
    await page.getByRole('button', { name: 'Tambah', exact: true }).first().click();
    await page.getByText('Tersimpan di perangkat ini, dikirim saat sinyal kembali').waitFor({ timeout: 8000 });
    if ((await page.getByLabel('Barang baru').inputValue()) !== '') throw new Error('the form was not cleared');
    await page.getByText('Charger cadangan').waitFor();
    await ctx.close();
  });

  await step('an untrusted device offline says the trip is not saved here, not "no access"', async () => {
    const { ctx, page } = await phone('dewi@contoh.test');
    await page.goto(`${BASE}/t/demo-bangkok/jadwal`);
    await page.getByText('Check-in hotel, taruh tas').waitFor();
    await ctx.setOffline(true);
    // Memory cache only: the offline line warns that unsent changes die with the app.
    await page.getByText(/hilang kalau aplikasi ditutup/).waitFor();
    await page.reload();
    await page.getByRole('heading', { name: 'Trip ini belum tersimpan di perangkat ini' }).waitFor({ timeout: 20000 });
    if (await page.getByText('Kamu sudah tidak punya akses').count()) throw new Error('showed the no-access screen offline');
    await ctx.close();
  });
} finally {
  console.log(results.join('\n'));
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
process.exit(results.some((r) => r.startsWith('FAIL') || r.startsWith('PAGE ERROR')) ? 1 : 0);
