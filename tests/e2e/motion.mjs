// Motion walkthrough against the local emulators, driving the installed Microsoft Edge with phone contexts
// (Android or iPhone user agents, installed-app emulation as in followup.mjs). Checks what the motion pass
// promises: drawings that play once and then rest, and still drawings under prefers-reduced-motion.
// The travel loader steps slow, hold or block the Firestore emulator per phone (context.route), and the
// failed-check step briefly loads emulator rules that deny reading the profile, restoring firestore.rules after.
// Prints one PASS/FAIL line per step. Screenshots are saved only when MOTION_SHOTS names a folder.
// With --record it also writes the evidence in docs/screenshots/motion/: three 390x844 clips (webm) and
// 360 and 430 px screenshots of the loader, its failed state, a skeleton, the scan line and an empty state.
// Recording needs Playwright's ffmpeg build (see README); only --record (or MOTION_SHOTS) writes files.
// Prereq: emulators running (npm run emulators). Run: npm run test:motion
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { useEmulatorEnv } from './emulator-env.mjs';
import { onboard } from './onboard.mjs';

const PORT = 5178;
const BASE = `http://localhost:${PORT}`;
const PASSWORD = 'jalan-bareng-123';
const SHOTS = process.env.MOTION_SHOTS;
const RECORD = process.argv.includes('--record');
const OUT = 'docs/screenshots/motion';
const UA = {
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  desktop: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
};
const results = [];
const phones = {};
const FIRESTORE = 'http://127.0.0.1:8080';
const RULES = readFileSync('firestore.rules', 'utf8');

useEmulatorEnv();
// The receipt steps read a photo on the device: the OCR files under public/ocr are generated, not committed.
execFileSync(process.execPath, ['scripts/copy-ocr-assets.mjs'], { stdio: 'inherit' });
execFileSync(process.execPath, ['scripts/seed.mjs'], { stdio: 'inherit' });
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
if (RECORD) mkdirSync(OUT, { recursive: true });
const server = await createServer({ server: { port: PORT, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ channel: process.env.E2E_CHANNEL ?? 'msedge', headless: process.env.HEADED !== '1' });

function report(line) {
  results.push(line);
  console.log(line);
}

async function step(name, fn) {
  // MOTION_ONLY=<regex> runs just the matching steps (each must then stand on its own).
  if (process.env.MOTION_ONLY && !new RegExp(process.env.MOTION_ONLY).test(name)) return;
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
          window.__art.push({ cls: el.getAttribute('class'), running, w: el.getAttribute('width') });
        }
      }
    }
  }).observe(document, { childList: true, subtree: true });

  // Each onboarding step container (.onb-stage) that entered the page: the step it showed, how many animations
  // ran at that moment, and when its opacity first read 1 (ms after it entered).
  window.__onb = [];
  new MutationObserver((muts) => {
    for (const m of muts) {
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        for (const el of [n, ...n.querySelectorAll('.onb-stage')].filter((x) => x.matches('.onb-stage'))) {
          const entry = {
            step: document.querySelector('main.onb')?.dataset.step,
            running: el.getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length,
            settled: null,
          };
          const t0 = performance.now();
          const look = () => {
            if (!el.isConnected) return;
            if (getComputedStyle(el).opacity === '1') entry.settled = performance.now() - t0;
            else requestAnimationFrame(look);
          };
          look();
          window.__onb.push(entry);
        }
      }
    }
  }).observe(document, { childList: true, subtree: true });

  // Home: each card that entered with .reveal and each countdown block that entered with .phase-in, with its
  // class, its --i (stagger slot) and how many animations ran on it at that moment.
  window.__enter = [];
  new MutationObserver((muts) => {
    for (const m of muts) {
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        for (const el of [n, ...n.querySelectorAll('.reveal, .phase-in')].filter((x) => x.matches('.reveal, .phase-in'))) {
          window.__enter.push({
            cls: el.getAttribute('class'),
            i: el.style.getPropertyValue('--i'),
            running: el.getAnimations().filter((a) => a.playState === 'running').length,
            text: el.textContent.slice(0, 40),
          });
        }
      }
    }
  }).observe(document, { childList: true, subtree: true });

  // The travel loader: each one that became visible (computed visibility and opacity), how long after it
  // entered the page and with what text; and every data-step /mulai showed, in order, with the time.
  window.__loader = { seen: [], steps: [] };
  let polling = false;
  const check = () => {
    for (const el of document.querySelectorAll('.travel-loader')) {
      el.__in ??= performance.now();
      const cs = getComputedStyle(el);
      if (!el.__seen && cs.visibility === 'visible' && Number(cs.opacity) > 0) {
        el.__seen = true;
        window.__loader.seen.push({ after: performance.now() - el.__in, text: el.textContent });
      }
    }
    const step = document.querySelector('main.onb')?.dataset.step;
    if (step && window.__loader.steps.at(-1)?.step !== step) window.__loader.steps.push({ step, at: Date.now() });
  };
  // Opacity eases in after the phase flips, so keep looking each frame while a loader is mounted.
  const poll = () => {
    check();
    if (document.querySelector('.travel-loader')) requestAnimationFrame(poll);
    else polling = false;
  };
  new MutationObserver(() => {
    check();
    if (!polling && document.querySelector('.travel-loader')) {
      polling = true;
      requestAnimationFrame(poll);
    }
  }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-phase', 'data-step'] });
}

/**
 * A phone context: Android by default, running as the installed app unless `standalone` is false.
 * `reducedMotion: 'reduce'` makes prefers-reduced-motion match.
 */
async function newPhone({ ua = UA.android, standalone = true, width = 390, reducedMotion = 'no-preference', recordDir = '' } = {}) {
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
    ...(recordDir ? { recordVideo: { dir: recordDir, size: { width: 390, height: 844 } } } : {}),
  });
  await ctx.addInitScript(phoneInit, { standalone });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => report(`PAGE ERROR ${e.message}`));
  return { ctx, page };
}

/** Signs in and stops there; the app then takes the phone to /mulai on its own. */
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

/** How many animations under the element are running right now (finished and idle ones do not count). */
async function runningAnimations(locator) {
  return locator.evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length);
}

/** The drawings whose class list includes `cls` that entered the page so far, oldest first (see phoneInit). */
async function appeared(page, cls) {
  return page.evaluate((c) => window.__art.filter((a) => a.cls.split(' ').includes(c)), cls);
}

/** Replaces the emulator's rules (the file on disk is never touched). */
async function loadRules(content) {
  const res = await fetch(`${FIRESTORE}/emulator/v1/projects/demo-jalan-bareng:securityRules`, {
    method: 'PUT',
    body: JSON.stringify({ rules: { files: [{ content }] } }),
  });
  if (!res.ok) throw new Error(`loading rules: ${res.status} ${await res.text()}`);
}

// firestore.rules with reading your own profile turned off (delete stays), for the failed-check steps.
const DENY_PROFILE = RULES.replace('allow read, delete: if signedIn() && me() == userId;', 'allow delete: if signedIn() && me() == userId;');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const loaderSeen = (page) => page.evaluate(() => window.__loader.seen);
const stepsShown = (page) => page.evaluate(() => window.__loader.steps);
const onbStep = (page) => page.locator('main.onb[data-step]');

const stages = (page) => page.evaluate(() => window.__onb);

/** The account's uid, from a REST sign-in to the Auth emulator. */
async function uidOf(email) {
  const res = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true }),
  });
  return (await res.json()).localId;
}

/** Writes `fields` (Firestore REST values) on a document, as the emulator owner (a realtime snapshot for the app). */
async function patchDoc(path, fields) {
  const mask = Object.keys(fields).map((f) => `updateMask.fieldPaths=${f}`).join('&');
  const top = {};
  for (const [f, v] of Object.entries(fields)) {
    const [head, sub] = f.split('.');
    top[head] = sub ? { mapValue: { fields: { ...top[head]?.mapValue.fields, [sub]: v } } } : v;
  }
  const res = await fetch(`${FIRESTORE}/v1/projects/demo-jalan-bareng/databases/(default)/documents/${path}?${mask}`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: top }),
  });
  if (!res.ok) throw new Error(`write ${path}: ${res.status} ${await res.text()}`);
}

/** Signs in to the Auth emulator over REST for the account's uid, then writes an unrelated field on its profile (a realtime snapshot). */
async function touchProfile(email) {
  const localId = await uidOf(email);
  const url = `${FIRESTORE}/v1/projects/demo-jalan-bareng/databases/(default)/documents/users/${localId}?updateMask.fieldPaths=motionProbe`;
  const w = await fetch(url, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { motionProbe: { integerValue: String(Date.now() % 100000) } } }),
  });
  if (!w.ok) throw new Error(`profile write: ${w.status} ${await w.text()}`);
}
const reseed = () => execFileSync(process.execPath, ['scripts/seed.mjs'], { stdio: 'ignore' });
/**
 * The primary button must not be moved by the entrance (vertical position and size read right after the step mounts
 * and once it has settled agree within 1 px; the slide itself is horizontal) and must be fully on screen unscrolled.
 */
const stable = async (page, name) => {
  const button = page.getByRole('button', { name, exact: true });
  const first = await button.boundingBox();
  await page.waitForFunction(() => window.__onb.at(-1)?.settled !== null);
  const last = await button.boundingBox();
  for (const k of ['y', 'width', 'height']) assert.ok(Math.abs(first[k] - last[k]) <= 1, `"${name}" ${k} moved from ${first[k]} to ${last[k]}`);
  const vh = page.viewportSize().height;
  assert.ok(last.y >= 0 && last.y + last.height <= vh, `"${name}" spans ${Math.round(last.y)}-${Math.round(last.y + last.height)} of ${vh}`);
};

const nav = (page, name) => page.locator('.bottom-nav').getByRole('link', { name, exact: true });

/**
 * Runs `act` (a key press or a click) and watches the open sheet from inside the page until it is closed:
 * whether it took `is-closing`, how long after the key or click it lost `open`, and the most animations seen
 * running on it (backdrop included) meanwhile.
 */
async function timeClose(page, dialog, act) {
  await dialog.evaluate((d) => {
    const rec = { closing: false, closedAfter: null, maxRunning: 0, t0: null };
    window.__close = rec;
    const start = () => (rec.t0 ??= performance.now());
    document.addEventListener('keydown', start, { capture: true, once: true });
    document.addEventListener('click', start, { capture: true, once: true });
    const look = () => {
      if (d.classList.contains('is-closing')) rec.closing = true;
      if (rec.t0 !== null && !d.open) {
        rec.closedAfter ??= performance.now() - rec.t0;
        return;
      }
      if (rec.t0 !== null) rec.maxRunning = Math.max(rec.maxRunning, d.getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length);
      requestAnimationFrame(look);
    };
    new MutationObserver(look).observe(d, { attributes: true, attributeFilter: ['class', 'open'] });
    requestAnimationFrame(look);
  });
  await act();
  await page.waitForFunction(() => window.__close.closedAfter !== null);
  return page.evaluate(() => window.__close);
}

/** The focused element, as role/label/text for messages. */
const focused = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    return el ? `${el.tagName.toLowerCase()} "${el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 30)}"` : 'none';
  });

/** Box of `el` relative to the viewport, from inside the page (getBoundingClientRect). */
const rect = (locator) => locator.evaluate((el) => el.getBoundingClientRect().toJSON());

/** Asserts the moving mark (pill or nav indicator) covers `target` horizontally, within 1 px. */
async function assertUnder(mark, target, what) {
  const m = await rect(mark);
  const t = await rect(target);
  assert.ok(Math.abs(m.left - t.left) <= 1, `${what}: mark left ${m.left}, option left ${t.left}`);
  assert.ok(Math.abs(m.width - t.width) <= 1, `${what}: mark width ${m.width}, option width ${t.width}`);
}

/** Waits until no transition or animation runs on the element (its own, not the subtree). */
const settled = (locator) => locator.evaluate((el) => new Promise((r) => {
  const look = () => (el.getAnimations().some((a) => a.playState === 'running') ? requestAnimationFrame(look) : r());
  look();
}));

const bangkok = `${BASE}/t/demo-bangkok`;

// Lombok has no Jadwal items in the seed, so every day of it shows the empty state.
const emptyJadwal = `${BASE}/t/demo-lombok/jadwal`;
const lombok = `${BASE}/t/demo-lombok`;

// firestore.rules with creating an expense turned off, for the refused-save step.
const EXPENSE_CREATE = "allow create: if isMember(tripId)\n          && willBeMine('createdBy')\n          && incoming().version == 1\n          && incoming().amountMinor is int";
assert.equal(RULES.split(EXPENSE_CREATE).length, 2, 'the expense create rule was not found once in firestore.rules');
const DENY_EXPENSE = RULES.replace(EXPENSE_CREATE, EXPENSE_CREATE.replace('if isMember(tripId)', 'if false && isMember(tripId)'));

// firestore.rules with writing a booking turned off, for the refused booking step.
const BOOKING_WRITE = 'allow write: if isManager(tripId);';
assert.equal(RULES.split(BOOKING_WRITE).length, 2, 'the booking write rule was not found once in firestore.rules');
const DENY_BOOKING = RULES.replace(BOOKING_WRITE, 'allow write: if false;');

// firestore.rules with reading albums turned off, for the denied-section step.
const ALBUM_READ = 'match /albums/{id} {\n        allow read: if isMember(tripId);';
assert.equal(RULES.split(ALBUM_READ).length, 2, 'the album read rule was not found once in firestore.rules');
const DENY_ALBUMS = RULES.replace(ALBUM_READ, ALBUM_READ.replace('if isMember(tripId)', 'if false'));

/**
 * Drops this phone's Firestore cache (the account stays signed in: auth keeps its own database), so the next open
 * of a trip has nothing on the device and waits for the server. Runs on a same-origin file, away from the app.
 */
async function dropFirestoreCache(page) {
  await page.goto(`${BASE}/manifest.webmanifest`);
  const left = await page.evaluate(async () => {
    const names = (await indexedDB.databases()).map((d) => d.name).filter((n) => n?.startsWith('firestore/'));
    for (const n of names) {
      await new Promise((resolve, reject) => {
        const q = indexedDB.deleteDatabase(n);
        q.onsuccess = resolve;
        q.onerror = () => reject(q.error);
      });
    }
    return (await indexedDB.databases()).filter((d) => d.name?.startsWith('firestore/')).length;
  });
  assert.equal(left, 0, 'the Firestore cache is still on the phone');
}

/**
 * From inside the page, while a sheet slides away (dialog.is-closing), records each frame's save buttons in it
 * (window.__closing): the text they show, whether a .btn-spin is visible, and how many animations run on it.
 */
