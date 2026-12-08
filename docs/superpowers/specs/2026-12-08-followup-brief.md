# Jalan Bareng follow-up (owner's briefs, verbatim)

Three requests from the owner, kept as given. The design that implements them, with the owner's answers to the
open questions, is `2026-12-08-followup-design.md`.

---

## Brief 1: Jalan Bareng Follow-up

The mobile redesign is already complete. Start from the current implementation and make only the four changes below. Load and apply Antislop for the mobile interface and Superpowers for planning, implementation and verification. Reuse the existing UI components, Firebase Spark backend, permissions, and realtime listeners. Keep the rollout and live Apps Script trigger separate from this local change. Keep the solution at Rp0.

### 1. Fit the activity status control to its three options

On the Jadwal activity form, the beige control for Wacana / Fix / Batal stretches nearly the full screen while the three labels sit at the left. Make the segmented group content-width and align it under Status. Use a snug selected state, compact horizontal padding, and 44px minimum height for the tap targets. Keep keyboard and screen-reader semantics and verify it at 360px wide. Keep the status values and reminder semantics. Use a short contextual help line only when needed.

### 2. Install the PWA before the rest of onboarding

After sign-in and email verification, show one required step at a time:

1. Pasang Jalan Bareng. On Android, use the browser's install prompt when offered or show the menu instructions. On iPhone, guide Safari → Bagikan → Tambah ke Layar Utama, then tell the user to open Jalan Bareng from its Home Screen icon.
2. Verify the current session is actually open as the installed app using standalone display-mode detection and the iOS standalone fallback. An installation event by itself does not complete the step. Recheck on launch and resume. A browser tab should stay on the installation guide, including if the user has previously finished onboarding inside the installed app.
3. In the installed app, prompt the user to choose Push, activate notifications for this device, and confirm registration.
4. Then ask them to enable Simpan data trip di perangkat. Open the normal app only after all existing required steps succeed.

Preserve the invited trip destination where possible, handle sign-in again if the Home Screen app has a separate session, and make denied permissions and unsupported contexts recoverable with inline guidance. Keep existing Firebase Rules as the access boundary. Test ordinary tab, installed launch, reload, already-enabled device, and denied permission.

### 3. Optional WhatsApp group link and formatted updates

Add an optional Link grup WhatsApp field to the organizer/admin controls in Persiapan, during new trip setup. Validate the WhatsApp group invite URL, respect existing roles, and give invited members a compact Buka grup action. The link must not block the rest of preparation.

Add these message actions from saved records:

* Bagikan update trip after a booking is saved. Include title, destination, dates, meetup, booking items, who paid, and per-person amounts with display names. Show actual saved obligations and currency.
* Bagikan ke WhatsApp after a bill or expense is saved, and from its detail. Include trip name, expense title, date, total, currency, who paid, and one line per included member with their exact saved share. Respect custom splits and rounding.

Generate natural Indonesian plain text, with single asterisks around bold headings, blank lines between sections, and short list rows. Preserve line breaks and sanitize dynamic names and titles so they cannot break the formatting. Use actual app data. Keep the account number out of the formatted summary. Handle the requested transfer details through the separate expense actions in section 4. Omit emails, receipts, private Drive URLs, and app invite tokens from group messages.

Example

```
💸 *LESGOW · PENGELUARAN BARU*
*Taksi bandara* · 9 Des
Total Rp240.000 · Dibayar oleh Dewi

*Pembagian*
- Dewi — Rp80.000
- Luwis — Rp80.000
- Rafi — Rp80.000
```

For the Rp0 flow with our existing WhatsApp group, open the phone share sheet for the user to choose WhatsApp and the group, with Salin pesan and Buka grup as fallback. The user confirms Send in WhatsApp. Report automatic bot posting to the existing group as unresolved. Meta's official Groups API uses a group ID created through the API and requires an Official Business Account. Keep delivery states honest and avoid introducing an automated WhatsApp session in this pass.

### 4. Free-text bank field and a separate WhatsApp message for the account number

In the Patungan + Pengeluaran form, and in the existing expense edit flow, add an optional Bank text field next to Nomor rekening. The expense author can type a bank name such as BCA, Mandiri, or Jago. Associate the bank and account number with the selected payer on this expense. Store the account number as a string so leading zeros survive. Keep existing expenses readable if either field is missing and reuse the existing payment-detail access controls.

When both fields are saved, the WhatsApp preview shows two distinct messages:

1. Ringkasan patungan follows the existing format and adds a short transfer line such as `Transfer ke Dewi · BCA`. Keep the account number out of this message.
2. Nomor rekening is a separate message consisting of the account number alone, for example `0012345678`. The example's backticks are documentation formatting. The actual share and clipboard payload contains only the number, with no label, bank name, payer name, formatting markers or line breaks.

