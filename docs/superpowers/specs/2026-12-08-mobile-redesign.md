# Jalan Bareng Mobile Redesign (spec)

The owner's brief, kept verbatim. The mockups it refers to are in `mockups/`:
`redesign-patungan-triplist.webp` (trip list, Patungan, expense sheet) and
`redesign-home-jadwal-booking.webp` (Home, Jadwal, Booking). The mockups are the visual reference; this text is the
source of truth for behavior and copy.

---

Implement this on the existing Jalan Bareng project in Desktop\Travel while the live 10-minute reminder trigger continues to run. Use the attached phone mockups as the design reference and this brief as the source of truth for behavior and copy. Keep the product invite-only, in natural Indonesian, realtime, and on Firebase Spark at Rp0.

Load and use the installed Antislop and Superpowers skills. Use Superpowers to inspect the current code and data model, plan implementation slices, and verify each slice. Use Antislop during the build and again on the rendered phone UI. This brief approves the direction. Make routine reversible decisions and implement the complete scope. If a requested skill is unavailable, identify it in the handoff and continue applying the requirements.

Work on a separate local branch from the current main. Keep the production site, Firebase production data, Apps Script, installed trigger, and ONLY_SEND_TO as they are during this pass. Run development and tests against the emulators. If the existing Apps Script session gives you read access to Executions, note any observed time-driven run with its timestamp and status. Otherwise report scheduler verification as pending and continue the redesign.

## Mobile design

Use the reference's warm cream, deep green, and restrained lime accent. The desktop layout can keep its existing responsive behavior. Design and visually review at 360px, 390px, and 430px wide. Put a destination image and tight countdown on Home, a timeline on Jadwal, ticket-shaped rows on Booking, and the amount and settlement at the top of Patungan.

Make the main action obvious on each screen. Use tappable rows, compact progress, short labels, and bottom sheets for focused edits. Keep touch targets at least 44px, handle the mobile keyboard and safe areas, and support keyboard and screen-reader operation, including dialog focus. Use one short sentence and one action in empty states. Put contextual help, errors, and booking-file instructions where they're needed. Remove duplicated date headings, explanatory paragraphs on the main surface, full emails in global navigation, and repeated "Detail" buttons on already tappable rows. Use the real project names and data, with fixtures confined to the emulator. Keep photos and text legible when trip names wrap.

### 1. Compact trip status

- On Home, a member can choose Ikut / Tentatif / Nggak ikut and check in as Siap / OTW / Udah sampai, then tap one Simpan button.
- After saving, collapse both controls and the button. Show a short summary such as Ikut · Siap with a small accessible Ubah status action. Tapping it opens the editor with the current selections. Show relevant check-in choices for people who are joining and avoid saving contradictory combinations.
- Save together through the existing member model. Give clear feedback for pending or failed writes and keep the editor recoverable. Changes should appear live in Rombongan on another signed-in device.

### 2. Keep Tugas and Voting

- Remove Barang bawaan and personal packing progress from the interface and navigation. Keep shared Tugas and progress.
- Remove the place/activity ideas inbox and idea-to-itinerary entry points. Keep Voting available with the short label Voting. Keep direct creation of itinerary activities in Jadwal. Keep Tugas and Voting easy to reach on a phone. Retain legacy records so this UI change does not delete existing data.

### 3. One expense creation action

On Patungan, use one visible + Pengeluaran action. It opens a mobile bottom sheet or full-height editor if needed for the keyboard. Main Patungan shows the user's share, settlements, and expense rows. Existing budget features may remain behind the Anggaran tab. Keep the expense creation fields in this order:

| Field label | Behavior |
| --- | --- |
| Nama pengeluaran | Free text |
| Jumlah | Numeric amount, designed for quick entry |
| Mata uang | Currency selector; keep the original currency |
| Kategori | Free text; support existing stored categories |
| Tanggal | Editable, default to today in the trip time zone |
| Yang bayar | Select a current trip member |
| Cara bagi | Exactly Rata or Pembagian. Rata previews equal shares. Pembagian allows custom amounts per selected person. |
| Nomor rekening | Optional account number for the selected payer; preserve leading zeros and display it only in the authorized payment detail |
| Member | Multi-select the members included in the split; replace the old Ditanggung oleh label |
| Foto struk | Optional direct gallery upload with preview, replace, and remove |

Reuse existing minor-unit math, currency validation, rounding, and settlement calculations. Verify that custom shares total the transaction amount and that members excluded from the split owe zero. Keep receipt and bank account data out of routine lists and logs. Allow readable receipt zoom. Make a shown bank account number copyable from its payment detail. Keep existing expense history readable.

### 4. Short trip creation form and gallery cover

For an authorized organizer, show these creation fields:

- Nama trip
- Tujuan trip
- Zona trip using a readable IANA time-zone choice
- Hari pertama and Hari terakhir
- Titik kumpul with Nama tempat titik kumpul and Waktu titik kumpul, including the date and time
- Foto trip selected directly from the phone gallery with a preview and an optional remove/replace action

