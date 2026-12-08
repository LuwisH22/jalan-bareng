# Jalan Bareng Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Invite-only Indonesian trip planner PWA with live countdown, itinerary, bookings, lists, expenses and Apps Script reminders, all on Firebase Spark.

**Architecture:** React SPA talks directly to Firestore; Security Rules are the whole authorization layer (invite acceptance is an atomic batch checked with `getAfter`). A private Apps Script worker with the owner's OAuth token does scheduled push/email. Pure logic (time, money, reminder planning) lives in dependency-free modules with unit tests.

**Tech Stack:** React 18, TypeScript, Vite, react-router 6, Firebase JS SDK 11 (modular), vite-plugin-pwa (injectManifest), Vitest, @firebase/rules-unit-testing, playwright-core (Edge channel), firebase-tools (devDependency), @fontsource Fraunces + Source Sans 3.

**Spec:** `docs/superpowers/specs/2026-12-08-travel-app-design.md`

## Global Constraints

- Spark only: no Cloud Functions, no Cloud Storage for Firebase, no SMS, no paid APIs, no custom domain.
- Emulator project id `demo-jalan-bareng`; `VITE_USE_EMULATORS=true` is the default in `.env.example`.
- No privileged credential in `src/`, `public/` or the repo. Firebase web config only.
- UI copy in natural Indonesian; no em dash in any UI text (antislop R-02).
- Money in integer minor units; never floats for amounts.
- Countdown never written to Firestore.
- Every list query has a `limit` and mirrors the Rules.
- Touch targets ≥ 44px, visible focus, `prefers-reduced-motion` respected, safe-area insets.

## Review Focus

1. Device timezone differs from destination (laptop in Europe/Tokyo): "Hari ini" and "next activity" follow the trip tz. Test in Task 2 (`todayInTz` with device-independent `now`).
2. Invite email casing (`Teman@Gmail.com` vs `teman@gmail.com`) must still match. Test in Task 4 (rules) and Task 6 (`normalizeEmail`).
3. A member removed while listening gets permission-denied: UI shows "Kamu sudah tidak punya akses ke trip ini" and stops listening, never a blank screen. Test in Task 9 e2e.
4. Long trip titles and long place names wrap without horizontal overflow at 360px. Checked in Task 17 visual pass with a 60-char fixture title.
5. Expense in a currency with no rate: IDR total says "Kurs THB belum diisi", never NaN or 0. Test in Task 3 (`convertToIdr` returns `null`).

---

## File Structure

```
firebase.json, .firebaserc, firestore.rules, firestore.indexes.json, .env.example
src/firebase/app.ts        app/auth/db init, emulator wiring, trusted cache selection
src/firebase/session.ts    signOutClean(), switchAccount()
src/lib/time.ts            zone math, formatting, phases, countdown parts
src/lib/money.ts           currencies, splits, balances, settlement, FX
src/lib/order.ts           fractional ordering
src/lib/links.ts           Maps and Drive URL helpers
src/data/types.ts          Firestore document types
src/data/store.ts          ref-counted snapshot store + status metadata
src/data/hooks.ts          useDoc/useQuery wrappers, trip-scoped hooks
src/data/*.ts              mutations per domain (trips, invites, items, bookings, lists, polls, money, album, devices)
src/push/push.ts           support detection, enable/disable, iOS hints
src/sw.ts                  precache shell + FCM background handler
src/ui/*                   shared components (Shell, NavBar, Countdown, Stub, StatusLine, Sheet, Field, Icon)
src/routes/*               screens
src/styles/*.css           tokens + components
tests/unit, tests/rules, tests/e2e
apps-script/               appsscript.json, Core.js, Main.js, FirestoreRest.js, Send.js, .clasp.json.example
README.md
```

---

### Task 1: Scaffold and tooling

**Files:** Create package.json, tsconfig.json, vite.config.ts, eslint.config.js, index.html, firebase.json, .firebaserc, .env.example, .gitignore, src/main.tsx, src/App.tsx.

- [ ] Step 1: `npm create vite` equivalent by hand (React + TS), add deps listed in Tech Stack.
- [ ] Step 2: Scripts: `dev`, `build` (`tsc -b && vite build`), `lint`, `typecheck`, `test` (vitest unit), `test:rules` (`firebase emulators:exec --only firestore "vitest run tests/rules"`), `test:e2e`, `emulators` (auth, firestore, ui).
- [ ] Step 3: Verify `npm run lint && npm run typecheck && npm run build` succeed. Commit.

### Task 2: Time module

