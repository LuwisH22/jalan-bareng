# Jalan Bareng: private trip planner (design)

Date: 2026-12-08. Status: approved in chat (defaults accepted).

## Intent

A private, invite-only web app for one group of friends. Before the trip the first thing anyone sees is the countdown to the real meetup. During the trip it answers "hari ini ngapain, habis ini apa, ke mana". Shared edits show up live on every phone. Everything runs at Rp0: Firebase Spark, a personal Gmail, Google Apps Script, Google Drive links.

## Goals

- Invite by email, verified account required, forwarded link grants nothing.
- Home: cover photo, trip name, countdown to the owner-chosen target, then today's plan once travelling.
- Itinerary, bookings, checklist, polls/wishlist, expenses with settlement, album/recap.
- Live updates via Firestore `onSnapshot`; push (FCM) and email (MailApp) reminders through a private Apps Script.
- Indonesian UI, mobile-first, installable PWA.

## Non-goals

- Public sign-up flows, social features, paid anything (Cloud Functions, Storage, SMS, custom domain, FX API, image API).
- File uploads: attachments are restricted Google Drive links the user shares themselves.
- Background location, device fingerprinting.

## Anti-goals

- Countdown ticks written to Firestore.
- Privileged credentials (service accounts, OAuth tokens) in the browser or repo.
- A reminder delivered twice in the normal retry/overlap case.
- Assuming a Drive link is public or that app membership grants Drive access.

## Constraints

Spark plan only. Hosting on `<project>.web.app`. MailApp consumer quota: 100 recipients/day. Apps Script consumer quotas (trigger runtime 90 min/day, URL fetch 20k/day). Firestore Spark: 50k reads, 20k writes, 20k deletes per day, 1 GiB stored.

## Approaches considered

1. **Rules-only backend + Apps Script worker (chosen).** All authorization in Firestore Security Rules (invite acceptance as an atomic batch validated with `getAfter`/`existsAfter`). Apps Script uses the owner's OAuth token (IAM, bypasses rules) for reminders, email invites and FCM. Fits Spark exactly.
2. Cloud Functions for invites and reminders: cleaner server logic, but requires Blaze billing. Ruled out by the brief.
3. Client-triggered reminders (each phone schedules its own notifications): no reliable delivery when the app is closed, no email. Ruled out.

## Stack (my calls)

React 18 + TypeScript + Vite, react-router, Firebase modular SDK (auth, firestore, messaging), vite-plugin-pwa in `injectManifest` mode with one custom service worker (precache shell + FCM background messages). Vitest for unit tests, `@firebase/rules-unit-testing` for Rules, Playwright (`playwright-core` driving the installed Edge, no browser download) for two-account live tests. Fonts self-hosted through `@fontsource`. Emulator project id `demo-jalan-bareng` so nothing touches a live project.

## Data model

```
users/{uid}                      self only: displayName, email, notifyChannel(push|email|both|off), trustedHint
users/{uid}/devices/{deviceId}   self only: fcmToken, platform, createdAt, lastSeenAt
trips/{tripId}                   members read; owner/editor update; owner-only fields: ownerUid, archived
  name, destination, tz (IANA), startDate, endDate (YYYY-MM-DD in tz), cover{url,credit,creditUrl},
  target{kind(meetup|departure|arrival_meetup), at(Timestamp), tz, label, place, mapsUrl, version},
  extraCountdowns[{id, kind(flight|ferry|activity), label, at, tz}], fxRates{THB: "445.50"}
trips/{t}/members/{uid}          uid, email, displayName, role(owner|editor|member), rsvp(ikut|tentatif|tidak),
                                 checkin(null|siap|otw|sampai), checkinAt, joinedAt, inviteId
trips/{t}/invites/{inviteId}     emailLower, role, tripName, createdBy, createdAt, expiresAt,
                                 status(pending|accepted|revoked), acceptedBy, emailRequested, emailSentAt
trips/{t}/items/{id}             date, order(float), title, startLocal "HH:mm"|null, endLocal, tz, startAt,
                                 location, mapsUrl, notes, status(wacana|fix|batal), version, updatedBy
trips/{t}/items/{id}/comments/{c}
trips/{t}/activity/{id}          compact history: at, uid, itemId, summary (append-only)
trips/{t}/notices/{id}           meaningful schedule changes for the reminder worker
trips/{t}/wishes/{id}, polls/{id}, polls/{id}/votes/{uid}
trips/{t}/bookings/{id}          type, title, ref, startAt, tz, checkInAt, address, mapsUrl, driveUrl, forUids
trips/{t}/packing/{id}           ownerUid: private to its owner
trips/{t}/tasks/{id}             assigneeUid, dueDate, done, doneBy, doneAt
trips/{t}/budget/{id}            uid|null, category, amountMinor, currency
trips/{t}/expenses/{id}          amountMinor, currency, payerUid, participants[], splitMode, shares{uid:minor}, version
trips/{t}/settlements/{id}       fromUid, toUid, amountMinor, currency, status(dicatat|dikonfirmasi)
trips/{t}/albums/{id}, highlights/{id}
trips/{t}/testSends/{id}         owner picks a test recipient explicitly
dispatch/{deliveryKey}           worker only (clients denied)
```

