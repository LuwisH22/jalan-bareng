# Jalan Bareng Mobile Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign the phone UI (cream / deep green / lime) and add onboarding, Persiapan with booking payments, a short trip form with a gallery cover, a single expense sheet with receipts, and a read-only Booking tab, without touching production.

**Architecture:** React 19 + react-router 7 PWA on Firebase Spark. Photos are re-encoded on the client and stored as bounded `bytes` fields in private Firestore documents (no Cloud Storage). Access stays in Firestore Rules keyed on trip membership; a new trip role `admin` plus `owner` form the "managers" who handle bookings and payments. Pure decision logic lives in `src/lib/*` and is unit tested; screens stay thin.

**Tech Stack:** React 19, react-router 7, Firebase JS 13 (Auth, Firestore, Messaging), Vite 8, vite-plugin-pwa, Vitest 5, @firebase/rules-unit-testing, playwright-core driving Edge, Firebase emulators.

**Spec:** `docs/superpowers/specs/2026-12-08-mobile-redesign.md` (mockups in `docs/superpowers/specs/mockups/`). Read both before each task.

## Global Constraints

- Branch `feat/mobile-redesign`. Never deploy, never run `firebase deploy`, never touch `.env.production.local`, `apps-script/.clasp.json`, Apps Script, or the live project `traveltoeverywhere-id`. Dev and tests use the emulators only (`demo-jalan-bareng`).
- Firebase Spark only: no Cloud Storage, no Functions, no new paid or third-party upload service. New npm dependency allowed: `@fontsource-variable/plus-jakarta-sans` only.
- All UI copy in natural Indonesian. No em dash (U+2014) anywhere in UI text, comments or docs you write. Use exact labels from the spec: Ikut / Tentatif / Nggak ikut, Siap / OTW / Udah sampai, Simpan, Ubah status, Tugas, Voting, + Pengeluaran, Anggaran, Rata, Pembagian, Nomor rekening, Member, Foto struk, Nama trip, Tujuan trip, Zona trip, Hari pertama, Hari terakhir, Titik kumpul, Nama tempat titik kumpul, Waktu titik kumpul, Foto trip, Pengingat, Aktifkan di perangkat ini, Simpan data trip di perangkat, Lanjut, Tambah ke Layar Utama, Persiapan, lunas, Buka Home, Kelola persiapan, Buka tiket, Buka peta.
- Touch targets ≥ 44px; visible `:focus-visible` ring; every icon-only button has `aria-label`; dialogs use the native `<dialog>` in `src/ui/Sheet.tsx`; text contrast ≥ 4.5:1 (check with the antislop contrast checker).
- Review widths 360, 390, 430px: no horizontal overflow, nothing hidden under the bottom nav or the keyboard.
- Empty states: one short sentence plus at most one action. No explanatory paragraphs on main surfaces; help sits next to the control it explains.
- No email addresses in global navigation (top bar, account button). Emails may appear in Orang, invites and the account menu only as the signed-in identity line in Pengaturan.
- Legacy data is never deleted by UI changes (packing, wishes, old bookings, `receiptUrl`, URL covers stay readable or simply unused).
- Reminder compatibility: `trips/{id}.target` keeps `{kind, at, tz, label, place, mapsUrl, version}`; `ownerUid`, `archived`, `startDate`, `endDate`, `name` keep their meaning; member docs keep `uid, email, displayName, rsvp`. `npm run test:worker` must stay green untouched.
- Emulator-only fixtures: seed data lives in `scripts/seed.mjs`; nothing fixture-like ships in `src/`.
- Run Rules/worker tests serially: they share one emulator and `clearFirestore`.
- Commit at the end of every task with a conventional message ending in `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Design direction (Antislop, mode: during)

Design Read: private group-trip companion app for a small circle of Indonesian friends, used one-handed on a phone outdoors, in a warm "travel ticket" language. Dials ENERGY 2 / RHYTHM 2 / MOTION 1.

- Palette (replaces the terracotta set in `src/styles/app.css :root`): `--paper #f5f1e6` cream background; `--paper-raised #fffdf7` cards and sheets; `--paper-sunk #ebe6d6` inputs and segmented track; `--ink #15231e`; `--ink-soft #4a5650`; `--rule #d8d2c0`; `--rule-strong #8a8a78`; `--green #174a3f` deep green for hero panels, selected segments and the countdown; `--green-press #0f3830`; `--on-green #f5f1e6`; `--lime #d5e57c` the single accent, used only for the primary action on a screen and the active nav pill, always with `--ink` text; `--lime-press #c4d662`; `--danger #a1251f`. Verify every text pair with the contrast checker before committing.
- Typeface: Plus Jakarta Sans (variable, `@fontsource-variable/plus-jakarta-sans`), 400/600/700/800 from one file. Reason: a rounded geometric sans drawn for Jakarta's city identity, it matches the mockups and the Indonesian voice. Remove Fraunces and Source Sans 3 imports and packages.
- Radius: 12px cards, 14px primary buttons, 10px inputs, 999px only for the nav pill and avatars. Shadows: only sheets and the floating primary action, nothing else.
- Identity motif: the ticket notch. Booking rows and the Persiapan checklist rows use a left stub panel with a perforated edge (CSS radial-gradient notches), echoing the mockup Booking screen.
- Motion: none beyond 150ms color/transform feedback on press; sheet slide-in disabled under `prefers-reduced-motion: reduce`.