**Files:** `src/lib/time.ts`, `tests/unit/time.test.ts`

**Produces:**
- `zonedToInstant(date: string, time: string, tz: string): Date`
- `zonedParts(at: Date, tz: string): {date: string; time: string; weekday: number}`
- `todayInTz(now: Date, tz: string): string` (YYYY-MM-DD)
- `tzShortLabel(tz: string, at: Date): string` (WIB for Asia/Jakarta, else `GMT+7` style from Intl, "Asia/Bangkok" shown alongside)
- `formatStub(at: Date, tz: string): string` e.g. `Sab, 16 Jan 2027 · 07.00 WIB`
- `countdownParts(targetMs: number, nowMs: number): {days; hours; minutes; seconds; done: boolean}` clamped at 0
- `tripPhase(trip: {targetAt: Date; startDate: string; endDate: string; tz: string}, now: Date): 'sebelum'|'kumpul'|'berlangsung'|'selesai'`
- `dayIndex(startDate: string, date: string): number` (1-based, Hari ke-N)

- [ ] Tests: `zonedToInstant('2027-01-16','07:00','Asia/Jakarta').toISOString() === '2027-01-16T00:00:00.000Z'`; Bangkok `'2027-01-18','00:30'` → `'2027-01-17T17:30:00.000Z'`; `todayInTz(new Date('2027-01-17T17:30:00Z'),'Asia/Bangkok') === '2027-01-18'` (date boundary vs UTC); `todayInTz(new Date('2027-01-18T00:30:00+09:00'),'Asia/Bangkok') === '2027-01-17'` (device in Tokyo); countdown clamp at 0 with `done:true`; phases at each boundary; DST zone sanity: `Europe/Amsterdam` 2027-03-28 03:30 resolves.
- [ ] Run fail, implement with `Intl.DateTimeFormat` offset iteration (two passes), run pass, commit.

### Task 3: Money module

**Files:** `src/lib/money.ts`, `tests/unit/money.test.ts`

**Produces:**
- `CURRENCIES: Record<string,{exp:number; label:string}>` (IDR 0, THB 2, SGD 2, MYR 2, USD 2, JPY 0, KRW 0, EUR 2)
- `parseAmount(input: string, currency): number|null` (accepts `1.250.000`, `1250000`, `45,50`)
- `formatAmount(minor: number, currency): string` (id-ID locale)
- `splitEqual(amount: number, uids: string[]): Record<string,number>` remainder to sorted uids first
- `validateShares(amount, shares): {ok: boolean; diff: number}`
- `balances(expenses, settlements): Record<currency, Record<uid, number>>` (positive = should receive)
- `suggestTransfers(balance: Record<uid,number>): {from; to; amount}[]` deterministic
- `convertToIdr(minor: number, currency, rates: Record<string,string>): number|null`

- [ ] Tests: `splitEqual(10000,['c','a','b'])` → `{a:3334,b:3333,c:3333}`; uneven custom split 100.000 = 50.000/30.000/20.000 valid, 99.999 invalid with diff -1; excluded person (participants a,b only, payer c) → c +X, a/b −X/2; THB 450,00 at rate `"445.50"` → 200475 IDR; missing rate → null; settlement after recording transfer zeroes balance; suggestions sum equals debts.
- [ ] Implement with BigInt for FX, commit.

### Task 4: Security Rules and indexes

**Files:** `firestore.rules`, `firestore.indexes.json`, `tests/rules/rules.test.ts`

Helper functions in rules: `signedIn()`, `verifiedEmail()` (lowercased token email when `email_verified`), `member(t)`, `role(t)`, `isOwner(t)`, `canEdit(t)` (owner|editor), `onlyChanged(keys)`.

- [ ] Tests (each one assertSucceeds/assertFails against emulator):
  - outsider cannot get trip, list items, write item, read members
  - owner creates trip + own owner member in one batch; cannot create a member doc for someone else
  - invitee with verified matching email (different case in token) can read invite and accept via batch; role equals invite role
  - forwarded link: other verified user cannot read invite nor accept
  - unverified matching email cannot accept; expired or revoked invite cannot be accepted
  - member cannot update own `role`; member can update own `rsvp`/`checkin`
  - member cannot edit items; editor can
  - owner removes member → that user can no longer read trip/items
  - packing doc readable only by `ownerUid`; `users/{uid}` and devices self-only
  - `dispatch/*` denied to all clients
- [ ] Indexes: collection-group field overrides for `members.uid` and `invites.emailLower`; composite `activity(itemId asc, at desc)`; `items(date asc, order asc)`.
- [ ] `npm run test:rules` passes, commit.

