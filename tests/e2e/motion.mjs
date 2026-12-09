// Motion walkthrough against the local emulators, driving the installed Microsoft Edge with phone contexts
// (Android or iPhone user agents, installed-app emulation as in followup.mjs). Checks what the motion pass
// promises: drawings that play once and then rest, and still drawings under prefers-reduced-motion.
// Prints one PASS/FAIL line per step. Screenshots are saved only when MOTION_SHOTS names a folder.
// Prereq: emulators running (npm run emulators). Run: npm run test:motion
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { useEmulatorEnv } from './emulator-env.mjs';
import { onboard } from './onboard.mjs';

const PORT = 5178;
const BASE = `http://localhost:${PORT}`;
const PASSWORD = 'jalan-bareng-123';
const SHOTS = process.env.MOTION_SHOTS;
const UA = {
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
};
const results = [];
const phones = {};

useEmulatorEnv();
execFileSync(process.execPath, ['scripts/seed.mjs'], { stdio: 'inherit' });
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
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

async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/**
 * Runs in every document of a phone context before the app. `standalone`: this phone runs the installed
 * app, except in a page whose window.name is 'tab' (a browser tab on the same phone).
 */
function phoneInit({ standalone }) {
  if (standalone && window.name !== 'tab') {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (q) => {
      const mql = real(q);
      if (/display-mode:\s*standalone/.test(q)) Object.defineProperty(mql, 'matches', { configurable: true, get: () => true });
      return mql;
    };
    Object.defineProperty(navigator, 'standalone', { configurable: true, get: () => true });
  }
  // Each drawing that enters the page, with how many of its animations run at that moment. Read at
  // insertion so a busy main thread right after it cannot hide a draw that did start.
  window.__art = [];
  new MutationObserver((muts) => {
    for (const m of muts) {
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        for (const el of [n, ...n.querySelectorAll('svg.art')].filter((x) => x.matches('svg.art'))) {
          const running = el.getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length;
          window.__art.push({ cls: el.getAttribute('class'), running });
        }
      }
    }
  }).observe(document, { childList: true, subtree: true });
}

/**
 * A phone context: Android by default, running as the installed app unless `standalone` is false.
 * `reducedMotion: 'reduce'` makes prefers-reduced-motion match.
 */
async function newPhone({ ua = UA.android, standalone = true, width = 390, reducedMotion = 'no-preference' } = {}) {
  const ctx = await browser.newContext({
    viewport: { width, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'id-ID',
    timezoneId: 'Asia/Jakarta',
    permissions: ['notifications'],
    userAgent: ua,
    reducedMotion,
  });
  await ctx.addInitScript(phoneInit, { standalone });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => report(`PAGE ERROR ${e.message}`));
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

/** How many animations under the element are running right now (finished and idle ones do not count). */
async function runningAnimations(locator) {
  return locator.evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length);
}

/** The drawings whose class list includes `cls` that entered the page so far, oldest first (see phoneInit). */
async function appeared(page, cls) {
  return page.evaluate((c) => window.__art.filter((a) => a.cls.split(' ').includes(c)), cls);
}

const nav = (page, name) => page.locator('.bottom-nav').getByRole('link', { name, exact: true });

// Lombok has no Jadwal items in the seed, so every day of it shows the empty state.
const emptyJadwal = `${BASE}/t/demo-lombok/jadwal`;

try {
  await step('empty Jadwal: the route drawing strokes in once, then rests', async () => {
    phones.raka = await newPhone();
    const p = phones.raka.page;
    await login(p, 'raka@contoh.test');
    await p.goto(emptyJadwal);
    const art = p.locator('.empty .art-route');
    await art.waitFor();
    const [first, ...more] = await appeared(p, 'art-route');
    assert.ok(first.running > 0, `expected the drawing to be animating when it appears, found ${first.running} running`);
    assert.equal(more.length, 0, 'the drawing was mounted more than once');
    assert.equal(await art.evaluate((el) => el.classList.contains('draw')), true);
    await p.getByText('Belum ada kegiatan di hari ini.').waitFor();
    await p.waitForTimeout(800);
    assert.equal(await runningAnimations(art), 0, 'the drawing still animates 800 ms after it appeared');
    await shot(p, '390-jadwal-empty');
  });

  await step('empty Jadwal: going away and back in the same page load does not replay the drawing', async () => {
    const p = phones.raka.page;
    await nav(p, 'Booking').click();
    await p.getByRole('heading', { name: 'Booking', exact: true }).waitFor();
    await p.locator('.empty .art-route').waitFor({ state: 'detached' });
    await nav(p, 'Jadwal').click();
    const art = p.locator('.empty .art-route');
    await art.waitFor();
    const back = await appeared(p, 'art-route');
    assert.equal(back.length, 2);
    assert.equal(back[1].running, 0, 'the drawing replayed on a return visit');
    assert.equal(await runningAnimations(art), 0, 'the drawing replayed on a return visit');
    assert.equal(await art.evaluate((el) => el.classList.contains('draw')), false);
    // A different day of the same empty schedule is the same state: still no replay.
    await p.locator('.day-chips').getByRole('tab').nth(1).click();
    await art.waitFor();
    assert.equal(await runningAnimations(art), 0, 'the drawing replayed after picking another day');
  });

  await step('reduced motion: the route drawing is shown finished and still', async () => {
    phones.still = await newPhone({ reducedMotion: 'reduce' });
    const p = phones.still.page;
    await login(p, 'raka@contoh.test');
    await p.goto(emptyJadwal);
    const art = p.locator('.empty .art-route');
    await art.waitFor();
    // First appearance in this page load, so it carries the draw class; reduced motion must still keep it still.
    assert.equal(await art.evaluate((el) => el.classList.contains('draw')), true);
    assert.equal(await runningAnimations(art), 0, 'something animates under reduced motion');
    // Not even a 0.01 ms run of the draw: the reduced-motion rule removes it, so no end frame can be wrong.
    assert.equal(await art.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
    const offsets = await art.evaluate((el) => [...el.querySelectorAll('path')].map((x) => getComputedStyle(x).strokeDashoffset));
    assert.ok(offsets.length > 0);
    assert.deepEqual([...new Set(offsets)], ['0px'], `stroke-dashoffset values: ${offsets.join(', ')}`);
    await shot(p, '390-jadwal-empty-reduced');
  });
  await step('reduced motion: a flying plane stays parked mid-route', async () => {
    // No screen flies the plane yet, so this places the loader's markup (classes from PlaneRoute) on a page.
    const place = (page) =>
      page.evaluate(() => {
        document.querySelector('#fly-probe')?.remove();
        document.body.insertAdjacentHTML(
          'beforeend',
          '<svg id="fly-probe" class="art art-plane is-flying" width="128" height="96" viewBox="0 0 128 96"><g class="a-plane"><path d="M53 36H75"/></g></svg>',
        );
      });
    const plane = (page) => page.locator('#fly-probe .a-plane');
    await place(phones.raka.page);
    assert.ok((await runningAnimations(plane(phones.raka.page))) > 0, 'the plane does not fly with motion allowed');
    await place(phones.still.page);
    const still = plane(phones.still.page);
    assert.equal(await still.evaluate((el) => el.getAnimations().length), 0, 'the plane animates under reduced motion');
    assert.deepEqual(await still.evaluate((el) => [getComputedStyle(el).transform, getComputedStyle(el).opacity]), ['none', '1']);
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
console.log(failed ? 'motion: FAILED' : `motion: all ${results.filter((r) => r.startsWith('PASS')).length} steps passed`);
process.exit(failed ? 1 : 0);