The existing manual WhatsApp flow requires two separate Send confirmations. Keep Bagikan ringkasan and Bagikan nomor rekening as separate actions. Also offer Salin nomor rekening so the sender can paste it into the same group as its own bubble. Do not concatenate the two payloads with newlines or use a single share action for both. Show the second action only when both fields are present and the signed-in member may see the saved payment detail. Preserve leading zeros in the preview, clipboard and WhatsApp payload. Never share a number from another expense or one that has yet to be saved.

### Verify and report

Run the existing lint, typecheck, tests and build. Add focused coverage for the standalone gate, group-link permissions, and both message templates, including custom shares and the absence of account numbers in summary text. Check a saved number with leading zeros, an expense missing a bank name, a member without access to the payment detail, and two separate share payloads. Confirm on a test phone that the sender can send the number as a second bubble and long-press to copy just the number. Check the selector, onboarding and WhatsApp preview on a phone-sized viewport. Report what changed and which real-device checks remain.

---

## Brief 2: Receipt scanning and item-by-item splitting

Implement receipt scanning and item-by-item splitting as a standalone mobile enhancement to the existing Jalan Bareng app. Apply Antislop to the phone UI and Superpowers to the implementation and verification. Use the existing Patungan page and its screenshot as the layout reference. Reuse the current expense form, member permissions, calculations, private receipt storage, and manual WhatsApp sharing. The stack remains Firebase Spark at Rp0. Use the Firebase emulator for development and tests.

### Expense entry and receipt flow

Keep the existing + Pengeluaran button shown in the supplied screenshot. Change what opens on tap to a compact mobile bottom sheet with exactly two options, Isi manual and Foto struk. Isi manual opens the existing expense form, including the bank fields. Foto struk opens the flow below. Use the existing visual design and limit each step to one clear primary action.

1. Foto struk. Let the user take a photo or pick one from the gallery. Show a preview with retake, crop, and rotate where useful. Run Tesseract.js on-device in a browser worker after the user accepts the image. Lazy-load the OCR code and language assets so normal app startup and manual entry stay light. Use Indonesian and English, with Thai available for relevant receipts. Start processing in the background while the user chooses members. Use a readable source image for OCR before applying the existing upload compression. Keep the trip's Firebase Spark budget and private receipt storage. Do not send photos or OCR text to an external recognition API.
2. Pilih member. Show selectable trip members, with a concise + Tambah tamu action for someone who is not on the list. Enter a guest display name and use a stable expense-local participant ID. Handle duplicate display names clearly. A guest is a participant in this expense only and gains no account, trip membership, or notification access. Keep their exact share in the expense's breakdown and WhatsApp summary. Never move their share onto the signed-in members' balances. Keep the payer selection tied to the existing payment-detail behavior.
3. Cek hasil scan. Only after participants are picked, show a draft with the receipt's item names, quantities when reliable, line amounts, currency, discounts, tax, service fees and printed total. Preserve editable values and let the user add or remove a misread line. Flag ambiguous or unrecognized fields, preserve progress when retrying the photo, and allow manual entry of the line items within this flow if OCR fails. Do not save a scan as an expense automatically.
4. Bagi menu. Show selected member and guest chips or avatars across the top. The user selects one person, then taps the items that person ordered. Show quantities or shared portions per item where applicable. Permit an item to be assigned to multiple people and offer equal sharing for that item. If the receipt has multiple units, allow the user to assign the count without charging the same unit twice. Show each person's running total and clearly identify unassigned items. Retain an explicit equal split of the whole receipt for users who want it. Reuse integer-minor-unit split calculations. Apply confirmed adjustment amounts proportionally unless an adjustment is already included in an item price or is tied to a specific item. Round deterministically so the sum of all shares exactly matches the confirmed bill total. Prevent saving unresolved mismatches or unassigned items in per-item mode.
5. Review, save, then share. Show payer, currency, total, and the items and share for each person, including guests. Bank and account details remain optional. Save the receipt expense through the existing Patungan record and realtime flow. Keep breakdowns and attachments private, and retain compatibility with older manual expenses. After a confirmed save, enable Bagikan ke WhatsApp using the manual flow. Format a concise recap with trip, receipt title, currency, total, payer, then each included person's items and final amount. If a bank and number are saved and the sender has access to them, reuse the separate account-number action. Its plain-text payload contains only the account number, with leading zeros preserved, so it can be sent or pasted as its own WhatsApp bubble. Put the recap action in the saved expense detail as well.

### Verification

Run the existing lint, typecheck, tests and build. Walk through camera/gallery → member selection → scan review → item assignment → WhatsApp preview on a phone-sized viewport. Use receipt fixtures to cover an edited OCR result, Indonesian and Thai currency formats, one guest, a shared dish, equivalent item quantities, tax plus discount, an unassigned line, a total mismatch, and an OCR failure. Verify the exact saved split sum, that guest names do not grant membership, and that both the manual expense flow and separate account-number share still work. Report the changes and any real-phone checks still pending.

---

## Request 3 (in chat)

"i can delete trip and give admin and member options, make me as an admin first"