### Task 5: Firebase init, auth, session

**Files:** `src/firebase/app.ts`, `src/firebase/session.ts`, `src/routes/auth/{Masuk,Daftar,Verifikasi,LupaSandi}.tsx`, `src/ui/AccountBar.tsx`

**Produces:** `auth`, `getDb(): Firestore`, `useAuthUser(): {user, loading}`, `signOutClean(): Promise<void>`, `switchAccount(): Promise<void>`, `isTrustedDevice(uid): boolean`, `setTrustedDevice(uid, on)`.

- [ ] Persistent cache only when `localStorage['jb.trustedUid'] === localStorage['jb.lastUid']`; else memory cache. If signed-in uid differs from trusted uid → clear persistence and reload.
- [ ] `signOutClean`: remove device token (Task 14 hook, no-op until then), `signOut`, `terminate` + `clearIndexedDbPersistence` when persistent, `location.replace('/masuk')`.
- [ ] Unverified users land on Verifikasi (resend, "Sudah verifikasi" reloads token).
- [ ] Commit.

### Task 6: Trips and invites

**Files:** `src/data/trips.ts`, `src/data/invites.ts`, `src/routes/TripList.tsx`, `src/routes/TripNew.tsx`, `src/routes/Undangan.tsx`, `src/routes/Orang.tsx`

**Produces:** `createTrip(input): Promise<string>`, `listMyTrips` via collectionGroup `members where uid==me limit 50`, `myPendingInvites` via collectionGroup `invites where emailLower==me and status=='pending' limit 20`, `createInvite(tripId, email, role, days=7)`, `revokeInvite`, `acceptInvite(tripId, inviteId)`, `setRole`, `removeMember`, `archiveTrip`, `normalizeEmail`.

- [ ] Unit test `normalizeEmail(' Teman@Gmail.COM ') === 'teman@gmail.com'`.
- [ ] Invite link copy button (`navigator.clipboard`), "Kirim lewat email" sets `emailRequested:true` (sent by Apps Script; shown only as queued).
- [ ] Undangan screen states: belum masuk, email beda ("Undangan ini untuk akun lain"), kedaluwarsa, dibatalkan, sudah anggota, siap terima.
- [ ] Commit.

### Task 7: Snapshot store and Home

**Files:** `src/data/store.ts`, `src/data/hooks.ts`, `src/ui/{Countdown,Stub,StatusLine}.tsx`, `src/routes/Home.tsx`, `src/routes/TripShell.tsx`

**Produces:** `useSnap<T>(key: string, factory: () => Query|DocumentReference)` returning `{data, status: 'loading'|'live'|'cache'|'pending'|'denied'|'error'}`; ref-counted by key; `useTrip(tripId)`, `useMembers(tripId)`, `useItems(tripId)`.