const watchClosing = (page) =>
  page.evaluate(() => {
    window.__closing = [];
    window.__closingOn = true;
    const look = () => {
      // Still open: once closed, the button is not rendered and its innerText would fall back to both labels.
      for (const d of document.querySelectorAll('dialog.sheet.is-closing[open]')) {
        for (const label of d.querySelectorAll('.save-label')) {
          const b = label.closest('button');
          const spin = label.querySelector('.btn-spin');
          const cs = getComputedStyle(spin);
          window.__closing.push({
            text: b.innerText.trim(),
            spin: cs.display !== 'none' && cs.visibility === 'visible',
            running: spin.getAnimations().filter((a) => a.playState === 'running').length,
          });
        }
      }
      if (window.__closingOn) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });

/**
 * Init script for the save steps: a clipboard whose writeText holds until window.__copy.release() (mode 'hold')
 * or rejects (mode 'reject'), and every text any role=status element showed, in order (window.__statusSeen).
 */
function clipboardStub() {
  window.__copy = { mode: 'hold', calls: [], release: null };
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: (t) => {
        window.__copy.calls.push(t);
        if (window.__copy.mode === 'reject') return Promise.reject(new DOMException('refused', 'NotAllowedError'));
        return new Promise((r) => (window.__copy.release = r));
      },
    },
  });
  window.__statusSeen = [];
  new MutationObserver(() => {
    for (const el of document.querySelectorAll('[role="status"]')) {
      const t = el.textContent;
      if (window.__statusSeen.at(-1) !== t) window.__statusSeen.push(t);
    }
  }).observe(document, { childList: true, subtree: true, characterData: true });
}

/**
 * From inside the page, records every state of a shown button whose rendered text reads Menyimpan… (window.__busy):
 * its width, whether a .btn-spin is in it, whether that spinner is rendered, and how many animations run on it.
 */
const watchBusy = (page) =>
  page.evaluate(() => {
    window.__busy = [];
    const look = () => {
      for (const b of document.querySelectorAll('button')) {
        // A closed sheet's button is not rendered; its innerText would fall back to both labels.
        if (!b.checkVisibility() || !b.innerText.includes('Menyimpan…')) continue;
        const spin = b.querySelector('.btn-spin');
        const cs = spin && getComputedStyle(spin);
        window.__busy.push({
          w: b.getBoundingClientRect().width,
          hasSpin: Boolean(spin),
          spin: Boolean(cs && cs.display !== 'none' && cs.visibility === 'visible' && spin.getBoundingClientRect().width > 0),
          running: spin ? spin.getAnimations().filter((a) => a.playState === 'running').length : 0,
        });
      }
    };
    new MutationObserver(look).observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
  });

/**
 * Init script for the skeleton steps: each skeleton region (.skel) that enters the page (window.__skel), with
 * the section it sits in, whether a region above it is aria-busy, and its box on the first frame its first block
 * is fully shown. Every frame adds a sample [ms since it entered, that block's opacity, the currentTime of the
 * block's own fade-in animation]. The 200 ms delay runs on that animation's clock, whose startTime is a frame
 * time on document.timeline and can fall a few ms before this observer runs, so timing checks use the third
 * value; `tl0` (document.timeline.currentTime when the region entered) and `start` (the animation's startTime)
 * let a step check that clock did not start before the frame the region entered in.
 */
function skeletonWatch() {
  window.__skel = [];
  new MutationObserver((muts) => {
    for (const m of muts) {
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        for (const el of [n, ...n.querySelectorAll('.skel')].filter((x) => x.matches('.skel'))) {
          const block = el.querySelector('.skeleton');
          const rec = {
            section: el.closest('section')?.getAttribute('aria-label') ?? el.closest('section')?.className ?? null,
            // The trip shell's own skeleton (TripShell, while the trip loads), and whether it is Home-shaped.
            shell: Boolean(el.closest('[data-trip-loading]')),
            home: Boolean(el.closest('.home-skel')),
            busy: Boolean(el.closest('[aria-busy="true"]')),
            tl0: document.timeline.currentTime,
            start: null,
            samples: [],
            shown: null,
            gone: null,
          };
          window.__skel.push(rec);
          const t0 = performance.now();
          const look = () => {
            const t = performance.now() - t0;
            if (!el.isConnected) {
              rec.gone = t;
              return;
            }
            const opacity = block ? Number(getComputedStyle(block).opacity) : null;
            const fade = block?.getAnimations().find((a) => a.animationName === 'fade-in');
            rec.start ??= fade?.startTime ?? null;
            // currentTime is null while the animation is still pending (not started): 0 ms into it.
            rec.samples.push([Math.round(t), opacity, fade ? (fade.currentTime ?? 0) : null]);
            if (opacity === 1 && !rec.shown) rec.shown = el.getBoundingClientRect().toJSON();
            requestAnimationFrame(look);
          };
          look();
        }
      }
    }
  }).observe(document, { childList: true, subtree: true });
}

/** Writes `count` IDR expenses paid by Raka for Raka and Dewi on the Bangkok trip (REST, as the emulator owner). */
async function addExpenses(count) {
  const raka = await uidOf('raka@contoh.test');
  const dewi = await uidOf('dewi@contoh.test');
  const date = new Date().toISOString().slice(0, 10);
  for (let i = 0; i < count; i++) {
    await patchDoc(`trips/demo-bangkok/expenses/skel${i}`, {
      title: { stringValue: `Jajan pasar ${i + 1}` },
      category: { stringValue: 'Makan' },
      amountMinor: { integerValue: '50000' },
      currency: { stringValue: 'IDR' },
      payerUid: { stringValue: raka },
      participants: { arrayValue: { values: [{ stringValue: raka }, { stringValue: dewi }] } },
      splitMode: { stringValue: 'equal' },
      shares: { mapValue: { fields: { [raka]: { integerValue: '25000' }, [dewi]: { integerValue: '25000' } } } },
      receiptUrl: { stringValue: '' },
      date: { stringValue: date },
      createdBy: { stringValue: raka },
      version: { integerValue: '1' },
      updatedAt: { timestampValue: new Date().toISOString() },
      hasReceipt: { booleanValue: false },
      hasAccount: { booleanValue: false },
    });
  }
}

/** Every Firestore request of the context waits `ms` before it goes out. */
const slowFirestore = (ctx, ms) =>
  ctx.route(`${FIRESTORE}/**`, async (route) => {
    await sleep(ms);
    await route.continue().catch(() => undefined);
  });

/** Height of the box's part that is on screen (from its top to its bottom or the viewport's, whichever is first). */
const onScreen = (box, vh) => Math.max(0, Math.min(box.bottom, vh) - box.top);

