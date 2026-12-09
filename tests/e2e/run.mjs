// Two-account live test against the local emulators, driving the installed Microsoft Edge.
// Prereq: emulators running (npm run emulators) or launched by `npm run test:e2e`.
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { useEmulatorEnv } from './emulator-env.mjs';
import { onboard } from './onboard.mjs';

const PORT = 5174;
const BASE = `http://localhost:${PORT}`;
const PASSWORD = 'jalan-bareng-123';
const results = [];

useEmulatorEnv();
execFileSync(process.execPath, ['scripts/seed.mjs'], { stdio: 'inherit' });
const server = await createServer({ server: { port: PORT, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ channel: process.env.E2E_CHANNEL ?? 'msedge', headless: process.env.HEADED !== '1' });

async function step(name, fn) {
  const t = Date.now();
  try {
    await fn();
    results.push(`PASS ${name} (${Date.now() - t} ms)`);
  } catch (e) {
    results.push(`FAIL ${name}: ${e.message.split('\n')[0]}`);
    for (const [label, ph] of Object.entries({ owner, teman, outsider })) {
      const text = await ph.page.evaluate(() => `${location.href} :: ${document.body.innerText.slice(0, 400)}`).catch(() => '');
      results.push(`  ${label}: ${text.replace(/\s+/g, ' ')}`);
    }
    throw e;
  }
}

async function newPhone() {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'id-ID', timezoneId: 'Asia/Tokyo', permissions: ['notifications'] });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => results.push(`PAGE ERROR ${e.message}`));
  return { ctx, page };
}

