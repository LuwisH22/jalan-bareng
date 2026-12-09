# Jalan Bareng: mobile motion pass (design)

Brief (verbatim, binding): `docs/superpowers/specs/2026-12-09-motion-brief.md`.

## Intent

The phone app should feel alive and honest while it waits, and every tap and save should answer clearly. Today the readiness check shows a bare "Memuat…" on an empty screen and can wait forever with no way out. Motion here serves three jobs only: show that a real wait is happening, show where you moved to, and confirm what a tap or save actually did. Nothing in this pass changes a flow, a rule, a data shape or the palette.

## Goals

1. A small travel loader (plane on a dotted route) for real waits, with a real-state status line, a static fallback that is never blank, and Coba lagi when the readiness check stalls or fails.
2. Short, consistent motion for: onboarding steps, the trip opening, the countdown changing state, tabs and segmented controls, sheets opening and closing, the receipt scan, assigning items, and saves.
3. Layout-matched skeletons where a list or card is fetched, instead of "Memuat…" lines.
4. Save feedback in the button, then a once-only confirmation that tells confirmed, queued offline and failed apart.
5. Small illustrations for empty, error and offline states that draw once and rest.
6. Full respect for reduced motion, and screen-reader states that announce changes, not frames.

## Non-goals

- No Lottie or dotLottie runtime, no third-party animation files, no animation library (owner chose "Drawn in SVG").
- No new screens, flows, routes, data fields or Firestore rules. No Apps Script changes. No deploy.
- No change to the WhatsApp model: sharing stays manual through the share sheet; never claim a message was sent.

## Anti-goals (a failure even if it works)

- Any content, navigation, readiness or save result that waits for an animation to finish.
- A loader that flashes for a check that finishes almost at once.
- Realtime snapshots or countdown ticks replaying entrance effects, moving focus or resetting scroll.
- Two prominent effects at the same moment (e.g. a checkmark in the button and a toast checkmark at once).
- Decoration without a state change behind it (antislop: technique without purpose).
- An illustration that looks foreign to the app: off-palette, heavy, or larger than about 144 CSS px.

## Constraints

- Palette: the existing cream, deep green and lime tokens in `src/styles/app.css`. No new colours outside them (a tint of an existing token is fine).
- Rp0: no new paid service; no new network fetches at startup. All SVG is inline in components (no extra requests, nothing to fail loading).
- Durations, from the brief: control feedback 120–180 ms, transitions 180–260 ms. One-shot illustration draw may run up to about 600 ms because nothing waits for it.
- Properties: animate `transform` and `opacity` (plus SVG `stroke-dashoffset` for draws). Never animate layout properties.
- Copy: Indonesian, no em dash. Status text only from real state.
- Accessibility: `prefers-reduced-motion: reduce` turns movement into a static state or a plain fade of at most the short duration, with the same text. The app already has a global reduced-motion block (`app.css` ~1305); new rules must live with it, not fight it.
- Phones 360–430 px wide; safe areas and the on-screen keyboard (the app already has `--safe-*` and `--kb`).

## Approaches

1. **Inline SVG + CSS keyframes/transitions, a little React for timing (chosen).** Owner picked hand-drawn SVG. No player means no startup cost and no blank frame; reduced motion is just the still drawing.
2. Lottie/dotLottie with the LottieFiles references. Dropped by the owner: files need an account to download, need recolouring, and the player costs about 50 KB plus startup.
3. Motion (motion/react) for exits, shared tab indicators and layout. Dropped: the brief says to avoid libraries where CSS can do it, and every case here (sheet close, tab pill, list fades) can be done in CSS with a measured position or a closing class.

## The design

### Motion tokens (one place)

In `app.css` `:root`: `--dur-fast: 140ms` (press, chips, small state), `--dur: 220ms` (step and content transitions, sheets), `--dur-draw: 520ms` (one-shot SVG draws), `--ease-out: cubic-bezier(0.2, 0, 0, 1)`, `--ease-in: cubic-bezier(0.4, 0, 1, 1)` (exits). Existing 150/200 ms values move to the tokens. No overshoot or bounce: this is a money and logistics app.

