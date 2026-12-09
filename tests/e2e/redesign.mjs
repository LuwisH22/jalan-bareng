// Redesign walkthrough on three phones against the local emulators, driving the installed Microsoft Edge:
// Raka (organizer), Dewi (invited member) and Sari (delegated trip admin), plus throwaway phones for the
// onboarding states. Prints one PASS/FAIL line per step and saves phone screenshots to docs/screenshots/redesign.
// Prereq: emulators running (npm run emulators) or launched by `npm run test:redesign`.
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { useEmulatorEnv } from './emulator-env.mjs';
import { onboard } from './onboard.mjs';

const PORT = 5175;
const BASE = `http://localhost:${PORT}`;
const PASSWORD = 'jalan-bareng-123';
const FS = 'http://127.0.0.1:8080/v1/projects/demo-jalan-bareng/databases/(default)/documents';
const SHOTS = 'docs/screenshots/redesign';
const results = [];
const phones = {};

useEmulatorEnv();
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

/** A phone-sized browser context; each one is a separate device for onboarding. */
async function newPhone({ timezoneId = 'Asia/Jakarta', permissions = ['notifications'] } = {}) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'id-ID',
    timezoneId,
    permissions,
  });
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

/** Firestore REST as the emulator owner: for reading facts only, never for checking a refusal. */
async function adminGet(path) {
  const res = await fetch(`${FS}/${path}`, { headers: { Authorization: 'Bearer owner' } });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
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

/**
 * Calls the Firestore emulator REST API from inside the page with the signed-in account's own ID token,
 * read from the Firebase Auth store in IndexedDB. The Rules decide, exactly as for the app.
 */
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

/** A JPEG drawn on a canvas in the page: a landscape cover, or a receipt with readable text. */
async function drawJpeg(page, kind) {
  const dataUrl = await page.evaluate((kind) => {
    const c = document.createElement('canvas');
    const g = c.getContext('2d');
    if (kind === 'cover') {
      c.width = 1600;
      c.height = 1000;
      const sky = g.createLinearGradient(0, 0, 0, 1000);
      sky.addColorStop(0, '#f6c79a');
      sky.addColorStop(0.55, '#f2e3c4');
      sky.addColorStop(1, '#9fb7a8');
      g.fillStyle = sky;
      g.fillRect(0, 0, 1600, 1000);
      g.fillStyle = '#f5d36b';
      g.beginPath();
      g.arc(1180, 300, 90, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#4f6f73';
      g.beginPath();
      g.moveTo(250, 820);
      g.lineTo(800, 260);
      g.lineTo(1350, 820);
      g.fill();
      g.fillStyle = '#f5f1e6';
      g.beginPath();
      g.moveTo(690, 372);
      g.lineTo(800, 260);
      g.lineTo(910, 372);
      g.lineTo(855, 352);
      g.lineTo(800, 390);
      g.lineTo(745, 352);
      g.fill();
      g.fillStyle = '#174a3f';
      g.fillRect(0, 800, 1600, 200);
    } else {
      c.width = 720;
      c.height = 1100;
      g.fillStyle = '#fffdf7';
      g.fillRect(0, 0, 720, 1100);
      g.fillStyle = '#15231e';
      g.textAlign = 'center';
      g.font = 'bold 44px monospace';
      g.fillText('WARUNG TALIWANG', 360, 110);
      g.font = '28px monospace';
      g.fillText('Jl. Raya Senggigi 12', 360, 160);
      g.textAlign = 'left';
      const lines = [
        ['Ayam taliwang x2', '140.000'],
        ['Plecing kangkung', '40.000'],
        ['Nasi putih x3', '30.000'],
        ['Es kelapa x3', '60.000'],
        ['Pajak', '30.000'],
      ];
      g.font = '30px monospace';
      lines.forEach(([item, price], i) => {
        g.fillText(item, 60, 280 + i * 70);
        g.textAlign = 'right';
        g.fillText(price, 660, 280 + i * 70);
        g.textAlign = 'left';
      });
      g.fillRect(60, 650, 600, 4);
      g.font = 'bold 40px monospace';
      g.fillText('TOTAL', 60, 730);
      g.textAlign = 'right';
      g.fillText('300.000', 660, 730);
      g.textAlign = 'center';
      g.font = '26px monospace';
      g.fillText('Terima kasih', 360, 900);
    }
    return c.toDataURL('image/jpeg', 0.9);
  }, kind);
  return Buffer.from(dataUrl.split(',')[1], 'base64');
}

/** Picks a photo through the real file chooser of a PhotoField and waits for its preview. */
async function pickPhoto(page, scope, buffer, name) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), scope.getByRole('button', { name: 'Pilih foto' }).click()]);
  await chooser.setFiles({ name, mimeType: 'image/jpeg', buffer });
  const preview = scope.locator('.photo-preview');
  await preview.waitFor();
  await page.waitForFunction((img) => img.complete && img.naturalWidth > 0, await preview.elementHandle());
}

async function noControls(scope, what) {
  const edit = scope.getByRole('button', { name: /tambah|\+|ubah|hapus|edit|simpan|booking baru|tandai/i });
  assert.equal(await edit.count(), 0, `${what} shows an add or edit control`);
}

