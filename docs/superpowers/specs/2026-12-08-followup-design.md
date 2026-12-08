# Jalan Bareng follow-up: design

Implements the owner's three requests in `2026-12-08-followup-brief.md` (verbatim). The briefs are the source of
truth for behavior and copy. This document records the owner's answers, the approaches considered, and the calls
made where the briefs are silent. Calls marked **(call)** are the builder's, open to the owner's correction.

## Intent

The redesign is live. The group now wants the app to carry its money talk into the existing WhatsApp group
without anyone retyping numbers, to split restaurant bills item by item from a photo, to make every phone run the
installed app (so push and offline work reliably), and to give the owner app-wide control over trips and who may
create them. Everything stays on Firebase Spark at Rp0, on a local branch, with no deploy and no Apps Script
change in this pass.

## Owner's answers (binding)

1. **Bank and account number stay payer-only.** Only the expense's payer can write the Bank and Nomor rekening
   fields; the existing Rules boundary (pay doc writes need `getAfter(expense).payerUid == me()`) stays. The brief's
   "the expense author can type" is overridden. A non-payer author sees both fields disabled with the existing hint.
2. **The install step applies to phones only.** Android and iPhone must run the installed app. A computer
   (non-mobile user agent, no touch-first) keeps today's three steps in a browser tab.
3. **WhatsApp list rows use `- Name : Rp80.000`** (space, colon, space). No em dash anywhere in generated text.
4. **App admin is app-wide.** The owner's account becomes the first app admin. An app admin can delete any trip,
   and mark each known account **Admin** (may create trips: the existing `organizers/{uid}` entry) or **Member**
   (joins invited trips only). This replaces editing `organizers` in the Firebase console.

## Goals, non-goals, anti-goals

- Goals: the six parts below, each verified on the emulator at phone width, with the tests the briefs name.
- Non-goals: automatic posting to WhatsApp (reported as unresolved: Meta's Groups API needs an Official Business
  Account and API-created groups); cloud OCR; deploying; changing Apps Script or its trigger.
- Anti-goals: an account number inside any summary text; a guest's share landing on a member's balance; a browser
  tab on a phone passing onboarding; an app admin reading other trips' bank numbers or receipts; a scan saved
  without the user confirming it; split shares that do not add up exactly to the total.

## Approaches considered

- **WhatsApp delivery.** (a) Web Share API with the message text, fallbacks Salin pesan and Buka grup. (b) `wa.me`
  links: cannot target a group. (c) A bot session or the Business API: excluded by the brief and by Rp0. Picked (a).
- **OCR.** (a) Tesseract.js in a worker, code and language data lazy-loaded from our own Hosting. (b) The same,
  with language data from a public CDN: a third-party fetch the brief's privacy line argues against. (c) A cloud
  OCR API: forbidden. Picked (a) **(call)**.
- **Guest shares.** (a) Guests in a separate `guests` map on the expense; settlement credits the payer only for
  member shares. (b) Guests as keys in `shares`: settlement would list them as debtors among members and the
  Rules' participant checks would treat them as accounts. Picked (a) **(call)**.
- **Trip deletion without Cloud Functions.** (a) Client-side recursive delete in batches by the app admin or the
  trip owner. (b) A Cloud Function: not on Spark. Picked (a).

## Parts

### A. Jadwal status selector

Wacana / Fix / Batal becomes content-width under the Status label: a modifier on the existing `Segmented`
(`.seg-fit`), snug selected pill, compact horizontal padding, 44px min height, same radiogroup semantics. The
existing hint "Wacana masih ide. Perubahan jam pada kegiatan Fix dikabarkan ke rombongan." stays, shortened only if
it wraps past two lines at 360px **(call)**. Status values and reminder rules are unchanged.

### B. Install-first onboarding (phones)

- New pure function in `src/onboarding/state.ts` (or a sibling `install.ts`): `installState({ isPhone, standalone,
  platform: 'ios' | 'android' | 'other', canPrompt })`. Onboarding order on phones: Pasang → Push → Notifikasi →
  Simpan data. One step shown at a time **(per brief)**; computers keep today's list.
- `standalone` = `matchMedia('(display-mode: standalone)')` or `navigator.standalone === true`; re-evaluated on load,
  `visibilitychange`, and the media query's change event. `appinstalled` alone never completes the step.
- The step is not stored as done: it is recomputed every launch, so a browser tab stays on the guide even when the
  installed app already finished onboarding. The existing per-uid, per-device push and trust checks stay.
- Android: capture `beforeinstallprompt`; show "Pasang" calling `prompt()`; otherwise menu instructions
  (⋮ → Tambahkan ke layar utama / Instal aplikasi). After install, tell the user to open Jalan Bareng from its icon.
- iPhone: Safari → Bagikan → Tambah ke Layar Utama, then open from the Home Screen icon. If iPhone is in a
  non-Safari browser, say to open the link in Safari.
