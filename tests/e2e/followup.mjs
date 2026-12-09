// Follow-up walkthrough against the local emulators, driving the installed Microsoft Edge with phone
// contexts (Android or iPhone user agents). The installed app is emulated with an init script that makes
// matchMedia('(display-mode: standalone)') match and sets navigator.standalone; navigator.share and the
// clipboard are stubbed to record what the page hands over. Covers the status selector, install-first
// onboarding, the WhatsApp group link and messages, app admin roles and trip deletion, and the receipt
// flow with on-device OCR. Prints one PASS/FAIL line per step and saves screenshots to
// docs/screenshots/followup. Prereq: emulators running (npm run emulators).
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { useEmulatorEnv } from './emulator-env.mjs';
import { onboard } from './onboard.mjs';

const PORT = 5177;
const BASE = `http://localhost:${PORT}`;
const PASSWORD = 'jalan-bareng-123';
const FS = 'http://127.0.0.1:8080/v1/projects/demo-jalan-bareng/databases/(default)/documents';
const SHOTS = 'docs/screenshots/followup';
const UA = {
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
};
const GROUP = 'https://chat.whatsapp.com/ContohGrupJalan2026';
const ACCOUNT = '0012345678';
const results = [];
const phones = {};

useEmulatorEnv();
// The OCR files under public/ocr are generated, not committed; `npm run dev` does this in predev.
execFileSync(process.execPath, ['scripts/copy-ocr-assets.mjs'], { stdio: 'inherit' });
execFileSync(process.execPath, ['scripts/seed.mjs'], { stdio: 'inherit' });
mkdirSync(SHOTS, { recursive: true });
const server = await createServer({ server: { port: PORT, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ channel: process.env.E2E_CHANNEL ?? 'msedge', headless: process.env.HEADED !== '1' });

function report(line) {
  results.push(line);
  console.log(line);
}

async function step(name, fn) {
  const t = Date.now();
  try {
    await fn();
    report(`PASS ${name} (${Date.now() - t} ms)`);
  } catch (e) {
    report(`FAIL ${name}: ${e.message.split('\n')[0]}`);
    e.reported = true;
    for (const [label, ph] of Object.entries(phones)) {
      const text = await ph.page.evaluate(() => `${location.href} :: ${document.body.innerText.slice(0, 400)}`).catch(() => '');
      if (text) report(`  ${label}: ${text.replace(/\s+/g, ' ')}`);
    }
    throw e;
  }
}

/**
 * Runs in every document of a phone context before the app. `standalone`: this phone runs the installed
 * app, except in a page whose window.name is 'tab' (a browser tab on the same phone). `denied`: the
 * notification permission reads as denied. navigator.share and the clipboard record their payloads.
 */
function phoneInit({ standalone, denied }) {
  if (standalone && window.name !== 'tab') {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (q) => {
      const mql = real(q);
      if (/display-mode:\s*standalone/.test(q)) Object.defineProperty(mql, 'matches', { configurable: true, get: () => true });
      return mql;
    };
    Object.defineProperty(navigator, 'standalone', { configurable: true, get: () => true });
  }
  if (denied && 'Notification' in window) {
    Object.defineProperty(Notification, 'permission', { configurable: true, get: () => 'denied' });
    Notification.requestPermission = () => Promise.resolve('denied');
  }
  window.__wa = { shared: [], copied: [] };
  Object.defineProperty(navigator, 'share', { configurable: true, value: async (d) => void window.__wa.shared.push(d.text) });
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (t) => void window.__wa.copied.push(t), readText: async () => window.__wa.copied.at(-1) ?? '' },
  });
}

/** A phone context: Android by default, running as the installed app unless `standalone` is false. */
async function newPhone({ ua = UA.android, standalone = true, denied = false, width = 390, permissions = ['notifications'] } = {}) {
  const ctx = await browser.newContext({
    viewport: { width, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'id-ID',
    timezoneId: 'Asia/Jakarta',
    permissions,
    userAgent: ua,
  });
  await ctx.addInitScript(phoneInit, { standalone, denied });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => report(`PAGE ERROR ${e.message}`));
  return { ctx, page };
}

async function signIn(page, email) {
  await page.goto(`${BASE}/masuk`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Kata sandi').fill(PASSWORD);
  await page.getByRole('button', { name: 'Masuk', exact: true }).click();
}

async function login(page, email) {
  await signIn(page, email);
  await onboard(page);
  await page.getByRole('heading', { name: 'Trip kamu' }).or(page.locator('#trip-title')).first().waitFor();
}

const adminHeaders = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };

/** Firestore REST as the emulator owner: for reading facts and placing fixtures, never for checking a refusal. */
async function adminGet(path) {
  const res = await fetch(`${FS}/${path}`, { headers: adminHeaders });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

async function adminStatus(path) {
  return (await fetch(`${FS}/${path}`, { headers: adminHeaders })).status;
}

function fsValue(v) {
  if (v === null) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (Number.isInteger(v)) return { integerValue: String(v) };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(fsValue) } };
  if (v.bytes) return { bytesValue: v.bytes };
  return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fsValue(x)])) } };
}

async function adminPut(path, obj) {
  const res = await fetch(`${FS}/${path}`, { method: 'PATCH', headers: adminHeaders, body: JSON.stringify({ fields: fsValue(obj).mapValue.fields }) });
  if (!res.ok) throw new Error(`put ${path}: ${res.status} ${await res.text()}`);
}

/** Every document path under a document, through every subcollection, including missing parents. */
async function remainingUnder(docPath) {
  const out = [];
  const res = await fetch(`${FS}/${docPath}:listCollectionIds`, { method: 'POST', headers: adminHeaders, body: '{}' });
  if (!res.ok) throw new Error(`listCollectionIds ${docPath}: ${res.status}`);
  const { collectionIds = [] } = await res.json();
  for (const c of collectionIds) {
    const list = await (await fetch(`${FS}/${docPath}/${c}?showMissing=true&pageSize=500`, { headers: adminHeaders })).json();
    for (const d of list.documents ?? []) {
      const p = d.name.split('/documents/')[1];
      out.push(p, ...(await remainingUnder(p)));
    }
  }
  return out;
}

async function uidOf(tripId, email) {
  const list = await adminGet(`trips/${tripId}/members`);
  const doc = list.documents.find((d) => d.fields.email.stringValue === email);
  assert.ok(doc, `${email} is not in ${tripId}`);
  return doc.fields.uid.stringValue;
}

async function docIdBy(collectionPath, field, value) {
  const list = await adminGet(collectionPath);
  const doc = (list.documents ?? []).find((d) => d.fields[field]?.stringValue === value);
  assert.ok(doc, `no ${collectionPath} with ${field} ${value}`);
  return doc.name.split('/').pop();
}

const intMap = (m) => Object.fromEntries(Object.entries(m?.mapValue?.fields ?? {}).map(([k, v]) => [k, Number(v.integerValue)]));

/** Calls the Firestore emulator REST API from the page with the signed-in account's own ID token. */
async function restFromPage(page, method, path, body) {
  return page.evaluate(
    async ({ url, method, body }) => {
      const token = await new Promise((resolve, reject) => {
        const open = indexedDB.open('firebaseLocalStorageDb');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const req = open.result.transaction('firebaseLocalStorage', 'readonly').objectStore('firebaseLocalStorage').getAll();
          req.onsuccess = () => resolve(req.result.find((r) => r.value?.stsTokenManager)?.value.stsTokenManager.accessToken ?? null);
          req.onerror = () => reject(req.error);
        };
      });
      if (!token || token === 'owner') throw new Error('no user ID token in this page');
      const res = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, text: await res.text() };
    },
    { url: `${FS}/${path}`, method, body },
  );
}

/** Waits until nothing is loading, every image has arrived and no toast covers the screen. */
async function settle(page) {
  await page.waitForFunction(
    () =>
      !/Memuat|Memeriksa|Mengecek|Membuka halaman|Mengecilkan|Menyiapkan foto/.test(document.body.innerText) &&
      // A skeleton keeps a hidden Memuat… line, so the text test above waits it out; this says so outright.
      !document.querySelector('.skel') &&
      // The travel loader is hidden (so absent from innerText) for its first 400 ms; wait it out too.
      !document.querySelector('.travel-loader') &&
      [...document.images].every((i) => i.complete) &&
      !document.querySelector('.toast'),
    undefined,
    { timeout: 15000 },
  );
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
}