## Data model decisions (locked; later tasks rely on these names)

- `Role = 'owner' | 'admin' | 'editor' | 'member'`. Managers = owner or admin. `canEdit` = owner, admin or editor. Only the owner grants or revokes `admin` (member update `onlyChanged(['role'])`, new role in `['admin','editor','member']`). Invites still carry `editor` or `member` only.
- `Trip.prepRequired?: boolean` set `true` on every new trip; absent on legacy trips (never gated). A manager may set it to `true` on a legacy trip ("Pakai alur persiapan") and back to `false`.
- `Trip.coverPhoto?: { version: number; width: number; height: number } | null`. Bytes live in `trips/{t}/media/cover`. Legacy `cover: {url, credit, creditUrl}` stays readable; `coverPhoto` wins when present.
- `MediaDoc = { data: Bytes; mime: 'image/jpeg' | 'image/webp'; width: number; height: number; size: number; updatedBy: string; updatedAt: Timestamp }`, `size == data.size()`, max `MAX_MEDIA_BYTES = 358400` (350 KiB).
- In TypeScript every new field on `Trip`, `Booking` and `Expense` is optional (`?`), because legacy documents lack them; read through helpers that apply the defaults below.
- `Booking` gains: `required: boolean` (true for Persiapan bookings), `payerUid: string | null`, `currency: string`, `shares: Record<string, number>` (minor units owed per selected member; the payer may be included and owes nothing to themself), `paid: Record<string, { at: Timestamp; by: string }>`, `updatedAt: Timestamp`. Legacy bookings lack these fields: treat missing `required` as false, missing `shares` as `{}`.
- Private payment detail: `trips/{t}/bookings/{b}/private/pay` = `{ account: string; note: string }`; readable by managers, the booking payer, and anyone in `shares`; writable by managers.
- Expense additions: `hasReceipt: boolean`, `receiptVersion: number`, `hasAccount: boolean`. Private docs: `trips/{t}/expenses/{e}/private/pay` = `{ account: string }` and `trips/{t}/expenses/{e}/private/receipt` = `MediaDoc`. Readable by managers, the payer, the creator, and members in `participants`; writable by whoever may update the expense (member and (canEdit or creator or payer)). Account numbers are strings (leading zeros kept).
- Member status validity: `rsvp == 'tidak'` requires `checkin == null` (Rules + `src/lib/status.ts`).
- Index exemptions in `firestore.indexes.json` `fieldOverrides`: collection group `media` field `data`, collection group `private` field `data`, each `"indexes": []`.

## Review Focus

1. A receipt photo from a modern phone (12 MP JPEG, 4 to 6 MB) must come out under 350 KiB and still readable at 1600px long edge; a PNG screenshot too. Owned by Task 3 (`compressImage` loop test with a large fake encoder output).
2. A member removed from the trip after a booking was set up must not block Persiapan forever; only current members' obligations count. Owned by Task 6 (`prepStatus` test).
3. A payer who is also selected in a booking's members owes nothing and is not in the checklist. Owned by Task 6.
4. Account switching on one browser: user B must not inherit A's onboarding, push registration or offline cache. Owned by Task 5 (`onboardingState` test with `pushUid` of another uid, plus e2e switch step in Task 12).
5. Opening `/t/<new trip>` directly (bookmark, refresh, notification link) while payments are unpaid must land on Persiapan, never flash Home. Owned by Task 6 (loading state test) and Task 12 (e2e direct URL).

---

### Task 1: Visual foundation and shell

**Files:**
- Modify: `src/styles/app.css`, `src/main.tsx`, `package.json`, `src/routes/TripShell.tsx` (AccountMenu, topbar, bottom nav), `src/ui/Sheet.tsx`, `src/ui/Icon.tsx` (add icons below)
- Create: `src/ui/Segmented.tsx`, `src/ui/Progress.tsx`, `src/ui/Avatar.tsx`

**Interfaces:**
- Produces: `Segmented<T extends string>({ label, value, options: {value: T; label: string}[], onChange })` rendering a `role="radiogroup"` of 44px radio buttons; `Progress({ value, max, label })` (`<progress>`-backed bar with visible text like `3/5`); `Avatar({ name, size? })` initial in a circle, `aria-hidden`; CSS classes `.card`, `.hero` (deep green panel), `.btn-primary` (lime), `.btn`, `.row-tap` (whole-row button/link, 56px min height, chevron), `.ticket` (stub + perforation), `.fab-bar` (sticky primary action above the bottom nav, respects `--safe-bottom`); Sheet gains `max-height: calc(100dvh - var(--safe-top) - 24px)`, scrolling body, sticky footer slot `footer?: ReactNode` for the save button, and scrolls the focused field into view on mobile keyboard open (`visualViewport` resize).
- New icons (stroke 2, 24 grid, drawn to match current set): `plus`, `check`, `ticket`, `plane`, `bed`, `receipt`, `camera`, `copy`, `wallet`, `vote`, `list`, `chevronRight`, `mapPin`, `bell`, `phone`, `shield`.