The meetup is the countdown and reminder target before departure. Save its correct instant using the chosen trip time zone and preserve the existing Apps Script reminder fields or compatibility mapping. Generate a Maps search from the place name for Buka peta without asking for a URL; keep existing explicit links working on older trips. Validate the date range and handle legitimate meetups before the first trip day. Carry existing organizer allowlist and verified-email checks through create.

Implement both gallery upload flows at Rp0. Use a mobile file input, decode and re-encode supported images on the client to a supported image type, remove photo metadata, and compress before upload. Use private, separate Firestore documents with compact bounded byte payloads, initially targeting at most about 350 KiB per photo. Verify a typical receipt is still readable. Exempt image payload fields from indexes and fetch image bytes only for their visible cover or requested receipt. Keep image bytes out of trip and expense list listeners. Enforce membership, correct ownership, allowed write role, type, and size in Rules. Keep receipts and account numbers limited to the involved parties and authorized trip managers as needed. Include a clear message when a file cannot be decoded or made small enough. Use a compatible phone gallery flow, with a tested or explicitly documented fallback for unsupported formats. Keep media writes and their references consistent through a retry, remove, or edit. The app must remain on Spark with no billing or public asset upload service.

### 5. Required onboarding immediately after sign-in

Use a focused onboarding screen after the existing email verification step. Users complete the required steps inline, without going to the general settings page:

1. Set Pengingat to Push.
2. Tap Aktifkan di perangkat ini, grant permission, and confirm notification registration for the current signed-in account and device.
3. Enable Simpan data trip di perangkat with one explicit user action using the existing trusted-device/offline flow.

Show progress and a single Lanjut that becomes available after the required steps actually complete. Tie completion to the account and the current browser or installed PWA. Recognize an existing valid setup and recover after a refresh. On iPhone, when installation is required, give inline Tambah ke Layar Utama instructions, then resume onboarding inside the installed app. For denied permissions or unavailable browser capabilities, explain the exact recovery and let the user retry. Keep this strict flow in the UI and avoid declaring success when push registration or offline setup failed. Keep Firestore authorization independent of browser capability and handle account switching and cached private data using the existing safeguards.

### 6. Persiapan before Home for new trips

After trip creation, open Persiapan. Treat this as a dedicated pre-trip workflow for required group bookings. Use the following concrete interpretation: Home opens after an organizer or delegated trip admin has created at least one required booking and every person who owes money for required bookings has been marked paid.

- Implement a trip-scoped admin permission that the organizer can grant and revoke. Reuse the existing role/permission system where possible. Being a verified user, app organizer for some unrelated trip, or ordinary member alone grants zero authority to mark payments or manage bookings in this trip.
- Let organizers invite people and assign booking participants during Persiapan. An invited member can accept while the trip is in preparation and see what they owe or whether their payment was recorded. They can read the payer/payment instructions needed for their own obligations. Expose the ordinary invite and account actions during preparation so the trip never gets stuck behind Home.
- Let authorized managers create and edit shared bookings here. Reuse relevant fields from the current booking model. Include a title, payer, selected trip members, the amount owed per member and currency, and optional existing ticket details. Account for a payer who covers their own share so they do not owe a transfer to themselves.
- Show progress such as 3/5 lunas with a concise checklist. Organizers and authorized admins can mark and correct each paid entry. Members see payment status change in realtime. The progress must come from the actual eligible obligations. Avoid duplicate payments or split records. Booking payments must not also create expense debts by default.
- Gate Home and its direct URL for new trips while required preparation is incomplete. Tie completion to current valid booking data and authorized payment updates, with consistent behavior for refreshes and concurrent edits. Keep legacy trips accessible unless their organizer explicitly sets up this workflow. An existing live trip and its reminder records must still work after the migration.
- Once complete, make Buka Home available. Give managers a compact Kelola persiapan entry point from Home or trip management so they can get back to the management screen.

### 7. Booking tab is a viewer

The sidebar/mobile navigation Booking route shows the booking entries created by the organizer or authorized trip admin. Remove + Tambah and booking creation/edit actions from that page for every role. Admin management is in Persiapan. Members can use the existing Buka tiket or detail action when authorized. Keep current restricted Drive links compatible for ticket documents. Do not confuse receipt and cover uploads with ticket storage.

## Verification and handoff

- Add regression tests where needed. Run lint, typecheck, unit tests, Firestore Rules tests, worker emulator tests, browser tests, offline checks, and production build. Keep the current reminder behavior compatible and do not touch the live scheduler.
- With organizer and invited member browsers, demonstrate invite acceptance during preparation, forbidden payment changes for the ordinary member, live payment updates, Home protection while unpaid and opening when paid, and a read-only Booking tab. Check organizer delegation, legacy trip access, and both ordinary and custom expense splits.
- Verify mobile onboarding with granted, denied, unsupported, and already-enabled states; account switching; no premature access; real gallery selection and receipt preview; unauthorized photo/bank-data reads; and unchanged countdown/reminder timestamps across time zones. Check crowded content, empty states, safe-area spacing and open forms at 360–430px wide.
- Report the branch, concise change list, tests, and any physical-device or live scheduler checks still pending. Provide emulator screenshots of the redesigned phone flows.

## References

- Firestore data types and limits
- Firestore quotas
- Firestore index and usage practices
- Cloud Storage for Firebase billing requirements