async function shot(page, name) {
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

async function enabled(locator) {
  await locator.waitFor();
  const handle = await locator.elementHandle();
  await locator.page().waitForFunction((el) => !el.disabled, handle);
}

const rp = (minor) => `Rp${new Intl.NumberFormat('id-ID').format(minor)}`;
const digits = (s) => Number(s.replace(/\D/g, ''));
const wa = (page) => page.evaluate(() => window.__wa);
const resetWa = (page) => page.evaluate(() => Object.assign(window.__wa, { shared: [], copied: [] }));

/** The lines of a WhatsApp text from `first` up to the next blank line. */
function block(lines, first) {
  const i = lines.indexOf(first);
  assert.ok(i >= 0, `no line ${first}`);
  const end = lines.indexOf('', i);
  return lines.slice(i, end === -1 ? undefined : end);
}

const pad = (n) => String(n).padStart(2, '0');
function jakartaDate(offsetDays) {
  const t = new Date(Date.now() + 7 * 3600000 + offsetDays * 86400000);
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** A PNG drawn on a canvas in the page: a cover, an invented receipt, or an unreadable near-blank photo. */
async function drawImage(page, kind) {
  const dataUrl = await page.evaluate((kind) => {
    const c = document.createElement('canvas');
    const g = c.getContext('2d');
    if (kind === 'cover') {
      c.width = 1200;
      c.height = 750;
      g.fillStyle = '#9fb7a8';
      g.fillRect(0, 0, 1200, 750);
      g.fillStyle = '#174a3f';
      g.beginPath();
      g.moveTo(150, 650);
      g.lineTo(600, 180);
      g.lineTo(1050, 650);
      g.fill();
      return c.toDataURL('image/jpeg', 0.9);
    }
    if (kind === 'blank') {
      c.width = 900;
      c.height = 1200;
      g.fillStyle = '#f4f2ee';
      g.fillRect(0, 0, 900, 1200);
      g.fillStyle = '#e6e2da';
      for (let i = 0; i < 400; i++) g.fillRect((i * 97) % 900, (i * 53) % 1200, 3, 3);
      return c.toDataURL('image/png');
    }
    // Invented shop, address and items; no real business, person or phone number.
    c.width = 900;
    c.height = 1200;
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 900, 1200);
    g.fillStyle = '#111111';
    g.textAlign = 'center';
    g.font = 'bold 44px monospace';
    g.fillText('KEDAI CONTOH', 450, 90);
    g.font = '30px monospace';
    g.fillText('Jl. Fiktif No. 1', 450, 140);
    g.textAlign = 'left';
    g.font = '34px monospace';
    const row = (y, left, right) => {
      g.textAlign = 'left';
      g.fillText(left, 60, y);
      g.textAlign = 'right';
      g.fillText(right, 840, y);
    };
    g.fillRect(60, 190, 780, 3);
    row(260, '2 x Nasi Goreng', '100.000');
    row(330, '3 x Es Teh', '30.000');
    row(400, 'Sate Ayam', '40.000');
    g.fillRect(60, 440, 780, 3);
    row(510, 'Subtotal', '170.000');
    row(580, 'Diskon', '-10.000');
    row(650, 'Pajak 10%', '16.000');
    g.font = 'bold 38px monospace';
    row(730, 'TOTAL', '176.000');
    g.textAlign = 'center';
    g.font = '28px monospace';
    g.fillText('Terima kasih', 450, 840);
    return c.toDataURL('image/png');
  }, kind);
  return Buffer.from(dataUrl.split(',')[1], 'base64');
}

/** Picks a photo through the real file chooser of a PhotoField and waits for its preview. */
async function pickCover(page, scope, buffer) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), scope.getByRole('button', { name: 'Pilih foto' }).click()]);
  await chooser.setFiles({ name: 'cover.jpg', mimeType: 'image/jpeg', buffer });
  const preview = scope.locator('.photo-preview');
  await preview.waitFor();
  await page.waitForFunction((img) => img.complete && img.naturalWidth > 0, await preview.elementHandle());
}

const OCR_PATH = /\/ocr\/|tesseract/i;
const isLocal = (url) => {
  const u = new URL(url);
  return !/^https?:$|^wss?:$/.test(u.protocol) || ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
};

const pressed = async (loc) => (await loc.getAttribute('aria-pressed')) === 'true';