/** Waits until nothing is loading, every image has arrived and no toast covers the screen. */
async function settle(page) {
  await page.waitForFunction(
    () =>
      !/Memuat|Memeriksa|Mengecek|Membuka halaman|Mengecilkan/.test(document.body.innerText) &&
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
  // Lets the sheet slide-in and press feedback (150 ms) finish.
  await page.waitForTimeout(400);
}

async function shot(page, name) {
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

async function shotAt(page, width, name) {
  await page.setViewportSize({ width, height: 844 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, name);
}

const pad = (n) => String(n).padStart(2, '0');
function tokyoDate(offsetDays) {
  const t = new Date(Date.now() + 9 * 3600000 + offsetDays * 86400000);
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

const TRIP_NAME = 'Tokyo musim dingin';
const START = tokyoDate(10);
const END = tokyoDate(14);
const BOOKING = 'Tiket kapal ke Gili';
let tripId = '';

try {
  const org = await newPhone({ timezoneId: 'Asia/Jakarta' });
  phones.raka = org;

  await step('onboarding: granted completes for the organizer', async () => {
    await signIn(org.page, 'raka@contoh.test');
    await org.page.getByRole('heading', { name: 'Siapkan HP ini' }).waitFor();
    await org.page.getByText('Memeriksa browser ini…').waitFor({ state: 'detached' });
    assert.equal(await org.page.getByRole('button', { name: 'Lanjut', exact: true }).isDisabled(), true);
    await shot(org.page, '390-onboarding');
    await onboard(org.page);
    await org.page.getByRole('heading', { name: 'Trip kamu' }).waitFor();
  });

  await step('onboarding: already enabled skips straight through after a reload', async () => {
    const seen = [];
    const track = (f) => f === org.page.mainFrame() && seen.push(f.url());
    org.page.on('framenavigated', track);
    await org.page.reload();
    await org.page.getByRole('heading', { name: 'Trip kamu' }).waitFor();
    org.page.off('framenavigated', track);
    assert.ok(!seen.some((u) => u.includes('/mulai')), `went through ${seen.join(', ')}`);
    // Opening the onboarding screen itself shows every step done and Lanjut ready.
    await org.page.goto(`${BASE}/mulai`);
    await org.page.getByText('Memeriksa browser ini…').waitFor({ state: 'detached' });
    await org.page.waitForFunction(() => document.querySelectorAll('.onb-step[data-done]').length === 3);
    await org.page.getByRole('button', { name: 'Lanjut', exact: true }).click();
    await org.page.getByRole('heading', { name: 'Trip kamu' }).waitFor();
  });

  await step('onboarding: denied permission shows the recovery text and blocks Lanjut', async () => {
    const p = await newPhone({ permissions: [] });
    await p.ctx.addInitScript(() => {
      if (!('Notification' in window)) return;
      Object.defineProperty(Notification, 'permission', { configurable: true, get: () => 'denied' });
      Notification.requestPermission = () => Promise.resolve('denied');
    });
    await signIn(p.page, 'luar@contoh.test');
    await p.page.getByRole('heading', { name: 'Siapkan HP ini' }).waitFor();
    await p.page.getByRole('button', { name: 'Push', exact: true }).click();
    await p.page.getByText('Izin notifikasi ditolak. Buka pengaturan situs di browser, izinkan Notifikasi, lalu ketuk Coba lagi.').waitFor();
    await p.page.getByRole('button', { name: 'Coba lagi' }).waitFor();
    assert.equal(await p.page.getByRole('button', { name: 'Aktifkan di perangkat ini' }).count(), 0);
    await Promise.all([p.page.waitForEvent('load'), p.page.getByRole('button', { name: 'Simpan data trip di perangkat' }).click()]);
    await p.page.getByText('Izin notifikasi ditolak.', { exact: false }).waitFor();
    await p.page.waitForFunction(() => document.querySelectorAll('.onb-step[data-done]').length === 2);
    assert.equal(await p.page.getByRole('button', { name: 'Lanjut', exact: true }).isDisabled(), true);
    // No premature access: any private page sends this account back to onboarding.
    await p.page.goto(`${BASE}/`);
    await p.page.waitForURL(/\/mulai/);
    await p.ctx.close();
  });

  await step('onboarding: a browser without push shows the browser message', async () => {
    const p = await newPhone();
    await p.ctx.addInitScript(() => {
      delete window.PushManager;
    });
    await signIn(p.page, 'luar@contoh.test');
    await p.page.getByRole('heading', { name: 'Siapkan HP ini' }).waitFor();
    assert.equal(await p.page.evaluate(() => 'PushManager' in window), false);
    await p.page.getByText('Browser ini tidak bisa menerima notifikasi. Buka tautan ini di Chrome atau Safari.').waitFor();
    await p.page.getByRole('button', { name: 'Salin tautan' }).waitFor();
    assert.equal(await p.page.getByRole('button', { name: 'Aktifkan di perangkat ini' }).count(), 0);
    assert.equal(await p.page.getByRole('button', { name: 'Lanjut', exact: true }).isDisabled(), true);
    await p.ctx.close();
  });

  await step('onboarding: switching account on one phone starts over and shows nothing of the previous account', async () => {
    const p = await newPhone();
    await login(p.page, 'dewi@contoh.test');
    await p.page.getByText('Bangkok bareng').waitFor();
    await p.page.getByText('Lombok bareng').waitFor();
    const leaks = [];
    await p.page.exposeFunction('__leak', (text) => leaks.push(text));
    // From the next document on, report any sight of Dewi's trips or email.
    await p.ctx.addInitScript(() => {
      const watch = ['Bangkok bareng', 'Lombok bareng', 'dewi@contoh.test'];
      const check = () => {
        const text = document.body?.innerText ?? '';
        for (const w of watch) if (text.includes(w)) window.__leak?.(`${location.pathname}: ${w}`);
      };
      new MutationObserver(check).observe(document, { subtree: true, childList: true, characterData: true });
    });
    await p.page.getByRole('button', { name: 'Akun dan pengaturan' }).click();
    await p.page.getByRole('menuitem', { name: 'Ganti akun' }).click();
    await p.page.waitForURL(/\/masuk\?ganti=1/);
    await p.page.getByLabel('Email').fill('luar@contoh.test');
    await p.page.getByLabel('Kata sandi').fill(PASSWORD);
    await p.page.getByRole('button', { name: 'Masuk', exact: true }).click();
    await p.page.waitForURL(/\/mulai/);
    await p.page.getByRole('heading', { name: 'Siapkan HP ini' }).waitFor();
    await onboard(p.page);
    await p.page.getByRole('heading', { name: 'Trip kamu' }).waitFor();
    await p.page.getByText('Belum ada trip untukmu, minta penyelenggara mengundang emailmu.').waitFor();
    await p.page.getByRole('button', { name: 'Akun dan pengaturan' }).click();
    await p.page.getByRole('menu').getByText('Masuk sebagai luar@contoh.test').waitFor();
    assert.deepEqual(leaks, []);
    assert.equal(await p.page.evaluate(() => localStorage.getItem('jb.lastTrip')), null);
    await p.ctx.close();
  });

  await step('organizer creates a trip with a gallery cover, lands on Persiapan, and /t/<id> opens Home', async () => {
    const p = org.page;
    await p.goto(`${BASE}/trip-baru`);
    await p.getByLabel('Nama trip').fill(TRIP_NAME);
    await p.getByLabel('Tujuan trip').fill('Tokyo');
    await p.getByLabel('Zona trip').selectOption('Asia/Tokyo');
    await p.getByLabel('Hari pertama').fill(START);
    await p.getByLabel('Hari terakhir').fill(END);
    await p.getByLabel('Nama tempat titik kumpul').fill('Stasiun Shinjuku pintu selatan');
    await p.getByLabel('Tanggal titik kumpul').fill(START);
    await p.getByLabel('Jam titik kumpul').fill('13:00');
    await pickPhoto(p, p.locator('form'), await drawJpeg(p, 'cover'), 'tokyo.jpg');
    await p.getByRole('button', { name: 'Buat trip' }).click();
    await p.waitForURL(/\/t\/[^/]+\/persiapan$/);
    tripId = p.url().match(/\/t\/([^/]+)\/persiapan$/)[1];
    await p.getByRole('heading', { name: 'Persiapan', exact: true }).waitFor();

    const trip = await adminGet(`trips/${tripId}`);
    assert.equal(trip.fields.prepRequired.booleanValue, true);
    assert.ok(trip.fields.coverPhoto.mapValue, 'coverPhoto missing');
    const cover = await adminGet(`trips/${tripId}/media/cover`);
    assert.match(cover.fields.mime.stringValue, /^image\/(jpeg|webp)$/);
    assert.ok(Number(cover.fields.size.integerValue) <= 358400, 'cover is larger than 350 KiB');

    // Home opens straight away, nothing paid yet.
    await p.goto(`${BASE}/t/${tripId}`);
    await p.locator('#trip-title').waitFor();
    assert.match(p.url(), new RegExp(`/t/${tripId}$`));
    await p.goto(`${BASE}/t/${tripId}/persiapan`);
    await p.getByRole('heading', { name: 'Persiapan', exact: true }).waitFor();
  });

  await step('countdown: the Tokyo meetup at 13:00 is stored as target.at 04:00Z', async () => {
    const trip = await adminGet(`trips/${tripId}`);
    const target = trip.fields.target.mapValue.fields;
    assert.equal(target.tz.stringValue, 'Asia/Tokyo');
    assert.equal(new Date(target.at.timestampValue).toISOString(), `${START}T04:00:00.000Z`);
    report(`  stored target.at ${target.at.timestampValue} (tz ${target.tz.stringValue}, version ${target.version.integerValue})`);
  });

  const mem = await newPhone({ timezoneId: 'Asia/Makassar' });
  phones.dewi = mem;

  await step('invite during preparation: the member lands on Home, sees what she owes there and opens Bayar ke Raka', async () => {
    const o = org.page;
    await o.getByRole('radio', { name: 'Email' }).click();
    await o.getByLabel('Email teman').fill('dewi@contoh.test');
    await o.getByRole('button', { name: 'Kirim undangan' }).click();
    const link = o.locator('.invite-link');
    await link.waitFor();
    const inviteUrl = (await link.textContent()).trim().replace(/^https?:\/\/[^/]+/, BASE);
    assert.match(inviteUrl, new RegExp(`/undangan/${tripId}/`));

    await login(mem.page, 'dewi@contoh.test');
    await mem.page.goto(inviteUrl);
    await mem.page.getByRole('button', { name: 'Terima undangan' }).click();
    // Home is open with nothing paid: no detour through Persiapan.
    await mem.page.waitForURL(new RegExp(`/t/${tripId}$`));
    await mem.page.locator('#trip-title').waitFor();
    assert.equal(await mem.page.getByRole('heading', { name: 'Pembayaran booking' }).count(), 0);

    // The organizer adds the required booking once Dewi shows up in the people list.
    await o.locator('.prep-person', { hasText: 'Dewi' }).waitFor();
    await o.getByRole('button', { name: '+ Booking' }).click();
    const sheet = o.getByRole('dialog', { name: 'Booking baru' });
    await sheet.getByLabel('Judul').fill(BOOKING);
    await sheet.getByLabel('Jenis').selectOption('ferry');
    assert.equal(await sheet.getByRole('button', { name: 'Dewi', exact: true }).getAttribute('aria-pressed'), 'true');
    await sheet.getByLabel('Jumlah per orang').fill('750.000');
    await sheet.getByLabel('Nomor rekening').fill('0081234567');
    await sheet.getByLabel('Catatan cara bayar').fill('BCA a.n. Raka (contoh)');
    await sheet.getByRole('button', { name: 'Simpan' }).click();
    await sheet.waitFor({ state: 'hidden' });

    const dues = mem.page.locator('section', { has: mem.page.getByRole('heading', { name: 'Yang harus kamu bayar' }) });
    // One transfer row per payer: the total, one Bayar button, the bookings under Rincian.
    const row = dues.locator('li.dues-group', { hasText: 'Ke Raka' });
    await row.waitFor({ timeout: 10000 });
    assert.match(await row.locator('.row-main').textContent(), /Ke Raka.*750\.000 · 1 booking/s);
    await row.locator('.row-main .prep-state', { hasText: 'Belum' }).waitFor();
    await row.getByText('Rincian 1 booking').click();
    await row.locator('.pay-items li', { hasText: BOOKING }).waitFor();
    await dues.locator('.dues-total', { hasText: '750.000' }).getByText('Belum ada yang lunas').waitFor();
    // Everyone's payments sit on Home too, with no Tandai lunas for a member.
    const all = mem.page.locator('section', { has: mem.page.getByRole('heading', { name: 'Pembayaran booking' }) });
    await all.getByText('0/1').waitFor();
    assert.equal(await all.getByRole('button', { name: /Tandai lunas/ }).count(), 0);
    const payBtn = row.getByRole('button', { name: /^Bayar ke Raka/ });
    assert.match(await payBtn.textContent(), /750\.000/);
    await payBtn.click();
    const pay = mem.page.getByRole('dialog', { name: 'Bayar ke Raka' });
    await pay.locator('.pay-account').getByText('0081234567').waitFor();
    await pay.getByText('BCA a.n. Raka (contoh)').waitFor();
    await pay.getByRole('button', { name: 'Salin nomor' }).waitFor();
    await pay.getByRole('button', { name: 'Tutup' }).click();
    await pay.waitFor({ state: 'hidden' });
    await mem.page.goto(`${BASE}/t/${tripId}/persiapan`);
    await mem.page.getByRole('button', { name: /^Bayar ke Raka/ }).waitFor();
    await shot(mem.page, '390-persiapan-member');
    await o.evaluate(() => window.scrollTo(0, 0));
    await shot(o, '390-persiapan-manager');
  });

  await step('member cannot mark paid: no control, and a direct Firestore update from her page is refused', async () => {
    const p = mem.page;
    await p.locator('.ticket', { hasText: 'Dewi' }).first().waitFor();
    assert.equal(await p.getByRole('button', { name: /Tandai lunas|Batalkan lunas/ }).count(), 0);
    assert.equal(await p.getByRole('button', { name: '+ Booking' }).count(), 0);
    assert.equal(await p.getByRole('button', { name: /^Ubah / }).count(), 0);
    const dewiUid = await uidOf(tripId, 'dewi@contoh.test');
    const bookingId = await docIdBy(`trips/${tripId}/bookings`, 'title', BOOKING);
    const field = `paid.\`${dewiUid}\``;
    const res = await restFromPage(p, 'PATCH', `trips/${tripId}/bookings/${bookingId}?updateMask.fieldPaths=${encodeURIComponent(field)}`, {
      fields: {
        paid: { mapValue: { fields: { [dewiUid]: { mapValue: { fields: { by: { stringValue: dewiUid }, at: { timestampValue: new Date().toISOString() } } } } } } },
      },
    });
    assert.equal(res.status, 403, `expected 403, got ${res.status} ${res.text.slice(0, 120)}`);
    assert.match(res.text, /PERMISSION_DENIED/);
    const after = await adminGet(`trips/${tripId}/bookings/${bookingId}`);
    assert.equal(after.fields.paid.mapValue.fields?.[dewiUid], undefined);
    await p.getByRole('button', { name: /^Bayar ke Raka/ }).waitFor();
  });

  const sari = await newPhone({ timezoneId: 'Asia/Makassar' });
  phones.sari = sari;
  const lombok = `${BASE}/t/demo-lombok`;

  await step('organizer grants Sari Admin trip and her Persiapan controls appear live', async () => {
    await login(sari.page, 'admin@contoh.test');
    await sari.page.goto(`${lombok}/persiapan`);
    await sari.page.locator('.ticket', { hasText: 'Dewi' }).waitFor();
    assert.equal(await sari.page.getByRole('button', { name: /Tandai lunas/ }).count(), 0);

    await org.page.goto(`${lombok}/orang`);
    await org.page.locator('button.member-row', { hasText: 'Sari' }).click();
    const sheet = org.page.getByRole('dialog', { name: 'Sari' });
    await sheet.getByRole('radio', { name: 'Admin trip' }).click();
    await sheet.locator('[role="radio"][aria-checked="true"]', { hasText: 'Admin trip' }).waitFor();
    await sheet.getByRole('button', { name: 'Tutup' }).click();

    await sari.page.getByRole('button', { name: 'Tandai lunas: Dewi, Villa Senggigi' }).waitFor({ timeout: 10000 });
    await sari.page.getByRole('button', { name: '+ Booking' }).waitFor();
  });

  await step('Booking tab has no add or edit control for organizer, admin or member', async () => {
    for (const [who, ph] of [['organizer', org], ['admin', sari], ['member', mem]]) {
      const p = ph.page;
      await p.goto(`${lombok}/booking`);
      await p.getByRole('heading', { name: 'Booking', exact: true }).waitFor();
      const row = p.locator('.booking-main', { hasText: 'Villa Senggigi' });
      await row.waitFor();
      await noControls(p.locator('main'), `Booking tab (${who})`);
      assert.equal(await p.locator('main input, main textarea, main select').count(), 0, `Booking tab (${who}) has a form field`);
      await row.click();
      const detail = p.getByRole('dialog', { name: 'Villa Senggigi' });
      await detail.getByText('SGG-2412').waitFor();
      await noControls(detail, `Booking detail (${who})`);
      await detail.getByRole('button', { name: 'Tutup' }).click();
      await detail.waitFor({ state: 'hidden' });
    }
    await mem.page.getByRole('radio', { name: 'Punyaku' }).click();
    await mem.page.locator('.booking-main', { hasText: 'Villa Senggigi' }).getByText('Belum').waitFor();
  });

  await step('Home opens with Dewi unpaid; the admin marks her Lunas from Home and Dewi sees it live', async () => {
    await mem.page.goto(lombok);
    await mem.page.locator('#trip-title', { hasText: 'Lombok bareng' }).waitFor();
    assert.match(mem.page.url(), /\/t\/demo-lombok$/);
    const row = mem.page.locator('section', { has: mem.page.getByRole('heading', { name: 'Yang harus kamu bayar' }) }).locator('li.dues-group', { hasText: 'Ke Raka' });
    await row.locator('.row-main .prep-state', { hasText: 'Belum' }).waitFor();
    await row.getByText(/1\.250\.000 · 1 booking/).waitFor();

    // Per orang is Home's view: the admin marks Dewi's transfer to Raka after seeing what it holds.
    await sari.page.goto(lombok);
    const pays = sari.page.locator('section', { has: sari.page.getByRole('heading', { name: 'Pembayaran booking' }) });
    await pays.getByRole('button', { name: 'Tandai semua lunas: Dewi ke Raka' }).click();
    const confirm = sari.page.getByRole('dialog', { name: 'Tandai lunas sekaligus' });
    await confirm.locator('.pay-items li', { hasText: 'Villa Senggigi' }).waitFor();
    assert.match(await confirm.locator('.pay-items-total').textContent(), /Total.*1\.250\.000/);
    await confirm.getByRole('button', { name: 'Tandai 1 booking lunas' }).click();
    await confirm.waitFor({ state: 'hidden' });
    const transfer = pays.locator('.pay-transfer', { hasText: 'Ke Raka' });
    await transfer.locator('.ticket-stub').first().waitFor();
    await transfer.getByText('Rincian 1 booking').click();
    await pays.getByRole('button', { name: 'Batalkan lunas: Dewi, Villa Senggigi' }).waitFor();
    assert.equal(await pays.getByRole('button', { name: /^Tandai semua lunas/ }).count(), 0);
    await shot(sari.page, '390-home-admin-pay');

    await row.locator('.row-main .prep-state', { hasText: 'Lunas' }).waitFor({ timeout: 10000 });
    assert.equal(await row.getByRole('button', { name: /^Bayar ke/ }).count(), 0);
    await mem.page.locator('section', { has: mem.page.getByRole('heading', { name: 'Pembayaran booking' }) }).getByText('1/1').waitFor();
  });

  await step('organizer revokes Sari and her controls disappear', async () => {
    await org.page.goto(`${lombok}/orang`);
    await org.page.locator('button.member-row', { hasText: 'Sari' }).click();
    const sheet = org.page.getByRole('dialog', { name: 'Sari' });
    await sheet.getByRole('radio', { name: 'Anggota' }).click();
    await sheet.locator('[role="radio"][aria-checked="true"]', { hasText: 'Anggota' }).waitFor();
    await sheet.getByRole('button', { name: 'Tutup' }).click();

    await sari.page.goto(`${lombok}/persiapan`);
    await sari.page.getByRole('button', { name: /Batalkan lunas/ }).waitFor({ state: 'detached', timeout: 10000 });
    await sari.page.getByRole('button', { name: '+ Booking' }).waitFor({ state: 'detached' });
    await sari.page.locator('.ticket', { hasText: 'Dewi' }).getByText('Lunas').waitFor();
    assert.equal(await sari.page.getByRole('button', { name: /Tandai lunas|Batalkan lunas|Ubah/ }).count(), 0);
  });

  await step('legacy trip demo-bangkok opens Home directly', async () => {
    const seen = [];
    const track = (f) => f === mem.page.mainFrame() && seen.push(f.url());
    mem.page.on('framenavigated', track);
    await mem.page.goto(`${BASE}/t/demo-bangkok`);
    await mem.page.locator('#trip-title', { hasText: 'Bangkok bareng' }).waitFor();
    mem.page.off('framenavigated', track);
    assert.ok(!seen.some((u) => u.includes('/persiapan')), `went through ${seen.join(', ')}`);
  });

  let expenseId = '';

  await step('Patungan: an equal split over the selected members, with a receipt preview', async () => {
    const o = org.page;
    await o.goto(`${lombok}/patungan`);
    await o.getByText('Belum ada pengeluaran.').waitFor();
    await o.getByRole('button', { name: 'Tambah pengeluaran', exact: true }).click();
    await o.getByRole('dialog', { name: 'Tambah pengeluaran' }).getByRole('button', { name: /Isi manual/ }).click();
    const sheet = o.getByRole('dialog', { name: 'Catat pengeluaran' });
    await sheet.getByLabel('Nama pengeluaran').fill('Makan malam Taliwang');
    await sheet.getByLabel('Jumlah').fill('300.000');
    await sheet.getByLabel('Kategori').fill('Makan');
    await sheet.getByRole('button', { name: 'Sari', exact: true }).click();
    assert.equal(await sheet.getByRole('button', { name: 'Sari', exact: true }).getAttribute('aria-pressed'), 'false');
    const shares = sheet.getByRole('list', { name: 'Bagian tiap member' });
    await shares.locator('li', { hasText: 'Dewi' }).getByText(/150\.000/).waitFor();
    await shares.locator('li', { hasText: 'Raka' }).getByText(/150\.000/).waitFor();
    assert.equal(await shares.locator('li', { hasText: 'Sari' }).count(), 0);
    await pickPhoto(o, sheet, await drawJpeg(o, 'receipt'), 'struk.jpg');
    await o.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
    await sheet.locator('.sheet-body').evaluate((el) => el.scrollTo(0, 0));
    await shot(o, '390-expense-sheet');
    await sheet.locator('.photo-preview').evaluate((el) => el.scrollIntoView({ block: 'end' }));
    await shot(o, '390-expense-sheet-struk');
    await sheet.getByRole('button', { name: 'Simpan' }).click();
    await sheet.waitFor({ state: 'hidden' });
    await o.locator('.expense-row', { hasText: 'Makan malam Taliwang' }).waitFor();
    expenseId = await docIdBy('trips/demo-lombok/expenses', 'title', 'Makan malam Taliwang');
    const e = await adminGet(`trips/demo-lombok/expenses/${expenseId}`);
    assert.equal(e.fields.splitMode.stringValue, 'equal');
    assert.equal(e.fields.hasReceipt.booleanValue, true);
    assert.deepEqual(Object.values(e.fields.shares.mapValue.fields).map((v) => Number(v.integerValue)), [150000, 150000]);
  });

  await step('Patungan: a custom split must add up to the amount', async () => {
    const o = org.page;
    await o.getByRole('button', { name: 'Tambah pengeluaran', exact: true }).click();
    await o.getByRole('dialog', { name: 'Tambah pengeluaran' }).getByRole('button', { name: /Isi manual/ }).click();
    const sheet = o.getByRole('dialog', { name: 'Catat pengeluaran' });
    await sheet.getByLabel('Nama pengeluaran').fill('Sewa motor');
    await sheet.getByLabel('Jumlah').fill('200.000');
    await sheet.getByLabel('Kategori').fill('Transportasi');
    await sheet.getByRole('button', { name: 'Sari', exact: true }).click();
    await sheet.getByRole('radio', { name: 'Pembagian' }).click();
    await sheet.getByLabel('Bagian Raka').fill('80.000');
    await sheet.getByLabel('Bagian Dewi').fill('100.000');
    await sheet.getByText(/belum pas/).waitFor();
    await sheet.getByLabel('Bagian Dewi').fill('120.000');
    await sheet.getByText('Pas dengan jumlah.').waitFor();
    await sheet.getByRole('button', { name: 'Simpan' }).click();
    await sheet.waitFor({ state: 'hidden' });
    await o.locator('.expense-row', { hasText: 'Sewa motor' }).waitFor();
  });

  await step('Patungan: the member outside both splits owes zero; Dewi owes Raka the sum of her shares', async () => {
    await sari.page.goto(`${lombok}/patungan`);
    await sari.page.locator('.expense-row', { hasText: 'Sewa motor' }).waitFor();
    assert.match((await sari.page.locator('.share-total').textContent()).replace(/\s/g, ' '), /^Rp\s?0$/);
    assert.equal(await sari.page.locator('.settle-row', { hasText: 'Kamu' }).count(), 0);

    await mem.page.goto(`${lombok}/patungan`);
    await mem.page.locator('.expense-row', { hasText: 'Sewa motor' }).waitFor();
    assert.match(await mem.page.locator('.share-total').textContent(), /270\.000/);
    const transfer = mem.page.locator('.settle-row', { hasText: /Kamu\s*→\s*transfer ke\s*Raka/ });
    assert.match(await transfer.textContent(), /270\.000/);
  });

  await step('Patungan: the receipt is readable for a participant and refused by the Rules for a non-participant', async () => {
    const path = `trips/demo-lombok/expenses/${expenseId}/private/receipt`;
    await mem.page.locator('.expense-row', { hasText: 'Makan malam Taliwang' }).click();
    const detail = mem.page.getByRole('dialog', { name: 'Makan malam Taliwang' });
    await detail.getByRole('button', { name: 'Lihat struk' }).click();
    const img = detail.getByRole('img', { name: 'Struk Makan malam Taliwang' });
    await img.waitFor();
    await mem.page.waitForFunction((el) => el.complete && el.naturalWidth >= 600, await img.elementHandle());
    const ok = await restFromPage(mem.page, 'GET', path);
    assert.equal(ok.status, 200, `participant read: ${ok.status}`);
    await detail.getByRole('button', { name: 'Tutup' }).click();

    await sari.page.locator('.expense-row', { hasText: 'Makan malam Taliwang' }).click();
    const sDetail = sari.page.getByRole('dialog', { name: 'Makan malam Taliwang' });
    await sDetail.getByText('Bagian tiap member').waitFor();
    assert.equal(await sDetail.getByRole('button', { name: 'Lihat struk' }).count(), 0);
    assert.equal(await sDetail.locator('.share-list li', { hasText: 'Sari' }).count(), 0);
    const refused = await restFromPage(sari.page, 'GET', path);
    assert.equal(refused.status, 403, `non-participant read: ${refused.status}`);
    assert.match(refused.text, /PERMISSION_DENIED/);
    await sDetail.getByRole('button', { name: 'Tutup' }).click();
  });

  await step('Home status: the member saves Ikut · OTW and the organizer sees it live in Rombongan', async () => {
    await org.page.goto(lombok);
    const group = org.page.locator('.people-row');
    await group.getByText('1 ikut · 2 tentatif').waitFor();
    await mem.page.goto(lombok);
    await mem.page.getByRole('button', { name: 'Ubah status kehadiran' }).click();
    await mem.page.getByRole('radiogroup', { name: 'Ikut trip?' }).getByRole('radio', { name: 'Ikut', exact: true }).click();
    await mem.page.getByRole('radiogroup', { name: 'Check-in' }).getByRole('radio', { name: 'OTW' }).click();
    await mem.page.getByRole('button', { name: 'Simpan', exact: true }).click();
    await mem.page.locator('.status-line').getByText('Ikut · OTW').waitFor();
    await group.getByText('2 ikut · 1 tentatif').waitFor({ timeout: 10000 });
    await group.click();
    await org.page.locator('.member-row', { hasText: 'Dewi' }).getByText('OTW').waitFor();
  });

  await step('screenshots at 390, 360 and 430 px', async () => {
    // The organizer settles the Tokyo booking so its Home (with the gallery cover) opens for Dewi.
    await org.page.goto(`${BASE}/t/${tripId}/persiapan`);
    await org.page.getByRole('button', { name: `Tandai lunas: Dewi, ${BOOKING}` }).click();
    await org.page.getByRole('button', { name: `Batalkan lunas: Dewi, ${BOOKING}` }).waitFor();

    await org.page.goto(`${BASE}/?pilih=1`);
    await org.page.locator('.trip-card', { hasText: TRIP_NAME }).waitFor();
    await org.page.locator('.trip-card', { hasText: 'Lombok bareng' }).waitFor();
    await shot(org.page, '390-trip-list');

    await org.page.goto(`${BASE}/t/demo-bangkok/jadwal`);
    await org.page.getByText('Check-in hotel, taruh tas').waitFor();
    await shot(org.page, '390-jadwal');

    await mem.page.goto(`${lombok}/booking`);
    await mem.page.locator('.booking-main', { hasText: 'Villa Senggigi' }).getByText('Lunas').waitFor();
    await shot(mem.page, '390-booking');

    const m = mem.page;
    // Straight to Home, never through Persiapan.
    const seen = [];
    const track = (f) => f === m.mainFrame() && seen.push(f.url());
    m.on('framenavigated', track);
    await m.goto(`${BASE}/t/${tripId}`);
    await m.locator('#trip-title', { hasText: TRIP_NAME }).waitFor();
    m.off('framenavigated', track);
    assert.ok(!seen.some((u) => u.includes('/persiapan')), `went through ${seen.join(', ')}`);
    // Same 13.00 meetup on a phone set to Makassar time: the stored instant is shown in the trip zone.
    assert.match(await m.locator('.meet-row').textContent(), /13\.00/);
    await m.locator('.cover-photo img').waitFor();
    for (const w of [390, 360, 430]) await shotAt(m, w, `${w}-home`);

    await m.goto(`${lombok}/patungan`);
    await m.locator('.expense-row', { hasText: 'Sewa motor' }).waitFor();
    for (const w of [390, 360, 430]) await shotAt(m, w, `${w}-patungan`);
    await m.setViewportSize({ width: 390, height: 844 });

    for (const w of [360, 430]) {
      await m.setViewportSize({ width: w, height: 844 });
      const overflow = await m.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 0, `Patungan overflows by ${overflow}px at ${w}px`);
    }
    await m.setViewportSize({ width: 390, height: 844 });
  });

  await step('Patungan WhatsApp: the payer bank and number go out as two separate messages; others get the summary only', async () => {
    // Records what the page hands to the share sheet and the clipboard.
    const stub = (page) =>
      page.evaluate(() => {
        window.__wa = { shared: [], copied: [] };
        Object.defineProperty(navigator, 'share', { configurable: true, value: async (d) => void window.__wa.shared.push(d.text) });
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => void window.__wa.copied.push(t) } });
      });
    const add = async (page, title, bank, account) => {
      await page.getByRole('button', { name: 'Tambah pengeluaran', exact: true }).click();
      await page.getByRole('dialog', { name: 'Tambah pengeluaran' }).getByRole('button', { name: /Isi manual/ }).click();
      const sheet = page.getByRole('dialog', { name: 'Catat pengeluaran' });
      await sheet.getByLabel('Nama pengeluaran').fill(title);
      await sheet.getByLabel('Jumlah').fill('100.000');
      await sheet.getByRole('button', { name: 'Sari', exact: true }).click();
      await sheet.getByLabel('Bank').fill(bank);
      await sheet.getByLabel('Nomor rekening').fill(account);
      await sheet.getByRole('button', { name: 'Simpan' }).click();
      await sheet.waitFor({ state: 'hidden' });
    };
    const openShare = async (page, title) => {
      await page.locator('.expense-row', { hasText: title }).click();
      await page.getByRole('dialog', { name: title }).getByRole('button', { name: 'Bagikan ke WhatsApp' }).click();
      const share = page.getByRole('dialog', { name: 'Bagikan ke WhatsApp' });
      await share.getByRole('button', { name: 'Bagikan ringkasan' }).waitFor();
      return share;
    };

    const o = org.page;
    await o.goto(`${lombok}/patungan`);
    await stub(o);
    await add(o, 'Tiket kapal Gili', 'BCA', '0012345678');
    const id = await docIdBy('trips/demo-lombok/expenses', 'title', 'Tiket kapal Gili');
    const pay = await adminGet(`trips/demo-lombok/expenses/${id}/private/pay`);
    assert.deepEqual(pay.fields, { account: { stringValue: '0012345678' }, bank: { stringValue: 'BCA' } });

    // The offer after saving opens the messages of the saved expense.
    await o.locator('.share-offer').getByRole('button', { name: 'Bagikan ke WhatsApp' }).click();
    const share = o.getByRole('dialog', { name: 'Bagikan ke WhatsApp' });
    await share.getByRole('region', { name: 'Ringkasan' }).getByText(/Transfer ke Raka · BCA/).waitFor();
    const summary = share.getByRole('region', { name: 'Ringkasan' }).locator('.wa-preview');
    const summaryText = await summary.textContent();
    assert.match(summaryText, /^💸 \*LOMBOK BARENG · PENGELUARAN BARU\*\n\*Tiket kapal Gili\* · /);
    assert.ok(!summaryText.includes('0012345678'), 'the summary carries the account number');
    const number = share.getByRole('region', { name: 'Nomor rekening' });
    assert.equal(await number.locator('.wa-preview').textContent(), '0012345678');
    await share.getByRole('button', { name: 'Bagikan ringkasan' }).click();
    await number.getByRole('button', { name: 'Bagikan nomor rekening' }).click();
    await number.getByRole('button', { name: 'Salin nomor rekening' }).click();
    await number.getByText('Nomor rekening disalin', { exact: true }).waitFor();
    const calls = await o.evaluate(() => window.__wa);
    assert.deepEqual(calls.shared, [summaryText, '0012345678']);
    assert.deepEqual(calls.copied, ['0012345678']);
    await share.getByRole('button', { name: 'Tutup' }).click();

    // An account without a bank name: no transfer line and no number message.
    await add(o, 'Bensin motor', '', '0012345678');
    const noBank = await openShare(o, 'Bensin motor');
    assert.ok(!(await noBank.locator('.wa-preview').first().textContent()).includes('Transfer'));
    assert.equal(await noBank.getByRole('region', { name: 'Nomor rekening' }).count(), 0);
    await noBank.getByRole('button', { name: 'Tutup' }).click();

    // A participant reads the pay detail and gets both messages.
    await mem.page.goto(`${lombok}/patungan`);
    const dewi = await openShare(mem.page, 'Tiket kapal Gili');
    await dewi.getByRole('region', { name: 'Nomor rekening' }).getByText('0012345678').waitFor();
    await dewi.getByRole('button', { name: 'Tutup' }).click();

    // Sari is outside the split and may not read it: the summary only.
    await sari.page.goto(`${lombok}/patungan`);
    const outside = await openShare(sari.page, 'Tiket kapal Gili');
    const outsideText = await outside.locator('.wa-preview').first().textContent();
    assert.match(outsideText, /- Raka : Rp50\.000/);
    assert.ok(!outsideText.includes('Transfer') && !outsideText.includes('0012345678'));
    assert.equal(await outside.getByRole('region', { name: 'Nomor rekening' }).count(), 0);
    await outside.getByRole('button', { name: 'Tutup' }).click();

    // After an edit the offer reads PENGELUARAN DIUBAH, with the bank just saved.
    await o.locator('.expense-row', { hasText: 'Bensin motor' }).click();
    await o.getByRole('dialog', { name: 'Bensin motor' }).getByRole('button', { name: 'Ubah' }).click();
    const edit = o.getByRole('dialog', { name: 'Ubah pengeluaran' });
    await edit.getByLabel('Bank').fill('Jago');
    await edit.getByRole('button', { name: 'Simpan' }).click();
    await edit.waitFor({ state: 'hidden' });
    await o.locator('.share-offer').getByRole('button', { name: 'Bagikan ke WhatsApp' }).click();
    const edited = o.getByRole('dialog', { name: 'Bagikan ke WhatsApp' });
    await edited.getByRole('region', { name: 'Nomor rekening' }).getByText('0012345678').waitFor();
    const editedText = await edited.locator('.wa-preview').first().textContent();
    assert.match(editedText, /^💸 \*LOMBOK BARENG · PENGELUARAN DIUBAH\*\n\*Bensin motor\*/);
    assert.match(editedText, /Transfer ke Raka · Jago$/);
    await edited.getByRole('button', { name: 'Tutup' }).click();

    // Saved offline, not yet on the server: no actions and no number until the server has it.
    await org.ctx.setOffline(true);
    await add(o, 'Parkir pantai', 'BCA', '0012345678');
    const waiting = await openShare(o, 'Parkir pantai');
    await waiting.getByText(/^Menunggu tersimpan/).waitFor();
    assert.equal(await waiting.getByRole('button', { name: 'Bagikan ringkasan' }).isDisabled(), true);
    assert.equal(await waiting.getByRole('button', { name: 'Salin ringkasan' }).isDisabled(), true);
    assert.equal(await waiting.getByRole('region', { name: 'Nomor rekening' }).count(), 0);
    assert.ok(!(await waiting.locator('.wa-preview').first().textContent()).includes('Transfer'));
    await org.ctx.setOffline(false);
    await waiting.getByRole('region', { name: 'Nomor rekening' }).getByText('0012345678').waitFor({ timeout: 30000 });
    assert.equal(await waiting.getByRole('button', { name: 'Bagikan ringkasan' }).isDisabled(), false);
    await waiting.getByText(/Transfer ke Raka · BCA/).waitFor();
    await waiting.getByRole('button', { name: 'Tutup' }).click();
  });
} catch (e) {
  if (!e?.reported) report(`FAIL outside a step: ${String(e?.message).split('\n')[0]}`);
} finally {
  await browser.close();
  await server.close();
}
const failed = results.some((r) => r.startsWith('FAIL') || r.startsWith('PAGE ERROR'));
console.log(failed ? 'redesign: FAILED' : `redesign: all ${results.filter((r) => r.startsWith('PASS')).length} steps passed`);
process.exit(failed ? 1 : 0);