- [ ] Step 1: `npm i -D @fontsource-variable/plus-jakarta-sans` and `npm uninstall @fontsource-variable/fraunces @fontsource/source-sans-3`; import `@fontsource-variable/plus-jakarta-sans` in `src/main.tsx`; set `--font-display` and `--font-ui` to `'Plus Jakarta Sans Variable', 'Segoe UI', system-ui, sans-serif`.
- [ ] Step 2: Replace the palette tokens with the Design direction values and rewrite the header comment to state the direction and the one-accent rule. Run the contrast checker on: ink/paper, ink-soft/paper, ink-soft/paper-raised, on-green/green, ink/lime, danger/paper. All ≥ 4.5. Record the ratios in the CSS comment.
- [ ] Step 3: Account button shows only `Avatar` (name initial) with `aria-label="Akun dan pengaturan"`; the email moves inside the menu head only. Bottom nav: 4 items, active item gets the lime pill, labels 12px/600, total height ≥ 64px + safe area.
- [ ] Step 4: Build the shared components and Sheet changes; add `cursor: pointer` / `not-allowed` base rule, `:focus-visible` 3px `--green` ring with 2px offset, `prefers-reduced-motion` guard.
- [ ] Step 5: `npm run lint && npm run typecheck && npm test && npm run build` all pass; open `npm run dev` at 360/390/430 on `/t/demo-bangkok` (seed) and confirm no overflow and no email in the top bar.
- [ ] Step 6: Commit `feat(ui): cream, deep green and lime tokens, Plus Jakarta Sans, shared mobile parts`.

### Task 2: Roles, private data and Rules

**Files:**
- Modify: `firestore.rules`, `firestore.indexes.json`, `src/data/types.ts`, `package.json` (scripts `test:rules`, `test:worker` get `--no-file-parallelism` after `vitest run`)
- Create: `tests/rules/redesign.test.ts`

**Interfaces:**
- Produces (types.ts): `Role` with `'admin'`; `Trip.prepRequired?`, `Trip.coverPhoto?`; `Booking` new fields; `Expense.hasReceipt`, `receiptVersion`, `hasAccount`; `MediaDoc`; `PayDetail = { account: string; note?: string }`; `export const MAX_MEDIA_BYTES = 358400`; `export function isManager(role: Role): boolean`.
- Rules helpers: `isManager(t)`, `canEdit(t)` updated, `mediaOk(d)` (`d.data is bytes && d.data.size() <= 358400 && d.size == d.data.size() && d.mime in ['image/jpeg','image/webp'] && d.width is int && d.height is int && d.width <= 4096 && d.height <= 4096 && d.updatedBy == me()`).

- [ ] Step 1: Write failing tests in `tests/rules/redesign.test.ts` (own seed per test via `withSecurityRulesDisabled`; who: owner `o`, admin `a`, editor `e`, member `m`, outsider `x`, all verified):
  - `owner grants and revokes admin; admin cannot grant admin; member cannot change roles`
  - `only managers create, edit, delete bookings and mark paid` (m and e denied on create and on `paid.m` update; a allowed)
  - `a member cannot mark their own payment as paid`
  - `booking pay detail is readable by payer and members in shares and managers, not by other members or outsiders`
  - `expense receipt and account readable by payer, creator, participants, managers; denied to a non-participant member and to outsiders`
  - `receipt over 358400 bytes, wrong mime, or size field mismatch is denied`
  - `cover media: members read, canEdit writes, outsiders denied; created in the same batch as a new trip by an organizer`
  - `rsvp tidak with a checkin is denied; rsvp tidak with checkin null allowed`
  - `prepRequired can be changed by managers only, editors cannot`
  - `legacy booking without required/shares stays readable by members`
- [ ] Step 2: `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npx vitest run --no-file-parallelism tests/rules` shows the new tests failing.
- [ ] Step 3: Implement the Rules (bookings writes managers only; `paid` map writable only through booking updates by managers; `match /bookings/{b}/private/{doc}` with `doc == 'pay'`; `match /expenses/{e}/private/{doc}` with `doc in ['pay','receipt']`, readers computed from `get(expense)`, writes using `getAfter(expense)` so a batch create works; `match /media/{doc}` with `doc == 'cover'`, writes need `getAfter(memberPath(t, me())).data.role in ['owner','admin','editor']`; trip update: `prepRequired` and `coverPhoto` change rules; member `validCheckin` adds the tidak rule; trip create still requires organizer and verified). Add index `fieldOverrides`. Update types.
- [ ] Step 4: All Rules tests pass (old 44 + new); `npm run test:worker` equivalent with emulator still 19/19; typecheck passes.
- [ ] Step 5: Commit `feat(rules): trip admins, manager-only bookings and payments, private receipts and account numbers`.

### Task 3: Photo pipeline and media data layer