/** Waits until the element's scrollTop has held still for 150 ms. */
const settledScroll = (locator) =>
  locator.evaluate(
    (el) =>
      new Promise((r) => {
        let last = el.scrollTop;
        let since = performance.now();
        const look = () => {
          if (el.scrollTop !== last) {
            last = el.scrollTop;
            since = performance.now();
          }
          if (performance.now() - since >= 150) r();
          else requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }),
  );

/** Tambah pengeluaran, then Isi manual: the Catat pengeluaran sheet. */
async function openExpenseForm(page) {
  await page.getByRole('button', { name: 'Tambah pengeluaran', exact: true }).click();
  await page.getByRole('dialog', { name: 'Tambah pengeluaran' }).getByRole('button', { name: /Isi manual/ }).click();
  const form = page.getByRole('dialog', { name: 'Catat pengeluaran' });
  await form.waitFor();
  await settled(form);
  return form;
}

async function fillExpense(form, title, { bank = '', account = '' } = {}) {
  await form.getByLabel('Nama pengeluaran').fill(title);
  await form.getByLabel('Jumlah').fill('100.000');
  if (bank) await form.getByLabel('Bank').fill(bank);
  if (account) await form.getByLabel('Nomor rekening').fill(account);
}

/**
 * Init script for the receipt steps: every CSS animation that starts (window.__anim: its name, the element's
 * class, the person chip and the Bagi menu item it sits in), and every text the scan's status line showed
 * (window.__ocrText), in order.
 */
function scanWatch() {
  window.__anim = [];
  document.addEventListener(
    'animationstart',
    (e) => {
      const t = e.target;
      window.__anim.push({
        name: e.animationName,
        cls: t.getAttribute('class') ?? '',
        who: t.closest('[role="radio"]')?.firstElementChild?.textContent ?? null,
        item: t.closest('.split-item')?.querySelector('.split-name')?.textContent ?? null,
        text: t.textContent.slice(0, 40),
      });
    },
    true,
  );
  window.__ocrText = [];
  new MutationObserver(() => {
    const t = document.querySelector('.rf-ocr [role="status"]')?.textContent;
    if (t && window.__ocrText.at(-1) !== t) window.__ocrText.push(t);
  }).observe(document, { childList: true, subtree: true, characterData: true });
}
/**
 * The animations that started so far (see scanWatch) named `name`, or, for a class that runs the shared fade-in
 * keyframes (result-in), the fade-ins on elements with that class.
 */
const starts = (page, name) =>
  page.evaluate((n) => window.__anim.filter((a) => a.name === n || (a.name === 'fade-in' && a.cls.split(' ').includes(n))), name);

/** An invented receipt drawn on a canvas in the page, as in followup.mjs: no real shop, person or number. */
async function receiptPng(page) {
  const dataUrl = await page.evaluate(() => {
    const c = document.createElement('canvas');
    const g = c.getContext('2d');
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
    g.font = 'bold 38px monospace';
    row(520, 'TOTAL', '170.000');
    return c.toDataURL('image/png');
  });
  return Buffer.from(dataUrl.split(',')[1], 'base64');
}

/** Holds every /ocr/ file of the context until the returned release() is called, so the scan stays running. */
async function holdOcr(ctx) {
  let release;
  const held = new Promise((r) => (release = r));
  await ctx.route('**/ocr/**', async (route) => {
    await held;
    await route.continue().catch(() => undefined);
  });
  return release;
}

/** The Foto struk flow, whatever step title its sheet shows. */
const receiptFlow = (page) => page.getByRole('dialog').filter({ has: page.locator('.rf-step') });
const OCR_LINE = /^Membaca struk… \d{1,3}%$/;

/** Patungan of Bangkok, Foto struk, the invented receipt, Pakai foto ini: the scan starts and Pilih member shows. */
async function startScan(p) {
  await p.goto(`${bangkok}/patungan`);
  await p.getByRole('button', { name: 'Tambah pengeluaran', exact: true }).click();
  await p.getByRole('dialog', { name: 'Tambah pengeluaran' }).getByRole('button', { name: /Foto struk/ }).click();
  const flow = receiptFlow(p);
  await flow.getByText('Langkah 1 dari 5').waitFor();
  await flow.locator('[data-testid="receipt-gallery"]').setInputFiles({ name: 'struk.png', mimeType: 'image/png', buffer: await receiptPng(p) });
  await flow.getByRole('img', { name: 'Foto struk yang dipilih' }).waitFor();
  await flow.locator('.sheet-foot').getByRole('button', { name: 'Pakai foto ini' }).click();
  await flow.getByText('Langkah 2 dari 5').waitFor();
  return flow;
}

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
  await step('loader: a quick check never shows the loader in its first 400 ms', async () => {
    phones.quick = await newPhone();
    const p = phones.quick.page;
    await signIn(p, 'dewi@contoh.test');
    const clicked = Date.now();
    await onbStep(p).waitFor();
    const took = (await stepsShown(p))[0].at - clicked;
    const seen = await loaderSeen(p);
    for (const s of seen) assert.ok(s.after >= 380, `a loader showed ${Math.round(s.after)} ms after it mounted: ${s.text}`);
    if (took < 400) assert.equal(seen.length, 0, `the step came in ${took} ms but a loader flashed: ${seen.map((s) => s.text)}`);
    console.log(`  quick: the first step showed ${took} ms after Masuk; loaders seen: ${seen.length}`);
    await phones.quick.ctx.close();
    delete phones.quick;
  });

  await step('loader: a slow check flies the plane with the real status, and the step follows the data at once', async () => {
    phones.slow = await newPhone({ width: 360 });
    const { ctx, page: p } = phones.slow;
    await signIn(p, 'dewi@contoh.test');
    await onbStep(p).waitFor();
    // When bytes from the emulator reach the browser, from its own network events (the SDK streams over fetch).
    const cdp = await ctx.newCDPSession(p);
    await cdp.send('Network.enable');
    const fsRequests = new Set();
    const arrivals = [];
    cdp.on('Network.requestWillBeSent', (e) => e.request.url.startsWith(FIRESTORE) && fsRequests.add(e.requestId));
    cdp.on('Network.dataReceived', (e) => fsRequests.has(e.requestId) && arrivals.push(Date.now()));
    const released = [];
    await ctx.route(`${FIRESTORE}/**`, async (route) => {
      await sleep(3000);
      released.push(Date.now());
      await route.continue().catch(() => undefined);
    });
    const reloaded = Date.now();
    await p.reload();
    const loader = p.locator('main.onb .travel-loader[data-phase="shown"]');
    await loader.waitFor({ timeout: 10000 });
    assert.match(await loader.locator('.travel-loader-line').textContent(), /^Mengecek (akun|perangkat)…$/);
    assert.ok((await runningAnimations(loader.locator('.a-plane'))) > 0, 'the plane does not fly');
    assert.equal(await p.getByRole('heading', { name: 'Siapkan HP ini' }).count(), 1);
    assert.equal(await p.getByRole('button', { name: 'Coba lagi' }).count(), 0, 'Coba lagi before the 12 s stall');
    await shot(p, '360-loader');
    await onbStep(p).waitFor({ timeout: 30000 });
    const stepAt = (await stepsShown(p))[0].at;
    assert.ok(released.some((t) => t <= stepAt) && stepAt - reloaded >= 3000, 'the step came before any delayed response');
    // The step follows the response that answered the check, not the plane's loop.
    const arrived = arrivals.filter((t) => t <= stepAt);
    assert.ok(arrived.length > 0, 'no Firestore response reached the page before the step');
    const lag = stepAt - arrived.at(-1);
    assert.ok(lag < 500, `the step came ${lag} ms after the last delayed response reached the page`);
    assert.equal(await p.locator('.travel-loader').count(), 0, 'the loader stays after the step');
    console.log(`  slow: step ${stepAt - reloaded} ms after reload, ${lag} ms after the last delayed response reached the page`);
    await ctx.close();
    delete phones.slow;
  });

  await step('loader: a stalled check says the connection is slow and offers Coba lagi; the step follows once it answers', async () => {
    phones.stall = await newPhone();
    const { ctx, page: p } = phones.stall;
    await signIn(p, 'dewi@contoh.test');
    await onbStep(p).waitFor();
    let open;
    const gate = new Promise((r) => (open = r));
    await ctx.route(`${FIRESTORE}/**`, async (route) => {
      await gate;
      await route.continue().catch(() => undefined);
    });
    const reloaded = Date.now();
    await p.reload();
    const loader = p.locator('main.onb .travel-loader');
    await loader.getByText('Koneksi lambat. Masih mengecek…', { exact: true }).waitFor({ timeout: 20000 });
    const slowAfter = Date.now() - reloaded;
    assert.ok(slowAfter >= 12000, `the slow line came after ${slowAfter} ms`);
    await loader.getByRole('button', { name: 'Coba lagi' }).waitFor();
    assert.equal(await loader.getAttribute('data-phase'), 'slow');
    assert.ok((await runningAnimations(loader.locator('.a-plane'))) > 0, 'the plane stopped while still checking');
    await sleep(Math.max(0, 13000 - (Date.now() - reloaded)));
    open();
    await onbStep(p).waitFor({ timeout: 30000 });
    assert.equal(await p.locator('.travel-loader').count(), 0);
    await ctx.close();
    delete phones.stall;
  });

  await step('readiness: a failed profile read shows the reason and Coba lagi, never the channel step', async () => {
    phones.failed = await newPhone();
    const p = phones.failed.page;
    const failedLoader = p.locator('.travel-loader[data-phase="failed"]');
    const retry = p.getByRole('button', { name: 'Coba lagi' });
    try {
      // The guard on the home page, straight after signing in. Bima chose Keduanya, so the channel step must never show.
      await loadRules(DENY_PROFILE);
      await signIn(p, 'keduanya@contoh.test');
      await failedLoader.waitFor();
      assert.equal(await failedLoader.locator('.travel-loader-line').textContent(), 'Data akunmu tidak bisa dibaca saat ini.');
      await retry.waitFor();
      assert.equal(await runningAnimations(failedLoader.locator('.a-plane')), 0, 'the plane flies on a failed check');
      // A way out besides Coba lagi: the account menu (Ganti akun, Keluar), in a topbar as on /mulai.
      const account = p.locator('header.topbar').getByRole('button', { name: 'Akun dan pengaturan' });
      assert.equal(await account.count(), 1, 'the failed splash has no account menu');
      await account.click();
      await p.getByRole('menu').getByRole('menuitem', { name: 'Keluar' }).waitFor();
      await p.keyboard.press('Escape');
      await p.getByRole('menu').waitFor({ state: 'detached' });
      await shot(p, '390-loader-failed');
      await sleep(1000);
      assert.equal(await onbStep(p).count(), 0, 'a step showed after the failed check');
      await loadRules(RULES);
      await retry.click();
      await p.locator('main.onb[data-step="push"]').waitFor();
      assert.deepEqual((await stepsShown(p)).map((s) => s.step), ['push']);

      // /mulai itself, on a reload.
      await loadRules(DENY_PROFILE);
      await p.reload();
      await p.locator('main.onb .travel-loader[data-phase="failed"]').waitFor();
      assert.equal(await p.getByRole('heading', { name: 'Siapkan HP ini' }).count(), 1);
      await sleep(1000);
      assert.equal(await onbStep(p).count(), 0, 'a step showed after the failed check on /mulai');
      await loadRules(RULES);
      await retry.click();
      await p.locator('main.onb[data-step="push"]').waitFor();
      assert.deepEqual((await stepsShown(p)).map((s) => s.step), ['push']);
    } finally {
      await loadRules(RULES);
    }
    await phones.failed.ctx.close();
    delete phones.failed;
  });

  await step('readiness: once the page is open, a later profile error keeps it, with its open form and focus', async () => {
    assert.notEqual(DENY_PROFILE, RULES, 'the profile read rule moved; update this step');
    phones.latch = await newPhone();
    const { ctx, page: p } = phones.latch;
    await login(p, 'dewi@contoh.test');
    await p.goto(`${BASE}/t/demo-bangkok`);
    await p.locator('#trip-title').waitFor();
    await p.getByRole('button', { name: 'Ubah status kehadiran' }).click();
    const focused = () => p.evaluate(() => `${document.activeElement?.getAttribute('role')}:${document.activeElement?.textContent}`);
    await p.waitForFunction(() => document.activeElement?.getAttribute('role') === 'radio');
    const before = await focused();
    // The guard's profile listener, read from the app's own store module (same instance under Vite).
    const profileLive = () =>
      p.evaluate(async () => (await import('/src/data/store.ts')).activeListenerKeys().some((k) => k.startsWith('profile:')));
    assert.equal(await profileLive(), true, 'no live profile listener before the swap');
    try {
      await loadRules(DENY_PROFILE);
      // Drop and restore the connection so the listener is re-checked against the new rules.
      await ctx.setOffline(true);
      await sleep(500);
      await ctx.setOffline(false);
      const t = Date.now();
      while ((await profileLive()) && Date.now() - t < 15000) await sleep(250);
      assert.equal(await profileLive(), false, 'the profile listener never failed, so this step proves nothing');
      await sleep(1000);
      assert.equal(await p.locator('.travel-loader').count(), 0, 'the open page was replaced by the loader');
      assert.equal(await p.locator('#trip-title').count(), 1, 'the trip page is gone');
      assert.equal(await p.locator('.status-card [role="radio"]').count() > 0, true, 'the open status form closed');
      assert.equal(await focused(), before, 'focus moved');
    } finally {
      await loadRules(RULES);
    }
    await ctx.close();
    delete phones.latch;
  });

  await step('readiness order: a phone tab stays on install; the installed app goes push, then offline, each on its tap', async () => {
    phones.tab = await newPhone({ standalone: false });
    await signIn(phones.tab.page, 'keduanya@contoh.test');
    await phones.tab.page.locator('main.onb[data-step="install"]').waitFor();
    await phones.tab.ctx.close();
    delete phones.tab;

    phones.order = await newPhone();
    const p = phones.order.page;
    await signIn(p, 'keduanya@contoh.test');
    await p.locator('main.onb[data-step="push"]').waitFor();
    await sleep(800);
    assert.equal(await p.locator('main.onb').getAttribute('data-step'), 'push', 'push moved on without a tap');
    await p.getByRole('button', { name: 'Aktifkan di perangkat ini' }).click();
    await p.locator('main.onb[data-step="offline"]').waitFor();
    await sleep(800);
    assert.equal(await p.locator('main.onb').getAttribute('data-step'), 'offline', 'offline moved on without a tap');
    await Promise.all([p.waitForEvent('load'), p.getByRole('button', { name: 'Simpan data trip di perangkat' }).click()]);
    await p.locator('main.onb[data-step="done"]').waitFor();
    await phones.order.ctx.close();
    delete phones.order;
  });

  await step('Review Focus 5: a set-up phone opens offline straight into the app', async () => {
    phones.offline = await newPhone();
    const { ctx, page: p } = phones.offline;
    await login(p, 'dewi@contoh.test');
    await p.goto(`${BASE}/t/demo-bangkok`);
    await p.locator('#trip-title').waitFor();
    // ?pilih=1 keeps the list instead of jumping back into the last trip.
    await p.goto(`${BASE}/?pilih=1`);
    await p.getByRole('heading', { name: 'Trip kamu' }).waitFor();

    // A cold open with the data network blocked (Vite still serves the page; there is no service worker in dev).
    await ctx.route(`${FIRESTORE}/**`, (route) => route.abort('internetdisconnected'));
    await ctx.route('http://127.0.0.1:9099/**', (route) => route.abort('internetdisconnected'));
    await p.reload();
    await p.getByRole('heading', { name: 'Trip kamu' }).waitFor();

    // Then the whole phone offline after that load: opening a trip runs the check again, from the cache.
    await ctx.setOffline(true);
    await p.evaluate(() => {
      history.pushState({}, '', '/t/demo-bangkok');
      dispatchEvent(new PopStateEvent('popstate'));
    });
    await p.locator('#trip-title').waitFor();
    const seen = await loaderSeen(p);
    assert.ok(!seen.some((s) => /Koneksi lambat|izin|Gagal|Coba lagi/.test(s.text)), `loader text: ${seen.map((s) => s.text)}`);
    assert.equal(await p.locator('.travel-loader').count(), 0);
    await ctx.close();
    delete phones.offline;
  });

  await step('reduced motion: the loader keeps the plane parked mid-route with the same status line', async () => {
    phones.stillLoader = await newPhone({ reducedMotion: 'reduce' });
    const { ctx, page: p } = phones.stillLoader;
    await signIn(p, 'dewi@contoh.test');
    await onbStep(p).waitFor();
    await ctx.route(`${FIRESTORE}/**`, async (route) => {
      await sleep(3000);
      await route.continue().catch(() => undefined);
    });
    await p.reload();
    const loader = p.locator('main.onb .travel-loader[data-phase="shown"]');
    await loader.waitFor({ timeout: 10000 });
    assert.match(await loader.locator('.travel-loader-line').textContent(), /^Mengecek (akun|perangkat)…$/);
    const plane = loader.locator('.a-plane');
    assert.equal(await plane.count(), 1);
    assert.equal(await runningAnimations(loader), 0, 'something in the loader animates under reduced motion');
    assert.equal(await plane.evaluate((el) => el.getAnimations().length), 0, 'the plane animates under reduced motion');
    assert.deepEqual(await plane.evaluate((el) => [getComputedStyle(el).transform, getComputedStyle(el).opacity]), ['none', '1']);
    await onbStep(p).waitFor({ timeout: 30000 });
    await ctx.close();
    delete phones.stillLoader;
  });

  await step('onboarding: the next step slides in, the counter check draws once, a profile snapshot replays nothing', async () => {
    reseed();
    phones.onb = await newPhone();
    const p = phones.onb.page;
    await signIn(p, 'dewi@contoh.test');
    await p.locator('main.onb[data-step="channel"]').waitFor();
    await stable(p, 'Push');
    await p.getByRole('button', { name: 'Push', exact: true }).click();
    await p.locator('main.onb[data-step="push"]').waitFor();
    await stable(p, 'Aktifkan di perangkat ini');
    await p.getByRole('button', { name: 'Aktifkan di perangkat ini' }).click();
    await p.locator('main.onb[data-step="offline"]').waitFor();
    await stable(p, 'Simpan data trip di perangkat');
    const offline = (await stages(p)).find((s) => s.step === 'offline');
    assert.ok(offline, 'the offline step container never entered');
    assert.ok(offline.running > 0, `the offline step entered with ${offline.running} animations running`);
    await p.waitForFunction(() => window.__onb.find((s) => s.step === 'offline')?.settled !== null);
    const settled = (await stages(p)).find((s) => s.step === 'offline').settled;
    assert.ok(settled <= 300, `the offline step reached opacity 1 after ${Math.round(settled)} ms`);
    assert.equal(await p.locator('.onb-stage').evaluate((el) => getComputedStyle(el).opacity), '1');
    await shot(p, '390-onboarding-offline');
    // The count the page opened at (1) shows its check finished; each count reached by a tap here (2, 3) draws once.
    const checks = (await appeared(p, 'art-check')).filter((a) => a.w === '16');
    assert.deepEqual(checks.map((c) => c.running > 0), [false, true, true], `counter checks: ${JSON.stringify(checks)}`);
    assert.equal(checks[0].cls.split(' ').includes('draw'), false, 'the arrival count drew');
    await p.waitForTimeout(800);
    const before = { art: (await appeared(p, 'art-check')).length, stages: (await stages(p)).length };
    assert.equal(await runningAnimations(p.locator('main.onb')), 0);
    await touchProfile('dewi@contoh.test');
    await p.waitForTimeout(500);
    assert.equal(await runningAnimations(p.locator('main.onb')), 0, 'a profile snapshot started an animation');
    assert.equal((await appeared(p, 'art-check')).length, before.art, 'a snapshot remounted a check');
    assert.equal((await stages(p)).length, before.stages, 'a snapshot remounted the step');
    assert.equal(await p.locator('main.onb').getAttribute('data-step'), 'offline');
  });

  await step('onboarding: the ready screen draws a larger check once, and Lanjut stays on screen', async () => {
    const p = phones.onb.page;
    await Promise.all([p.waitForEvent('load'), p.getByRole('button', { name: 'Simpan data trip di perangkat' }).click()]);
    await p.locator('main.onb[data-step="done"]').waitFor();
    await p.getByText('HP ini sudah siap.').waitFor();
    const big = (await appeared(p, 'art-check')).filter((a) => a.w === '56');
    assert.equal(big.length, 1, `larger checks: ${big.length}`);
    assert.ok(big[0].running > 0, 'the ready check did not draw');
    assert.equal(big[0].cls.split(' ').includes('draw'), true);
    // Arriving straight on the ready screen: the count check is static, only the larger check animates.
    const small = (await appeared(p, 'art-check')).filter((a) => a.w === '16');
    assert.deepEqual(small.map((c) => [c.running, c.cls.split(' ').includes('draw')]), [[0, false]], 'the count check drew on arrival');
    const countOffsets = await p.locator('main.onb svg.art-check[width="16"]').evaluate((el) => [...el.querySelectorAll('path')].map((x) => getComputedStyle(x).strokeDashoffset));
    assert.deepEqual([...new Set(countOffsets)], ['0px']);
    await shot(p, '390-onboarding-ready');
    await stable(p, 'Lanjut');
    await p.waitForTimeout(800);
    assert.equal(await runningAnimations(p.locator('main.onb')), 0, 'the ready screen still animates');
    await touchProfile('dewi@contoh.test');
    await p.waitForTimeout(500);
    assert.equal(await runningAnimations(p.locator('main.onb')), 0, 'a profile snapshot replayed the ready check');
    assert.equal((await appeared(p, 'art-check')).filter((a) => a.w === '56').length, 1);
    await phones.onb.ctx.close();
    delete phones.onb;
  });

  await step('reduced motion: the onboarding step changes with no animation and the check shows finished', async () => {
    reseed();
    phones.onbStill = await newPhone({ reducedMotion: 'reduce', width: 360 });
    const p = phones.onbStill.page;
    await p.setViewportSize({ width: 360, height: 640 });
    await signIn(p, 'dewi@contoh.test');
    await p.locator('main.onb[data-step="channel"]').waitFor();
    await stable(p, 'Push');
    await p.getByRole('button', { name: 'Push', exact: true }).click();
    await p.locator('main.onb[data-step="push"]').waitFor();
    await stable(p, 'Aktifkan di perangkat ini');
    await p.getByRole('button', { name: 'Aktifkan di perangkat ini' }).click();
    await p.locator('main.onb[data-step="offline"]').waitFor();
    await stable(p, 'Simpan data trip di perangkat');
    const stage = p.locator('.onb-stage');
    assert.equal((await stages(p)).find((s) => s.step === 'offline').running, 0, 'the step entered animating under reduced motion');
    assert.equal(await runningAnimations(stage), 0);
    assert.equal(await stage.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
    assert.equal(await stage.evaluate((el) => getComputedStyle(el).opacity), '1');
    const check = p.locator('main.onb svg.art-check');
    assert.equal(await runningAnimations(p.locator('main.onb')), 0);
    const offsets = await check.evaluate((el) => [...el.querySelectorAll('path')].map((x) => getComputedStyle(x).strokeDashoffset));
    assert.deepEqual([...new Set(offsets)], ['0px'], `stroke-dashoffset values: ${offsets.join(', ')}`);
    await phones.onbStill.ctx.close();
    delete phones.onbStill;
  });

  await step('onboarding on a computer: a late profile does not make the arrival count draw its check', async () => {
    reseed();
    phones.desk = await newPhone({ ua: UA.desktop, standalone: false, width: 900 });
    const { ctx, page: p } = phones.desk;
    // Bima already chose Keduanya, so the list opens with one step done (1/3).
    await signIn(p, 'keduanya@contoh.test');
    await p.locator('main.onb[data-step]').waitFor();
    assert.equal(await p.locator('main.onb').getAttribute('data-platform'), 'desktop');
    await ctx.route(`${FIRESTORE}/**`, async (route) => {
      await sleep(1500);
      await route.continue().catch(() => undefined);
    });
    await p.reload();
    const check = p.locator('main.onb svg.art-check[width="16"]');
    await check.waitFor({ timeout: 20000 });
    assert.equal(await p.locator('main.onb .meter .nums').textContent(), '1/3');
    const checks = (await appeared(p, 'art-check')).filter((a) => a.w === '16');
    assert.ok(checks.length >= 1 && checks.every((c) => c.running === 0 && !c.cls.split(' ').includes('draw')), `desktop count checks: ${JSON.stringify(checks)}`);
    assert.equal(await runningAnimations(p.locator('main.onb .meter')), 0);
    const offsets = await check.evaluate((el) => [...el.querySelectorAll('path')].map((x) => getComputedStyle(x).strokeDashoffset));
    assert.deepEqual([...new Set(offsets)], ['0px']);
    await ctx.close();
    delete phones.desk;
  });

  await step('sheet: opened with Enter, Escape slides it away within 260 ms and focus goes back to the opener', async () => {
    reseed();
    phones.sheet = await newPhone({ width: 360 });
    const p = phones.sheet.page;
    await login(p, 'raka@contoh.test');
    await p.goto(`${bangkok}/patungan`);
    const fab = p.getByRole('button', { name: 'Tambah pengeluaran', exact: true });
    const chooser = p.getByRole('dialog', { name: 'Tambah pengeluaran' });
    await fab.focus();
    await p.keyboard.press('Enter');
    await chooser.waitFor();
    await settled(chooser);
    let rec = await timeClose(p, chooser, () => p.keyboard.press('Escape'));
    assert.ok(rec.closing, 'the sheet closed without its closing state');
    assert.ok(rec.maxRunning > 0, 'nothing animated while the sheet closed');
    assert.ok(rec.closedAfter <= 260, `the sheet closed ${Math.round(rec.closedAfter)} ms after Escape`);
    await chooser.waitFor({ state: 'hidden' });
    // The closed dialog has no role in the tree any more; find it by its label.
    const closed = p.locator('dialog.sheet[aria-label="Tambah pengeluaran"]');
    assert.equal(await closed.evaluate((d) => d.classList.contains('is-closing')), false, 'is-closing stayed on the closed sheet');
    assert.equal(await focused(p), 'button "Tambah pengeluaran"', `after the chooser, focus is on ${await focused(p)}`);

    // Through to the form: type at 360 px, Escape closes it the same way, focus back on the button that started it.
    await p.keyboard.press('Enter');
    await chooser.waitFor();
    await chooser.getByRole('button', { name: /Isi manual/ }).focus();
    await p.keyboard.press('Enter');
    const form = p.getByRole('dialog', { name: 'Catat pengeluaran' });
    await form.waitFor();
    await chooser.waitFor({ state: 'hidden' });
    const first = form.locator('input:not([type]), input[type="text"]').first();
    await first.click();
    await p.keyboard.type('Es kelapa');
    assert.equal(await first.inputValue(), 'Es kelapa');
    const box = await rect(form);
    assert.ok(box.bottom <= 844 + 1 && box.top >= 0, `the sheet spans ${box.top}-${box.bottom}`);
    // Cara bagi: the list under it fades in when the mode changes, not when the form first shows or on typing.
    const split = form.locator('[data-panel="split"]');
    assert.equal(await split.evaluate((el) => el.classList.contains('panel-in')), false, 'the split list faded in on first mount');
    assert.equal(await runningAnimations(split), 0);
    const mode = form.getByRole('radiogroup', { name: 'Cara bagi' });
    await mode.getByRole('radio', { name: 'Pembagian' }).click();
    assert.equal(await split.evaluate((el) => el.classList.contains('panel-in')), true);
    assert.ok((await runningAnimations(split)) > 0, 'the split list did not fade in on Pembagian');
    await mode.getByRole('radio', { name: 'Rata' }).click();
    assert.ok((await runningAnimations(split)) > 0, 'the split list did not fade in on Rata');
    await settled(split);
    await first.fill('Es kelapa muda');
    assert.equal(await runningAnimations(split), 0, 'typing replayed the split fade');
    rec = await timeClose(p, form, () => p.keyboard.press('Escape'));
    assert.ok(rec.closing && rec.maxRunning > 0, `the form sheet closed without its slide: ${JSON.stringify(rec)}`);
    assert.ok(rec.closedAfter <= 260, `the form sheet closed ${Math.round(rec.closedAfter)} ms after Escape`);
    await form.waitFor({ state: 'hidden' });
    assert.equal(await focused(p), 'button "Tambah pengeluaran"', `focus is on ${await focused(p)}`);
  });

  await step('receipt: Foto struk slides away on Buang and on Tutup, focus goes back, and the next scan starts fresh', async () => {
    const p = phones.sheet.page;
    await p.goto(`${bangkok}/patungan`);
    const fab = p.getByRole('button', { name: 'Tambah pengeluaran', exact: true });
    const flow = p.getByRole('dialog', { name: 'Foto struk' });
    const openFlow = async () => {
      await fab.click();
      await p.getByRole('dialog', { name: 'Tambah pengeluaran' }).getByRole('button', { name: /Foto struk/ }).click();
      await flow.waitFor();
      await flow.getByText('Langkah 1 dari 5').waitFor();
      await settled(flow);
    };
    await openFlow();
    const thai = flow.getByRole('checkbox', { name: /Struk Thailand/ });
    assert.equal(await thai.isChecked(), false);
    await thai.check();
    // A picked photo is progress: Escape asks first, Buang closes with the slide.
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
    await flow.locator('[data-testid="receipt-gallery"]').setInputFiles({ name: 'struk.png', mimeType: 'image/png', buffer: png });
    await flow.getByRole('button', { name: 'Ambil foto' }).waitFor({ state: 'detached' });
    await p.keyboard.press('Escape');
    const ask = p.getByRole('alertdialog', { name: 'Buang struk ini?' });
    await ask.waitFor();
    let rec = await timeClose(p, flow, () => ask.getByRole('button', { name: 'Buang' }).click());
    assert.ok(rec.closing && rec.maxRunning > 0, `Foto struk closed without its slide: ${JSON.stringify(rec)}`);
    assert.ok(rec.closedAfter <= 260, `Foto struk closed ${Math.round(rec.closedAfter)} ms after Buang`);
    await flow.waitFor({ state: 'hidden' });
    assert.equal(await focused(p), 'button "Tambah pengeluaran"', `after Buang, focus is on ${await focused(p)}`);
    // The next scan starts at the photo step with nothing kept: no photo, Thai off.
    await openFlow();
    assert.equal(await flow.getByRole('checkbox', { name: /Struk Thailand/ }).isChecked(), false, 'Thai stayed on from the last scan');
    await flow.getByRole('button', { name: 'Ambil foto' }).waitFor();
    assert.equal(await p.locator('dialog.sheet[open]').count(), 1, 'more than one sheet open');
    // Nothing to lose: Tutup closes at once with the slide.
    rec = await timeClose(p, flow, () => flow.getByRole('button', { name: 'Tutup' }).click());
    assert.ok(rec.closing && rec.maxRunning > 0 && rec.closedAfter <= 260, `Tutup: ${JSON.stringify(rec)}`);
    await flow.waitFor({ state: 'hidden' });
    assert.equal(await focused(p), 'button "Tambah pengeluaran"', `after Tutup, focus is on ${await focused(p)}`);
    // The flow leaves the page shortly after its slide.
    await p.waitForFunction(() => !document.querySelector('[data-testid="receipt-gallery"]'), null, { timeout: 2000 });
  });

  await step('Review Focus 2: reopening a sheet during its closing slide leaves it open and usable', async () => {
    const p = phones.sheet.page;
    await p.goto(`${bangkok}/jadwal`);
    const add = p.getByRole('button', { name: 'Kegiatan', exact: true });
    const sheet = p.getByRole('dialog', { name: 'Kegiatan baru' });
    await add.click();
    await sheet.waitFor();
    await settled(sheet);
    // Tutup, then the + Kegiatan button again 60 ms later, while the sheet slides away. The page behind a modal
    // sheet is inert to taps, so the second press is the button's click() (the same React handler).
    const seen = await p.evaluate(async () => {
      const d = document.querySelector('dialog.sheet[open]');
      d.querySelector('button[aria-label="Tutup"]').click();
      await new Promise((r) => setTimeout(r, 60));
      const closing = d.classList.contains('is-closing');
      [...document.querySelectorAll('.fab-bar button')].find((b) => b.textContent.trim() === 'Kegiatan').click();
      return { closing };
    });
    assert.ok(seen.closing, 'the sheet was not closing 60 ms after Tutup');
    await p.waitForTimeout(500);
    const d = await sheet.evaluate((el) => ({ open: el.open, closing: el.classList.contains('is-closing'), opacity: getComputedStyle(el).opacity }));
    assert.deepEqual(d, { open: true, closing: false, opacity: '1' });
    assert.equal(await sheet.evaluate((el) => el.contains(document.activeElement)), true, `focus is on ${await focused(p)}`);
    const title = sheet.getByLabel('Kegiatan', { exact: true });
    await title.focus();
    assert.equal(await p.evaluate(() => document.activeElement?.id), 'i-title');
    await title.fill('Sarapan');
    assert.equal(await title.inputValue(), 'Sarapan');
    const box = await rect(sheet);
    assert.ok(box.bottom <= 844 + 1 && box.top >= 0, `the reopened sheet spans ${box.top}-${box.bottom}`);
    await sheet.getByRole('button', { name: 'Batal' }).click();
    await sheet.waitFor({ state: 'hidden' });
    await phones.sheet.ctx.close();
    delete phones.sheet;
  });

  await step('segmented: picking another status slides the pill under it; scroll and focus stay', async () => {
    phones.seg = await newPhone();
    const p = phones.seg.page;
    await login(p, 'raka@contoh.test');
    await p.goto(`${bangkok}/jadwal`);
    await p.getByRole('button', { name: 'Kegiatan', exact: true }).click();
    const sheet = p.getByRole('dialog', { name: 'Kegiatan baru' });
    await sheet.waitFor();
    await settled(sheet);
    const group = sheet.getByRole('radiogroup', { name: 'Status' });
    await group.scrollIntoViewIfNeeded();
    const pill = group.locator('.seg-pill');
    assert.equal(await pill.count(), 1, 'no .seg-pill in the radiogroup');
    assert.equal(await pill.getAttribute('aria-hidden'), 'true');
    assert.equal(await pill.evaluate((el) => el.tabIndex < 0 && !el.matches('button, a, input, [tabindex]')), true, 'the pill can take focus');
    await assertUnder(pill, group.getByRole('radio', { name: 'Wacana' }), 'Wacana at rest');
    const before = { t: await pill.evaluate((el) => getComputedStyle(el).transform), y: await p.evaluate(() => scrollY), body: await sheet.locator('.sheet-body').evaluate((el) => el.scrollTop) };
    const fix = group.getByRole('radio', { name: 'Fix' });
    await fix.click();
    assert.ok((await runningAnimations(pill)) > 0, 'the pill jumped instead of sliding');
    await settled(pill);
    assert.notEqual(await pill.evaluate((el) => getComputedStyle(el).transform), before.t, 'the pill transform did not change');
    await assertUnder(pill, fix, 'Fix');
    assert.equal(await p.evaluate(() => scrollY), before.y, 'the page scrolled');
    assert.equal(await sheet.locator('.sheet-body').evaluate((el) => el.scrollTop), before.body, 'the sheet scrolled');
    assert.equal(await focused(p), 'button "Fix"', `focus is on ${await focused(p)}`);
    // Keyboard: arrows move the choice and the pill, focus follows the choice as before.
    await p.keyboard.press('ArrowRight');
    const batal = group.getByRole('radio', { name: 'Batal' });
    assert.equal(await batal.getAttribute('aria-checked'), 'true');
    await settled(pill);
    await assertUnder(pill, batal, 'Batal');
    assert.equal(await focused(p), 'button "Batal"', `focus is on ${await focused(p)}`);
    await p.keyboard.press('ArrowLeft');
    await settled(pill);
    await assertUnder(pill, fix, 'Fix again');
    await shot(p, '390-jadwal-status-pill');

    // Evidence only: the same sheet frozen halfway through its closing slide.
    if (SHOTS) {
      await sheet.evaluate((d) => {
        d.classList.add('is-closing');
        for (const a of d.getAnimations({ subtree: true })) {
          a.pause();
          a.currentTime = 90;
        }
      });
      await shot(p, '390-sheet-mid-close');
      await sheet.evaluate((d) => d.classList.remove('is-closing'));
      await settled(sheet);
    }
    await sheet.getByRole('button', { name: 'Batal' }).click();
    await sheet.waitFor({ state: 'hidden' });
  });

  await step('bottom nav: the indicator slides under the active item, nothing else moves', async () => {
    const p = phones.seg.page;
    const ind = p.locator('.bottom-nav .nav-ind');
    assert.equal(await ind.count(), 1, 'no .nav-ind in the bottom nav');
    assert.equal(await ind.getAttribute('aria-hidden'), 'true');
    await assertUnder(ind, nav(p, 'Jadwal'), 'Jadwal at rest');
    const t = await ind.evaluate((el) => getComputedStyle(el).transform);
    await nav(p, 'Patungan').click();
    await p.getByRole('heading', { name: 'Patungan', exact: true }).waitFor();
    await settled(ind);
    assert.notEqual(await ind.evaluate((el) => getComputedStyle(el).transform), t, 'the indicator did not move');
    await assertUnder(ind, nav(p, 'Patungan'), 'Patungan');
    assert.equal(await runningAnimations(p.locator('main')), 0, 'the page itself animated on a nav change');
    await nav(p, 'Home').click();
    await settled(ind);
    await assertUnder(ind, nav(p, 'Home'), 'Home');
    // A page outside the nav: no indicator.
    await p.goto(`${bangkok}/orang`);
    await p.getByRole('heading', { name: /Orang/ }).first().waitFor();
    assert.equal(await ind.isVisible(), false, 'the indicator shows with no active nav item');
  });

  await step('panel: a deliberate choice fades the list in once; a realtime change to it replays nothing', async () => {
    const p = phones.seg.page;
    await p.goto(`${bangkok}/patungan`);
    const panel = p.locator('[data-panel]');
    await p.getByText('Makan malam Thipsamai').waitFor();
    assert.equal(await panel.evaluate((el) => el.classList.contains('panel-in')), false, 'the first panel faded in on page load');
    const tabs = p.getByRole('radiogroup', { name: 'Tampilan Patungan' });
    const y = await p.evaluate(() => scrollY);
    await tabs.getByRole('radio', { name: 'Anggaran' }).click();
    assert.equal(await panel.evaluate((el) => el.classList.contains('panel-in')), true);
    assert.ok((await runningAnimations(panel)) > 0, 'the budget panel did not fade in');
    await tabs.getByRole('radio', { name: 'Pengeluaran' }).click();
    assert.ok((await runningAnimations(panel)) > 0, 'the list did not fade in on the way back');
    assert.equal(await p.evaluate(() => scrollY), y, 'the page scrolled on a tab change');
    assert.equal(await focused(p), 'button "Pengeluaran"', `focus is on ${await focused(p)}`);
    await settled(panel);
    await panel.evaluate((el) => (el.__mark = true));
    const res = await fetch(`${FIRESTORE}/v1/projects/demo-jalan-bareng/databases/(default)/documents/trips/demo-bangkok/expenses/seedItems?updateMask.fieldPaths=title`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: { title: { stringValue: 'Makan malam Thipsamai (ubah)' } } }),
    });
    assert.ok(res.ok, `expense write: ${res.status}`);
    await p.getByText('Makan malam Thipsamai (ubah)').waitFor();
    assert.equal(await panel.evaluate((el) => el.__mark === true), true, 'a snapshot remounted the panel');
    assert.equal(await runningAnimations(panel), 0, 'a snapshot replayed the fade');
    assert.equal(await focused(p), 'button "Pengeluaran"', `focus is on ${await focused(p)}`);
    await phones.seg.ctx.close();
    delete phones.seg;
    reseed();
  });

  await step('reduced motion: a sheet closes at once with nothing animating; the pill moves without a slide', async () => {
    phones.segStill = await newPhone({ reducedMotion: 'reduce' });
    const p = phones.segStill.page;
    await login(p, 'raka@contoh.test');
    await p.goto(`${bangkok}/jadwal`);
    await p.getByRole('button', { name: 'Kegiatan', exact: true }).click();
    const sheet = p.getByRole('dialog', { name: 'Kegiatan baru' });
    await sheet.waitFor();
    assert.equal(await runningAnimations(sheet), 0, 'the sheet slid in under reduced motion');
    const group = sheet.getByRole('radiogroup', { name: 'Status' });
    const pill = group.locator('.seg-pill');
    const fix = group.getByRole('radio', { name: 'Fix' });
    await fix.click();
    assert.equal(await pill.evaluate((el) => el.getAnimations().length), 0, 'the pill slid under reduced motion');
    await assertUnder(pill, fix, 'Fix');
    const rec = await timeClose(p, sheet, () => p.keyboard.press('Escape'));
    assert.equal(rec.maxRunning, 0, `${rec.maxRunning} animations ran while the sheet closed`);
    assert.ok(rec.closedAfter <= 260, `the sheet closed ${Math.round(rec.closedAfter)} ms after Escape`);
    await sheet.waitFor({ state: 'hidden' });
    assert.equal(await focused(p), 'button "Kegiatan"', `focus is on ${await focused(p)}`);
    // Cara bagi's list swaps with no fade.
    await p.goto(`${bangkok}/patungan`);
    await p.getByRole('button', { name: 'Tambah pengeluaran', exact: true }).click();
    await p.getByRole('dialog', { name: 'Tambah pengeluaran' }).getByRole('button', { name: /Isi manual/ }).click();
    const form = p.getByRole('dialog', { name: 'Catat pengeluaran' });
    await form.waitFor();
    await form.getByRole('radiogroup', { name: 'Cara bagi' }).getByRole('radio', { name: 'Pembagian' }).click();
    assert.equal(await form.locator('[data-panel="split"]').evaluate((el) => el.getAnimations().length), 0, 'the split list faded under reduced motion');
    await phones.segStill.ctx.close();
    delete phones.segStill;
  });

  // Save feedback: one phone, Lombok's Patungan. A confirmed save toasts with a drawn check, a queued one with a
  // clock, a refused one keeps the sheet open with the reason above Simpan. The clipboard is a stub (clipboardStub)
  // whose writeText holds until released, or rejects.
  await step('save: a confirmed expense spins the button at the same width, then toasts Pengeluaran tersimpan with a drawn check', async () => {
    reseed();
    phones.save = await newPhone();
    const { ctx, page: p } = phones.save;
    await ctx.addInitScript(clipboardStub);
    await login(p, 'raka@contoh.test');
    await p.goto(`${lombok}/patungan`);
    const form = await openExpenseForm(p);
    await fillExpense(form, 'Sewa kano', { bank: 'BCA', account: '0012345678' });
    const save = form.getByRole('button', { name: 'Simpan', exact: true });
    const idle = (await save.boundingBox()).width;
    const checks = (await appeared(p, 'art-check')).length;
    await watchBusy(p);
    await watchClosing(p);
    await save.click();
    const toast = p.locator('.toast', { hasText: 'Pengeluaran tersimpan' });
    await toast.waitFor();
    // The save is done once the sheet slides away: it leaves with Simpan, not Menyimpan… and a turning ring.
    await form.waitFor({ state: 'hidden' });
    const closing = await p.evaluate(() => {
      window.__closingOn = false;
      return window.__closing;
    });
    assert.ok(closing.length > 0, 'no frame of the closing slide was seen');
    assert.ok(
      closing.every((c) => c.text === 'Simpan' && !c.spin && c.running === 0),
      `the closing sheet showed: ${JSON.stringify(closing.filter((c) => c.text !== 'Simpan' || c.spin || c.running > 0).slice(0, 3))}`,
    );
    const busy = await p.evaluate(() => window.__busy);
    assert.ok(busy.length > 0, 'the button never showed Menyimpan…');
    for (const b of busy) {
      assert.ok(b.spin, `no visible .btn-spin while busy: ${JSON.stringify(b)}`);
      assert.ok(b.running > 0, 'the spinner did not turn');
      assert.ok(Math.abs(b.w - idle) <= 0.5, `the button was ${idle} px wide and ${b.w} px while busy`);
    }
    assert.equal(await toast.locator('svg.art-check').count(), 1, 'no check in the saved toast');
    assert.equal(await toast.locator('.toast-clock').count(), 0, 'a clock in the saved toast');
    assert.equal(await toast.textContent(), 'Pengeluaran tersimpan');
    const drawn = (await appeared(p, 'art-check')).slice(checks);
    assert.equal(drawn.length, 1, `checks that appeared: ${JSON.stringify(drawn)}`);
    assert.ok(drawn[0].running > 0 && drawn[0].cls.split(' ').includes('draw'), `the toast check did not draw: ${JSON.stringify(drawn[0])}`);
    // Evidence once the sheet has gone and the check has finished drawing (the toast stays 3.5 s).
    await form.waitFor({ state: 'hidden' });
    await settled(toast.locator('svg.art-check path').last());
    await shot(p, '390-toast-saved');
    await p.locator('.share-offer').getByRole('button', { name: 'Bagikan ke WhatsApp' }).waitFor();
  });

  await step('copy: Nomor rekening disalin shows only once writeText resolves; a refused copy never says it was copied', async () => {
    const p = phones.save.page;
    await p.locator('.share-offer').getByRole('button', { name: 'Bagikan ke WhatsApp' }).click();
    const share = p.getByRole('dialog', { name: 'Bagikan ke WhatsApp' });
    const number = share.getByRole('region', { name: 'Nomor rekening' });
    await number.waitFor();
    const status = number.getByRole('status');
    await number.getByRole('button', { name: 'Salin nomor rekening' }).click();
    await p.waitForFunction(() => window.__copy.release !== null);
    await sleep(300);
    assert.equal(await status.textContent(), '', 'a status showed before the clipboard answered');
    await p.evaluate(() => window.__copy.release());
    await status.getByText('Nomor rekening disalin', { exact: true }).waitFor();
    assert.deepEqual(await p.evaluate(() => window.__copy.calls), ['0012345678']);

    const from = await p.evaluate(() => {
      window.__copy.mode = 'reject';
      return window.__statusSeen.length;
    });
    await number.getByRole('button', { name: 'Salin nomor rekening' }).click();
    await status.getByText('Tidak bisa menyalin. Tekan lama nomornya untuk menyalin.', { exact: true }).waitFor();
    const seen = (await p.evaluate(() => window.__statusSeen)).slice(from);
    assert.ok(!seen.some((t) => t.includes('disalin')), `after the refused copy the status read: ${JSON.stringify(seen)}`);
    await share.getByRole('button', { name: 'Tutup' }).click();
    await share.waitFor({ state: 'hidden' });
  });

  await step('save: a refused expense keeps the sheet open, Simpan back, the reason visible above it, and no check', async () => {
    const p = phones.save.page;
    const form = await openExpenseForm(p);
    await fillExpense(form, 'Sewa snorkel');
    const checks = (await appeared(p, 'art-check')).length;
    try {
      await loadRules(DENY_EXPENSE);
      await form.getByRole('button', { name: 'Simpan', exact: true }).click();
      const err = form.getByText('Kamu tidak punya izin untuk perubahan ini.', { exact: true });
      await err.waitFor();
    } finally {
      await loadRules(RULES);
    }
    const err = form.getByText('Kamu tidak punya izin untuk perubahan ini.', { exact: true });
    const save = form.getByRole('button', { name: 'Simpan', exact: true });
    assert.equal(await save.isEnabled(), true, 'Simpan stayed disabled');
    // The reason scrolls into view (smoothly): wait for that scroll to end, then it sits above Simpan.
    await settledScroll(form.locator('.sheet-body'));
    const e = await err.boundingBox();
    const b = await save.boundingBox();
    assert.ok(e.y >= 0 && e.y + e.height <= b.y, `the error spans ${e.y}-${e.y + e.height}, Simpan starts at ${b.y}`);
    await sleep(500);
    assert.equal(await form.isVisible(), true, 'the sheet closed');
    assert.equal(await p.locator('.toast .art-check').count(), 0, 'a check toast after a refused save');
    assert.equal((await appeared(p, 'art-check')).length, checks, 'a check appeared after a refused save');
    await shot(p, '390-save-failed');
    await form.getByRole('button', { name: 'Tutup' }).click();
    await form.waitFor({ state: 'hidden' });
  });

  await step('save: offline, the expense is kept with the queued toast and a clock, never a check', async () => {
    const { ctx, page: p } = phones.save;
    await p.goto(`${lombok}/patungan`);
    await p.locator('.expense-row', { hasText: 'Sewa kano' }).waitFor();
    const form = await openExpenseForm(p);
    await fillExpense(form, 'Kelapa muda');
    const checks = (await appeared(p, 'art-check')).length;
    await ctx.setOffline(true);
    try {
      await form.getByRole('button', { name: 'Simpan', exact: true }).click();
      // The write waits for the grace period: meanwhile the button's name is the busy label alone.
      const busy = form.getByRole('button', { name: 'Menyimpan…', exact: true });
      await busy.waitFor();
      assert.equal(await busy.isDisabled(), true, 'the busy button can be pressed');
      const toast = p.locator('.toast', { hasText: /dikirim saat sinyal kembali/ });
      await toast.waitFor({ timeout: 10000 });
      assert.match(await toast.textContent(), /^(Tersimpan di perangkat ini, dikirim saat sinyal kembali|Disimpan sementara, dikirim saat sinyal kembali\. Jangan tutup aplikasi dulu\.)$/);
      assert.equal(await toast.locator('.toast-clock').count(), 1, 'no clock in the queued toast');
      assert.equal(await toast.locator('svg.art-check').count(), 0, 'a check in the queued toast');
      assert.equal((await appeared(p, 'art-check')).length, checks, 'a check appeared for a queued save');
      await form.waitFor({ state: 'hidden' });
      await shot(p, '390-toast-queued');
    } finally {
      await ctx.setOffline(false);
    }
  });

  await step('save: a booking spins its Simpan, then toasts Booking tersimpan with a drawn check', async () => {
    const p = phones.save.page;
    await p.goto(`${lombok}/persiapan`);
    await p.getByRole('button', { name: '+ Booking' }).click();
    const sheet = p.getByRole('dialog', { name: 'Booking baru' });
    await sheet.getByLabel('Judul').fill('Tiket kapal cepat');
    await sheet.getByLabel('Jumlah per orang').fill('350.000');
    const save = sheet.getByRole('button', { name: 'Simpan', exact: true });
    const idle = (await save.boundingBox()).width;
    const checks = (await appeared(p, 'art-check')).length;
    await watchBusy(p);
    await save.click();
    const toast = p.locator('.toast', { hasText: 'Booking tersimpan' });
    await toast.waitFor();
    const busy = await p.evaluate(() => window.__busy);
    assert.ok(busy.length > 0 && busy.every((b) => b.spin && Math.abs(b.w - idle) <= 0.5), `busy: ${JSON.stringify(busy)}, idle ${idle}`);
    assert.equal(await toast.locator('svg.art-check').count(), 1, 'no check in the booking toast');
    const drawn = (await appeared(p, 'art-check')).slice(checks);
    assert.ok(drawn.length === 1 && drawn[0].running > 0, `checks that appeared: ${JSON.stringify(drawn)}`);
  });

  await step('save: a refused booking keeps the sheet open and brings the reason into view above the footer', async () => {
    const p = phones.save.page;
    await p.getByRole('dialog', { name: 'Booking baru' }).waitFor({ state: 'hidden' });
    await p.getByRole('button', { name: '+ Booking' }).click();
    const sheet = p.getByRole('dialog', { name: 'Booking baru' });
    await sheet.getByLabel('Judul').fill('Sewa motor');
    await sheet.getByLabel('Jumlah per orang').fill('80.000');
    const body = sheet.locator('.sheet-body');
    // The form starts at its top; the reason line sits at its end, under the fold, far from the footer's Simpan.
    await body.evaluate((el) => (el.scrollTop = 0));
    const err = sheet.getByText('Kamu tidak punya izin untuk perubahan ini.', { exact: true });
    const checks = (await appeared(p, 'art-check')).length;
    try {
      await loadRules(DENY_BOOKING);
      await sheet.getByRole('button', { name: 'Simpan', exact: true }).click();
      await err.waitFor();
    } finally {
      await loadRules(RULES);
    }
    assert.equal(await sheet.getByRole('button', { name: 'Simpan', exact: true }).isEnabled(), true, 'Simpan stayed disabled');
    await settledScroll(body);
    const e = await rect(err);
    const b = await rect(body);
    console.log(`  reason ${Math.round(e.top)}-${Math.round(e.bottom)} px, sheet body ${Math.round(b.top)}-${Math.round(b.bottom)} px`);
    assert.ok(e.top >= b.top && e.bottom <= b.bottom, `the reason spans ${e.top}-${e.bottom}, the sheet body shows ${b.top}-${b.bottom}`);
    // Not flush against the footer: some room is left under it.
    assert.ok(b.bottom - e.bottom >= 12, `only ${b.bottom - e.bottom} px between the reason and the footer`);
    assert.equal(await sheet.isVisible(), true, 'the sheet closed');
    assert.equal((await appeared(p, 'art-check')).length, checks, 'a check appeared after a refused booking');
    await sheet.getByRole('button', { name: 'Tutup' }).click();
    await sheet.waitFor({ state: 'hidden' });
    await phones.save.ctx.close();
    delete phones.save;
  });

  await step('reduced motion: while saving the spinner is hidden and Menyimpan… stays; the toast check shows finished', async () => {
    phones.saveStill = await newPhone({ reducedMotion: 'reduce' });
    const p = phones.saveStill.page;
    await login(p, 'raka@contoh.test');
    await p.goto(`${lombok}/patungan`);
    const form = await openExpenseForm(p);
    await fillExpense(form, 'Es campur');
    const save = form.getByRole('button', { name: 'Simpan', exact: true });
    const idle = (await save.boundingBox()).width;
    await watchBusy(p);
    await save.click();
    const toast = p.locator('.toast', { hasText: 'Pengeluaran tersimpan' });
    await toast.waitFor();
    const busy = await p.evaluate(() => window.__busy);
    assert.ok(busy.length > 0, 'the button never showed Menyimpan…');
    for (const b of busy) {
      assert.equal(b.spin, false, 'the spinner shows under reduced motion');
      assert.equal(b.hasSpin, true, 'no .btn-spin in the busy button');
      assert.ok(Math.abs(b.w - idle) <= 0.5, `the button was ${idle} px wide and ${b.w} px while busy`);
    }
    const check = toast.locator('svg.art-check');
    assert.equal(await check.count(), 1);
    assert.equal(await runningAnimations(check), 0, 'the check animates under reduced motion');
    const offsets = await check.evaluate((el) => [...el.querySelectorAll('[pathLength]')].map((x) => getComputedStyle(x).strokeDashoffset));
    assert.deepEqual([...new Set(offsets)], ['0px']);
    await phones.saveStill.ctx.close();
    delete phones.saveStill;
    reseed();
  });

  // Home: the first cards rise in once per trip in a page load, the cover's countdown block fades in when the trip
  // changes state (never per tick), and a confirmed check-in tints the summary line instead of a toast.
  await step('home: at most 3 cards rise in once; a member status write replays nothing and keeps focus', async () => {
    phones.home = await newPhone();
    const p = phones.home.page;
    await phones.home.ctx.addInitScript(skeletonWatch);
    await login(p, 'raka@contoh.test');
    // A first open fetches the trip from the server; when that takes over 200 ms the shell's Home skeleton shows and
    // Home then opens still (trip open steps). The rise is for a cached open: reload once the trip is on the phone.
    await p.goto(bangkok);
    await p.locator('.status-line').waitFor();
    await p.reload();
    await p.locator('.status-line').waitFor();
    const skels = (await p.evaluate(() => window.__skel)).filter((r) => r.samples.some(([, o]) => o > 0));
    assert.deepEqual(skels.map((r) => r.samples.slice(0, 12)), [], 'a skeleton showed on a cached open');
    const rose = await p.evaluate(() => window.__enter.filter((e) => e.cls.split(' ').includes('reveal')));
    assert.ok(rose.length >= 1 && rose.length <= 3, `cards that rose: ${JSON.stringify(rose)}`);
    assert.ok(rose.every((r) => r.running > 0), `a card did not rise: ${JSON.stringify(rose)}`);
    assert.deepEqual(rose.map((r) => r.i), ['0', '1', '2'].slice(0, rose.length), `stagger slots: ${JSON.stringify(rose)}`);
    const main = p.locator('main');
    await p.waitForFunction(() => document.querySelector('main').getAnimations({ subtree: true }).every((a) => a.playState !== 'running'));
    if (SHOTS) {
      // Evidence only: the same cards restarted and frozen 120 ms into the rise.
      await p.evaluate(() => {
        const els = [...document.querySelectorAll('.reveal')];
        for (const el of els) el.classList.remove('reveal');
        void document.body.offsetWidth;
        for (const el of els) el.classList.add('reveal');
        for (const el of els) for (const a of el.getAnimations()) (a.pause(), (a.currentTime = 120));
      });
      await shot(p, '390-home-mid-reveal');
      await p.evaluate(() => document.querySelectorAll('.reveal').forEach((el) => el.getAnimations().forEach((a) => a.finish())));
    }
    await p.locator('.reveal').evaluateAll((els) => els.forEach((el) => (el.__mark = true)));
    const ubah = p.getByRole('button', { name: 'Ubah status kehadiran' });
    await ubah.focus();
    const before = await focused(p);
    const entered = await p.evaluate(() => window.__enter.length);
    // Dewi checks in from her own phone: a realtime snapshot for the members list.
    await patchDoc(`trips/demo-bangkok/members/${await uidOf('dewi@contoh.test')}`, { checkin: { stringValue: 'sampai' } });
    await p.locator('.people-row').getByText(/udah sampai/).waitFor();
    await sleep(300);
    assert.equal(await runningAnimations(main), 0, 'a snapshot replayed an animation on Home');
    assert.equal(await focused(p), before, `focus moved to ${await focused(p)}`);
    assert.equal(await p.evaluate(() => window.__enter.length), entered, 'a snapshot mounted a card that rose again');
    assert.equal(await p.locator('.reveal').evaluateAll((els) => els.every((el) => el.__mark === true)), true, 'a snapshot remounted a card');
    // Away and back in the same page load: Home opens still.
    await nav(p, 'Jadwal').click();
    await p.getByRole('heading', { name: 'Jadwal', exact: true }).waitFor();
    await nav(p, 'Home').click();
    await p.locator('.status-line').waitFor();
    await sleep(100);
    assert.equal(await p.evaluate(() => window.__enter.length), entered, 'Home rose again on a second visit in the same page load');
    assert.equal(await runningAnimations(main), 0, 'Home animated on a second visit');
  });

  await step('check-in: a choice presses in; after Simpan the summary shows the new status at once, tinted, with no toast', async () => {
    const p = phones.home.page;
    await p.getByRole('button', { name: 'Ubah status kehadiran' }).click();
    const otw = p.getByRole('radiogroup', { name: 'Check-in' }).getByRole('radio', { name: 'OTW' });
    // Clear of the bottom nav, so the press lands on the choice.
    await otw.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const box = await otw.boundingBox();
    await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await p.mouse.down();
    await p.waitForFunction((el) => getComputedStyle(el).transform === 'matrix(0.97, 0, 0, 0.97, 0, 0)', await otw.elementHandle(), { timeout: 2000 });
    await p.mouse.up();
    assert.equal(await otw.getAttribute('aria-checked'), 'true', 'the pressed choice was not picked');
    // From inside the page: the summary line's text and class the moment it comes back.
    const first = p.evaluate(
      () =>
        new Promise((r) => {
          const look = () => {
            const l = document.querySelector('.status-line');
            if (l) r({ text: l.querySelector('strong').textContent, saved: l.classList.contains('just-saved'), running: l.getAnimations().filter((a) => a.playState === 'running').length });
            else requestAnimationFrame(look);
          };
          look();
        }),
    );
    await p.getByRole('button', { name: 'Simpan', exact: true }).click();
    const seen = await first;
    assert.deepEqual(seen, { text: 'Ikut · OTW', saved: true, running: 1 }, `summary line when it came back: ${JSON.stringify(seen)}`);
    const line = p.locator('.status-line');
    if (SHOTS) {
      await line.evaluate((el) => el.getAnimations().forEach((a) => (a.pause(), (a.currentTime = 120))));
      await shot(p, '390-checkin-just-saved');
      await line.evaluate((el) => el.getAnimations().forEach((a) => a.play()));
    }
    await settled(line);
    assert.equal(await line.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)', 'the tint did not fade out');
    await sleep(300);
    assert.equal(await p.locator('.toast').count(), 0, `a check-in save toasted: ${await p.locator('.toast').allTextContents()}`);
    // Opening the editor and leaving with Batal brings the line back plain.
    await p.getByRole('button', { name: 'Ubah status kehadiran' }).click();
    await p.getByRole('button', { name: 'Batal', exact: true }).click();
    assert.equal(await line.evaluate((el) => el.classList.contains('just-saved')), false, 'Batal brought the tint back');
    assert.equal(await runningAnimations(line), 0);
  });

  await step('check-in: offline the save is kept with the queued toast, and the summary line is not tinted as saved', async () => {
    const { ctx, page: p } = phones.home;
    await p.getByRole('button', { name: 'Ubah status kehadiran' }).click();
    await p.getByRole('radiogroup', { name: 'Check-in' }).getByRole('radio', { name: 'Udah sampai' }).click();
    await ctx.setOffline(true);
    try {
      await p.getByRole('button', { name: 'Simpan', exact: true }).click();
      const toast = p.locator('.toast', { hasText: /dikirim saat sinyal kembali/ });
      await toast.waitFor({ timeout: 10000 });
      assert.equal(await toast.locator('.toast-clock').count(), 1, 'no clock in the queued toast');
      const line = p.locator('.status-line');
      await line.waitFor();
      assert.equal(await line.locator('strong').textContent(), 'Ikut · Udah sampai');
      assert.equal(await line.evaluate((el) => el.classList.contains('just-saved')), false, 'a queued check-in was tinted as saved');
    } finally {
      await ctx.setOffline(false);
    }
    await phones.home.ctx.close();
    delete phones.home;
    reseed();
  });

  await step('countdown: digits tick in tabular numerals with no animation; crossing the meetup time fades the next state in once', async () => {
    // The meetup 90 s away, so the countdown shows seconds and the page clock can be moved across it.
    const target = Date.now() + 90000;
    await patchDoc('trips/demo-bangkok', { 'target.at': { timestampValue: new Date(target).toISOString() } });
    phones.phase = await newPhone();
    const p = phones.phase.page;
    await login(p, 'raka@contoh.test');
    await p.clock.install();
    await p.goto(bangkok);
    const cd = p.locator('.countdown');
    await cd.waitFor();
    assert.equal(await cd.locator('.cd-num').first().evaluate((el) => getComputedStyle(el).fontVariantNumeric), 'tabular-nums');
    const block = p.locator('.cover-time');
    assert.equal(await block.evaluate((el) => el.classList.contains('phase-in')), false, 'the first countdown block faded in');
    await p.waitForFunction(() => document.querySelector('main').getAnimations({ subtree: true }).every((a) => a.playState !== 'running'));
    // Two ticks and a bit: the digits change, nothing animates.
    const texts = new Set();
    let most = 0;
    for (const t0 = Date.now(); Date.now() - t0 < 2300; await sleep(40)) {
      const s = await block.evaluate((el) => ({ text: el.querySelector('.countdown').textContent, running: el.getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length }));
      texts.add(s.text);
      most = Math.max(most, s.running);
    }
    assert.ok(texts.size >= 2, `the countdown did not tick: ${[...texts]}`);
    assert.equal(most, 0, 'a tick animated');
    const entered = await p.evaluate(() => window.__enter.length);
    await p.clock.setSystemTime(target + 1500);
    await p.getByText('Udah waktunya kumpul.').waitFor();
    const after = await p.evaluate((n) => window.__enter.slice(n), entered);
    assert.equal(after.length, 1, `blocks that entered on the change: ${JSON.stringify(after)}`);
    assert.ok(after[0].cls.split(' ').includes('phase-in') && after[0].running > 0, `the new state did not fade in: ${JSON.stringify(after)}`);
    assert.match(after[0].text, /^Saatnya berangkat/);
    await settled(block);
    // Later ticks in the new state replay nothing.
    await sleep(1200);
    assert.equal(await p.evaluate(() => window.__enter.length), entered + 1, 'a tick remounted the block');
    assert.equal(await runningAnimations(p.locator('main')), 0, 'something animates after the change');
    await phones.phase.ctx.close();
    delete phones.phase;
    reseed();
  });

  await step('reduced motion: Home opens with nothing rising; a check-in save shows a still tint that fades in at most 140 ms', async () => {
    phones.homeStill = await newPhone({ reducedMotion: 'reduce' });
    const p = phones.homeStill.page;
    await login(p, 'raka@contoh.test');
    await p.goto(bangkok);
    await p.locator('.status-line').waitFor();
    const rose = await p.evaluate(() => window.__enter.filter((e) => e.cls.split(' ').includes('reveal')));
    assert.ok(rose.every((r) => r.running === 0), `cards rose under reduced motion: ${JSON.stringify(rose)}`);
    assert.equal(await runningAnimations(p.locator('main')), 0);
    await p.getByRole('button', { name: 'Ubah status kehadiran' }).click();
    await p.getByRole('radiogroup', { name: 'Check-in' }).getByRole('radio', { name: 'OTW' }).click();
    // From inside the page, every frame from the moment the tinted line comes back until its background rests.
    const samples = p.evaluate(
      () =>
        new Promise((r) => {
          const seen = [];
          const look = () => {
            const l = document.querySelector('.status-line.just-saved');
            if (l) {
              const bg = getComputedStyle(l).backgroundColor;
              seen.push({ t: performance.now(), bg });
              if (bg === 'rgba(0, 0, 0, 0)') return r(seen);
            }
            requestAnimationFrame(look);
          };
          look();
        }),
    );
    await p.getByRole('button', { name: 'Simpan', exact: true }).click();
    const line = p.locator('.status-line.just-saved');
    await line.waitFor();
    assert.equal(await line.locator('strong').textContent(), 'Ikut · OTW');
    // The keyframes: the tint holds still, and only the last stretch, at most --dur-fast, fades it.
    const timing = await line.evaluate((el) =>
      el.getAnimations().map((a) => ({ duration: a.effect.getComputedTiming().duration, frames: a.effect.getKeyframes().map((k) => ({ offset: k.computedOffset, bg: k.backgroundColor })) })),
    );
    assert.equal(timing.length, 1, `the tint did not show under reduced motion: ${JSON.stringify(timing)}`);
    const { duration, frames } = timing[0];
    const held = Math.max(...frames.filter((f) => f.bg && f.bg !== 'rgba(0, 0, 0, 0)' && f.bg !== 'transparent').map((f) => f.offset));
    assert.ok(duration * (1 - held) <= 140, `the fade lasts ${duration * (1 - held)} ms (${JSON.stringify(timing)})`);
    // The frames seen: the first one tinted, the same colour until the fade starts, resting at most 140 ms after.
    const seen = await samples;
    const tint = seen[0].bg;
    assert.notEqual(tint, 'rgba(0, 0, 0, 0)', 'the line came back without the tint');
    const moved = seen.findIndex((x) => x.bg !== tint);
    assert.ok(moved > 0, `no still stretch: ${JSON.stringify(seen.slice(0, 3))}`);
    assert.ok(seen[moved - 1].t - seen[0].t >= 400, `the tint held only ${Math.round(seen[moved - 1].t - seen[0].t)} ms`);
    const fade = seen.at(-1).t - seen[moved].t;
    assert.ok(fade <= 140, `the tint took ${Math.round(fade)} ms to fade (${seen.length} frames)`);
    await phones.homeStill.ctx.close();
    delete phones.homeStill;
    reseed();
  });

  await step('skeleton: a slow Patungan fades layout-matched blocks in after 200 ms; the list replaces them with nothing animating', async () => {
    reseed();
    await addExpenses(12);
    phones.skel = await newPhone();
    const { ctx, page: p } = phones.skel;
    await ctx.addInitScript(skeletonWatch);
    await login(p, 'raka@contoh.test');
    await p.goto(bangkok);
    await p.locator('.status-line').waitFor();
    // Patungan has not been opened on this phone, so nothing of it is cached: its lists wait for the server.
    await slowFirestore(ctx, 1500);
    await nav(p, 'Patungan').click();
    const section = p.getByRole('region', { name: 'Pengeluaran' });
    const blocks = section.locator('.skeleton');
    await blocks.first().waitFor();
    assert.ok((await blocks.count()) >= 3, `only ${await blocks.count()} skeleton blocks`);
    await section.locator('.skel[aria-busy="true"]').waitFor();
    // The region says it is busy, and one hidden line says so in words; the blocks themselves are hidden from screen readers.
    assert.equal(await section.locator('.skel').getAttribute('aria-busy'), 'true');
    assert.equal(await section.locator('.skel .visually-hidden').textContent(), 'Memuat…');
    assert.equal(await section.locator('.skel [aria-hidden="true"] .skeleton').count(), await blocks.count());
    // The fade itself: opacity from 0, held for a 200 ms delay, over --dur (220 ms); the shimmer loops every 1.4 s.
    const timing = await blocks.first().evaluate((el) =>
      el.getAnimations({ subtree: true }).map((a) => ({ name: a.animationName, ...a.effect.getTiming() })).map(({ name, delay, duration, fill, iterations }) => ({ name, delay, duration, fill, iterations: String(iterations) })),
    );
    assert.deepEqual(
      timing.sort((a, b) => (a.name < b.name ? -1 : 1)),
      [
        { name: 'fade-in', delay: 200, duration: 220, fill: 'both', iterations: '1' },
        { name: 'skel-shimmer', delay: 0, duration: 1400, fill: 'none', iterations: 'Infinity' },
      ],
      `skeleton block animations: ${JSON.stringify(timing)}`,
    );
    await p.waitForFunction(() => window.__skel.some((r) => r.section === 'Pengeluaran' && r.shown));
    await shot(p, '390-skeleton-patungan');
    const list = section.locator('.expense-rows');
    await list.waitFor({ timeout: 20000 });
    const rec = (await p.evaluate(() => window.__skel)).find((r) => r.section === 'Pengeluaran');
    assert.ok(rec.busy, 'the skeleton sat in no aria-busy region');
    // Timed on the fade's own clock (see skeletonWatch), which started no earlier than the frame the blocks entered in.
    // Every frame before 200 ms into it is transparent (the page is busy mounting Patungan then, so frames near
    // 100 ms are not guaranteed; at least one past 50 ms is), and the blocks are fully shown by 500 ms.
    assert.ok(rec.start !== null && rec.start >= rec.tl0, `the fade started at ${rec.start}, before the frame the blocks entered in (${rec.tl0})`);
    const early = rec.samples.filter(([, , c]) => c < 200);
    assert.ok(early.some(([, , c]) => c >= 50), `no frame sampled between 50 and 200 ms: ${JSON.stringify(rec.samples.slice(0, 12))}`);
    assert.ok(early.every(([, o]) => o === 0), `the blocks showed before 200 ms: ${JSON.stringify(early)}`);
    const full = rec.samples.find(([, o]) => o === 1);
    assert.ok(full && full[2] <= 500, `the blocks were not fully shown by 500 ms: ${JSON.stringify(rec.samples.filter(([, , c]) => c <= 560))}`);
    assert.ok(rec.gone !== null, 'the skeleton stayed after the list arrived');
    // Data in: the list stands in the skeleton's place with no entrance, and nothing is busy any more.
    assert.equal(await p.locator('.skeleton').count(), 0);
    assert.equal(await p.locator('[aria-busy="true"]').count(), 0);
    assert.equal(await runningAnimations(section), 0);
    // Layout match: the skeleton covered about as much of the first screen as the loaded list does.
    const vh = p.viewportSize().height;
    const loaded = await rect(list);
    const sk = onScreen(rec.shown, vh);
    const real = onScreen(loaded, vh);
    console.log(`  skeleton ${Math.round(rec.shown.top)}+${Math.round(sk)} px on screen, list ${Math.round(loaded.top)}+${Math.round(real)} px`);
    assert.ok(real > 0 && Math.abs(sk - real) <= real * 0.3, `skeleton ${sk} px on screen against the list's ${real} px`);
    await settled(list);
    await shot(p, '390-skeleton-patungan-loaded');
  });

  await step('skeleton: a cached reload of Patungan never shows the skeleton', async () => {
    const { ctx, page: p } = phones.skel;
    await ctx.unrouteAll({ behavior: 'ignoreErrors' });
    await p.reload();
    await p.getByRole('region', { name: 'Pengeluaran' }).locator('.expense-rows').waitFor();
    await sleep(300);
    const seen = await p.evaluate(() => window.__skel);
    const shown = seen.filter((r) => r.samples.some(([, o]) => o > 0));
    assert.deepEqual(shown, [], `a skeleton became visible on a cached reload: ${JSON.stringify(shown.map((r) => ({ section: r.section, samples: r.samples.slice(0, 20) })))}`);
    console.log(`  ${seen.length} skeleton regions mounted, none visible (longest ${Math.round(Math.max(0, ...seen.map((r) => r.gone ?? 0)))} ms)`);
    await ctx.close();
    delete phones.skel;
  });

  await step('reduced motion: a slow Patungan skeleton still waits 200 ms, then shows static blocks with nothing running', async () => {
    phones.skelStill = await newPhone({ reducedMotion: 'reduce' });
    const { ctx, page: p } = phones.skelStill;
    await ctx.addInitScript(skeletonWatch);
    await login(p, 'raka@contoh.test');
    await p.goto(bangkok);
    await p.locator('.status-line').waitFor();
    await slowFirestore(ctx, 1500);
    await nav(p, 'Patungan').click();
    const section = p.getByRole('region', { name: 'Pengeluaran' });
    await section.locator('.skeleton').first().waitFor();
    await p.waitForFunction(() => window.__skel.some((r) => r.section === 'Pengeluaran' && r.shown));
    const skel = section.locator('.skel');
    assert.equal(await runningAnimations(skel), 0, 'an animation runs on the skeleton under reduced motion');
    const shimmer = await section.locator('.skeleton').first().evaluate((el) => {
      const cs = getComputedStyle(el, '::after');
      return { name: cs.animationName, display: cs.display };
    });
    assert.deepEqual(shimmer, { name: 'none', display: 'none' }, `shimmer under reduced motion: ${JSON.stringify(shimmer)}`);
    const rec = (await p.evaluate(() => window.__skel)).find((r) => r.section === 'Pengeluaran');
    // On the fade's own clock (see skeletonWatch): transparent for its whole 200 ms delay, then at once fully shown.
    assert.ok(rec.start !== null && rec.start >= rec.tl0, `the fade started at ${rec.start}, before the frame the blocks entered in (${rec.tl0})`);
    assert.ok(rec.samples.filter(([, , c]) => c < 200).every(([, o]) => o === 0), `shown before 200 ms: ${JSON.stringify(rec.samples.slice(0, 12))}`);
    const first = rec.samples.find(([, o]) => o > 0);
    assert.ok(first[2] >= 200, `first shown ${first[2]} ms into the fade: ${JSON.stringify(rec.samples.slice(0, 20))}`);
    assert.equal(first[1], 1, `the blocks faded in under reduced motion: ${JSON.stringify(rec.samples.slice(0, 20))}`);
    await section.locator('.expense-rows').waitFor({ timeout: 20000 });
    await ctx.close();
    delete phones.skelStill;
    reseed();
  });

  // Opening a trip nothing of which is on the phone: the trip shell (topbar, bottom nav) is there at once around a
  // skeleton shaped like the page opened, instead of a bare Memuat trip… page.
  await step('trip open: a slow trip shows the shell with a Home-shaped skeleton; Home replaces it with nothing rising', async () => {
    phones.open = await newPhone();
    const { ctx, page: p } = phones.open;
    await ctx.addInitScript(skeletonWatch);
    await login(p, 'raka@contoh.test');
    await dropFirestoreCache(p);
    await slowFirestore(ctx, 1500);
    await p.goto(bangkok);
    const shell = p.locator('.with-rail');
    const skel = shell.locator('main[data-trip-loading] .home-skel .skel');
    await skel.waitFor({ timeout: 20000 });
    assert.equal(await p.getByText('Memuat trip…').count(), 0, 'the bare Memuat trip… line is still there');
    assert.equal(await shell.locator('.bottom-nav').count(), 1, 'no bottom nav while the trip loads');
    assert.equal(await shell.locator('header.topbar').getByRole('button', { name: 'Akun dan pengaturan' }).count(), 1, 'no account menu while the trip loads');
    assert.equal(await skel.getAttribute('aria-busy'), 'true');
    assert.equal(await skel.locator('.visually-hidden').textContent(), 'Memuat…');
    assert.equal(await skel.locator('[aria-hidden="true"] .skeleton').count(), 3, 'the skeleton is not the cover and two cards');
    await p.waitForFunction(() => window.__skel.some((r) => r.shell && r.home && r.shown));
    await shot(p, '390-trip-open-skeleton');
    await p.locator('.status-line').waitFor({ timeout: 20000 });
    const rec = (await p.evaluate(() => window.__skel)).find((r) => r.shell && r.home);
    // Still the 200 ms delayed fade, on its own clock (see skeletonWatch).
    assert.ok(rec.start !== null && rec.start >= rec.tl0, `the fade started at ${rec.start}, before the frame the blocks entered in (${rec.tl0})`);
    assert.ok(rec.samples.filter(([, , c]) => c !== null && c < 200).every(([, o]) => o === 0), `shown before 200 ms: ${JSON.stringify(rec.samples.slice(0, 12))}`);
    assert.ok(rec.gone !== null, 'the shell skeleton stayed after the trip arrived');
    // Content replaces a skeleton with no entrance: no card rises, nothing runs, nothing is busy.
    const rose = await p.evaluate(() => window.__enter.filter((e) => e.cls.split(' ').includes('reveal')));
    assert.deepEqual(rose, [], 'Home rose in after its skeleton had shown');
    assert.equal(await runningAnimations(p.locator('main')), 0, 'something animates on Home after the skeleton');
    assert.equal(await p.locator('[aria-busy="true"]').count(), 0);
    assert.equal(await p.locator('.skeleton').count(), 0);
  });

  await step('trip open: a slow Jadwal waits in the shell with a list skeleton, and its own list skeleton follows with no gap', async () => {
    const { ctx, page: p } = phones.open;
    await ctx.unrouteAll({ behavior: 'ignoreErrors' });
    await dropFirestoreCache(p);
    await slowFirestore(ctx, 1500);
    await p.goto(`${bangkok}/jadwal`);
    const shell = p.locator('.with-rail');
    const skel = shell.locator('main[data-trip-loading] .skel.is-list');
    await skel.waitFor({ timeout: 20000 });
    assert.equal(await skel.getAttribute('aria-busy'), 'true');
    assert.equal(await skel.locator('.visually-hidden').textContent(), 'Memuat…');
    assert.equal(await shell.locator('.home-skel').count(), 0, 'Jadwal waits on a Home-shaped skeleton');
    assert.equal(await nav(p, 'Jadwal').getAttribute('aria-current'), 'page', 'the bottom nav does not mark Jadwal');
    await p.waitForFunction(() => window.__skel.some((r) => r.shell && !r.home && r.shown));
    await p.getByRole('heading', { name: 'Jadwal', exact: true }).waitFor({ timeout: 20000 });
    const recs = await p.evaluate(() => window.__skel);
    const own = recs.filter((r) => !r.shell);
    // The page's own skeleton (its items are still on the way) takes over a shown one: on screen from its first frame.
    if (own.length > 0) assert.equal(own[0].samples[0][1], 1, `Jadwal's skeleton blinked in after the shell's: ${JSON.stringify(own[0].samples.slice(0, 8))}`);
    console.log(`  ${recs.length} skeleton regions: ${recs.map((r) => (r.shell ? 'shell' : (r.section ?? 'page'))).join(', ')}`);
    await p.locator('.skeleton').first().waitFor({ state: 'detached', timeout: 20000 });
    await ctx.close();
    delete phones.open;
  });

  await step('denied section: Kamu tidak punya akses shows without the cloud drawing (that one means a connection problem)', async () => {
    phones.denied = await newPhone();
    const p = phones.denied.page;
    await login(p, 'raka@contoh.test');
    try {
      await loadRules(DENY_ALBUMS);
      await p.goto(`${bangkok}/album`);
      const notice = p.getByText('Kamu tidak punya akses ke bagian ini.', { exact: true });
      await notice.waitFor();
      const block = p.locator('.empty.is-failed', { has: notice });
      assert.equal(await block.locator('svg.art').count(), 0, 'the denied section shows a drawing');
    } finally {
      await loadRules(RULES);
    }
    await phones.denied.ctx.close();
    delete phones.denied;
  });

  await step('receipt: while OCR runs a line sweeps the receipt on Cek hasil scan with the real percentage; the lines fade in once', async () => {
    phones.scan = await newPhone();
    const { ctx, page: p } = phones.scan;
    await ctx.addInitScript(scanWatch);
    await login(p, 'raka@contoh.test');
    const release = await holdOcr(ctx);
    const flow = await startScan(p);
    const foot = flow.locator('.sheet-foot');
    const line = flow.locator('.scan-line');
    const status = flow.locator('.rf-ocr [role="status"]');
    // Pilih member: the scan runs here too, with its percentage but no sweep.
    await status.waitFor();
    assert.match(await status.textContent(), OCR_LINE);
    assert.equal(await line.count(), 0, 'a scan line on Pilih member');
    await flow.getByRole('button', { name: 'Dewi', exact: true }).click();
    await foot.getByRole('button', { name: 'Lanjut' }).click();
    await flow.getByText('Langkah 3 dari 5').waitFor();
    await line.waitFor();
    assert.ok((await runningAnimations(line)) > 0, 'the scan line does not move');
    assert.equal(await flow.locator('.rf-scan').getAttribute('aria-hidden'), 'true', 'the scan drawing is not hidden from screen readers');
    assert.match(await status.textContent(), OCR_LINE);
    // Only the text line is announced; the bar keeps the exact value outside it.
    assert.equal(await status.locator('progress').count(), 0, 'the progress bar sits inside the announced line');
    await flow.locator('.rf-ocr progress').waitFor();
    await shot(p, '390-receipt-scan-line');

    release();
    await flow.locator('#rf-total').waitFor({ timeout: 120000 });
    assert.equal(await line.count(), 0, 'the scan line stayed after the scan');
    const texts = await p.evaluate(() => window.__ocrText);
    for (const t of texts) assert.match(t, OCR_LINE);
    const pcts = texts.map((t) => Number(t.match(/(\d+)%$/)[1]));
    for (let i = 1; i < pcts.length; i++) assert.ok(pcts[i] - pcts[i - 1] >= 10, `the status line moved from ${pcts[i - 1]}% to ${pcts[i]}%: ${pcts.join(', ')}`);
    console.log(`  status line showed ${pcts.join('%, ')}%`);
    await p.waitForFunction(() => window.__anim.some((a) => a.name === 'fade-in' && a.cls.split(' ').includes('result-in')), null, { timeout: 2000 });
    assert.equal((await starts(p, 'result-in')).length, 1, 'the scanned lines did not fade in exactly once');

    // Edits, a step back and forth, and Bagi menu replay nothing and bring no sweep back.
    const items = flow.locator('section[aria-labelledby="rf-items-h"] ul.rf-lines > li');
    const adjs = flow.locator('section[aria-labelledby="rf-adj-h"] li.rf-line');
    const LINES = [
      { name: 'Nasi Goreng', qty: '2', amount: '100.000' },
      { name: 'Es Teh', qty: '3', amount: '30.000' },
      { name: 'Sate Ayam', qty: '', amount: '40.000' },
    ];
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
    await flow.locator('#rf-total').fill('170.000');
    await flow.locator('.rf-sum').getByText('Pas dengan total').waitFor();
    await foot.getByRole('button', { name: 'Kembali' }).click();
    await flow.getByText('Langkah 2 dari 5').waitFor();
    assert.equal(await line.count(), 0, 'a scan line on Pilih member after the scan');
    await foot.getByRole('button', { name: 'Lanjut' }).click();
    await flow.getByText('Langkah 3 dari 5').waitFor();
    await flow.locator('#rf-total').waitFor();
    assert.equal(await line.count(), 0, 'a scan line on Cek hasil scan after the scan');
    await foot.getByRole('button', { name: 'Lanjut' }).click();
    await flow.getByText('Langkah 4 dari 5').waitFor();
    assert.equal(await line.count(), 0, 'a scan line on Bagi menu');
    // Absence checks wait a moment: animation events come a frame after the render.
    await sleep(300);
    assert.equal((await starts(p, 'result-in')).length, 1, 'editing or moving between steps faded the lines in again');

    // Bagi menu opens still: no chip pops in and no amount is tinted on its first render.
    assert.deepEqual(await starts(p, 'chip-in'), [], 'a chip popped in when Bagi menu opened');
    assert.deepEqual(await starts(p, 'amount-changed'), [], 'an amount was tinted when Bagi menu opened');
    await flow.getByRole('radiogroup', { name: 'Pilih orang, lalu ketuk pesanannya' }).getByRole('radio', { name: /^Dewi/ }).click();
    await sleep(300);
    assert.deepEqual(await starts(p, 'amount-changed'), [], 'picking a person tinted an amount');
    const sate = flow.locator('.split-item', { hasText: 'Sate Ayam' });
    await sate.locator('button.split-tap').click();
    const chip = sate.locator('.holder-chip', { hasText: 'Dewi' });
    await chip.waitFor();
    // Evidence while the new chip and Dewi's tint are still on screen.
    await shot(p, '390-receipt-assigned');
    assert.ok((await chip.getAttribute('class')).split(' ').includes('chip-in'), `the new chip has class "${await chip.getAttribute('class')}"`);
    // Animation events come a frame later; then give anything else that would start time to (the tint is 400 ms).
    await p.waitForFunction(() => ['chip-in', 'amount-changed'].every((n) => window.__anim.some((a) => a.name === n)), null, { timeout: 2000 });
    await sleep(450);
    const pops = await starts(p, 'chip-in');
    assert.equal(pops.length, 1, `chips that popped in: ${JSON.stringify(pops)}`);
    assert.equal(pops[0].item, 'Sate Ayam');
    const tints = await starts(p, 'amount-changed');
    assert.equal(tints.length, 1, `amounts tinted: ${JSON.stringify(tints)}`);
    assert.equal(tints[0].who, 'Dewi', `the tint went to ${tints[0].who}`);
    // Tapping it again takes Dewi off: her chip goes at once and her amount changes back (tinted again).
    await sate.locator('button.split-tap').click();
    await chip.waitFor({ state: 'detached' });
    await p.waitForFunction(() => window.__anim.filter((a) => a.name === 'amount-changed').length >= 2, null, { timeout: 2000 }).catch(() => undefined);
    assert.equal((await starts(p, 'amount-changed')).length, 2, 'taking the item back did not tint the amount once');
    assert.equal((await starts(p, 'chip-in')).length, 1, 'taking the item back popped a chip in');
    assert.equal((await starts(p, 'result-in')).length, 1, 'Bagi menu taps replayed the scan reveal');

    await p.keyboard.press('Escape');
    await p.getByRole('alertdialog', { name: 'Buang struk ini?' }).getByRole('button', { name: 'Buang' }).click();
    await flow.waitFor({ state: 'hidden' });
    await ctx.close();
    delete phones.scan;
  });

  await step('reduced motion: the scan line is hidden while OCR runs and the percentage text stays', async () => {
    phones.scanStill = await newPhone({ reducedMotion: 'reduce' });
    const { ctx, page: p } = phones.scanStill;
    await ctx.addInitScript(scanWatch);
    await login(p, 'raka@contoh.test');
    const release = await holdOcr(ctx);
    const flow = await startScan(p);
    await flow.locator('.sheet-foot').getByRole('button', { name: 'Lanjut' }).click();
    await flow.getByText('Langkah 3 dari 5').waitFor();
    const line = flow.locator('.scan-line');
    await line.waitFor({ state: 'attached' });
    assert.equal(await line.evaluate((el) => getComputedStyle(el).display), 'none', 'the scan line shows under reduced motion');
    assert.equal(await runningAnimations(flow.locator('.rf-scan')), 0, 'something moves in the scan drawing under reduced motion');
    assert.match(await flow.locator('.rf-ocr [role="status"]').textContent(), OCR_LINE);
    release();
    await flow.locator('#rf-total').waitFor({ timeout: 120000 });
    assert.equal(await line.count(), 0, 'the scan line stayed after the scan');
    await sleep(300);
    assert.deepEqual(await starts(p, 'result-in'), [], 'the scanned lines faded in under reduced motion');
    await ctx.close();
    delete phones.scanStill;
  });
  if (RECORD) {
    /**
     * One clip: `setup` signs in on a first page (not recorded in the clip); `play` then runs on a second page of the
     * same phone (the sign-in carries over), whose video is saved as OUT/file. 390x844, the context's own size.
     */
    const clip = async (file, setup, play) => {
      const dir = mkdtempSync(join(tmpdir(), 'motion-rec-'));
      const phone = await newPhone({ recordDir: dir });
      phones.clip = phone;
      await setup(phone.page, phone.ctx);
      const p = await phone.ctx.newPage();
      p.setDefaultTimeout(15000);
      p.on('pageerror', (e) => report(`PAGE ERROR ${e.message}`));
      await phone.page.close();
      phone.page = p;
      await play(p, phone.ctx);
      await sleep(600);
      await phone.ctx.close();
      await p.video().saveAs(`${OUT}/${file}`);
      rmSync(dir, { recursive: true, force: true });
      delete phones.clip;
    };

    await step('record: onboarding-loader.webm (slow start, loader, step slides in)', async () => {
      reseed();
      await clip(
        'onboarding-loader.webm',
        async (p) => {
          await signIn(p, 'dewi@contoh.test');
          await onbStep(p).waitFor();
        },
        async (p, ctx) => {
          await slowFirestore(ctx, 3000);
          await p.goto(`${BASE}/mulai`);
          await p.locator('main.onb .travel-loader[data-phase="shown"]').waitFor({ timeout: 10000 });
          await sleep(1200);
          await onbStep(p).waitFor({ timeout: 30000 });
          await sleep(900);
          await p.getByRole('button', { name: 'Push', exact: true }).click();
          await p.locator('main.onb[data-step="push"]').waitFor();
          await sleep(900);
        },
      );
    });

    await step('record: tabs-and-sheet.webm (segmented pill, sheet open and close)', async () => {
      reseed();
      await clip(
        'tabs-and-sheet.webm',
        (p) => login(p, 'raka@contoh.test'),
        async (p) => {
          await p.goto(`${bangkok}/jadwal`);
          await p.getByRole('button', { name: 'Kegiatan', exact: true }).waitFor();
          await sleep(700);
          await p.getByRole('button', { name: 'Kegiatan', exact: true }).click();
          const sheet = p.getByRole('dialog', { name: 'Kegiatan baru' });
          await sheet.waitFor();
          await settled(sheet);
          const group = sheet.getByRole('radiogroup', { name: 'Status' });
          await group.scrollIntoViewIfNeeded();
          await sleep(600);
          for (const name of ['Fix', 'Batal', 'Wacana']) {
            await group.getByRole('radio', { name }).click();
            await sleep(700);
          }
          await sheet.getByRole('button', { name: 'Batal' }).click();
          await sheet.waitFor({ state: 'hidden' });
          await sleep(500);
          await nav(p, 'Patungan').click();
          await sleep(700);
        },
      );
    });

    await step('record: save-check.webm (expense saved, toast with a drawn check)', async () => {
      reseed();
      await clip(
        'save-check.webm',
        (p) => login(p, 'raka@contoh.test'),
        async (p) => {
          await p.goto(`${lombok}/patungan`);
          const form = await openExpenseForm(p);
          await fillExpense(form, 'Sewa kano');
          await sleep(500);
          await form.getByRole('button', { name: 'Simpan', exact: true }).click();
          const toast = p.locator('.toast', { hasText: 'Pengeluaran tersimpan' });
          await toast.waitFor();
          await sleep(1800);
        },
      );
    });

    // Screenshots at 360 and 430 px, each from a phone of its own.
    for (const width of [360, 430]) {
      await step(`record: ${width} px loader, failed state, skeleton, scan line and empty state`, async () => {
        reseed();
        const png = (p, name) => p.screenshot({ path: `${OUT}/${width}-${name}.png` });

        // The loader on a slow check.
        phones.r1 = await newPhone({ width });
        {
          const { ctx, page: p } = phones.r1;
          await signIn(p, 'dewi@contoh.test');
          await onbStep(p).waitFor();
          await slowFirestore(ctx, 3000);
          await p.reload();
          await p.locator('main.onb .travel-loader[data-phase="shown"]').waitFor({ timeout: 10000 });
          await sleep(500);
          await png(p, 'loader');
          await ctx.close();
          delete phones.r1;
        }

        // The failed check, with Coba lagi.
        phones.r2 = await newPhone({ width });
        try {
          const p = phones.r2.page;
          await loadRules(DENY_PROFILE);
          await signIn(p, 'keduanya@contoh.test');
          await p.locator('.travel-loader[data-phase="failed"]').waitFor();
          await p.getByRole('button', { name: 'Coba lagi' }).waitFor();
          await sleep(400);
          await png(p, 'loader-failed');
        } finally {
          await loadRules(RULES);
        }
        await phones.r2.ctx.close();
        delete phones.r2;

        // A skeleton while Patungan waits for the server.
        await addExpenses(12);
        phones.r3 = await newPhone({ width });
        {
          const { ctx, page: p } = phones.r3;
          await ctx.addInitScript(skeletonWatch);
          await login(p, 'raka@contoh.test');
          await p.goto(bangkok);
          await p.locator('.status-line').waitFor();
          await slowFirestore(ctx, 3000);
          await nav(p, 'Patungan').click();
          await p.getByRole('region', { name: 'Pengeluaran' }).locator('.skeleton').first().waitFor();
          await p.waitForFunction(() => window.__skel.some((r) => r.section === 'Pengeluaran' && r.shown));
          await png(p, 'skeleton');
          await ctx.close();
          delete phones.r3;
        }

        // The scan line, caught mid-sweep (it starts each cycle at opacity 0, so a frame halfway through the sweep) and held still for the picture.
        phones.r4 = await newPhone({ width });
        {
          const { ctx, page: p } = phones.r4;
          await login(p, 'raka@contoh.test');
          const release = await holdOcr(ctx);
          const flow = await startScan(p);
          await flow.locator('.sheet-foot').getByRole('button', { name: 'Lanjut' }).click();
          await flow.getByText('Langkah 3 dari 5').waitFor();
          const line = flow.locator('.scan-line');
          await line.waitFor();
          await line.evaluate(
            (el) =>
              new Promise((r) => {
                const look = () => {
                  const progress = el.getAnimations()[0]?.effect.getComputedTiming().progress ?? 0;
                  if (progress >= 0.5 && progress <= 0.6 && Number(getComputedStyle(el).opacity) >= 0.9) {
                    for (const a of el.getAnimations()) a.pause();
                    r();
                  } else requestAnimationFrame(look);
                };
                look();
              }),
          );
          await png(p, 'scan-line');
          release();
          await ctx.close();
          delete phones.r4;
        }

        // An empty state with its drawing finished.
        phones.r5 = await newPhone({ width });
        {
          const { ctx, page: p } = phones.r5;
          await login(p, 'raka@contoh.test');
          await p.goto(emptyJadwal);
          await p.locator('.empty .art-route').waitFor();
          await p.getByText('Belum ada kegiatan di hari ini.').waitFor();
          await sleep(1500);
          await png(p, 'empty');
          await ctx.close();
          delete phones.r5;
        }
      });
    }
  }
} catch (e) {
  if (!e?.reported) report(`FAIL outside a step: ${String(e?.message).split('\n')[0]}`);
} finally {
  await browser.close();
  await server.close();
  // Put the demo data back even when a step failed halfway.
  try {
    reseed();
  } catch (e) {
    report(`FAIL reseed after the run: ${String(e?.message).split('\n')[0]}`);
  }
}
const failed = results.some((r) => r.startsWith('FAIL') || r.startsWith('PAGE ERROR'));
console.log(failed ? 'motion: FAILED' : `motion: all ${results.filter((r) => r.startsWith('PASS')).length} steps passed`);
process.exit(failed ? 1 : 0);