async function login(page, email) {
  await page.goto(`${BASE}/masuk`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Kata sandi').fill(PASSWORD);
  await page.getByRole('button', { name: 'Masuk', exact: true }).click();
  await onboard(page);
  await page.getByRole('heading', { name: 'Trip kamu' }).or(page.locator('#trip-title')).first().waitFor();
}

const stamp = Date.now();
const temanEmail = `teman${stamp}@contoh.test`;
let inviteUrl = '';
const owner = await newPhone();
const teman = await newPhone();
const outsider = await newPhone();

try {
  await step('owner signs in and creates an editor invite for a specific email', async () => {
    await login(owner.page, 'raka@contoh.test');
    await owner.page.goto(`${BASE}/t/demo-bangkok/orang`);
    await owner.page.getByRole('radio', { name: 'Email' }).click();
    await owner.page.getByLabel('Email teman').fill(temanEmail.toUpperCase());
    await owner.page.getByLabel('Peran', { exact: true }).selectOption('editor');
    await owner.page.getByRole('button', { name: 'Kirim undangan' }).click();
    const link = owner.page.locator('.notice p.small');
    await link.waitFor();
    inviteUrl = (await link.textContent()).trim().replace(/^https?:\/\/[^/]+/, BASE);
    assert.match(inviteUrl, /\/undangan\/demo-bangkok\//);
  });

  await step('a forwarded link opened by another verified account grants nothing', async () => {
    await login(outsider.page, 'luar@contoh.test');
    await outsider.page.goto(inviteUrl);
    await outsider.page.getByRole('heading', { name: 'Undangan ini tidak ada atau untuk akun lain' }).waitFor();
    await outsider.page.goto(`${BASE}/t/demo-bangkok`);
    await outsider.page.getByRole('heading', { name: 'Kamu sudah tidak punya akses ke trip ini' }).waitFor();
  });

  await step('invitee signs up, verifies email, accepts and lands on Home', async () => {
    const p = teman.page;
    await p.goto(inviteUrl);
    await p.waitForURL(/\/masuk/);
    await p.getByRole('link', { name: 'Buat akun' }).click();
    await p.getByLabel('Nama panggilan').fill('Teman');
    await p.getByLabel('Email').fill(temanEmail);
    await p.getByLabel('Kata sandi').fill(PASSWORD);
    await p.getByRole('button', { name: 'Buat akun' }).click();
    await p.getByRole('button', { name: 'Verifikasi otomatis (khusus emulator)' }).click();
    await onboard(p);
    await p.getByRole('button', { name: 'Terima undangan' }).click();
    await p.locator('#trip-title').waitFor();
  });

  await step('owner changes the meetup time and the invitee sees it without reload', async () => {
    const meetup = teman.page.getByText(/\d\d\.\d\d WIB/).first();
    const before = await meetup.textContent();
    await owner.page.goto(`${BASE}/t/demo-bangkok/atur`);
    await owner.page.getByLabel('Jam titik kumpul', { exact: true }).fill('06:15');
    await owner.page.getByRole('button', { name: 'Simpan perubahan' }).click();
    await owner.page.locator('#trip-title').waitFor();
    await teman.page.getByText(/06\.15 WIB/).first().waitFor({ timeout: 10000 });
    assert.notEqual(before, await meetup.textContent());
  });

  await step('two editors add activities at the same time and both see both', async () => {
    await Promise.all([owner.page.goto(`${BASE}/t/demo-bangkok/jadwal`), teman.page.goto(`${BASE}/t/demo-bangkok/jadwal`)]);
    const add = async (page, title) => {
      await page.getByRole('button', { name: 'Kegiatan', exact: true }).click();
      await page.getByLabel('Kegiatan', { exact: true }).fill(title);
      await page.getByRole('button', { name: 'Simpan' }).click();
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
    };
    await Promise.all([add(owner.page, `Pasar malam ${stamp}`), add(teman.page, `Rooftop ${stamp}`)]);
    for (const page of [owner.page, teman.page]) {
      await page.getByText(`Pasar malam ${stamp}`).waitFor();
      await page.getByText(`Rooftop ${stamp}`).waitFor();
    }
  });

  await step('invitee check-in appears live on the owner Orang', async () => {
    await owner.page.goto(`${BASE}/t/demo-bangkok`);
    await teman.page.goto(`${BASE}/t/demo-bangkok`);
    await teman.page.getByRole('button', { name: 'Ubah status kehadiran' }).click();
    await teman.page.getByRole('radiogroup', { name: 'Check-in' }).getByRole('radio', { name: 'OTW' }).click();
    await teman.page.getByRole('button', { name: 'Simpan', exact: true }).click();
    await teman.page.getByText('Ikut · OTW').waitFor();
    await owner.page.goto(`${BASE}/t/demo-bangkok/orang`);
    await owner.page.locator('.rows li', { hasText: 'Teman' }).getByText(/OTW/).waitFor({ timeout: 10000 });
  });

  await step('owner removes the invitee and their open screen loses access live', async () => {
    await owner.page.goto(`${BASE}/t/demo-bangkok/orang`);
    owner.page.once('dialog', (d) => d.accept());
    await owner.page.locator('.rows li', { hasText: temanEmail }).getByRole('button').click();
    await owner.page.getByRole('dialog').getByRole('button', { name: 'Keluarkan dari trip' }).click();
    await teman.page.getByRole('heading', { name: 'Kamu sudah tidak punya akses ke trip ini' }).waitFor({ timeout: 10000 });
  });

  await step('switching account on the same browser shows only the new account', async () => {
    const p = teman.page;
    await p.getByRole('button', { name: 'Ganti akun' }).click();
    await p.waitForURL(/\/masuk\?ganti=1/);
    await p.getByLabel('Email').fill('dewi@contoh.test');
    await p.getByLabel('Kata sandi').fill(PASSWORD);
    await p.getByRole('button', { name: 'Masuk', exact: true }).click();
    await onboard(p);
    await p.getByRole('heading', { name: 'Trip kamu' }).waitFor();
    await p.getByRole('button', { name: 'Akun dan pengaturan' }).click();
    await p.getByRole('menu').getByText('Masuk sebagai dewi@contoh.test').waitFor();
    await p.keyboard.press('Escape');
    assert.equal(await p.getByText(temanEmail).count(), 0);
    assert.equal(await p.evaluate(() => localStorage.getItem('jb.lastTrip')), null);
  });

  // From here the second phone is Dewi, a plain member of the seeded trip.
  const dewi = teman;

  await step('owner opens a poll, a member votes live, the owner closes it', async () => {
    const o = owner.page;
    await Promise.all([o.goto(`${BASE}/t/demo-bangkok/daftar`), dewi.page.goto(`${BASE}/t/demo-bangkok/daftar`)]);
    await o.getByRole('button', { name: 'Voting', exact: true }).click();
    const sheet = o.getByRole('dialog');
    await sheet.getByLabel('Pertanyaan').fill(`Makan malam ${stamp}`);
    await sheet.getByLabel('Pilihan, satu per baris').fill(`Som Tam ${stamp}\nJay Fai ${stamp}`);
    await sheet.getByRole('button', { name: 'Buat voting' }).click();
    await sheet.waitFor({ state: 'hidden' });
    // The device is trusted after onboarding, so the local echo comes from IndexedDB a moment after the click.
    await dewi.page.getByLabel(`Jay Fai ${stamp}`).click();
    const row = o.locator('.rows li', { hasText: `Jay Fai ${stamp}` });
    await row.getByText('Dewi').waitFor({ timeout: 10000 });
    await o.locator('li', { hasText: `Makan malam ${stamp}` }).getByRole('button', { name: 'Tutup voting' }).click();
    await dewi.page.locator('li', { hasText: `Makan malam ${stamp}` }).getByText('Voting ditutup').waitFor({ timeout: 10000 });
    assert.equal(await dewi.page.getByLabel(`Jay Fai ${stamp}`).isDisabled(), true);
  });

  await step('owner records an uneven custom split and the member sees their debt live', async () => {
    const o = owner.page;
    await Promise.all([o.goto(`${BASE}/t/demo-bangkok/patungan`), dewi.page.goto(`${BASE}/t/demo-bangkok/patungan`)]);
    await o.getByRole('button', { name: 'Tambah pengeluaran', exact: true }).click();
    await o.getByRole('dialog', { name: 'Tambah pengeluaran' }).getByRole('button', { name: /Isi manual/ }).click();
    const sheet = o.getByRole('dialog');
    await sheet.getByLabel('Nama pengeluaran').fill(`Grab ${stamp}`);
    await sheet.getByLabel('Jumlah').fill('100.000');
    await sheet.getByRole('radio', { name: 'Pembagian' }).click();
    await sheet.getByLabel('Bagian Raka').fill('70.000');
    await sheet.getByLabel('Bagian Dewi').fill('20.000');
    await sheet.getByText(/belum pas: kurang/).waitFor();
    await sheet.getByLabel('Bagian Dewi').fill('30.000');
    await sheet.getByRole('button', { name: 'Simpan' }).click();
    await sheet.waitFor({ state: 'hidden' });
    await dewi.page.getByText(`Grab ${stamp}`).waitFor({ timeout: 10000 });
    const transfer = dewi.page.locator('.settle-row', { hasText: /Kamu\s*→\s*transfer ke\s*Raka/ }).first();
    assert.match(await transfer.textContent(), /30\.000/);
  });
} finally {
  console.log(results.join('\n'));
  await browser.close();
  await server.close();
}
const failed = results.some((r) => r.startsWith('FAIL') || r.startsWith('PAGE ERROR'));
process.exit(failed ? 1 : 0);