**Files:**
- Create: `src/lib/image.ts`, `src/data/media.ts`, `src/ui/PhotoField.tsx`, `tests/unit/image.test.ts`

**Interfaces:**
- Produces:
  - `class PhotoError extends Error { kind: 'decode' | 'too-big' }` with Indonesian messages: decode: `Foto ini tidak bisa dibaca. Pilih foto JPG atau PNG, atau ambil screenshot fotonya lalu pilih screenshot itu.`; too-big: `Foto ini tidak bisa dikecilkan sampai di bawah 350 KB. Coba potong fotonya dulu.`
  - `compressImage(file: Blob, opts: { maxEdge: number; maxBytes?: number }, enc?: Encoder): Promise<{ bytes: Uint8Array; mime: 'image/jpeg' | 'image/webp'; width: number; height: number }>` where `Encoder = { decode(b: Blob): Promise<{ width: number; height: number; draw: ... }>; encode(src, w, h, mime, quality): Promise<Blob> }`; the default encoder uses `createImageBitmap(file, { imageOrientation: 'from-image' })` and an `OffscreenCanvas` (fallback `<canvas>`), which drops all EXIF/GPS metadata. Strategy: start at `maxEdge` (cover 1600, receipt 2000), webp if `canvas.toBlob(..,'image/webp')` returns webp else jpeg, quality 0.82 → 0.72 → 0.62 → 0.5, then shrink edge by 0.8 and retry, stop at 640px edge, else `PhotoError('too-big')`.
  - `media.ts`: `saveCover(tripId, photo, actor)` (batch: `media/cover` + `trips/{t}.coverPhoto {version: increment, width, height}`), `removeCover(tripId)` (batch delete + `coverPhoto: null`), `useCoverPhoto(tripId, version)` → `{ url: string | null, status }` that calls `getDoc` once per `(tripId, version)` and turns bytes into an object URL (revoked on unmount); `useReceipt(tripId, expenseId, version, enabled)` same pattern for `expenses/{e}/private/receipt`. No `onSnapshot` on media docs.
  - `PhotoField({ label, value, onChange, maxEdge, help })` where `value: { bytes, mime, width, height, previewUrl } | 'keep' | null`: `<input type="file" accept="image/*">` (no `capture`, so the phone offers the gallery), preview `<img>` with width/height, buttons Ganti foto / Hapus foto, busy text `Mengecilkan foto…`, inline error from `PhotoError`.
- [ ] Step 1: Failing unit tests with a fake encoder: `shrinks a 4000x3000 photo to at most 2000 on the long edge`, `keeps lowering quality then size until under maxBytes`, `throws PhotoError too-big when even 640px is over the limit`, `throws PhotoError decode when decode rejects`, `prefers webp when the encoder returns webp, else jpeg`.
- [ ] Step 2: Run `npx vitest run tests/unit/image.test.ts`, expect failures.
- [ ] Step 3: Implement `image.ts`, `media.ts`, `PhotoField.tsx`.
- [ ] Step 4: Unit tests pass; `npm run typecheck`.
- [ ] Step 5: Commit `feat(media): client-side photo compression and private Firestore photo docs`.

### Task 4: Short trip form, gallery cover, Maps search

**Files:**
- Modify: `src/routes/TripForm.tsx`, `src/data/trips.ts`, `src/lib/links.ts`, `src/routes/TripList.tsx` (cover cards), `tests/unit/links.test.ts`
- Create: `src/lib/tripForm.ts`, `tests/unit/tripForm.test.ts`

**Interfaces:**
- Consumes: `PhotoField`, `saveCover`, `useCoverPhoto` (Task 3); `TimeZoneSelect`; `zonedToInstant`.
- Produces: `createTrip(input: TripInput, user, cover: PhotoValue | null): Promise<string>` writes trip (with `prepRequired: true`, `target.kind 'meetup'`, `target.label 'Titik kumpul'`, `target.mapsUrl ''`), owner member, and cover media in ONE batch, then navigates to `/t/{id}/persiapan`. `mapsHref(place, mapsUrl, destination?)`: explicit `mapsUrl` (safe http) wins; otherwise `https://www.google.com/maps/search/?api=1&query=` + encoded `place` (plus `, destination` when given); null when both empty. `validateTripForm(v): string | null` in `src/lib/tripForm.ts`.
- [ ] Step 1: Failing tests: `validateTripForm` rejects empty Nama trip / Tujuan trip / Nama tempat titik kumpul, rejects Hari terakhir before Hari pertama, rejects more than `MAX_TRIP_DAYS`, accepts a meetup the evening before Hari pertama, rejects a meetup after Hari terakhir ends (in the trip zone); `meetup instant`: `13:00` on `2027-01-15` in `Asia/Tokyo` saves as `2027-01-15T04:00:00Z` and in `Asia/Jakarta` as `06:00Z`; `mapsHref` search fallback and explicit link precedence.
- [ ] Step 2: Run and see them fail.
- [ ] Step 3: New-trip form fields in spec order, one primary `Buat trip` button in a sticky footer; Zona trip defaults to the device zone if valid else `Asia/Jakarta`; meetup date defaults to Hari pertama. Not-organizer screen kept. `TripSettings` (Atur trip) reuses the same fields plus archive; it edits the cover via `PhotoField` and keeps legacy URL covers displayed until replaced. Trip list cards show the cover photo (fetched per visible card), name wrapping over a bottom gradient scrim checked for contrast, dates, and `Buka trip`.
- [ ] Step 4: Unit tests pass; Rules tests still pass; typecheck.
- [ ] Step 5: Commit `feat(trip): short creation form, gallery cover, Maps search from the place name`.