Membership is the access boundary: every trip subcollection rule checks `exists(members/{request.auth.uid})`. Removing a member doc removes access immediately, including live listeners (they receive permission-denied).

### Invite flow

Owner creates an invite for an email with a role and expiry (default 7 days). Link: `/undangan/{tripId}/{inviteId}`. The invite doc is readable only by a signed-in user whose verified token email equals `emailLower`. Acceptance is one batch: create `members/{uid}` (role copied from invite) + set invite `status=accepted, acceptedBy=uid`. Rules require both halves (`getAfter`), a pending unexpired invite, a verified matching email, and no existing membership. Owner can revoke (status `revoked`). Members can never write their own `role`. An invitee can also see pending invites addressed to them on the trip list (collection-group query on `emailLower`).

## Time model

Instants are Firestore Timestamps; each carries an IANA zone. Local wall times (itinerary) are stored as `date` + `startLocal` + `tz` and also as computed `startAt`. Conversion uses `Intl` (no library). The countdown is computed on device from `Date.now()`, re-evaluated every second while visible and on `visibilitychange`/`pageshow`, clamped at zero. "Today" is the destination's local date, not the device's.

Trip phases: `sebelum` (before target), `kumpul` (target passed, trip not started), `berlangsung` (destination date within start/end: Hari ke-N, today's plan, next activity), `selesai` (after end: recap).

## Money

Integer minor units per currency (IDR 0 decimals, THB/USD/SGD/MYR 2, JPY/KRW 0). Equal split: floor division, remainder distributed one unit at a time to participants sorted by uid. Custom split must sum exactly to the amount (validated before save). Balances are kept per currency; IDR totals use owner-supplied rates (decimal strings, BigInt math, round half up). Settlement suggestion: deterministic greedy matching of largest debtor to largest creditor. Expense edits run in a transaction that checks `version`; a mismatch shows "Pengeluaran ini baru diubah orang lain" with the latest values.

## Realtime

A per-trip subscription store with reference counting: trip, members and items are shared across views; bookings, expenses, polls etc. subscribe only while their view is mounted. Every query is bounded (`limit`) and mirrors the Rules. Snapshot metadata drives the status line: Memuat, Tersimpan offline, Menunggu sinkron (pending writes), Tidak punya akses (permission-denied), Menyambung ulang. Updates are field-level (`updateDoc` with specific fields); multi-doc changes use batches.

## Account, devices, offline

Header shows the signed-in email with Ganti akun / Keluar. Logout or switch: delete this device's FCM token and device doc, sign out, clear Firestore persistence if it was on, then hard-navigate (clears all in-memory UI). Persistent Firestore cache only when the user marks "Perangkat ini milik saya" (stored per uid on this browser); otherwise memory cache. The service worker precaches the app shell only and never caches Firestore or Drive responses.

## Reminders (Apps Script)

Private standalone script under the owner's Google account, linked to the Firebase project's Google Cloud project (no billing needed), time-driven trigger every 10 minutes. Each run takes `LockService` script lock, then:

1. Lists active trips, members, user prefs, device tokens via Firestore REST.
2. Plans deliveries: H-1 (24h before target and before each Fix item), 1 jam sebelum kumpul (main target), schedule-change notices, explicit test sends, requested invite emails.
3. Delivery key = SHA-256 of `trip|subject|subjectVersion|kind|uid|channel|destination`. A reschedule bumps `version`, so old keys are never due again.
4. Claims a key by creating `dispatch/{key}` with `currentDocument.exists=false`; an existing doc means skip (unless `retry` and attempts < 3 and lease expired). Sends, then marks `sent`. Failures mark `retry` with backoff; FCM `UNREGISTERED`/`INVALID_ARGUMENT` deletes the device doc.
5. Checks `MailApp.getRemainingDailyQuota()` before email; out of quota means `deferred`, not failed.

Planning and key logic live in a plain JS file loadable by Vitest, so idempotency is unit-tested.

## UI direction (agent-supplied, user accepted)

Design Read: private trip planner for a small group of friends on phones, travel-journal language, dial ENERGY 2 / RHYTHM 2 / MOTION 1.

- Palette: warm paper background, ink text, one terracotta accent for the single primary action and the live countdown. Status colors only where they carry meaning.
- Type: Fraunces (display: trip name, countdown digits) for a printed-journal voice; Source Sans 3 for UI and body (humanist, reads well in Indonesian, tabular figures).
- Motif: the ticket stub. Dates and time-zone labels render as a stub line (`Sab, 16 Jan 2027 · 07.00 WIB · Asia/Jakarta`), with a perforated rule separating "now" from "later".
- Navigation: bottom bar Home · Jadwal · Booking · Patungan on phones; on desktop a left rail plus a right column for people, tasks and next-up.
- Cover: hotlinked Wikimedia Commons photo with author and license credit, replaceable by the owner.

## Left to the builder

Component structure, exact copy, spacing scale, icon drawing (simple inline SVG drawn for this app, no icon library), fixture content.