- Invite destination: `lanjut` is kept in the URL; the manifest `start_url` cannot carry it, so after sign-in in the
  installed app, pending invites appear on the trip list as today **(call)**. The installed iOS app has its own
  session: it shows the normal sign-in, then continues onboarding.
- Denied permission and unsupported contexts keep their inline recovery text.

### C. WhatsApp group link and formatted messages

- `trip.whatsappUrl?: string`. Accepted pattern: `^https://chat\.whatsapp\.com/[A-Za-z0-9]{10,40}$` after trimming
  and stripping a trailing query **(call)**. Rules: managers (owner/admin) may set or clear it; members may not;
  value must be a string matching the pattern or absent. Field on the trip form (new trips, optional) and in a
  compact Persiapan manager card. Never blocks preparation.
- Members see a compact "Buka grup" (opens the link) on Persiapan and on Home near Rombongan **(call)**.
- Pure templates in `src/lib/waMessage.ts`:
  - `sanitize(s)`: drop `* _ ~ \``, collapse whitespace and line breaks to one space, trim.
  - `bookingUpdate(trip, bookings, nameOf)`: header `🧳 *TRIP NAME · UPDATE BOOKING*`, destination and dates,
    meetup, then per booking: `*Title*`, who paid, rows `- Name : Rp1.250.000` from saved obligations (payer's own
    share excluded as in Persiapan), currency formatting from the existing money helpers.
  - `expenseSummary(trip, expense, nameOf, transfer?)`: header `💸 *TRIP NAME · PENGELUARAN BARU*`, `*Title* · 9 Des`,
    `Total Rp240.000 · Dibayar oleh Dewi`, blank line, `*Pembagian*`, one row per member share and per guest share,
    exact saved minor units; optional `Transfer ke Dewi · BCA` line when the viewer may read the pay detail and a
    bank is saved. Never contains an account number, email, Drive URL, receipt or invite token.
  - Receipt recap variant (part F) adds each person's items under their row.
- `shareText(text)`: `navigator.share({ text })`; on missing API or `AbortError` show the sheet's fallbacks
  "Salin pesan" and "Buka grup" (if the trip has a link). States are honest: "Dibagikan" only after `share()`
  resolves; copy shows "Tersalin".
- Entry points: after saving a booking in Persiapan ("Bagikan update trip"), after saving an expense, and in
  ExpenseDetail ("Bagikan ke WhatsApp").

### D. Bank field and account-number message

- Pay doc becomes `{ account: string, bank?: string }` (bank ≤ 40 chars, account ≤ 64; Rules `hasOnly` updated).
  Payer-only write stays. Existing docs without `bank` stay readable.
- ExpenseSheet: "Bank" text field next to Nomor rekening, same enable rule (payer only), stored trimmed.
- Detail sheet, when the viewer may read the pay detail and both fields are saved: "Bagikan ringkasan" (part C
  text plus transfer line), "Bagikan nomor rekening" (`navigator.share({ text: account })`, payload is exactly the
  saved digits string), "Salin nomor rekening" (clipboard, same exact string). Two separate actions, never joined.
  Shown only from the saved pay doc of this expense, never from form state.

### E. App admin, roles and trip deletion

- `admins/{uid}` collection, bootstrapped by the owner (console, or a one-line script with the owner's uid at deploy
  time); emulator seed makes Raka an app admin. `isAppAdmin()` in Rules.
- People directory: on sign-in each account writes `users/{uid}.displayName` and `emailLower` to its own doc (merge).
  App admins may read (get and list) top-level `users` docs, not `devices`.
- New screen "Admin aplikasi" (account menu, app admins only): list of known accounts with name, email and an
  Admin / Member choice. Admin = `organizers/{uid}` exists. Rules: app admins may create/delete `organizers` docs.
  An app admin cannot remove their own app-admin status from the app.
- Trip deletion: "Hapus trip" for the app admin (from Admin aplikasi and Atur trip) and for the trip owner (Atur
  trip) **(call)**, typed confirmation of the trip name. Client-side recursive delete in batches of ≤ 400: members,
  items, polls, tasks, bookings (+ `private/pay`), expenses (+ `private/pay`, `private/receipt`, `private/items`),
  invites, media, countdowns and any other trip subcollection, then the trip doc. Rules: app admin gets list/read on
  trip subcollections needed to enumerate ids and delete on everything; private docs are deleted by known id
  without read access (no new read path to bank numbers or receipts). Legacy packing/wishes subcollections are
  included so nothing is orphaned.
- The Apps Script worker only reads trips of `OWNER_UIDS`; a deleted trip simply disappears from its reads.

### F. Receipt scanning and item-by-item split