### Task 5: Required onboarding

**Files:**
- Create: `src/onboarding/state.ts`, `src/routes/Mulai.tsx`, `tests/unit/onboarding.test.ts`, `tests/e2e/onboard.mjs`
- Modify: `src/App.tsx` (route `/mulai`, gate in `Private`), `src/push/push.ts`, `src/push/support.ts`, `src/firebase/app.ts` (no behavior change except exports), `tests/e2e/run.mjs`, `tests/e2e/offline.mjs`

**Interfaces:**
- Produces: `type OnboardingInput = { uid: string; channel: NotifyChannel | undefined; support: PushSupport | null; permission: NotificationPermission | 'unsupported'; pushUid: string | null; deviceRegistered: boolean | null; trustedUid: string | null; persistentCacheOn: boolean }`; `onboardingState(i): { channel: boolean; push: boolean; offline: boolean; done: boolean; blocker: 'ios-install' | 'denied' | 'unsupported' | 'not-configured' | 'checking' | null }`. `push` is true only when `permission === 'granted' && pushUid === uid && deviceRegistered === true`; `offline` only when `trustedUid === uid && persistentCacheOn`; `done` = all three.
- `useOnboarding(user)` hook in `Mulai.tsx` (exported) reading profile, `getDoc(users/{uid}/devices/{deviceId()})`, localStorage and `persistentCacheOn`.
- `Private` gate: every private route except `/mulai` redirects to `/mulai?lanjut=<path>` until `done`; while checking show the splash (no private screen flashes).
- Emulator push adapter: when `usingEmulators`, `pushSupport()` returns `'ok'` if `Notification`, `serviceWorker` and `PushManager` exist; `enablePush` asks permission, then writes the device doc with `token: 'emulator-' + deviceId()` and `label`, never calling FCM.
- `tests/e2e/onboard.mjs`: `export async function onboard(page)` grants nothing itself; the context is created with `permissions: ['notifications']`; it clicks Push, Aktifkan di perangkat ini, Simpan data trip di perangkat (page reloads), waits for Lanjut enabled, clicks it.
- [ ] Step 1: Failing unit tests: `fresh account: nothing done, Lanjut off`; `push counts only for this uid` (pushUid of another uid → push false); `denied permission gives blocker denied`; `iPhone Safari not installed gives blocker ios-install`; `offline needs both trusted for this uid and the persistent cache at boot`; `already set up: done true`.
- [ ] Step 2: Run, see failures.
- [ ] Step 3: Build `/mulai`: title `Siapkan HP ini`, progress `1/3`, three inline steps, each with its state (Belum / Selesai) and one action; denied: exact recovery (`Izin notifikasi ditolak. Buka pengaturan situs di browser, izinkan Notifikasi, lalu ketuk Coba lagi.` + `Coba lagi` re-reads permission); unsupported: `Browser ini tidak bisa menerima notifikasi. Buka tautan ini di Chrome atau Safari.` with a copy-link button; iOS install: inline `Tambah ke Layar Utama` steps (Bagikan, Tambah ke Layar Utama, buka dari ikon), and onboarding resumes in the installed app (state is per browser storage, so the standalone app starts at step 1 with channel already saved). Step 3 sets trusted + reloads; after reload the page shows step 3 done. `Lanjut` disabled until `done`, then goes to `lanjut` or `/`. Account menu (Ganti akun, Keluar) available on this screen. Update `run.mjs` and `offline.mjs` contexts with `permissions: ['notifications']` and call `onboard(page)` after every sign-in.
- [ ] Step 4: Unit tests pass; `node tests/e2e/run.mjs` and `node tests/e2e/offline.mjs` pass with emulators running.
- [ ] Step 5: Commit `feat(onboarding): required push and offline setup per account and device`.

### Task 6: Persiapan, trip admins and the Home gate

**Files:**
- Create: `src/lib/prep.ts`, `tests/unit/prep.test.ts`, `src/routes/Persiapan.tsx`, `src/data/prep.ts`
- Modify: `src/App.tsx` (route `persiapan`), `src/routes/TripShell.tsx` (ctx `isManager`), `src/routes/Home.tsx` (gate + Kelola persiapan), `src/routes/Orang.tsx` (role select includes Admin trip for the owner), `src/data/hooks.ts` (`usePayDetail`)