- [ ] Countdown re-renders each second via `requestAnimationFrame`-free `setInterval(1000)` aligned to the second, recalculates on `visibilitychange`/`pageshow`; digits `font-variant-numeric: tabular-nums`.
- [ ] Home per phase: sebelum (countdown + stub + Buka titik kumpul), kumpul, berlangsung (Hari ke-N, today's items, next item), selesai (recap link). Extra countdowns listed small.
- [ ] RSVP and check-in controls for self; member list with states.
- [ ] Owner edits target (kind, date, time, tz, place, mapsUrl); bumps `target.version`.
- [ ] Commit.

### Task 8: Itinerary

**Files:** `src/lib/order.ts`, `src/data/items.ts`, `src/routes/Jadwal.tsx`, `src/ui/ItemSheet.tsx`, `tests/unit/order.test.ts`

**Produces:** `orderBetween(a: number|null, b: number|null): number`; `saveItem`, `moveItem(itemId, date, order)`, `setStatus`, `addComment`; each edit batches an `activity` entry, and time/date/status changes on Fix items also write a `notices` doc and bump `version`.

- [ ] Test `orderBetween(null,null)===1000`, `orderBetween(1000,2000)===1500`, `orderBetween(null,1000)===0`... (half of b when a null → `b-1000`).
- [ ] Day tabs from startDate..endDate in trip tz; reorder via up/down buttons (keyboard-friendly), move-to-day select.
- [ ] Commit.

### Task 9: Two-account live e2e (slice 1 acceptance)

**Files:** `tests/e2e/live.spec.ts`, `tests/e2e/helpers.ts`, `playwright.config.ts`

- [ ] Helpers: create user + verify via Auth emulator REST (`/emulator/v1/projects/demo-jalan-bareng/oobCodes`).
- [ ] Scenarios: owner invites B → B accepts → owner changes meetup time → B sees new stub without reload; B and owner add items concurrently → both see both; outsider C opens invite link → "Undangan ini untuk akun lain"; owner removes B → B sees no-access message; same browser: owner signs out, B signs in → no owner data visible.
- [ ] Commit.

### Task 10: Bookings

**Files:** `src/data/bookings.ts`, `src/routes/Booking.tsx`, `src/lib/links.ts`, `tests/unit/links.test.ts`

- [ ] `isDriveUrl(url)`, `mapsSearchUrl(query)`; Drive links show "Akses Drive mengikuti pengaturan berbagi di Drive" and offline how-to.
- [ ] Members add/edit own bookings (`forUids` includes self); editors all. Commit.

### Task 11: Lists and polls

**Files:** `src/data/lists.ts`, `src/data/polls.ts`, `src/routes/Daftar.tsx`

- [ ] Packing (private, `ownerUid==me` query), tasks with assignee/due/done and group progress, wishlist, polls with one vote doc per uid, tally, owner/editor "Masukkan ke jadwal" batch (create item + close poll). Commit.

### Task 12: Patungan

**Files:** `src/data/money.ts`, `src/routes/Patungan.tsx`, `src/ui/ExpenseSheet.tsx`

- [ ] Expense form: amount parse, currency, payer, participants, equal/custom with live diff; edits in `runTransaction` with `version` check and conflict message.
- [ ] Balances per currency, optional IDR view with rates set by owner/editor, "Siapa transfer ke siapa", record settlement (from or to), receiver confirms. Budget per person/category. Commit.

### Task 13: Album and recap

**Files:** `src/data/album.ts`, `src/routes/Album.tsx`, `src/routes/Recap.tsx`. Album links per day, highlights per member, recap for archived/selesai trips (days, highlights, totals). Commit.

### Task 14: Notifications in the app

**Files:** `src/push/push.ts`, `src/sw.ts`, `src/data/devices.ts`, `src/routes/Pengaturan.tsx`

- [ ] `pushSupport(): 'ok'|'ios-needs-install'|'unsupported'|'not-configured'`; enable only from a click; token saved at `users/{uid}/devices/{deviceId}`; disable deletes token + doc; `signOutClean` calls disable.
- [ ] Channel choice Push/Email/Keduanya/Nonaktif on `users/{uid}`; owner test send picks a member explicitly → `testSends`.
- [ ] Commit.

### Task 15: Apps Script worker

**Files:** `apps-script/*`, `tests/unit/appsscript-core.test.ts`

**Produces (Core.js globals):** `planDeliveries(snapshot, nowMs): Delivery[]`, `deliveryKey(parts): string` (hex SHA-256 via injected hasher), `shouldAttempt(existingDispatch, nowMs): boolean`.

- [ ] Tests (load Core.js in `vm`): H-1 planned once inside the window; rescheduled event (version 2) yields a new key and the v1 key is no longer planned; a `sent` dispatch is never re-attempted; `retry` with attempts 3 is dropped; lease not expired → skip (overlapping run); member removed → no delivery; channel `off` → none; `both` → two keys.
- [ ] Main.js: lock, read via REST, claim with `currentDocument.exists=false`, send (FCM v1 / MailApp with quota check), mark result; `installTrigger()`, `sendTestNow()`. Commit.

### Task 16: Offline, PWA, status

- [ ] Manifest with a placeholder text icon ("JB" set in Fraunces, flagged as replaceable in README): `public/icon.svg` plus 192/512 PNGs rendered once by `scripts/render-icons.mjs` through playwright-core. Trusted-device toggle in Pengaturan; StatusLine wording; SW precaches shell only (`navigateFallback` index.html, denylist `/__/`). Commit.

### Task 17: Visual pass, gate, README

- [ ] Review Home, Jadwal, Booking, Patungan, Pengaturan at 375×812 and 1440×900, long title fixture, imminent meetup (< 1 hour), offline, permission prompts; contrast checks; antislop Delivery Gate report.
- [ ] README: what I set up vs what needs your accounts; Spark, Auth, Rules/indexes deploy, Hosting, PWA, Apps Script (link GCP project, scopes, trigger), FCM VAPID, Drive sharing, quotas (MailApp 100 recipients/day etc.).
- [ ] Final: lint, typecheck, unit, rules, e2e, build. Commit.