try {
  // ---------------------------------------------------------------- onboarding
  await step('onboarding: an Android browser tab stays on Pasang and onboard() refuses it (360px)', async () => {
    const p = await newPhone({ standalone: false, width: 360 });
    await signIn(p.page, 'luar@contoh.test');
    const main = p.page.locator('main.onb[data-step="install"]');
    await main.waitFor();
    assert.equal(await main.getAttribute('data-platform'), 'android');
    assert.equal(await main.getAttribute('data-standalone'), 'false');
    await p.page.getByRole('heading', { name: 'Pasang Jalan Bareng' }).waitFor();
    await p.page.getByText('Pilih Instal aplikasi atau Tambahkan ke layar utama.').waitFor();
    assert.equal(await p.page.getByRole('button', { name: 'Push', exact: true }).count(), 0);
    assert.equal(await p.page.getByRole('button', { name: 'Aktifkan di perangkat ini' }).count(), 0);
    await shot(p.page, '360-onboarding-tab-android');
    await assert.rejects(onboard(p.page), /not running as the installed app/);
    // Any private page sends the tab back to the install step.
    await p.page.goto(`${BASE}/`);
    await p.page.waitForURL(/\/mulai/);
    await p.page.locator('main.onb[data-step="install"]').waitFor();
    await p.ctx.close();
  });

  await step('onboarding: an iPhone Safari tab gets the Home Screen steps (360px)', async () => {
    const p = await newPhone({ ua: UA.iphone, standalone: false, width: 360 });
    await signIn(p.page, 'luar@contoh.test');
    const main = p.page.locator('main.onb[data-step="install"]');
    await main.waitFor();
    assert.equal(await main.getAttribute('data-platform'), 'ios');
    const steps = main.locator('ol.ios-steps > li');
    assert.equal(await steps.count(), 3);
    await steps.nth(0).getByText('Ketuk Bagikan').waitFor();
    await steps.nth(0).getByText('•••').waitFor();
    await steps.nth(1).getByText('Tambah ke Layar Utama').waitFor();
    await steps.nth(1).getByText(/Buka sebagai App Web/).waitFor();
    await steps.nth(2).getByText('Buka dari ikon Jalan Bareng').waitFor();
    // The last step shows the real app icon, loaded from the same file the manifest names.
    const icon = steps.nth(2).locator('img.ios-app-icon');
    assert.equal(await icon.getAttribute('src'), '/icon-192.png');
    assert.ok(await icon.evaluate((img) => img.complete && img.naturalWidth === 192), 'app icon loads');
    // Every row fits the 360px card: no step text is pushed past the right edge.
    const overflow = await main.evaluate((m) => [...m.querySelectorAll('.ios-steps *')].some((e) => e.getBoundingClientRect().right > innerWidth));
    assert.equal(overflow, false);
    await shot(p.page, '360-onboarding-tab-iphone');
    await p.ctx.close();
  });

  const installed = await newPhone({ width: 360 });
  await step('onboarding: the installed app skips Pasang and walks Push, Notifikasi and Simpan data (360px)', async () => {
    const p = installed.page;
    await signIn(p, 'luar@contoh.test');
    const main = p.locator('main.onb[data-step="channel"]');
    await main.waitFor();
    assert.equal(await main.getAttribute('data-standalone'), 'true');
    await p.getByRole('heading', { name: 'Pengingat lewat Push' }).waitFor();
    assert.equal(await p.getByRole('heading', { name: 'Pasang Jalan Bareng' }).count(), 0);
    await shot(p, '360-onboarding-installed');
    await onboard(p);
    await p.getByRole('heading', { name: 'Trip kamu' }).waitFor();
  });

  await step('onboarding: a reload keeps the state and an already set-up phone skips straight through', async () => {
    const p = installed.page;
    const seen = [];
    const track = (f) => f === p.mainFrame() && seen.push(f.url());
    p.on('framenavigated', track);
    await p.reload();
    await p.getByRole('heading', { name: 'Trip kamu' }).waitFor();
    p.off('framenavigated', track);
    assert.ok(!seen.some((u) => u.includes('/mulai')), `went through ${seen.join(', ')}`);
    // Opening the onboarding screen on this phone shows it ready at once.
    await p.goto(`${BASE}/mulai`);
    await p.locator('main.onb[data-step="done"]').waitFor();
    await p.getByRole('heading', { name: 'HP ini sudah siap.' }).waitFor();
    await p.getByRole('button', { name: 'Lanjut', exact: true }).click();
    await p.getByRole('heading', { name: 'Trip kamu' }).waitFor();
    // A second window of the installed app goes straight in too.
    const again = await installed.ctx.newPage();
    await again.goto(`${BASE}/`);
    await again.getByRole('heading', { name: 'Trip kamu' }).waitFor();
    assert.ok(!again.url().includes('/mulai'));
    await again.close();
  });

  await step('onboarding: a browser tab on the same phone stays on Pasang after the installed app finished', async () => {
    const tab = await installed.ctx.newPage();
    await tab.evaluate(() => (window.name = 'tab'));
    await tab.goto(`${BASE}/`);
    await tab.waitForURL(/\/mulai/);
    const main = tab.locator('main.onb[data-step="install"]');
    await main.waitFor();
    assert.equal(await main.getAttribute('data-standalone'), 'false');
    await tab.getByRole('heading', { name: 'Pasang Jalan Bareng' }).waitFor();
    await installed.ctx.close();
  });

  await step('onboarding: a denied permission in the installed app shows the phone recovery text (360px)', async () => {
    const p = await newPhone({ width: 360, permissions: [], denied: true });
    await signIn(p.page, 'luar@contoh.test');
    // luar chose Push in the installed app above; the profile is shared, so this phone starts at the push step.
    await p.page.locator('main.onb[data-step="push"]').waitFor();
    await p.page
      .getByText('Izin notifikasi ditolak. Di Pengaturan HP, buka Notifikasi dan izinkan Jalan Bareng. Setelah itu ketuk Coba lagi.')
      .waitFor();
    await p.page.getByRole('button', { name: 'Coba lagi' }).waitFor();
    assert.equal(await p.page.getByRole('button', { name: 'Aktifkan di perangkat ini' }).count(), 0);
    await shot(p.page, '360-onboarding-denied');
    await p.page.goto(`${BASE}/`);
    await p.page.waitForURL(/\/mulai/);
    await p.ctx.close();
  });

  await step('onboarding: a fresh installed app never shows the channel step to a Keduanya account and keeps Keduanya', async () => {
    const p = await newPhone({ width: 360 });
    // Every value data-step takes on the onboarding root, from the first frame and across the reload of
    // Simpan data; a value replaced within the same task is caught through oldValue.
    await p.ctx.addInitScript(() => {
      const KEY = 'jb.e2e.steps';
      const seen = JSON.parse(sessionStorage.getItem(KEY) ?? '[]');
      const note = (v) => {
        if (v && seen.at(-1) !== v) {
          seen.push(v);
          sessionStorage.setItem(KEY, JSON.stringify(seen));
        }
      };
      new MutationObserver((records) => {
        for (const r of records) {
          if (r.type === 'attributes' && r.target.matches?.('main.onb')) note(r.oldValue);
        }
        note(document.querySelector('main.onb')?.getAttribute('data-step'));
      }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-step'], attributeOldValue: true });
    });
    const uid = await docIdBy('users', 'emailLower', 'keduanya@contoh.test');
    assert.equal((await adminGet(`users/${uid}`)).fields.notifyChannel.stringValue, 'both');
    await signIn(p.page, 'keduanya@contoh.test');
    await onboard(p.page);
    await p.page.getByRole('heading', { name: 'Trip kamu' }).waitFor();
    const steps = await p.page.evaluate(() => JSON.parse(sessionStorage.getItem('jb.e2e.steps') ?? '[]'));
    report(`  data-step values: ${steps.join(' > ')}`);
    assert.ok(steps.includes('push'), `never reached the push step: ${steps.join(', ')}`);
    assert.ok(!steps.includes('channel'), `showed the channel step: ${steps.join(', ')}`);
    assert.equal((await adminGet(`users/${uid}`)).fields.notifyChannel.stringValue, 'both');
    await p.ctx.close();
  });

  await step('onboarding: a computer keeps the three-step list without Pasang', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 }, locale: 'id-ID', timezoneId: 'Asia/Jakarta', permissions: ['notifications'] });
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => report(`PAGE ERROR ${e.message}`));
    await signIn(page, 'luar@contoh.test');
    const main = page.locator('main.onb[data-step="push"]');
    await main.waitFor();
    assert.equal(await main.getAttribute('data-platform'), 'desktop');
    assert.equal(await page.locator('.onb-step').count(), 3);
    assert.equal(await page.getByRole('heading', { name: 'Pasang Jalan Bareng' }).count(), 0);
    await onboard(page);
    await page.getByRole('heading', { name: 'Trip kamu' }).waitFor();
    await ctx.close();
  });

  // ---------------------------------------------------------------- main phones
  const raka = await newPhone();
  phones.raka = raka;
  const requests = [];
  raka.page.on('request', (r) => requests.push(r.url()));

  await step('status selector: Wacana / Fix / Batal fit their content under Status with 44px targets (360px)', async () => {
    const p = raka.page;
    await login(p, 'raka@contoh.test');
    await p.setViewportSize({ width: 360, height: 844 });
    await p.goto(`${BASE}/t/demo-bangkok/jadwal`);
    await p.getByRole('button', { name: 'Kegiatan', exact: true }).click();
    const sheet = p.getByRole('dialog', { name: 'Kegiatan baru' });
    const group = sheet.getByRole('radiogroup', { name: 'Status' });
    await group.scrollIntoViewIfNeeded();
    const box = await group.boundingBox();
    const field = await group.locator('xpath=..').boundingBox();
    const label = await sheet.locator('#i-status-l').boundingBox();
    assert.ok(box.width < field.width * 0.8, `group ${box.width}px of a ${field.width}px row`);
    assert.ok(Math.abs(box.x - label.x) <= 1, `group starts at ${box.x}, label at ${label.x}`);
    const radios = group.getByRole('radio');
    assert.deepEqual(await radios.allTextContents(), ['Wacana', 'Fix', 'Batal']);
    for (const r of await radios.all()) {
      const b = await r.boundingBox();
      assert.ok(b.height >= 44 && b.width >= 44, `${await r.textContent()} is ${b.width}x${b.height}`);
    }
    assert.equal(await group.getByRole('radio', { name: 'Wacana' }).getAttribute('aria-checked'), 'true');
    await group.getByRole('radio', { name: 'Wacana' }).focus();
    await p.keyboard.press('ArrowRight');
    assert.equal(await group.getByRole('radio', { name: 'Fix' }).getAttribute('aria-checked'), 'true');
    assert.equal(await p.evaluate(() => document.activeElement?.textContent), 'Fix');
    const overflow = await sheet.locator('.sheet-body').evaluate((el) => el.scrollWidth - el.clientWidth);
    assert.ok(overflow <= 0, `sheet overflows by ${overflow}px`);
    await shot(p, '360-status-selector');
    await sheet.getByRole('button', { name: 'Batal' }).click();
    await p.setViewportSize({ width: 390, height: 844 });
  });

  const lombok = `${BASE}/t/demo-lombok`;
  await step('group link: the organizer saves a WhatsApp group link in Persiapan, an invalid one is refused', async () => {
    const p = raka.page;
    await p.goto(`${lombok}/persiapan`);
    const card = p.locator('section', { has: p.getByRole('heading', { name: 'Grup WhatsApp' }) });
    await card.getByRole('button', { name: 'Tambah link' }).click();
    await card.getByLabel('Link grup WhatsApp').fill('https://contoh.test/grup');
    await card.getByRole('button', { name: 'Simpan' }).click();
    await card.getByText('Pakai link undangan grup').waitFor();
    assert.equal(await card.getByLabel('Link grup WhatsApp').getAttribute('aria-invalid'), 'true');
    await card.getByLabel('Link grup WhatsApp').fill(`${GROUP}?mode=ac_t`);
    await card.getByRole('button', { name: 'Simpan' }).click();
    const open = p.getByRole('link', { name: 'Buka grup' });
    await open.waitFor();
    assert.equal(await open.getAttribute('href'), GROUP);
    const trip = await adminGet('trips/demo-lombok');
    assert.equal(trip.fields.whatsappUrl.stringValue, GROUP);
    await card.scrollIntoViewIfNeeded();
    await shot(p, '390-group-link-manager');
  });

  const dewi = await newPhone();
  phones.dewi = dewi;
  await step('group link: the member gets Buka grup and cannot set it, in the UI or by a direct write', async () => {
    const p = dewi.page;
    await login(p, 'dewi@contoh.test');
    await p.goto(`${lombok}/persiapan`);
    const card = p.locator('section', { has: p.getByRole('heading', { name: 'Grup WhatsApp' }) });
    const open = card.getByRole('link', { name: 'Buka grup' });
    await open.waitFor();
    assert.equal(await open.getAttribute('href'), GROUP);
    assert.equal(await card.getByRole('button').count(), 0);
    assert.equal(await p.locator('#wa-url').count(), 0);
    const set = await restFromPage(p, 'PATCH', 'trips/demo-lombok?updateMask.fieldPaths=whatsappUrl', {
      fields: { whatsappUrl: { stringValue: 'https://chat.whatsapp.com/GrupLainContoh77' } },
    });
    assert.equal(set.status, 403, `set: ${set.status} ${set.text.slice(0, 120)}`);
    const clear = await restFromPage(p, 'PATCH', 'trips/demo-lombok?updateMask.fieldPaths=whatsappUrl', { fields: {} });
    assert.equal(clear.status, 403, `clear: ${clear.status}`);
    assert.equal((await adminGet('trips/demo-lombok')).fields.whatsappUrl.stringValue, GROUP);
    await card.scrollIntoViewIfNeeded();
    await shot(p, '390-group-link-member');
  });

  await step('WhatsApp: Bagikan update trip lists saved obligations with (lunas) and no account number', async () => {
    const p = raka.page;
    await p.goto(`${lombok}/persiapan`);
    await p.getByRole('button', { name: 'Tandai lunas: Dewi, Villa Senggigi' }).click();
    await p.getByRole('button', { name: 'Batalkan lunas: Dewi, Villa Senggigi' }).waitFor();
    await p.getByRole('button', { name: '+ Booking' }).click();
    const sheet = p.getByRole('dialog', { name: 'Booking baru' });
    await sheet.getByLabel('Judul').fill('Tiket kapal Gili');
    await sheet.getByLabel('Jenis').selectOption('ferry');
    for (const who of ['Dewi', 'Sari']) assert.ok(await pressed(sheet.getByRole('button', { name: who, exact: true })), `${who} not selected`);
    await sheet.getByLabel('Jumlah per orang').fill('350.000');
    await sheet.getByLabel('Nomor rekening').fill('0081234567');
    await sheet.getByRole('button', { name: 'Simpan' }).click();
    await sheet.waitFor({ state: 'hidden' });
    await resetWa(p);
    await p.locator('.share-offer').getByRole('button', { name: 'Bagikan update trip' }).click();
    const share = p.getByRole('dialog', { name: 'Bagikan update trip' });
    const text = await share.locator('.wa-preview').textContent();
    const lines = text.split('\n');
    assert.equal(lines[0], '🧳 *LOMBOK BARENG · UPDATE BOOKING*');
    assert.match(lines[1], /^Lombok · \S+ \d{1,2} \S+ sampai \S+ \d{1,2} \S+$/);
    assert.match(lines[2], /^Kumpul: \S/);
    assert.deepEqual(block(lines, '*Villa Senggigi*'), ['*Villa Senggigi*', 'Dibayar oleh Raka', '- Dewi : Rp1.250.000 (lunas)']);
    const gili = block(lines, '*Tiket kapal Gili*');
    assert.equal(gili[1], 'Dibayar oleh Raka');
    assert.deepEqual(gili.slice(2).sort(), ['- Dewi : Rp350.000', '- Sari : Rp350.000']);
    for (const bad of ['0081234567', '@', 'contoh.test', 'drive.google', 'undangan']) assert.ok(!text.includes(bad), `update carries ${bad}`);
    assert.equal(await share.getByRole('link', { name: 'Buka grup' }).getAttribute('href'), GROUP);
    await share.getByRole('button', { name: 'Bagikan', exact: true }).click();
    await share.getByRole('button', { name: 'Salin pesan' }).click();
    await share.getByText('Tersalin', { exact: false }).waitFor();
    assert.deepEqual(await wa(p), { shared: [text], copied: [text] });
    await shot(p, '390-booking-update-share');
    await share.getByRole('button', { name: 'Tutup' }).click();
  });

  await step('Booking payments: Dewi pays Raka once for both bookings, shares the recap, and Raka marks both Lunas in one go', async () => {
    const r = raka.page;
    const d = dewi.page;
    // Villa open again: Dewi now owes Raka for two bookings, both to the same account.
    await r.goto(`${lombok}/persiapan`);
    r.once('dialog', (dlg) => void dlg.accept());
    await r.getByRole('button', { name: 'Batalkan lunas: Dewi, Villa Senggigi' }).click();
    await r.getByRole('button', { name: 'Tandai lunas: Dewi, Villa Senggigi' }).waitFor();

    await d.goto(lombok);
    const dues = d.locator('section', { has: d.getByRole('heading', { name: 'Yang harus kamu bayar' }) });
    const row = dues.locator('li.dues-group');
    await row.getByRole('button', { name: /^Bayar ke Raka · Rp\s?1\.600\.000$/ }).waitFor({ timeout: 10000 });
    assert.equal(await row.count(), 1, 'one transfer to Raka');
    await row.getByText('Rincian 2 booking').click();
    assert.deepEqual(await row.locator('.pay-items .grow').allTextContents(), ['Tiket kapal Gili', 'Villa Senggigi']);
    await dues.scrollIntoViewIfNeeded();
    await shot(d, '390-dues-grouped');
    await row.getByRole('button', { name: /^Bayar ke Raka/ }).click();
    const pay = d.getByRole('dialog', { name: 'Bayar ke Raka' });
    await pay.locator('.pay-account').getByText('0081234567').waitFor();
    assert.equal(await pay.locator('.pay-account').count(), 1);
    assert.match(await pay.textContent(), /Transfer Rp\s?1\.600\.000 ke Raka untuk 2 booking/);
    await pay.getByRole('button', { name: 'Tutup' }).click();
    await pay.waitFor({ state: 'hidden' });

    await resetWa(d);
    await dues.getByRole('button', { name: 'Bagikan ke WhatsApp' }).click();
    const share = d.getByRole('dialog', { name: 'Rekap booking' });
    const text = await share.locator('.wa-preview').textContent();
    assert.deepEqual(text.split('\n'), [
      '*REKAP BOOKING*',
      'Lombok bareng',
      '',
      '*Dewi → Raka*',
      '- Tiket kapal Gili — Rp350.000',
      '- Villa Senggigi — Rp1.250.000',
      '',
      '*Total transfer: Rp1.600.000*',
    ]);
    await share.getByRole('button', { name: 'Bagikan ke WhatsApp' }).click();
    assert.deepEqual((await wa(d)).shared, [text]);
    await shot(d, '390-booking-recap-share');
    await share.getByRole('button', { name: 'Tutup' }).click();

    // Raka on Home: Per orang, Dewi's transfer, confirm with the bookings and the total listed.
    await r.goto(lombok);
    const pays = r.locator('section', { has: r.getByRole('heading', { name: 'Pembayaran booking' }) });
    const recap = await (async () => {
      await resetWa(r);
      await pays.getByRole('button', { name: 'Bagikan ke WhatsApp' }).click();
      const sh = r.getByRole('dialog', { name: 'Rekap booking' });
      const t = await sh.locator('.wa-preview').textContent();
      await sh.getByRole('button', { name: 'Tutup' }).click();
      return t;
    })();
    assert.ok(recap.includes(['*Dewi → Raka*', '- Tiket kapal Gili — Rp350.000', '- Villa Senggigi — Rp1.250.000', '', '*Total transfer: Rp1.600.000*'].join('\n')));
    assert.ok(recap.includes(['*Sari → Raka*', '- Tiket kapal Gili — Rp350.000', '', '*Total transfer: Rp350.000*'].join('\n')));
    assert.ok(!recap.includes('0081234567'), 'recap carries the account number');

    await pays.getByRole('button', { name: 'Tandai semua lunas: Dewi ke Raka' }).click();
    const confirm = r.getByRole('dialog', { name: 'Tandai lunas sekaligus' });
    assert.deepEqual(await confirm.locator('.pay-items .grow').allTextContents(), ['Tiket kapal Gili', 'Villa Senggigi']);
    assert.match(await confirm.locator('.pay-items-total').textContent(), /Total\s*Rp\s?1\.600\.000/);
    await shot(r, '390-bulk-paid-confirm');
    await confirm.getByRole('button', { name: 'Tandai 2 booking lunas' }).click();
    await confirm.waitFor({ state: 'hidden' });
    await dues.locator('.dues-total').getByText('Semua sudah lunas').waitFor({ timeout: 10000 });
    assert.equal(await dues.getByRole('button', { name: /^Bayar ke/ }).count(), 0);
    // Sari's share of Gili was not part of Dewi's transfer.
    await pays.getByRole('button', { name: 'Tandai semua lunas: Sari ke Raka' }).waitFor();

    // A partial payment: one share back to Belum, and Dewi's total follows live.
    const dewiT = pays.locator('section[aria-label="Dewi"] .pay-transfer');
    await dewiT.getByText('Rincian 2 booking').click();
    r.once('dialog', (dlg) => void dlg.accept());
    await dewiT.getByRole('button', { name: 'Batalkan lunas: Dewi, Tiket kapal Gili' }).click();
    await row.getByRole('button', { name: /^Bayar ke Raka · Rp\s?350\.000$/ }).waitFor({ timeout: 10000 });
    await row.getByText(/sisa Rp\s?350\.000/).waitFor();
    await dewiT.getByText(/Sisa Rp\s?350\.000/).waitFor();
    await dewiT.scrollIntoViewIfNeeded();
    await shot(r, '390-transfer-partial');

    // A saved booking's details go to WhatsApp from the Booking tab, one fact per line, no links.
    await d.goto(`${lombok}/booking`);
    await d.locator('.booking-main', { hasText: 'Villa Senggigi' }).click();
    await d.getByRole('dialog', { name: 'Villa Senggigi' }).getByRole('button', { name: 'Bagikan ke WhatsApp' }).click();
    const detail = d.getByRole('dialog', { name: 'Bagikan ke WhatsApp' });
    const lines = (await detail.locator('.wa-preview').textContent()).split('\n');
    assert.deepEqual(lines.slice(0, 6), ['*DETAIL BOOKING*', 'Lombok bareng', '', '*Villa Senggigi*', 'Penginapan', 'Kode booking: SGG-2412']);
    assert.ok(lines.some((l) => /^Check-in: \S/.test(l)), 'check-in line');
    assert.ok(lines.includes('Alamat: Senggigi, Lombok Barat'));
    assert.deepEqual(block(lines, '*Pembagian · dibayar Raka*'), [
      '*Pembagian · dibayar Raka*',
      '- Dewi — Rp1.250.000 (lunas)',
      '- Raka — Rp1.250.000 (yang bayar)',
    ]);
    assert.equal(lines.at(-1), '*Total: Rp2.500.000*');
    await detail.getByRole('button', { name: 'Tutup' }).click();
  });

  /** Isi manual in Patungan: title, amount, who is out, and optional custom shares, bank and account. */
  async function addManual(p, { title, amount, without = [], custom = null, bank = '', account = '' }) {
    await p.getByRole('button', { name: 'Tambah pengeluaran', exact: true }).click();
    await p.getByRole('dialog', { name: 'Tambah pengeluaran' }).getByRole('button', { name: /Isi manual/ }).click();
    const sheet = p.getByRole('dialog', { name: 'Catat pengeluaran' });
    await sheet.getByLabel('Nama pengeluaran').fill(title);
    await sheet.getByLabel('Jumlah').fill(amount);
    for (const who of without) await sheet.getByRole('button', { name: who, exact: true }).click();
    if (custom) {
      await sheet.getByRole('radio', { name: 'Pembagian' }).click();
      for (const [who, v] of Object.entries(custom)) await sheet.getByLabel(`Bagian ${who}`).fill(v);
      await sheet.getByText('Pas dengan jumlah.').waitFor();
    }
    if (bank) await sheet.getByLabel('Bank').fill(bank);
    if (account) await sheet.getByLabel('Nomor rekening').fill(account);
    await sheet.getByRole('button', { name: 'Simpan' }).click();
    await sheet.waitFor({ state: 'hidden' });
  }

  async function openShareFor(p, title) {
    await p.locator('.expense-row', { hasText: title }).click();
    await p.getByRole('dialog', { name: title }).getByRole('button', { name: 'Bagikan ke WhatsApp' }).click();
    const share = p.getByRole('dialog', { name: 'Bagikan ke WhatsApp' });
    await enabled(share.getByRole('button', { name: 'Bagikan ringkasan' }));
    return share;
  }

  let rakaL = '';
  let dewiL = '';
  let sariL = '';
  await step('WhatsApp: a custom split summary has the exact saved shares, the number goes out alone as a second share', async () => {
    const p = raka.page;
    rakaL = await uidOf('demo-lombok', 'raka@contoh.test');
    dewiL = await uidOf('demo-lombok', 'dewi@contoh.test');
    sariL = await uidOf('demo-lombok', 'admin@contoh.test');
    const names = { [rakaL]: 'Raka', [dewiL]: 'Dewi', [sariL]: 'Sari' };
    await p.goto(`${lombok}/patungan`);
    await addManual(p, { title: 'Sewa mobil', amount: '250.000', without: ['Sari'], custom: { Raka: '100.000', Dewi: '150.000' }, bank: 'Bank Contoh', account: ACCOUNT });
    const id = await docIdBy('trips/demo-lombok/expenses', 'title', 'Sewa mobil');
    const e = (await adminGet(`trips/demo-lombok/expenses/${id}`)).fields;
    assert.deepEqual(intMap(e.shares), { [rakaL]: 100000, [dewiL]: 150000 });
    const pay = await adminGet(`trips/demo-lombok/expenses/${id}/private/pay`);
    assert.deepEqual(pay.fields, { account: { stringValue: ACCOUNT }, bank: { stringValue: 'Bank Contoh' } });

    await resetWa(p);
    await p.locator('.share-offer').getByRole('button', { name: 'Bagikan ke WhatsApp' }).click();
    const share = p.getByRole('dialog', { name: 'Bagikan ke WhatsApp' });
    const number = share.getByRole('region', { name: 'Nomor rekening' });
    await number.waitFor();
    const summary = await share.getByRole('region', { name: 'Ringkasan' }).locator('.wa-preview').textContent();
    const date = summary.split('\n')[1].match(/^\*Sewa mobil\* · (\S+ \d{1,2} \S+)$/)?.[1];
    assert.ok(date, `date line: ${summary.split('\n')[1]}`);
    const participants = e.participants.arrayValue.values.map((v) => v.stringValue);
    assert.equal(
      summary,
      [
        '💸 *LOMBOK BARENG · PENGELUARAN BARU*',
        `*Sewa mobil* · ${date}`,
        'Total Rp250.000 · Dibayar oleh Raka',
        '',
        '*Pembagian*',
        ...participants.map((uid) => `- ${names[uid]} : ${rp(intMap(e.shares)[uid])}`),
        '',
        'Transfer ke Raka · Bank Contoh',
      ].join('\n'),
    );
    assert.ok(!summary.includes(ACCOUNT), 'the summary carries the account number');
    assert.equal(await number.locator('.wa-preview').textContent(), ACCOUNT);
    await share.getByRole('button', { name: 'Bagikan ringkasan' }).click();
    await number.getByRole('button', { name: 'Bagikan nomor rekening' }).click();
    await number.getByRole('button', { name: 'Salin nomor rekening' }).click();
    await number.getByText('Nomor rekening disalin', { exact: true }).waitFor();
    const calls = await wa(p);
    assert.deepEqual(calls.shared, [summary, ACCOUNT], 'two separate share calls');
    assert.deepEqual(calls.copied, [ACCOUNT]);
    await share.locator('.sheet-body').evaluate((el) => el.scrollTo(0, 0));
    await shot(p, '390-expense-share');
    await share.getByRole('button', { name: 'Tutup' }).click();
    await share.waitFor({ state: 'hidden' });
  });

  await step('WhatsApp: equal rounding matches the saved shares; an account without a bank gets no account actions', async () => {
    const p = raka.page;
    const names = { [rakaL]: 'Raka', [dewiL]: 'Dewi', [sariL]: 'Sari' };
    await addManual(p, { title: 'Tiket masuk pantai', amount: '100.000', account: ACCOUNT });
    const id = await docIdBy('trips/demo-lombok/expenses', 'title', 'Tiket masuk pantai');
    const e = (await adminGet(`trips/demo-lombok/expenses/${id}`)).fields;
    const shares = intMap(e.shares);
    assert.equal(Object.values(shares).reduce((a, b) => a + b, 0), 100000);
    assert.deepEqual(Object.values(shares).sort(), [33333, 33333, 33334]);
    const share = await openShareFor(p, 'Tiket masuk pantai');
    const summary = await share.locator('.wa-preview').first().textContent();
    const participants = e.participants.arrayValue.values.map((v) => v.stringValue);
    assert.deepEqual(
      summary.split('\n').filter((l) => l.startsWith('- ')),
      participants.map((uid) => `- ${names[uid]} : ${rp(shares[uid])}`),
    );
    assert.ok(!summary.includes('Transfer') && !summary.includes(ACCOUNT));
    assert.equal(await share.getByRole('region', { name: 'Nomor rekening' }).count(), 0);
    await share.getByRole('button', { name: 'Tutup' }).click();
    await share.waitFor({ state: 'hidden' });
  });

  const sari = await newPhone();
  phones.sari = sari;
  await step('WhatsApp: a member without access to the pay detail gets the summary only; a participant gets the number', async () => {
    const p = sari.page;
    await login(p, 'admin@contoh.test');
    await p.goto(`${lombok}/patungan`);
    const share = await openShareFor(p, 'Sewa mobil');
    const text = await share.locator('.wa-preview').first().textContent();
    assert.match(text, /^- Dewi : Rp150\.000$/m);
    assert.ok(!text.includes('Transfer') && !text.includes(ACCOUNT));
    assert.equal(await share.getByRole('region', { name: 'Nomor rekening' }).count(), 0);
    await share.getByRole('button', { name: 'Tutup' }).click();
    const id = await docIdBy('trips/demo-lombok/expenses', 'title', 'Sewa mobil');
    const refused = await restFromPage(p, 'GET', `trips/demo-lombok/expenses/${id}/private/pay`);
    assert.equal(refused.status, 403, `pay read by an outsider: ${refused.status}`);

    await dewi.page.goto(`${lombok}/patungan`);
    const mine = await openShareFor(dewi.page, 'Sewa mobil');
    await mine.getByRole('region', { name: 'Nomor rekening' }).getByText(ACCOUNT, { exact: true }).waitFor();
    await mine.getByRole('button', { name: 'Tutup' }).click();
  });

  // ---------------------------------------------------------------- app admin
  /** Admin aplikasi: the Admin or Member button for one account. */
  async function setAppRole(p, who, role) {
    if (!p.url().endsWith('/admin')) {
      await p.getByRole('button', { name: 'Akun dan pengaturan' }).click();
      await p.getByRole('menuitem', { name: 'Admin aplikasi' }).click();
      await p.getByRole('heading', { name: 'Admin aplikasi' }).waitFor();
    }
    const btn = p.getByRole('group', { name: `Hak ${who}` }).getByRole('button', { name: role, exact: true });
    await btn.click();
    await p.waitForFunction((el) => el.getAttribute('aria-pressed') === 'true', await btn.elementHandle());
  }

  let dewiUid = '';
  await step('app admin: Raka makes Dewi an Admin and Buat trip appears for her live', async () => {
    dewiUid = dewiL;
    await dewi.page.goto(`${BASE}/?pilih=1`);
    await dewi.page.getByRole('heading', { name: 'Trip kamu' }).waitFor();
    await dewi.page.locator('.trip-card').first().waitFor();
    assert.equal(await dewi.page.getByRole('link', { name: 'Buat trip' }).count(), 0);
    await raka.page.goto(`${BASE}/?pilih=1`);
    await setAppRole(raka.page, 'Dewi', 'Admin');
    await dewi.page.getByRole('link', { name: 'Buat trip' }).waitFor({ timeout: 10000 });
    assert.equal(await adminStatus(`organizers/${dewiUid}`), 200);
    // Raka's own row can't be changed there.
    assert.equal(await raka.page.getByRole('group', { name: 'Hak Raka' }).count(), 0);
    await raka.page.getByText('Akunmu sendiri tidak bisa diubah di sini.').waitFor();
    await shot(raka.page, '390-admin-app');
  });

  /** Dewi creates a throwaway trip; fixtures with private docs are placed under it by the emulator owner. */
  async function throwawayTrip(name, withCover) {
    const p = dewi.page;
    await p.goto(`${BASE}/trip-baru`);
    await p.getByLabel('Nama trip').fill(name);
    await p.getByLabel('Tujuan trip').fill('Bandung');
    await p.getByLabel('Hari pertama').fill(jakartaDate(30));
    await p.getByLabel('Hari terakhir').fill(jakartaDate(32));
    await p.getByLabel('Nama tempat titik kumpul').fill('Stasiun contoh');
    await p.getByLabel('Tanggal titik kumpul').fill(jakartaDate(30));
    await p.getByLabel('Jam titik kumpul').fill('08:00');
    if (withCover) await pickCover(p, p.locator('form'), await drawImage(p, 'cover'));
    await p.getByRole('button', { name: 'Buat trip' }).click();
    await p.waitForURL(/\/t\/[^/]+\/persiapan$/);
    const id = p.url().match(/\/t\/([^/]+)\/persiapan$/)[1];
    await p.goto(`${BASE}/?pilih=1`);
    const sariUid = await uidOf('demo-lombok', 'admin@contoh.test');
    const now = new Date();
    const t = `trips/${id}`;
    await adminPut(`${t}/members/${sariUid}`, {
      uid: sariUid, email: 'admin@contoh.test', displayName: 'Sari', role: 'member', rsvp: 'tentatif', checkin: null, checkinAt: null, joinedAt: now, inviteId: null,
    });
    await adminPut(`${t}/items/uji`, { title: 'Makan malam uji', date: jakartaDate(30), status: 'wacana', order: 1, createdBy: dewiUid, updatedAt: now });
    await adminPut(`${t}/items/uji/comments/c1`, { authorUid: sariUid, authorName: 'Sari', text: 'Ikut', at: now });
    await adminPut(`${t}/polls/p1`, { question: 'Berangkat jam?', options: ['07:00', '08:00'], createdBy: dewiUid, createdAt: now });
    await adminPut(`${t}/polls/p1/votes/${sariUid}`, { choice: 0, at: now });
    await adminPut(`${t}/bookings/b1`, {
      type: 'train', title: 'Kereta uji', ref: '', startAt: null, endAt: null, checkInAt: null, tz: 'Asia/Jakarta', address: '', mapsUrl: '', driveUrl: '', notes: '',
      forUids: [dewiUid, sariUid], createdBy: dewiUid, required: true, payerUid: dewiUid, currency: 'IDR', shares: { [dewiUid]: 150000, [sariUid]: 150000 }, paid: {}, updatedAt: now,
    });
    await adminPut(`${t}/bookings/b1/private/pay`, { account: ACCOUNT, note: 'Bank Contoh' });
    await adminPut(`${t}/expenses/e1`, {
      title: 'Bensin uji', category: 'Transportasi', amountMinor: 100000, currency: 'IDR', payerUid: dewiUid, participants: [dewiUid, sariUid],
      shares: { [dewiUid]: 50000, [sariUid]: 50000 }, splitMode: 'equal', date: jakartaDate(30), createdBy: dewiUid, createdAt: now, updatedAt: now, version: 1,
      hasReceipt: true, hasAccount: true,
    });
    await adminPut(`${t}/expenses/e1/private/pay`, { account: ACCOUNT, bank: 'Bank Contoh' });
    await adminPut(`${t}/expenses/e1/private/receipt`, { data: { bytes: 'AAEC' }, mime: 'image/jpeg', width: 1, height: 1, size: 3, updatedBy: dewiUid, updatedAt: now });
    await adminPut(`${t}/expenses/e1/private/items`, { lines: [], adjustments: [], assignments: [] });
    await adminPut(`${t}/invites/inv1`, { emailLower: 'luar@contoh.test', role: 'member', createdBy: dewiUid, createdAt: now });
    const before = await remainingUnder(t);
    for (const must of [`${t}/expenses/e1/private/pay`, `${t}/expenses/e1/private/receipt`, `${t}/expenses/e1/private/items`, `${t}/bookings/b1/private/pay`]) {
      assert.ok(before.includes(must), `fixture missing ${must}`);
    }
    if (withCover) assert.ok(before.includes(`${t}/media/cover`), 'cover missing');
    return { id, before: before.length };
  }

  async function assertGone(id) {
    assert.equal(await adminStatus(`trips/${id}`), 404, 'trip doc still there');
    const left = await remainingUnder(`trips/${id}`);
    assert.deepEqual(left, [], `left under trips/${id}: ${left.join(', ')}`);
    for (const p of ['expenses/e1/private/pay', 'expenses/e1/private/receipt', 'expenses/e1/private/items', 'bookings/b1/private/pay', 'media/cover']) {
      assert.equal(await adminStatus(`trips/${id}/${p}`), 404, `${p} still there`);
    }
  }

  await step('app admin: Raka deletes a throwaway trip of Dewi after typing its name; it is marked first and nothing is left', async () => {
    const name = 'Uji hapus satu';
    const { id, before } = await throwawayTrip(name, true);
    const p = raka.page;
    const row = p.getByRole('button', { name: `Hapus trip ${name}` });
    await row.click();
    const sheet = p.getByRole('dialog', { name: 'Hapus trip' });
    await sheet.getByLabel('Nama trip').fill('Uji hapus');
    assert.equal(await sheet.getByRole('button', { name: 'Hapus trip', exact: true }).isDisabled(), true);
    await sheet.getByLabel('Nama trip').fill(name.toUpperCase());
    await enabled(sheet.getByRole('button', { name: 'Hapus trip', exact: true }));
    await p.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
    await shot(p, '390-delete-trip');
    // Watches the trip doc while the deletion runs: it must carry deleting: true before it goes.
    const seen = [];
    let watching = true;
    const watcher = (async () => {
      while (watching) {
        const res = await fetch(`${FS}/trips/${id}`, { headers: adminHeaders });
        if (res.status === 404) {
          seen.push('gone');
          break;
        }
        seen.push((await res.json()).fields.deleting?.booleanValue === true ? 'deleting' : 'plain');
        await new Promise((r) => setTimeout(r, 10));
      }
    })();
    await sheet.getByRole('button', { name: 'Hapus trip', exact: true }).click();
    await sheet.waitFor({ state: 'hidden', timeout: 30000 });
    await row.waitFor({ state: 'detached' });
    await Promise.race([watcher, new Promise((r) => setTimeout(r, 5000))]);
    watching = false;
    assert.equal(seen.at(-1), 'gone', `watch ended with ${seen.at(-1)}`);
    assert.ok(seen.includes('deleting'), `never saw deleting: true (${[...new Set(seen)].join(', ')})`);
    assert.ok(seen.indexOf('deleting') > -1 && !seen.slice(seen.indexOf('deleting')).includes('plain'));
    await assertGone(id);
    report(`  deleted ${before} docs under trips/${id}, REST finds none left`);
  });

  await step('app admin: a stopped deletion shows Trip ini sedang dihapus to members, Lanjutkan hapus finishes it', async () => {
    const name = 'Uji hapus dua';
    const { id } = await throwawayTrip(name, false);
    // What a deletion that stopped halfway leaves: the marker set, the content still there.
    await adminPut(`trips/${id}?updateMask.fieldPaths=deleting`, { deleting: true });
    await sari.page.goto(`${BASE}/t/${id}`);
    await sari.page.getByRole('heading', { name: 'Trip ini sedang dihapus' }).waitFor();
    assert.equal(await sari.page.getByRole('button', { name: 'Lanjutkan hapus' }).count(), 0);
    assert.ok(!(await sari.page.locator('main').innerText()).includes('Kereta uji'));
    await shot(sari.page, '390-trip-deleting-member');
    await dewi.page.goto(`${BASE}/t/${id}`);
    await dewi.page.getByRole('heading', { name: 'Trip ini sedang dihapus' }).waitFor();
    await dewi.page.getByRole('button', { name: 'Lanjutkan hapus' }).waitFor();

    const p = raka.page;
    const row = p.locator('.rows li', { hasText: name });
    await row.getByText('Sedang dihapus').waitFor();
    await row.getByRole('button', { name: `Lanjutkan hapus trip ${name}` }).click();
    const sheet = p.getByRole('dialog', { name: 'Hapus trip' });
    assert.equal(await sheet.getByLabel('Nama trip').count(), 0);
    await sheet.getByRole('button', { name: 'Lanjutkan hapus' }).click();
    await sheet.waitFor({ state: 'hidden', timeout: 30000 });
    await row.waitFor({ state: 'detached' });
    await assertGone(id);
    await dewi.page.goto(`${BASE}/?pilih=1`);
  });

  await step('app admin: Raka sets Dewi back to Member and Buat trip disappears for her', async () => {
    await setAppRole(raka.page, 'Dewi', 'Member');
    await dewi.page.getByRole('link', { name: 'Buat trip' }).waitFor({ state: 'detached', timeout: 10000 });
    assert.equal(await adminStatus(`organizers/${dewiUid}`), 404);
  });

  // ---------------------------------------------------------------- receipts
  const bangkok = `${BASE}/t/demo-bangkok`;
  let rakaB = '';
  let dewiB = '';
  await step('Patungan: + Pengeluaran offers exactly Isi manual and Foto struk; the manual flow saves and loads no OCR', async () => {
    const p = raka.page;
    rakaB = await uidOf('demo-bangkok', 'raka@contoh.test');
    dewiB = await uidOf('demo-bangkok', 'dewi@contoh.test');
    const from = requests.length;
    await p.goto(`${bangkok}/patungan`);
    await p.locator('.expense-row').first().waitFor();
    await p.getByRole('button', { name: 'Tambah pengeluaran', exact: true }).click();
    const chooser = p.getByRole('dialog', { name: 'Tambah pengeluaran' });
    assert.deepEqual(
      (await chooser.locator('.add-choice-title').allTextContents()),
      ['Isi manual', 'Foto struk'],
    );
    assert.equal(await chooser.locator('.add-choices button').count(), 2);
    await shot(p, '390-add-expense-chooser');
    await chooser.getByRole('button', { name: 'Tutup' }).click();
    await addManual(p, { title: 'Kopi pagi', amount: '60.000' });
    const id = await docIdBy('trips/demo-bangkok/expenses', 'title', 'Kopi pagi');
    const e = (await adminGet(`trips/demo-bangkok/expenses/${id}`)).fields;
    assert.equal(e.splitMode.stringValue, 'equal');
    assert.deepEqual(intMap(e.shares), { [rakaB]: 30000, [dewiB]: 30000 });
    const ocr = requests.slice(from).filter((u) => OCR_PATH.test(new URL(u).pathname));
    assert.deepEqual(ocr, [], 'Patungan or Isi manual requested OCR files');
  });

  const flow = raka.page.getByRole('dialog').filter({ has: raka.page.locator('.rf-step') });
  const foot = flow.locator('.sheet-foot');
  const items = flow.locator('section[aria-labelledby="rf-items-h"] ul.rf-lines > li');
  const adjs = flow.locator('section[aria-labelledby="rf-adj-h"] li.rf-line');
  const LINES = [
    { name: 'Nasi Goreng', qty: '2', amount: '100.000' },
    // Renamed on purpose: an edit of what the scan read.
    { name: 'Es Teh Manis', qty: '3', amount: '30.000' },
    { name: 'Sate Ayam', qty: '', amount: '40.000' },
  ];
  let receiptFrom = 0;
  const receiptWindows = [];

  async function pickReceipt(p, buffer) {
    const [chooser] = await Promise.all([p.waitForEvent('filechooser'), flow.getByRole('button', { name: 'Pilih dari galeri' }).click()]);
    await chooser.setFiles({ name: 'struk.png', mimeType: 'image/png', buffer });
    await flow.getByText('Foto dipilih.', { exact: false }).waitFor();
    await flow.getByRole('img', { name: 'Foto struk yang dipilih' }).waitFor();
  }

  async function openFotoStruk(p) {
    await p.getByRole('button', { name: 'Tambah pengeluaran', exact: true }).click();
    await p.getByRole('dialog', { name: 'Tambah pengeluaran' }).getByRole('button', { name: /Foto struk/ }).click();
    await flow.getByText('Langkah 1 dari 5').waitFor();
  }

  await step('receipt: photo, Pilih member with one guest, and the on-device scan of a fixture receipt', async () => {
    const p = raka.page;
    receiptFrom = requests.length;
    await openFotoStruk(p);
    await pickReceipt(p, await drawImage(p, 'receipt'));
    for (let i = 0; i < 4; i++) await flow.getByRole('button', { name: 'Putar 90°' }).click();
    await flow.getByRole('button', { name: 'Potong' }).click();
    await flow.getByRole('slider', { name: 'Potong atas' }).fill('2');
    assert.deepEqual(requests.slice(receiptFrom).filter((u) => OCR_PATH.test(new URL(u).pathname)), [], 'OCR loaded before Pakai foto ini');
    await shot(p, '390-receipt-photo');
    await foot.getByRole('button', { name: 'Pakai foto ini' }).click();
    await flow.getByText('Langkah 2 dari 5').waitFor();
    assert.ok(await pressed(flow.getByRole('button', { name: 'Raka (kamu)' })));
    await flow.getByRole('button', { name: 'Dewi', exact: true }).click();
    assert.ok(await pressed(flow.getByRole('button', { name: 'Dewi', exact: true })));
    await flow.getByRole('button', { name: 'Tambah tamu' }).click();
    await flow.getByLabel('Nama tamu').fill('Joko');
    await flow.getByRole('button', { name: 'Tambah', exact: true }).click();
    await flow.getByText('Joko (tamu)').waitFor();
    assert.equal(await flow.getByLabel('Yang bayar').inputValue(), rakaB);
    await flow.getByText(/Struk sudah dibaca|Struk tidak terbaca|Pembaca struk belum bisa dimuat/).waitFor({ timeout: 120000 });
    const ocr = requests.slice(receiptFrom).filter((u) => OCR_PATH.test(new URL(u).pathname)).map((u) => new URL(u).pathname);
    report(`  OCR requests: ${[...new Set(ocr)].join(' ')}`);
    assert.ok(ocr.some((u) => u.startsWith('/ocr/')), 'no OCR file came from this app');
    await shot(p, '390-receipt-people');
  });

  await step('receipt: Cek hasil scan with an edited line, tax plus discount, and the printed total', async () => {
    const p = raka.page;
    await foot.getByRole('button', { name: 'Lanjut' }).click();
    await flow.getByText('Langkah 3 dari 5').waitFor();
    if (await flow.locator('#rf-total').count()) {
      const read = await items.evaluateAll((lis) => lis.map((li) => [...li.querySelectorAll('input')].map((i) => i.value).join(' | ')));
      const readAdj = await adjs.evaluateAll((lis) => lis.map((li) => [...li.querySelectorAll('select, input')].map((i) => i.value).join(' ')));
      report(`  OCR read: lines [${read.join('; ')}], adjustments [${readAdj.join('; ')}], total ${await flow.locator('#rf-total').inputValue()}`);
      assert.ok(read.length >= 1, 'the scan read no lines');
    } else {
      report('  OCR failed on the fixture; continuing with typed lines');
      await flow.getByRole('button', { name: 'Isi item sendiri' }).click();
    }
    await flow.locator('#rf-cur').selectOption('IDR');
    while ((await items.count()) > LINES.length) await items.last().locator('.rf-del').click();
    while ((await items.count()) < LINES.length) await flow.getByRole('button', { name: 'Tambah item' }).click();
    for (const [i, l] of LINES.entries()) {
      const li = items.nth(i);
      await li.getByLabel(/^Nama item/).fill(l.name);
      await li.getByLabel('Jumlah', { exact: true }).fill(l.qty);
      await li.getByLabel('Harga').fill(l.amount);
    }
    while ((await adjs.count()) > 0) await adjs.first().locator('.rf-del').click();
    await flow.getByRole('button', { name: 'Tambah diskon, pajak, atau servis' }).click();
    await adjs.nth(0).getByLabel('Jumlah').fill('10.000');
    assert.equal(await adjs.nth(0).getByLabel('Diskon untuk').inputValue(), 'proportional');
    await flow.getByRole('button', { name: 'Tambah diskon, pajak, atau servis' }).click();
    await adjs.nth(1).getByLabel('Jenis').selectOption('tax');
    await adjs.nth(1).getByLabel('Jumlah').fill('16.000');
    assert.equal(await adjs.nth(1).getByRole('radio', { name: 'Ditambahkan' }).getAttribute('aria-checked'), 'true');
    await flow.locator('#rf-total').fill('176.000');
    await flow.locator('.rf-sum').getByText('Pas dengan total').waitFor();
    await flow.locator('.sheet-body').evaluate((el) => el.scrollTo(0, 0));
    await shot(p, '390-receipt-check');
  });

  const lanjut = foot.getByRole('button', { name: 'Lanjut' });
  const reason = flow.locator('.rf-reason');
  async function pick(person) {
    await flow.getByRole('radiogroup', { name: 'Pilih orang, lalu ketuk pesanannya' }).getByRole('radio', { name: new RegExp(`^${person}`) }).click();
  }
  const plus = (line, who) => flow.getByRole('button', { name: `Tambah ${line} untuk ${who}`, exact: true });
  const tap = (line) => flow.locator('.split-item', { hasText: line }).locator('button.split-tap');

  await step('receipt: Bagi menu counts units, shares a dish, and blocks an unassigned line and a total mismatch', async () => {
    const p = raka.page;
    await lanjut.click();
    await flow.getByText('Langkah 4 dari 5').waitFor();
    await pick('Raka');
    await plus('Nasi Goreng', 'Raka').click();
    await plus('Es Teh Manis', 'Raka').click();
    await pick('Dewi');
    await plus('Es Teh Manis', 'Dewi').click();
    await pick('Joko');
    await plus('Nasi Goreng', 'Joko (tamu)').click();
    // Two units of two are taken: a third can't be charged.
    assert.equal(await plus('Nasi Goreng', 'Joko (tamu)').isDisabled(), true);
    await plus('Es Teh Manis', 'Joko (tamu)').click();
    assert.equal(await plus('Es Teh Manis', 'Joko (tamu)').isDisabled(), true);
    await reason.getByText('1 item belum ada yang punya: Sate Ayam.').waitFor();
    assert.equal(await lanjut.isDisabled(), true);
    await flow.locator('.split-item.is-open', { hasText: 'Sate Ayam' }).waitFor();
    await flow.locator('.sheet-body').evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await shot(p, '390-receipt-split-unassigned');
    await tap('Sate Ayam').click();
    await pick('Dewi');
    await tap('Sate Ayam').click();
    await flow.locator('.split-item', { hasText: 'Sate Ayam' }).getByText('Joko (tamu), Dewi').or(flow.locator('.split-item', { hasText: 'Sate Ayam' }).getByText('Dewi, Joko (tamu)')).waitFor();
    await enabled(lanjut);

    // A total that the lines do not add up to blocks the split until it is fixed.
    await foot.getByRole('button', { name: 'Kembali' }).click();
    await flow.locator('#rf-total').fill('177.000');
    await flow.locator('.rf-sum').getByText(/kurang Rp\s?1\.000 dari total/).waitFor();
    await lanjut.click();
    await reason.getByText(/Cek lagi di Cek hasil scan\./).waitFor();
    assert.equal(await lanjut.isDisabled(), true);
    await reason.getByRole('button', { name: 'Ke Cek hasil scan' }).click();
    await flow.locator('#rf-total').fill('176.000');
    await lanjut.click();
    await enabled(lanjut);
    assert.equal(await reason.count(), 0);
  });

  let receiptId = '';
  let saved = {};
  await step('receipt: Review and Simpan save shares that add up to the total, and the guest never becomes a member', async () => {
    const p = raka.page;
    await lanjut.click();
    await flow.getByText('Langkah 5 dari 5').waitFor();
    await flow.locator('#rf-title').fill('Makan siang contoh');
    await flow.locator('#rf-bank').fill('Bank Contoh');
    await flow.locator('#rf-account').fill(ACCOUNT);
    const rows = await flow.locator('section[aria-labelledby="rf-rows-h"] ul.share-list > li').evaluateAll((lis) =>
      lis.map((li) => [li.querySelector(':scope > .grow').textContent, li.querySelector(':scope > .nums').textContent]),
    );
    assert.deepEqual(rows.map((r) => r[0]), ['Raka', 'Dewi', 'Joko (tamu)']);
    const shown = Object.fromEntries(rows.map(([n, a]) => [n, digits(a)]));
    assert.equal(Object.values(shown).reduce((a, b) => a + b, 0), 176000);
    await shot(p, '390-receipt-review');
    await foot.getByRole('button', { name: 'Simpan' }).click();
    await flow.getByText('Pengeluaran tersimpan.').waitFor({ timeout: 30000 });

    receiptId = await docIdBy('trips/demo-bangkok/expenses', 'title', 'Makan siang contoh');
    const base = `trips/demo-bangkok/expenses/${receiptId}`;
    const e = (await adminGet(base)).fields;
    assert.equal(e.splitMode.stringValue, 'items');
    assert.equal(Number(e.amountMinor.integerValue), 176000);
    assert.equal(e.currency.stringValue, 'IDR');
    const participants = e.participants.arrayValue.values.map((v) => v.stringValue);
    assert.deepEqual(participants, [rakaB, dewiB]);
    const shares = intMap(e.shares);
    assert.deepEqual(Object.keys(shares).sort(), [rakaB, dewiB].sort());
    const guests = Object.entries(e.guests.mapValue.fields);
    assert.equal(guests.length, 1);
    const [gid, g] = guests[0];
    assert.match(gid, /^g_/);
    assert.equal(g.mapValue.fields.name.stringValue, 'Joko');
    const guestShare = Number(g.mapValue.fields.share.integerValue);
    assert.equal(shares[rakaB] + shares[dewiB] + guestShare, 176000, 'saved shares do not add up to the total');
    assert.deepEqual({ Raka: shares[rakaB], Dewi: shares[dewiB], 'Joko (tamu)': guestShare }, shown, 'Review and the saved shares differ');
    // Proportional tax and discount on item subtotals of 60.000, 30.000 and 80.000.
    for (const [got, want] of [[shares[rakaB], 62118], [shares[dewiB], 31059], [guestShare, 82824]]) assert.ok(Math.abs(got - want) <= 2, `${got} vs about ${want}`);
    saved = { [rakaB]: shares[rakaB], [dewiB]: shares[dewiB], guest: guestShare };
    report(`  saved shares: Raka ${shares[rakaB]}, Dewi ${shares[dewiB]}, Joko (tamu) ${guestShare}`);

    const members = (await adminGet('trips/demo-bangkok/members')).documents;
    assert.equal(members.length, 2);
    assert.ok(members.every((m) => !m.name.split('/').pop().startsWith('g_') && m.fields.displayName.stringValue !== 'Joko'), 'the guest became a member');
    const itemsDoc = (await adminGet(`${base}/private/items`)).fields;
    assert.equal(itemsDoc.lines.arrayValue.values.length, 3);
    assert.equal(itemsDoc.assignments.arrayValue.values.length, 3);
    const receipt = (await adminGet(`${base}/private/receipt`)).fields;
    assert.ok(Number(receipt.size.integerValue) <= 358400);
    assert.deepEqual((await adminGet(`${base}/private/pay`)).fields, { account: { stringValue: ACCOUNT }, bank: { stringValue: 'Bank Contoh' } });
  });

  await step('receipt: Bagikan ke WhatsApp recaps each person with their items; the number is a separate share', async () => {
    const p = raka.page;
    await resetWa(p);
    await foot.getByRole('button', { name: 'Bagikan ke WhatsApp' }).click();
    const share = p.getByRole('dialog', { name: 'Bagikan ke WhatsApp' });
    const number = share.getByRole('region', { name: 'Nomor rekening' });
    await number.waitFor();
    await enabled(share.getByRole('button', { name: 'Bagikan ringkasan' }));
    const summary = await share.getByRole('region', { name: 'Ringkasan' }).locator('.wa-preview').textContent();
    const lines = summary.split('\n');
    assert.match(lines[1], /^\*Makan siang contoh\* · \S+ \d{1,2} \S+$/);
    assert.deepEqual(
      [lines[0], ...lines.slice(2)],
      [
        '💸 *BANGKOK BARENG · PENGELUARAN BARU*',
        'Total Rp176.000 · Dibayar oleh Raka',
        '',
        '*Pembagian*',
        `- Raka : ${rp(saved[rakaB])}`,
        '  · 1× Nasi Goreng',
        '  · 1× Es Teh Manis',
        `- Dewi : ${rp(saved[dewiB])}`,
        '  · 1× Es Teh Manis',
        '  · Sate Ayam (dibagi 2)',
        `- Joko (tamu) : ${rp(saved.guest)}`,
        '  · 1× Nasi Goreng',
        '  · 1× Es Teh Manis',
        '  · Sate Ayam (dibagi 2)',
        '',
        'Transfer ke Raka · Bank Contoh',
      ],
    );
    assert.ok(!summary.includes(ACCOUNT));
    assert.equal(await number.locator('.wa-preview').textContent(), ACCOUNT);
    await share.getByRole('button', { name: 'Bagikan ringkasan' }).click();
    await number.getByRole('button', { name: 'Bagikan nomor rekening' }).click();
    assert.deepEqual((await wa(p)).shared, [summary, ACCOUNT]);
    await share.locator('.sheet-body').evaluate((el) => el.scrollTo(0, 0));
    await shot(p, '390-receipt-share');
    await share.getByRole('button', { name: 'Tutup' }).click();
    await share.waitFor({ state: 'hidden' });
    // The saved item split is locked in the manual edit sheet.
    await p.locator('.expense-row', { hasText: 'Makan siang contoh' }).click();
    await p.getByRole('dialog', { name: 'Makan siang contoh' }).getByRole('button', { name: 'Ubah' }).click();
    const edit = p.getByRole('dialog', { name: 'Ubah pengeluaran' });
    await edit.getByText('Jumlah dan pembagian ikut struk. Untuk mengubahnya, hapus lalu catat ulang.').waitFor();
    assert.equal(await edit.getByLabel('Jumlah', { exact: true }).count(), 0);
    await edit.getByRole('button', { name: 'Tutup' }).click();
  });

  await step('receipt: when the reader cannot load, typed lines still save', async () => {
    const p = raka.page;
    // A fresh page, so no OCR module is already in memory; every /ocr/ request fails. The reload itself
    // (Firebase Auth fetches apis.google.com on every page load) is not part of the receipt flow, so the
    // window of flow requests closes before it and opens again once the page has settled.
    receiptWindows.push([receiptFrom, requests.length]);
    await p.goto(`${bangkok}/patungan`);
    await p.locator('.expense-row').first().waitFor();
    const loaded = Date.now();
    while (Date.now() - loaded < 5000 && !requests.slice(receiptWindows.at(-1)[1]).some((u) => !isLocal(u))) await p.waitForTimeout(100);
    await p.waitForTimeout(1500);
    receiptFrom = requests.length;
    await p.route('**/ocr/**', (r) => r.abort());
    try {
      await openFotoStruk(p);
      await pickReceipt(p, await drawImage(p, 'receipt'));
      await foot.getByRole('button', { name: 'Pakai foto ini' }).click();
      await flow.getByRole('button', { name: 'Dewi', exact: true }).click();
      await flow.getByText('Pembaca struk belum bisa dimuat. Cek sinyal lalu foto ulang, atau isi item sendiri.').waitFor({ timeout: 30000 });
      await lanjut.click();
      await flow.getByRole('button', { name: 'Isi item sendiri' }).waitFor();
      await shot(p, '390-receipt-ocr-failed');
      await flow.getByRole('button', { name: 'Isi item sendiri' }).click();
      await items.nth(0).getByLabel(/^Nama item/).fill('Kopi susu');
      await items.nth(0).getByLabel('Harga').fill('40.000');
      await flow.locator('#rf-total').fill('40.000');
      await lanjut.click();
      await flow.getByRole('button', { name: 'Bagi rata semua' }).click();
      await lanjut.click();
      await flow.locator('#rf-title').fill('Kopi sore');
      await foot.getByRole('button', { name: 'Simpan' }).click();
      await flow.getByText('Pengeluaran tersimpan.').waitFor({ timeout: 30000 });
      await foot.getByRole('button', { name: 'Selesai' }).click();
    } finally {
      await p.unroute('**/ocr/**');
    }
    const id = await docIdBy('trips/demo-bangkok/expenses', 'title', 'Kopi sore');
    const e = (await adminGet(`trips/demo-bangkok/expenses/${id}`)).fields;
    assert.equal(e.splitMode.stringValue, 'equal');
    assert.equal(Number(e.amountMinor.integerValue), 40000);
    assert.deepEqual(intMap(e.shares), { [rakaB]: 20000, [dewiB]: 20000 });
  });

  await step('receipt: an unreadable photo says so and offers typed lines; closing asks first', async () => {
    const p = raka.page;
    await openFotoStruk(p);
    await pickReceipt(p, await drawImage(p, 'blank'));
    await foot.getByRole('button', { name: 'Pakai foto ini' }).click();
    await flow.getByText(/Struk sudah dibaca|Struk tidak terbaca|Pembaca struk belum bisa dimuat/).waitFor({ timeout: 120000 });
    await lanjut.click();
    await flow.getByText('Langkah 3 dari 5').waitFor();
    const said = flow.getByText('Struk tidak terbaca. Foto ulang lebih dekat dan terang, atau isi item sendiri.').or(flow.getByText('Tidak ada item yang terbaca. Tambah item satu per satu.'));
    await said.first().waitFor();
    report(`  unreadable photo: ${(await said.first().textContent()).trim()}`);
    await p.keyboard.press('Escape');
    const ask = p.getByRole('alertdialog', { name: 'Buang struk ini?' });
    await ask.waitFor();
    await ask.getByRole('button', { name: 'Buang' }).click();
    await flow.waitFor({ state: 'hidden' });
    receiptWindows.push([receiptFrom, requests.length]);
    const external = receiptWindows.flatMap(([a, b]) => requests.slice(a, b)).filter((u) => !isLocal(u));
    assert.deepEqual(external, [], `the receipt flow reached another host: ${external.slice(0, 3).join(' ')}`);
    const outside = requests.filter((u, i) => !isLocal(u) && !receiptWindows.some(([a, b]) => i >= a && i < b));
    report(`  hosts outside the receipt flow (page loads): ${[...new Set(outside.map((u) => new URL(u).host))].join(', ') || 'none'}`);
  });

  await step('invite: Persiapan offers a link or an email; a one-use link admits one person, a group link several (360px)', async () => {
    const owner = await newPhone({ width: 360 });
    await login(owner.page, 'raka@contoh.test');
    await owner.page.goto(`${BASE}/t/demo-lombok/persiapan`);
    const section = owner.page.locator('section[aria-labelledby="invite-h"]');
    await section.waitFor();
    assert.equal(await section.getByRole('radio', { name: 'Tautan undangan' }).getAttribute('aria-checked'), 'true');
    assert.equal(await section.getByLabel('Email teman').count(), 0, 'the link option asks for no address');

    const makeLink = async (uses) => {
      await section.getByRole('radio', { name: uses }).click();
      await section.getByRole('button', { name: 'Buat tautan' }).click();
      const link = section.locator('.invite-link');
      await link.waitFor();
      return (await link.textContent()).trim().replace(/^https?:\/\/[^/]+/, BASE);
    };
    const once = await makeLink('Sekali pakai');
    assert.match(once, /\/undangan\/demo-lombok\//);
    await section.getByRole('button', { name: 'Bagikan' }).waitFor();
    await shot(owner.page, '360-invite-link');

    const luar = await newPhone({ width: 360 });
    await login(luar.page, 'luar@contoh.test');
    await luar.page.goto(once);
    await luar.page.getByRole('button', { name: 'Terima undangan' }).click();
    // Joining opens the trip's Home: it no longer waits for the bookings to be paid.
    await luar.page.waitForURL(/\/t\/demo-lombok$/);

    const bima = await newPhone({ width: 360 });
    await login(bima.page, 'keduanya@contoh.test');
    await bima.page.goto(once);
    await bima.page.getByRole('heading', { name: 'Undangan sudah dipakai' }).waitFor();
    await bima.page.getByText('sudah dipakai orang lain').waitFor();

    const group = await makeLink('Untuk grup');
    assert.notEqual(group, once);
    await bima.page.goto(group);
    await bima.page.getByRole('button', { name: 'Terima undangan' }).click();
    await bima.page.waitForURL(/\/t\/demo-lombok$/);
    // The group link stays open after someone joins; the owner sees how many came in through it.
    await owner.page.goto(`${BASE}/t/demo-lombok/orang`);
    await owner.page.locator('.invite-row', { hasText: 'Tautan grup' }).getByText('1 orang sudah bergabung').waitFor();

    await owner.page.goto(`${BASE}/t/demo-lombok/persiapan`);
    await section.getByRole('radio', { name: 'Email' }).click();
    await section.getByLabel('Email teman').waitFor();
    await section.getByRole('button', { name: 'Kirim undangan' }).waitFor();
    assert.equal(await section.getByRole('button', { name: 'Buat tautan' }).count(), 0);
    await shot(owner.page, '360-invite-email');
    await Promise.all([owner.ctx.close(), luar.ctx.close(), bima.ctx.close()]);
  });
} catch (e) {
  if (!e?.reported) report(`FAIL outside a step: ${String(e?.message).split('\n')[0]}`);
} finally {
  await browser.close();
  await server.close();
  // Put the demo data back even when a step failed halfway.
  try {
    execFileSync(process.execPath, ['scripts/seed.mjs'], { stdio: 'inherit' });
  } catch (e) {
    report(`FAIL reseed after the run: ${String(e?.message).split('\n')[0]}`);
  }
}
const failed = results.some((r) => r.startsWith('FAIL') || r.startsWith('PAGE ERROR'));
console.log(failed ? 'followup: FAILED' : `followup: all ${results.filter((r) => r.startsWith('PASS')).length} steps passed`);
process.exit(failed ? 1 : 0);