**Interfaces:**
- Consumes: Booking fields and Rules from Task 2.
- Produces:
  - `type Obligation = { bookingId: string; title: string; uid: string; amountMinor: number; currency: string; paid: boolean }`
  - `obligations(bookings: WithId<Booking>[], memberUids: string[]): Obligation[]` (required bookings only; `shares[uid] > 0`; `uid !== payerUid`; uid must be a current member; stable order by booking title then member order)
  - `prepStatus(trip: Trip, bookings: WithId<Booking>[] | undefined, memberUids: string[]): { applies: boolean; loading: boolean; requiredCount: number; paid: number; total: number; complete: boolean }` (`applies = trip.prepRequired === true`; `loading` while bookings undefined; `complete = !applies || (requiredCount >= 1 && paid === total)`)
  - `src/data/prep.ts`: `saveRequiredBooking(tripId, id | null, input, pay: PayDetail | null, actor)` (batch booking + `private/pay`), `setPaid(tripId, bookingId, uid, paid: boolean, actor)` using field paths `paid.<uid>` (set `{at: serverTimestamp(), by}` or `deleteField()`), `setPrepRequired(tripId, on)`.
  - TripCtx gains `isManager: boolean`.
- [ ] Step 1: Failing unit tests: `no required booking: not complete`, `payer in shares owes nothing and is not listed`, `removed member's share is ignored`, `3 of 5 paid gives 3/5`, `all paid completes`, `legacy trip without prepRequired is complete and does not apply`, `bookings still loading: loading true and complete false`, `legacy bookings without shares are ignored`.
- [ ] Step 2: Run, see failures.
- [ ] Step 3: Persiapan screen (`/t/:id/persiapan`):
  - Header progress `3/5 lunas` (`Progress`), checklist grouped by booking as ticket rows: member name, amount, state `Lunas` / `Belum`. Managers get one 44px toggle per row (`Tandai lunas` / `Batalkan lunas`, confirm on undo); members see read-only rows and, at the top, their own obligations with amount, payer name and a `Lihat cara bayar` sheet showing the private pay detail (account copyable with `Salin nomor`).
  - Managers: `+ Booking` opens a sheet with Judul, Jenis (existing types), Yang bayar, Member (multi-select chips), Jumlah per orang + Mata uang (one amount applied to all, editable per person), Nomor rekening + Catatan cara bayar (private), and optional ticket details (kode booking, waktu, Drive link) reused from the old booking form. Editing keeps `paid` entries of members still selected.
  - People block: member list with roles; owner can set `Admin trip` / `Anggota` per member (grant/revoke); invite form reused from Orang (`InviteForm` exported) so inviting works during preparation; account menu stays in the top bar.
  - When `complete`: a primary `Buka Home` button. Legacy trip (`prepRequired` absent) shows managers `Pakai alur persiapan` to opt in.
  - Home index route: when `prepStatus.applies && !complete` render `<Navigate to="persiapan" replace />`; while `loading` render the loading line (never Home). Managers see a compact `Kelola persiapan` row on Home and in the account menu; members see `Persiapan` in the account menu.
- [ ] Step 4: Unit tests pass; Rules tests pass; typecheck; manual run in dev: owner creates a trip → lands on Persiapan.
- [ ] Step 5: Commit `feat(persiapan): required group bookings, payment checklist, trip admins, Home gate`.

### Task 7: Booking tab as a viewer

**Files:**
- Modify: `src/routes/Booking.tsx`

**Interfaces:**
- Consumes: `useBookings`, Booking fields; `.ticket` CSS (Task 1).
- [ ] Step 1: Remove `+ Tambah`, the booking form and every edit/delete control for all roles. Filters `Semua` / `Punyaku` (`Segmented`), list of ticket rows (stub icon by type: plane, bed, ticket; title, route/date line in the booking zone; one action: `Buka tiket` when a safe Drive URL exists, else the whole row opens a read-only detail sheet). Required bookings show the member's own status `Lunas`/`Belum` chip. Keep Drive access help inside the detail sheet only ("Tiket ada di Google Drive. Kalau diminta izin, minta akses ke pengunggah."). Empty state: `Belum ada booking.` with managers getting `Kelola di Persiapan` link.
- [ ] Step 2: typecheck, lint, view at 360/390/430.
- [ ] Step 3: Commit `feat(booking): read-only ticket viewer; management moves to Persiapan`.

### Task 8: Home redesign and compact status

**Files:**
- Create: `src/lib/status.ts`, `tests/unit/status.test.ts`
- Modify: `src/routes/Home.tsx`, `src/data/trips.ts` (`saveStatus`)