- "+ Pengeluaran" opens a small sheet with exactly "Isi manual" (existing ExpenseSheet) and "Foto struk".
- Flow (one primary action per step), new route-less sheet flow `ReceiptFlow`:
  1. **Foto struk**: file input with `capture` hint plus gallery; preview with Ulangi, Putar 90°, Potong (simple
     drag crop box) **(call)**. "Pakai foto ini" starts OCR in a worker on a readable copy (long edge ~2000px,
     grayscale, contrast stretch) before the existing compression is applied for storage.
  2. **Pilih member**: member chips plus "+ Tambah tamu" (name field). Guest id `g_<random>` stable within the
     draft. Duplicate names get a visible suffix "(tamu)" / "(2)". Payer select: trip members only.
  3. **Cek hasil scan**: shown only after member selection; parsed draft lines (name, qty if reliable, line
     amount), detected discount, tax, service, printed total, currency; uncertain fields flagged; add/remove line;
     retake keeps the participant list and edited lines; OCR failure offers manual line entry.
  4. **Bagi menu**: chips of members and guests across the top; select a person, tap items; multi-person items split
     equally; multi-unit items assign a count per person (never over the line qty); running totals; unassigned
     items highlighted; "Bagi rata semua" toggle for a whole-receipt equal split. Save disabled while items are
     unassigned or the confirmed lines plus adjustments differ from the confirmed total.
  5. **Review**: payer, currency, total, each person's items and share (guests included), optional Bank and
     Nomor rekening (payer-only rule from D). "Simpan" saves; then "Bagikan ke WhatsApp" (recap) and the D actions.
- Math, pure in `src/lib/receiptSplit.ts`: everything in integer minor units. Item-level shares per person; tax,
  service and discount applied proportionally to each person's item subtotal unless marked included-in-price or tied
  to one item; deterministic largest-remainder rounding with a fixed tie-break (participant order) so the sum equals
  the confirmed total exactly. Reuses `splitEqual` / `validateShares` where they fit.
- Data: expense doc gets `splitMode: 'items'`, member `shares` (uids only) and `guests: { [gid]: { name, share } }`;
  `amountMinor` = full total. Settlement (`src/lib/money.ts`) credits the payer with `amountMinor − Σ guest shares`
  so members never carry guest amounts; older expenses (no `guests`) behave as today. Item lines live in
  `expenses/{id}/private/items` (`{ lines: [...], adjustments: [...], assignments: {...} }`, size-capped), same read
  and write rules as `private/receipt`. The receipt photo reuses `private/receipt`.
- Rules: `guests` must be a map with ≤ 20 entries, each `{ name: string ≤ 40, share: int ≥ 0 }`; guest ids never
  become participants; `private/items` added to the allowed private doc ids with a size cap.
- OCR assets: `tesseract.js` dynamic import; worker, core wasm and `ind`, `eng`, `tha` traineddata (fast variants)
  served from `/ocr/` on our Hosting, excluded from the service worker precache, cached at runtime after first use.
  Thai is loaded when the expense currency is THB or the user turns on "Struk Thailand" **(call)**.
- Parser, pure in `src/lib/receiptParse.ts`: line regexes for Indonesian (`Rp`, `.` thousands, `,` decimals) and
  Thai (`฿`/`THB`, `,` thousands, `.` decimals) formats, quantity patterns (`2 x`, `x2`, `2 @`), keywords for
  subtotal, diskon/discount/ส่วนลด, pajak/PB1/tax/VAT/ภาษี, service/servis/ค่าบริการ, total/jumlah/รวม. Unit-tested
  with text fixtures; the OCR engine itself is not unit-tested.

## Verification

- Existing: lint, typecheck, unit, Rules, worker, `run.mjs`, `offline.mjs`, `redesign.mjs`, build.
- New unit: install gate matrix; group-link validation; both templates (custom shares, rounding, guest rows, no
  account number, sanitizing); account-number payload exactness with leading zeros; receipt parser fixtures (edited
  result, IDR and THB formats, tax plus discount, mismatch); split math (shared dish, unit counts, proportional
  adjustments, exact sum, unassigned blocks save).
- New Rules: group link manager-only and pattern; bank field payer-only and caps; guests map shape; `private/items`
  access; app admin organizers and users read; trip deletion paths; private docs never readable by app admin.
- New e2e (`followup.mjs`, phone viewport): status selector at 360; onboarding in a tab (stays on Pasang), installed
  launch (standalone emulated), reload, already-enabled device, denied permission; WhatsApp preview and two separate
  share payloads (stubbed `navigator.share` records calls); a member without pay access sees no account actions;
  receipt flow with a fixture image and an OCR-failure path; guest does not become a member; app admin sets a role
  and deletes a trip.
- Screenshots in `docs/screenshots/followup/`.
- Pending real-phone checks for the handoff: Android install prompt, iOS Home Screen launch and separate session,
  WhatsApp share sheet and second bubble long-press copy, camera capture and OCR speed on a mid-range phone.

## Left to the builder

Exact copy beyond what the briefs and this doc fix (natural Indonesian, short, no em dash); component layout within
the redesign tokens; batch ordering inside trip deletion; parser heuristics beyond the listed fixtures.