### 1. Travel loader and readiness (start here)

- New `TravelLoader` component: an inline SVG about 128 px wide. A dotted route curves across, with a small plane moving along it in a loop (CSS `offset-path` on the plane, or translate keyframes if `offset-path` misbehaves on iOS Safari; builder's call after a test). Deep green route dots, lime trail, plane in deep green on cream. Under it, one status line.
- **Static fallback is the default render**: the plane parked mid-route. The loop is a CSS animation layered on top, so before CSS animates, with reduced motion, or if anything goes wrong, the drawing is already readable. There is no player to start, so no blank frame.
- **Where:** the `Onboarded` splash in `App.tsx` and the checking state of `/mulai`. On `/mulai` the "Siapkan HP ini" title stays. The guard splash on other private routes shows the loader without that title, since the person may be returning to a trip, not setting up.
- **Placement:** a compact group centered horizontally and placed in the upper-middle of the free space (roughly a third of the way down), not vertically centered on a tall screen.
- **No flash:** the loader becomes visible only after the wait has lasted 400 ms. Until then the area stays empty under the title (same layout, so nothing jumps). When readiness resolves, navigation happens at once; there is no minimum display time and no exit animation that delays the step.
- **Status from real state:** "Mengecek akun…" while the profile snapshot is not yet trustworthy (the existing `onboardingChecking` rules); "Mengecek perangkat…" while the device registration read is pending. Exact mapping is in `useOnboarding`; the builder exposes which part is pending.
- **Stall:** if checking is still true after 12 s, the line changes to "Koneksi lambat. Masih mengecek…" and a Coba lagi button appears under it (the check keeps running).
- **Failure:** if the profile or device read errors (permission, unavailable), the loop stops, the static drawing stays, the line shows the existing `explainError` text, and Coba lagi re-runs the check (`ob.refresh()` and a re-subscribe of the profile listener). Today a failed read can leave the screen waiting forever; this pass must surface it.
- Order and gates are unchanged: auth first, then install (phones) → push → offline, each permission step still waits for the user's tap. The loop never decides readiness.
- Accessibility: the group is `role="status"` with `aria-live="polite"`; only the text line is read; the SVG is `aria-hidden`. The loop runs only while mounted (unmounted as soon as readiness resolves).

### 2. Onboarding steps

- When a step completes and the next one shows, the new step enters with a 12–16 px slide from the right plus fade over `--dur`; the finished step is not kept around (no exit animation, so nothing waits).
- A confirmed step shows a checkmark that draws once (`stroke-dashoffset`, `--dur-draw`). "Once" means once per step per device session: remember shown checks in `sessionStorage` so re-renders, snapshots and reloads within the session do not replay it.
- The primary action stays in the lower, thumb-reachable area as today; motion must not move it.

### 3. Home and countdown

- **Trip opens:** the first screenful of cards rises 8 px and fades in, staggered by 40 ms for at most 3 cards, once per trip per mount (keyed by trip id). Realtime updates do not replay it.
- **Countdown state change:** when the countdown gives way to the next state (for example counting down → trip day → trip running → finished, whatever states `Countdown` already has), the old and new labels crossfade over `--dur` (keyed by state, not by tick). Normal ticks change digits only: tabular numerals (already present), no animation per tick.
- **Check-in:** choice buttons get a press response (`scale(0.97)` on `:active`, `--dur-fast`). After Simpan resolves, the summary line updates at once and gets a brief highlight (background tint fading out over about 600 ms); saving uses the button indicator (section 7).

### 4. Tabs and segmented controls (Jadwal, Booking, Patungan, bottom nav)

- `Segmented` gets a sliding pill: one absolutely positioned element whose `transform` and `width` come from the checked option's measured box (ResizeObserver for font and resize changes), transitioning over `--dur-fast`. Works for both full-width and `fit` variants. No pill when nothing is checked.
- The bottom nav (`TripShell` `.bottom-nav`) gets a small active indicator (a short bar or dot) that moves the same way. Route changes from the nav are not otherwise animated (no page slide), to keep navigation instant.
- **Deliberate selection:** when the user changes a segmented choice that swaps a list or panel, the panel fades in over `--dur-fast` and rises 4 px. A data snapshot for the same choice does not replay it (key the effect on the selected value, not on the data).
- Scroll position stays put on selection; focus stays on the control the user pressed.

### 5. Sheets

- Open: keep the existing slide-up, moved to the tokens (`--dur`, `--ease-out`).
- Close: today the native `<dialog>` closes instantly. Add a closing state: on any close request (Tutup, Escape, backdrop, after save), add a `closing` class that slides down and fades over about 180 ms with `--ease-in`, then call `dialog.close()` on `animationend`, with a timer fallback of 260 ms so a missed event never traps the sheet. With reduced motion, close at once. The existing `confirmClose` behaviour is unchanged and happens before the closing animation.
- Focus returns to the opener after close, as today. The keyboard keeps working: Escape closes, Tab stays inside. With the on-screen keyboard open, the sheet stays above it (`--kb`) and inside safe areas; verify with a focused input at 360 px.

### 6. Receipt scanning

- While OCR is running (status 'running' only): a thin lime scan line moves top to bottom over the photo preview in a loop (CSS translate, about 1.6 s per pass), with a soft trailing fade. Under it, "Membaca struk… 42%" using the existing real progress value (already emitted by `runOcr`). The `<progress>` element keeps the value; only the text line is a polite live region and it updates at most every 10 percentage points.
- When OCR finishes, the scan line is removed, and the editable lines appear with a single fade (`--dur`), keyed by the scan run so editing, retakes of member picks or price edits do not replay it. A retake that starts a new scan runs the effect again, which is correct.
- No scan effect on the people, split or review steps, or after the scan ended.
- **Assigning items:** when a person is added to an item, their avatar chip scales in from 0.9 with a fade (`--dur-fast`); when removed, it simply disappears (no exit wait). Each person's share amount briefly tints when its value changes (about 400 ms), digits tabular.

### 7. Saves (booking, expense, check-in, receipt, trip form)

- **During save:** the button keeps its width; a 14 px CSS spinner appears before the label, the label reads "Menyimpan…", the button is disabled. The rest of the screen stays readable and usable where it already is.
- **Confirmed (server acknowledged):** the sheet closes as today, then a toast shows a checkmark that draws once plus the status: "Pengeluaran tersimpan", "Booking tersimpan", "Status tersimpan" (check-in), "Trip tersimpan". Only the toast carries the checkmark, so there is one prominent event.
- **Queued offline:** same flow, but the toast shows a small clock icon (no checkmark) and keeps the existing queued copy from `useQueuedWrite` (both variants, including the non-persistent "Disimpan sementara…" warning). Use the existing `queued.ts` result ('saved' | 'queued'), not a guess.
- **Failed:** the sheet stays open, the button returns to its label, and an error line appears right above the button with the existing `explainError` text plus "Coba lagi" wording where the action can be repeated. No checkmark.
- Bagikan ke WhatsApp stays available on the saved record as today (and stays gated while the write is pending).
- **Copy:** "Nomor rekening disalin" only after the clipboard promise resolves; on failure: "Tidak bisa menyalin. Tekan lama nomornya untuk menyalin." Same pattern for other existing copy actions that already say "disalin". Never say "terkirim" about WhatsApp.
- The exact list of save sites is the builder's to inventory (grep for `Menyimpan…` and `useAction`); every one gets the button spinner, and the four named statuses above get the toast checkmark.

### 8. Skeletons

- Replace "Memuat…" lines with layout-matched skeleton blocks where a list or card is being fetched and its final layout is known: Home trip card, Jadwal list, Booking list, Patungan list and balances, expense detail, Admin aplikasi lists. Leave short inline loads (e.g. "Memuat struk…" next to a field) as text.
- Skeleton blocks use the cream surface with a slightly darker tint, a slow shimmer (about 1.4 s) under normal motion and a static tint under reduced motion.
- No flash: skeletons fade in after a 200 ms CSS `animation-delay`, so fast cached loads show nothing extra. When data arrives, content replaces the skeleton with no entrance effect (stability over flourish).
- Skeleton containers are `aria-busy="true"` on the region; a single visually hidden "Memuat…" text remains for screen readers.

### 9. Empty, error and offline illustrations

- Four small inline SVGs, about 64 px, line style in deep green with a lime accent: ticket (no bookings / no trips), route (empty Jadwal), receipt (no expenses), cloud with a slash (offline or load error).
- On first appearance the strokes draw once (`--dur-draw`); then they rest. Reduced motion: shown drawn.
- Used through the existing `StateBlock` (add an optional `illustration` prop) plus the offline/error states that already exist. Keep one direct action where the state already has one (e.g. Tambah pengeluaran, Coba lagi); do not add new actions.
- Failure wording stays concise and visible: what failed, plus what to do.

### 10. Reduced motion (applies to all of the above)

- Loops (plane, scan line, shimmer, spinner) stop: plane parked, scan line hidden with the "Membaca struk… N%" text still shown, shimmer static, spinner replaced by the "Menyimpan…" label alone.
- Entrances, step transitions, pill slides and sheet close become instant or a plain opacity fade of at most `--dur-fast`.
- Draws show the finished drawing.
- All status text is identical in both modes.

### Assets record

All illustrations are drawn for this project as inline SVG in the components. Record this in `docs/ASSETS.md`: each illustration, its file, "drawn for Jalan Bareng in this repository", and that it is covered by the repository's own terms; no third-party animation files are used. Note that the LottieFiles items in the brief were visual references only.

## Verification (what done looks like)

- Repository checks: eslint, typecheck, unit, Rules (unchanged but rerun), worker, build, and the existing e2e suites (`run.mjs`, `offline.mjs`, `redesign.mjs`, `followup.mjs`) still pass. Existing selectors that depend on text like "Memuat…" are updated, not deleted.
- New e2e script `tests/e2e/motion.mjs` (emulators, phone contexts at 360 and 430, Android and iPhone UAs with the standalone emulation used in `followup.mjs`):
  - quick startup: the loader never becomes visible when readiness resolves under 400 ms;
  - slow startup: delay the emulator responses (Playwright route on the emulator host) so the loader shows with "Mengecek…" text, then the right step appears without waiting for the loop;
  - stall: after 12 s the "Koneksi lambat" line and Coba lagi show; failure: abort the reads, see the error text and Coba lagi, unblock, tap Coba lagi, reach the next step;
  - onboarding order install → push → offline unchanged; each permission step still needs the tap;
  - tabs: switching a segmented control moves the pill and keeps scroll position and focus;
  - sheet: open with keyboard (Enter), type in a field at 360 px with the keyboard area simulated, Escape closes, focus returns to the opener, the sheet is gone after at most 260 ms;
  - receipt: scan line present only while OCR runs, gone on the check step after completion and on later steps;
  - saves: confirmed (toast "Pengeluaran tersimpan" with check), queued (go offline, toast "Tersimpan di HP ini…", no check), failed (force a Rules denial or abort, error line, no check, sheet stays open);
  - copy: "Nomor rekening disalin" only after clipboard success; the failure text when clipboard rejects;
  - reduced motion (`emulateMedia({ reducedMotion: 'reduce' })`): no running CSS animations on the loader, scan line hidden, all statuses identical;
  - realtime: a remote write while a list is open does not replay entrance effects or move focus.
- Evidence: Playwright video (webm) of the onboarding loader (slow start → step) and two interactions (segmented pill + sheet open/close, and a save with checkmark), plus 360/430 screenshots, saved in `docs/screenshots/motion/`.
- Antislop Delivery Gate on the rendered screens at 360 and 430 px.
- Physical-device checks that will remain: real iPhone Home Screen app and Android installed app (frame rate of the loop and scan line, `offset-path` on iOS Safari, keyboard with sheets), VoiceOver/TalkBack announcements, low-end Android performance.

## Builder-check resolutions (binding; they refine the sections above)

1. **Failure is a real state.** Profile `error` or `denied` during onboarding becomes a blocking failed-check state (loader static, `explainError` text, Coba lagi), instead of falling through to the channel step as if the profile were empty. This is a behaviour fix the brief asks for ("Coba lagi if a real readiness request fails"), and it closes another way to show the channel step to someone who already chose. A cached profile ('cache' status with a channel) is not a failure, so an offline phone that is already set up still opens. `useProfile` gets a retry (re-subscribe) for Coba lagi. The device-registration read keeps today's fallback (an error reads as not registered, which leads to the Push step, itself a tap-gated step). Unit tests in `src/onboarding/state.ts` cover the new state.
2. **Onboarding check on phones.** Phones show one step at a time, so the check lives in two places: the step counter ("Langkah selesai N/4") gets a small check that draws once when N increases during this visit (in-memory, not sessionStorage), and the ready screen ("HP ini sudah siap.") gets the larger check that draws once. The install step completes by opening the installed app (a new context), so its count simply shows static there. Desktop keeps its "Selesai" labels, with the counter check as well.
3. **Which splash gets what.** One `Splash` with a `status` prop. Auth loading: "Mengecek akun…". `Onboarded` checking: "Mengecek akun…" then "Mengecek perangkat…" as in section 1. Lazy-route Suspense fallback: the loader with the same 400 ms delay and "Membuka halaman…", with no stall line and no Coba lagi (route chunks are precached; chunk failures keep today's behaviour). Only the onboarding check gets the 12 s stall and Coba lagi.
4. **Queued copy stays as it is today** (section 7 corrected).
5. **Toast API.** `toast(message, { kind?: 'saved' | 'queued' })`; `saved` draws the check, `queued` shows the clock, no kind is a plain toast. The late-rejection toast ("Perubahan tadi gagal terkirim…") stays plain. Save sites keep their current structure: sites that await the write show the failed state inline and keep the sheet open (as today); sites that close first keep doing so and rely on the existing queued and late-rejection paths. No site is restructured.
6. **Which saves get a check toast.** "Pengeluaran tersimpan" (manual and receipt) and "Booking tersimpan". Check-in: no toast; the summary-line highlight is the one event. The trip form and other saves keep whatever they show today.
7. **Reduced motion.** The existing global block (`app.css` ~1305) is a blanket reset (`animation-duration: 0.01ms`, `iteration-count: 1`). That works with the static-by-default drawings (plane parked, draws end finished). Add explicit reduced-motion rules where the end frame of a 0.01 ms run would be wrong (shimmer, scan line hidden, spinner hidden). The block may be edited if needed.
8. **Sheets.** All sheets go through the one shared `src/ui/Sheet.tsx`; the closing animation is added there, and programmatic closes (the `open` prop turning false after a save) go through the same animated path.

## Left to the builder

- The exact SVG drawings within the stated size, palette and style.
- `offset-path` versus translate keyframes for the plane, after testing.
- Which countdown states exist and the crossfade mechanics.
- The inventory of save sites and skeleton sites, within the lists above.
- How the e2e script delays and aborts emulator traffic.

## My calls (owner can override)

- 400 ms before the loader shows; 12 s before "Koneksi lambat" and Coba lagi.
- Guard splash on non-onboarding routes shows the loader without the "Siapkan HP ini" title.
- Toast carries the save checkmark, not the button, so only one prominent event plays.
- No page transitions between bottom-nav routes (navigation stays instant); only the indicator moves.
- Skeletons only where the final layout is known; short inline loads stay as text.