**Interfaces:**
- Produces: `checkinChoices(rsvp: Rsvp): Checkin[]` (ikut and tentatif → `['siap','otw','sampai']`; tidak → `[]`); `normalizeStatus(rsvp, checkin): { rsvp; checkin }` (tidak forces null; a checkin not in the choices becomes null); `statusSummary(rsvp, checkin): string` (`Ikut · Siap`, `Nggak ikut`, `Tentatif`); `saveStatus(tripId, uid, rsvp, checkin)` one `updateDoc` with `rsvp, checkin, checkinAt` (serverTimestamp when checkin set, else null).
- [ ] Step 1: Failing tests for the three pure functions.
- [ ] Step 2: Run, see failures.
- [ ] Step 3: Home: hero card with the cover photo (or a deep green panel without photo), trip name (wraps, max 3 lines), `Menuju kumpul` + countdown in one tight line block, meetup row (place, local date/time and zone, `Buka peta` via `mapsHref`); status card: summary + `Ubah status` (aria-label `Ubah status kehadiran`), editor with two `Segmented` groups and one `Simpan`; while saving `Menyimpan…`, on failure inline `role="alert"` error and the editor stays open with the selections; Rombongan row with avatars and counts; compact `Tugas · 3/5` progress row linking to Tugas & Voting; `Voting` row only when an open poll exists. Remove the old packing progress and explanatory paragraphs.
- [ ] Step 4: Unit tests pass; in dev with two browsers (owner, member) a status save shows live in the other's Rombongan.
- [ ] Step 5: Commit `feat(home): destination hero, tight countdown, one-tap status editor`.

### Task 9: Jadwal timeline, Tugas and Voting

**Files:**
- Modify: `src/routes/Jadwal.tsx`, `src/routes/Lists.tsx`, `src/data/hooks.ts` (stop using `usePacking`/`useWishes` in UI; keep the hooks or delete if unused), `src/routes/TripShell.tsx` (menu label `Tugas & voting`)

- [ ] Step 1: Jadwal: day chips (`Rab 9`) as a horizontal scroller with the selected day in lime; one zone line (`Bangkok · GMT+7`); timeline list where each item is one tappable row (time, title, check for done/past) opening the existing detail sheet; no separate `Detail` buttons; no repeated date heading above the list; header button `Voting` (icon vote) linking to `/t/:id/daftar#voting`; primary `+ Kegiatan` in the sticky action bar for editors.
- [ ] Step 2: Lists becomes `Tugas & voting`: remove `Packing` and `Wishes` sections and the insert-winner sheet (`insertWinner` stays in `contrib.ts` unused or removed with its UI; legacy docs untouched). Tugas: progress `Progress` + rows with a 44px checkbox; Voting section `id="voting"` with `+ Voting` for editors.
- [ ] Step 3: lint, typecheck, unit tests, view at 360/390/430.
- [ ] Step 4: Commit `feat(jadwal): timeline rows; keep Tugas and Voting, drop packing and ideas`.

### Task 10: Patungan and the expense sheet

**Files:**
- Create: `src/lib/expenseForm.ts`, `tests/unit/expenseForm.test.ts`
- Modify: `src/routes/Patungan.tsx`, `src/data/contrib.ts` (`createExpense`, `updateExpense` accept private parts), `src/data/hooks.ts` (`useExpensePay`)

**Interfaces:**
- Consumes: `PhotoField`, `useReceipt` (Task 3); `splitEqual`, `validateShares`, `parseAmount`, `formatAmount`, `balances`, `suggestTransfers`, `convertToIdr` (money.ts).
- Produces: `buildExpense(form: ExpenseFormState, tz: string): { ok: true; input: ExpenseInput; account: string | null } | { ok: false; error: string }` where `ExpenseFormState = { title; amount: string; currency; category; date; payerUid; mode: 'equal' | 'custom'; account: string; members: string[]; custom: Record<string, string> }`; equal uses `splitEqual`; custom requires every selected member's amount and `validateShares` total match (error `Pembagian belum pas: kurang Rp…` / `lebih Rp…`); unselected members get no share key. `createExpense(tripId, input, actor, extras: { account: string | null; receipt: PhotoValue | null })` one batch (expense with `hasReceipt`, `receiptVersion`, `hasAccount` + private docs). `updateExpense(..., extras: { account: string | null | 'keep'; receipt: PhotoValue | null | 'keep' })` inside the existing transaction, setting or deleting the private docs.
- [ ] Step 1: Failing tests: `Rata 100.000 over 3 members gives 33.334/33.333/33.333`, `Pembagian must total the amount`, `members not selected owe zero`, `account keeps leading zeros '0081234'`, `amount parsing per currency (IDR no decimals, USD cents)`, `empty Nama pengeluaran rejected`.
- [ ] Step 2: Run, see failures.
- [ ] Step 3: Patungan screen: `.hero` card `Bagianmu` with my share total (IDR via `convertToIdr`, other currencies listed under it when not convertible); settlement rows (`Kamu → Dewi Rp75.000`, expandable row: record payment, and for the receiver the payment detail when the debt comes from expenses they paid with `hasAccount`, account copyable); `Segmented` Pengeluaran / Anggaran; expense rows (receipt icon, title, amount; tap opens detail sheet with payer, shares, `Lihat struk` loading the receipt on demand with pinch/zoom via `<img>` in a scrollable container plus `Perbesar` toggle, and the account only for readers allowed by Rules); single sticky `+ Pengeluaran`. Expense sheet fields exactly in spec order with labels from the spec; Jumlah `inputmode="decimal"`, large; Kategori `<input list>` with existing categories; Tanggal defaults to `todayInTz(now, trip.tz)`; Yang bayar select of current members; Cara bagi `Segmented` Rata / Pembagian with live preview per member; Nomor rekening `inputmode="numeric"` text; Member chips multi-select (all selected by default); Foto struk `PhotoField` with `maxEdge 2000`. Budget section stays behind Anggaran. Existing expenses without the new fields display normally.
- [ ] Step 4: Unit tests pass; Rules tests pass; dev check of an equal and a custom split.
- [ ] Step 5: Commit `feat(patungan): share summary, one expense sheet, receipts and payer account`.

### Task 11: Remaining screens and the visual pass

**Files:**
- Modify: `src/routes/Auth.tsx`, `src/routes/TripList.tsx`, `src/routes/Orang.tsx`, `src/routes/Pengaturan.tsx`, `src/routes/Album.tsx`, `src/routes/Undangan.tsx`, `src/routes/ExtraCountdowns.tsx`, `src/styles/app.css`

- [ ] Step 1: Apply the new components and tokens to every remaining screen; trip list header `Trip kamu`, one primary `Buat trip` (organizers only), `Arsip` row; empty states to one sentence + one action; remove main-surface explanatory paragraphs (move help next to its control).
- [ ] Step 2: Render every route at 360, 390, 430 in the browser pane (seeded emulator, signed in), with a long trip name (`npm run seed -- --long-title`), open each sheet with the keyboard up, check: no horizontal scroll (`document.documentElement.scrollWidth <= innerWidth`), last item reachable above the bottom nav, sticky actions above the safe area, focus ring visible, contrast.
- [ ] Step 3: Fix findings; lint, typecheck, unit, build.
- [ ] Step 4: Commit `feat(ui): redesign remaining screens and fix 360 to 430px findings`.

### Task 12: Seed and browser verification

**Files:**
- Modify: `scripts/seed.mjs`, `tests/e2e/run.mjs`
- Create: `tests/e2e/redesign.mjs`, `tests/e2e/fixtures/receipt.jpg` (a generated test receipt image with text, made by the test itself via canvas is also fine), `docs/screenshots/redesign/*.png`, `package.json` script `test:redesign`

**Interfaces:**
- Seed adds a second trip `demo-lombok` with `prepRequired: true`, Raka owner, Dewi member, one required booking (payer Raka, shares Raka and Dewi, Dewi unpaid) and a private pay detail; `demo-bangkok` stays legacy. A third account `admin@contoh.test` (Sari) joins `demo-lombok` as `member`, for delegation.
- [ ] Step 1: `tests/e2e/redesign.mjs` (organizer, invited member, Sari), each step a PASS/FAIL line like `run.mjs`:
  - onboarding: granted completes; denied (context without permission, `Notification.permission` denied) shows the recovery text and blocks Lanjut; unsupported (init script deleting `window.PushManager`) shows the browser message; already enabled (reload after finishing) skips straight through; account switch on the same context starts onboarding again for the new account and shows no data from the previous one.
  - organizer creates a trip with a cover from a file chooser → lands on Persiapan; direct URL `/t/<id>` stays on Persiapan.
  - invite during preparation: member accepts, sees `Kamu belum lunas` with amount, opens `Lihat cara bayar`.
  - member cannot mark paid (no control; and a direct Firestore update from the page is refused).
  - organizer grants Sari `Admin trip`; Sari marks Dewi paid; the member sees `Lunas` live; Home opens with `Buka Home`; organizer revokes Sari and her controls disappear.
  - Booking tab has no add/edit control for organizer, admin or member.
  - legacy trip `demo-bangkok` opens Home directly.
  - Patungan: an equal split and a custom split; a non-selected member owes zero; receipt upload preview, then the receipt is readable for a participant and refused (Rules) for a non-participant.
  - Home status: member saves `Ikut · OTW`, organizer sees it live in Rombongan.
  - countdown: the trip created in `Asia/Tokyo` with meetup 13:00 stores `target.at` at 04:00Z (read through the emulator REST API).
  - screenshots at 390px of: onboarding, trip list, Home, Jadwal, Booking, Patungan, expense sheet open, Persiapan (manager), Persiapan (member); plus 360 and 430 of Home and Patungan, saved to `docs/screenshots/redesign/`.
- [ ] Step 2: Run `node tests/e2e/redesign.mjs`, fix until all PASS; rerun `node tests/e2e/run.mjs` and `node tests/e2e/offline.mjs`.
- [ ] Step 3: Commit `test(e2e): redesign flows across organizer, admin and member browsers; screenshots`.

### Task 13: Docs, full verification, handoff

**Files:**
- Modify: `README.md`

- [ ] Step 1: README: onboarding, Persiapan and trip admins, photos stored in Firestore (350 KiB, private docs, HEIC fallback note: iPhone Safari converts HEIC to JPEG on upload; other browsers that cannot decode a format show the decode message), Booking viewer, updated seed table and scripts.
- [ ] Step 2: Run lint, typecheck, `npm test`, Rules tests, worker tests, `run.mjs`, `offline.mjs`, `redesign.mjs`, `npm run build`. Record counts.
- [ ] Step 3: Antislop Delivery Gate on the rendered screens with the click-through list; fix any FAIL.
- [ ] Step 4: Commit `docs: redesign, onboarding, Persiapan and photo storage`.
