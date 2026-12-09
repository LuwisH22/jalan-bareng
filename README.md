# Jalan Bareng

A private trip planner for a small group of friends. It's invite-only and installs as an app on your phone, with the UI in Indonesian. Home counts down to the meetup. During the trip it shows today's plan, what's next and how to get there. Jadwal, Booking and Patungan (shared costs and who pays whom) update live on everyone's phone.

Everything runs on free tiers: Firebase Spark (Hosting, Auth, Firestore, Cloud Messaging) and a Google Apps Script for reminders. There's no billing account, no Cloud Functions, no Cloud Storage and no paid email or push provider. Receipts are read on the phone, never by an outside OCR service, and WhatsApp messages go out through the phone's own share sheet, not a bot.

## Run it locally (no accounts needed)

Requires Node 20 or newer (built with Node 24) and Java 11+ for the Firebase emulators.

```powershell
npm install
copy .env.example .env.local
npm run emulators
```

In a second terminal:

```powershell
npm run seed
npm run dev
```

Open http://localhost:5173 and sign in with a seed account. Every seed account's password is `jalan-bareng-123`.

| Email | Role |
| --- | --- |
| raka@contoh.test | Owner of both trips, the only organizer (can create trips) and the app admin (opens Admin aplikasi) |
| dewi@contoh.test | Member of both trips (can't create trips) |
| admin@contoh.test | Sari, a plain member of the Lombok trip, for trying "Admin trip" |
| luar@contoh.test | Not in any trip (to check the no-access screen) |
| keduanya@contoh.test | Bima, not in any trip, reminders already on Keduanya (onboarding must keep it) |

`npm run seed` wipes the emulator first, then creates two trips with dates relative to today:

- `demo-bangkok` ("Bangkok bareng") is a legacy-style trip: Jakarta meetup, Bangkok itinerary, no Persiapan.
- `demo-lombok` ("Lombok bareng") is a new-style trip with `prepRequired`. It has one required booking (Villa Senggigi, paid by Raka, Rp 1.250.000 each for Raka and Dewi) and Dewi hasn't paid, so Home stays closed for everyone until she is marked paid.

Flags (they only shape `demo-bangkok`):

- `--phase=sebelum` (default): meetup in a few days.
- `--phase=imminent`: meetup in under an hour.
- `--phase=berlangsung`: the trip is in progress.
- `--phase=selesai`: the trip has ended (shows the recap).
- `--long-title`: a long trip name, for layout checks.

In emulator mode, email verification links appear in the emulator UI at http://localhost:4000/auth, and the verify screen has a shortcut that opens the link for you.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server on port 5173 against the emulators |
| `npm run build` | Typecheck and production build into `dist/` |
| `npm run lint` | ESLint over the app, tests, scripts and Apps Script |
| `npm run typecheck` | TypeScript only |
| `npm test` | Unit tests (time zones, splits and settlements, countdown, push support, Apps Script planner) |
| `npm run test:rules` | Firestore Rules tests in the emulator |
| `npm run test:worker` | The whole Apps Script worker run against the Firestore emulator, with FCM and MailApp faked |
| `npm run test:e2e` | Two signed-in browsers (owner and member) checking live sync end to end |
| `npm run test:redesign` | Raka, Dewi and Sari on three phone-sized browsers: onboarding states, Persiapan gating and paying, trip admins, photos, receipts and bank accounts. Prints one PASS/FAIL line per step and saves screenshots to `docs/screenshots/redesign/` |
| `npm run test:followup` | The follow-up pass on phone-sized browsers with Android and iPhone user agents: install-first onboarding, the Jadwal status selector, the WhatsApp group link and messages, app admin roles and trip deletion, and Foto struk with on-device OCR. Prints one PASS/FAIL line per step and saves screenshots to `docs/screenshots/followup/`. Runs against emulators that are already running (`npm run emulators`) |
| `npm run test:motion` | The motion pass on phone-sized browsers (Android and iPhone user agents, installed-app emulation): loader timing and states, onboarding steps, sheet and segmented slides, save and copy feedback, skeletons, the receipt scan line, and the same screens under reduced motion. Needs `npm run emulators` running and reseeds them. Only `--record` writes files: the clips and 360 and 430 px screenshots in `docs/screenshots/motion/`. Recording the clips needs Playwright's own ffmpeg build in its browser cache, which Edge does not bring (`npx playwright-core install ffmpeg` fetches it); the plain run does not need it |
| `npm run test:offline` | Builds its own production copy (into `dist-offline-test/`, so `dist/` is untouched) and checks the service worker: offline reading on a trusted device, and the not-saved screen on an untrusted one |
| `npm run icons` | Re-renders the PNG icons from `scripts/icon.html` |

The browser tests use the installed Microsoft Edge. Set `E2E_CHANNEL=chrome` to use Chrome instead. `test:e2e` and `test:offline` always run against the emulators with the demo project settings, even when `.env.local` holds your live config. `test:rules`, `test:worker`, `test:e2e`, `test:offline` and `test:redesign` start their own emulators, so stop `npm run emulators` first. `test:followup` and `test:motion` are the other way round: they need `npm run emulators` running and reseed them themselves.

## How the app behaves now

### Setting up a phone (/mulai)

After sign-in and email verification, every account on every browser or installed app goes through "Siapkan HP ini". Each step has to actually complete before the next one shows.

On a phone (Android or iPhone) the app has to be installed first, and the screen shows one step at a time:

1. **Pasang Jalan Bareng**. On Android, "Pasang" opens the browser's own install prompt when the browser offers one; otherwise the screen explains the menu (⋮, then Instal aplikasi or Tambahkan ke layar utama). On iPhone it says: in Safari tap Bagikan, pick Tambah ke Layar Utama, then open Jalan Bareng from its Home Screen icon. Another browser or an in-app browser (Instagram, Line and the like) is told to copy the link and open it in Safari or Chrome.
2. **Pengingat lewat Push**: the Push button sets Pengingat to Push. An account already on Keduanya (push and email) has this step done and stays on Keduanya.
3. **Notifikasi di HP ini**: "Aktifkan di perangkat ini" asks for notification permission and registers the device for push.
4. **Bisa dibuka tanpa sinyal**: "Simpan data trip di perangkat" turns on the offline cache for this account.

The install step only counts when the page really runs as the installed app: the standalone display mode, or `navigator.standalone` on iPhone. The browser saying it installed the app is not enough. This is checked again on every launch and whenever the app comes back to the front, so a normal browser tab stays on Pasang even when the installed app on the same phone finished everything.

A computer keeps the three steps from before (Push, Notifikasi, Simpan data) in one list, with no install step.

Pengaturan offers only Push and Keduanya for Pengingat, with a hint that push has to stay on for this phone and that notifications can be muted in the phone's own settings. Email-only and Nonaktif are gone, because both would send the account back to "Siapkan HP ini".

Nothing is stored as "done". The state is derived on each load from the profile, this browser's storage and the device record, so a second account or a wiped browser starts again. If permission is denied or the browser can't do push, the screen explains how to recover right under the step.

The installed iPhone app keeps its own sign-in, separate from Safari, so people sign in once more there and then continue with the steps. An invite link opened in the browser keeps its destination while you set up that browser; the installed app opens at its start page instead, so there the invite waits under "Undangan untukmu" on the trip list.

### Persiapan and trip admins

- A new trip has `prepRequired` set. Before departure it opens on **Persiapan** until at least one required booking exists and everyone who owes money is marked **lunas**. Home and its direct URL are gated until then ("Buka Home" appears when it clears).
- The gate holds only before departure. From the meetup time on, Home opens for everyone even if something is still unpaid, so a trip never locks mid-way.
- An online phone with an older cached "not paid" waits for the server for at most 8 seconds, then its cache decides.
- Legacy trips (no `prepRequired`) aren't gated unless the owner turns on "Pakai alur persiapan" (it asks to confirm first). Only the owner can turn it on or off; the Rules refuse it from an admin.
- Each booking in Persiapan has a **Perlu dibayar** switch, on for new bookings. On: payer, members, amount per member and currency, and it counts toward lunas. Off: only the title, members and ticket details; it never counts toward the gate.
- Bookings that are not Perlu dibayar, including older ones made before Persiapan existed, show to the owner and admins under **Booking lain**. Tapping one opens the same sheet to change it (Simpan) or delete it (Hapus booking, after a confirm). Older ticket fields such as the Drive link, address and notes are kept on save.
- The owner grants or revokes **Admin trip** in Orang. The owner and admins manage bookings and mark people paid ("Kelola persiapan").
- Members see what they owe and the payer's payment detail for their own share only.
- Booking payments don't create Patungan debts.

### WhatsApp group and messages

- **Link grup WhatsApp** is optional. The owner and trip admins add, change or clear it in the "Grup WhatsApp" card in Persiapan, or when they create a trip. Only WhatsApp group invite links (`https://chat.whatsapp.com/...`) are accepted; anything after `?` is dropped. Members can't set it, and the Rules refuse it from them too. It never blocks preparation.
- Once it is set, everyone in the trip gets **Buka grup** in Persiapan and on Home next to Rombongan.
- **Bagikan update trip** is offered after a booking that needs paying is saved in Persiapan. It lists the trip, destination, dates and meetup, then each booking with who paid and what each person owes, from the saved bookings. Shares already ticked lunas say "(lunas)".
- **Bagikan ke WhatsApp** is offered after an expense is saved, and sits in each expense's detail. It has the trip, title, date, total, who paid and one row per person with their exact saved share, guests included as "(tamu)". A receipt split also lists each person's items under their row.

The messages are plain text for WhatsApp: a bold heading between single asterisks, a blank line between parts and rows like this:

```
💸 *LOMBOK BARENG · PENGELUARAN BARU*
*Sewa mobil* · Rab 9 Des
Total Rp250.000 · Dibayar oleh Raka

*Pembagian*
- Dewi : Rp150.000
- Raka : Rp100.000
```

Names and titles are cleaned first, so a stray `*` or line break in a name can't break the layout. A message never contains an account number, an email address, a receipt, a Drive link or an invite link.

Sending is manual. The button opens the phone's share sheet; you pick WhatsApp and the group, and press Send in WhatsApp yourself. "Salin pesan" and "Buka grup" are there when the share sheet isn't available. The app never says a message was sent, only that it was copied or that the share menu didn't open.

Posting to the existing group automatically, as a bot, is not solved. Meta's official WhatsApp API can only post to groups that were created through the API itself, and it needs an Official Business Account, so it can't reach a group of friends that already exists. The only other way would be an automated WhatsApp session on someone's own number, which breaks WhatsApp's terms and needs a server running all the time, so none was added.

### Booking

Booking is a read-only viewer for every role. Tickets stay as restricted Drive links ("Buka tiket"). The owner and admins add, change and delete bookings in Persiapan.

### Photos stay on Spark

The trip cover ("Foto trip") and the expense receipt ("Foto struk") are re-encoded in the browser (metadata stripped, compressed) and stored as private Firestore documents of at most 350 KiB (358400 bytes) each. No Cloud Storage is involved, so the project stays on Spark.

- The cover is readable only by trip members (`trips/<id>/media/cover`).
- A receipt is readable only by the expense's payer, creator and participants, and by trip managers.
- HEIC: iPhone Safari converts HEIC to JPEG on upload. Other browsers that can't decode a format show the decode message.

### Foto struk and on-device OCR

"+ Pengeluaran" in Patungan offers "Isi manual" (the form) or "Foto struk": photo, Pilih member (with guests), Cek hasil scan, Bagi menu, Review, Simpan, then Bagikan ke WhatsApp. The receipt is read on the phone with Tesseract.js. No photo or OCR text leaves the device; only the compressed receipt is saved, privately, as above.

- **Guests** ("Tambah tamu") are people in this one receipt who aren't in the trip. A guest gets no account, membership, invite or notification, and their share is never moved onto a member: the payer is owed the guest's part outside the app.
- **Cek hasil scan** shows what was read, every value editable: lines with quantity and price, discount, tax and service, currency and the printed total. If reading fails, "Isi item sendiri" lets you type the lines.
- **Bagi menu**: pick a person, then tap what they had. A dish tapped by several people is shared equally; a line with a quantity is counted per unit and can't be given out more times than it was bought. Tax, service and discount are spread over each person's items unless they were already in the prices or belong to one item. Simpan stays off while a line has nobody or the lines don't add up to the total. "Bagi rata semua" splits the whole total equally instead.
- The shares always add up exactly to the total.
- A saved receipt split is locked in the edit sheet: the amount, currency and shares stay as saved ("Jumlah dan pembagian ikut struk. Untuk mengubahnya, hapus lalu catat ulang."). Title, category, date, bank and number can still be changed. To change the split, delete the expense and record it again.
- Thai receipts: the Thai letters load only when the trip's latest expense is in THB or "Struk Thailand" is turned on. If a scan finds baht without them, "Baca ulang dengan huruf Thai" reads the photo again.

The OCR files are served by the app itself from `/ocr/`, never from a CDN:

- `public/ocr/` is generated by `scripts/copy-ocr-assets.mjs` from npm packages only: `tesseract.js` 7.0.0 (worker and the three LSTM wasm cores) and `@tesseract.js-data/ind`, `eng` and `tha` 1.0.0 (`4.0.0_best_int` data). It runs on `postinstall`, `predev` and `prebuild`, copies only changed files, and removes stale ones.
- The folder is about 16 MB, so it is in `.gitignore`. Run `npm install` (or `node scripts/copy-ocr-assets.mjs`) after a fresh clone.
- Nothing OCR-related loads until "Pakai foto ini". Indonesian and English load by default; Thai loads only for a THB trip or when "Struk Thailand" is on.
- The files and the `assets/ocr-*` chunks are kept out of the service worker precache. The service worker caches them on first use, so later scans work offline. The cache is named after the installed package versions (`ocr-tesseract-<versions>`, set at build time from `scripts/ocr-assets.mjs`), so an upgrade drops the old files by itself.
- The first scan on a phone downloads about 7 to 8 MB (one reading engine of about 3.9 MB plus two language files), once. Before that scan, Foto struk says how much it will download (about 7,8 MB for Indonesian, less when part is already stored). The sizes come from the same file list at build time.
- `npm run build` runs the copy script first (`prebuild`), so `dist/` always holds the OCR files. They add about 16 MB to the Hosting upload.

### Bank accounts

"Bank" and "Nomor rekening" on an expense can be set only by that expense's payer (in the form, in Ubah, and in the Review step of Foto struk). They sit in a private document and are visible only to the people involved in the expense and to trip managers. The number is kept as text, so leading zeros stay. When the payer changes, the old number is removed in the same save (the Rules refuse a payer change that keeps it), unless the new payer enters their own.

When both are saved, Bagikan ke WhatsApp shows two separate messages, each with its own buttons:

1. **Ringkasan**: the summary above plus `Transfer ke Raka · BCA`. It never contains the number.
2. **Nomor rekening**: just the number, for example `0012345678`, with nothing else around it. "Bagikan nomor rekening" sends it as its own message, so it lands in the group as a second bubble that copies cleanly with a long press, and "Salin nomor rekening" copies the same text.

The number message appears only when the expense is saved on the server, both fields are filled and the person may read the payment detail. A member outside the expense gets the summary only. Expenses saved before the Bank field existed still open fine.

### Admin aplikasi and deleting a trip

- An app admin (an account with a document at `admins/<uid>`) sees **Admin aplikasi** in the account menu. Everyone else who opens `/admin` is sent back to their trips.
- **Akun** lists every account that has signed in, with name and email. **Admin** means the account can create trips (it has an `organizers/<uid>` entry); **Member** means it only joins trips it is invited to. One tap saves the change. Your own row can't be changed there, so you can't lock yourself out of creating trips.
- These are app-wide. The roles inside a trip (owner, Admin trip, editor, member) are separate and unchanged.
- **Hapus trip** deletes a trip and everything in it for everyone, after typing the trip name. The app admin finds it on each trip in Admin aplikasi and in Atur trip; a trip's owner finds it in Atur trip. It runs in the browser in batches with a progress bar; if it stops halfway (for example the connection drops), Coba lagi finishes the rest.
- A deletion first marks the trip as being deleted. Only then do the Rules let the owner or an app admin list and delete everything in it; outside a deletion they keep their usual rights. Members of a trip being deleted see "Trip ini sedang dihapus" and nothing else; the owner and app admins see "Lanjutkan hapus" to finish a deletion that stopped.
- During a deletion the owner or app admin deleting the trip can list the trip's contents to find what to delete, but can't read account numbers, receipt photos or item breakdowns: those are deleted by id without being read. Members' packing lists are listed too, so the person deleting the trip can also see them during the deletion.
- Each account writes its own name and email into `users/<uid>` when it signs in, which is where the Akun list comes from. The Rules only accept the account's own sign-in email there; when two accounts share a name, the email leads the row. An account that hasn't signed in since then shows its uid until it does.

### Removed from the UI

Barang bawaan (packing) and the ideas inbox are gone from the screens. Their data is kept in Firestore.

Screenshots from the redesign run: [Home](docs/screenshots/redesign/390-home.png), [Persiapan, manager](docs/screenshots/redesign/390-persiapan-manager.png), [Persiapan, member](docs/screenshots/redesign/390-persiapan-member.png), [Siapkan HP ini](docs/screenshots/redesign/390-onboarding.png), [Patungan](docs/screenshots/redesign/390-patungan.png).

Screenshots from the follow-up run: [Pasang on Android](docs/screenshots/followup/360-onboarding-tab-android.png), [Pasang on iPhone](docs/screenshots/followup/360-onboarding-tab-iphone.png), [status selector](docs/screenshots/followup/360-status-selector.png), [Grup WhatsApp](docs/screenshots/followup/390-group-link-manager.png), [Bagikan update trip](docs/screenshots/followup/390-booking-update-share.png), [Bagikan ke WhatsApp](docs/screenshots/followup/390-expense-share.png), [Admin aplikasi](docs/screenshots/followup/390-admin-app.png), [Hapus trip](docs/screenshots/followup/390-delete-trip.png), [Bagi menu](docs/screenshots/followup/390-receipt-split-unassigned.png), [receipt recap](docs/screenshots/followup/390-receipt-share.png).

## Motion

Motion is small and always tied to a real state: it shows that something is happening, or confirms that it happened. Nothing loops on its own except a loader or a scan that is actually waiting.

- Tokens live in `:root` in `src/styles/app.css`: `--dur-fast` (140 ms), `--dur` (220 ms), `--dur-draw` (520 ms), `--dur-exit` (180 ms, the sheet's closing slide), `--ease-out` and `--ease-in`. Motion timings use these, except values the spec sets on their own, which stay literal: the check-in and share tints (600 and 400 ms), the save spinner (700 ms a turn), the plane loop (2.4 s), the scan line (1.6 s a pass), the skeleton shimmer (1.4 s), the Home stagger (40 ms) and the skeleton delay (200 ms).
- The travel loader waits 400 ms before it shows, so a quick check never flashes it. After 12 s it says the connection is slow and offers Coba lagi; a failed check says why and offers Coba lagi too.
- Drawings (empty states, the check on saves and finished steps) play once when they appear and then rest. Realtime updates never replay an entrance.
- Reduced motion: under `prefers-reduced-motion: reduce` there is no slide, no spinner turn, no scan line and no loop. Statuses read the same, drawings show finished, and the loader plane stays parked.
- `npm run test:motion` checks all of this against the emulators; `node tests/e2e/motion.mjs --record` also saves the evidence in `docs/screenshots/motion/`.
- Every illustration is drawn for this project; see [docs/ASSETS.md](docs/ASSETS.md).

## What was done here and what needs your accounts

Done and checked in this repo, against the emulators:

- The app, Firestore Rules and indexes, the service worker and the install manifest.
- The organizer allowlist: only accounts you list can create a trip. The Rules tests prove that a listed organizer can, that a verified account outside the list can't, and that invited members keep using their trip.
- The Apps Script worker: H-1 and one-hour meetup reminders, an H-1 reminder for each Fix plan, alerts when a Fix plan or the meetup changes, invite emails and owner test sends. Each event has its own delivery key, so it goes out once even when two runs overlap. Several changes (or several plans in the next 24 hours) found in one run reach each person as one message per channel. The worker only reads trips owned by the accounts in `OWNER_UIDS`. The worker tests cover overlapping runs, retries, dead push tokens, grouping, the email quota and its reserve, strangers' trips and the `ONLY_SEND_TO` allowlist.
- Two-account live sync, Jakarta and Bangkok time zones, splits with rounding, settlements, and offline behaviour.

Needs your Google account (steps below):

1. A Firebase project on the Spark plan, with Hosting, email/password Auth and Firestore.
2. The web app config and the Web Push key in `.env.local`.
3. The Apps Script reminder worker under the same Google account.

### Live checks I could not run

These need real accounts and devices, so nobody has checked them yet:

- Real verification and password-reset emails from Firebase Auth.
- A real push notification through FCM, on Android Chrome and on an iPhone with the app added to the Home Screen (iOS 16.4 or newer).
- Installing the PWA on a real Android phone and a real iPhone. In particular: the Android install prompt behind "Pasang", and on iPhone the launch from the Home Screen icon and its separate sign-in. The tests only pretend to be the installed app.
- The label of the iOS share sheet: the app tells people to pick "Tambah ke Layar Utama", which has not been checked on a real iPhone set to Indonesian.
- HEIC conversion on a real iPhone when picking a cover or receipt photo.
- How the on-screen keyboard behaves on a real phone (sheets, the amount fields and the bottom bar).
- A real Apps Script run: OAuth consent, the trigger, MailApp and FCM sends.
- Drive links opened by a member who wasn't given access in Drive.
- WhatsApp on a real phone: the share sheet, the account number arriving as its own second bubble, and a long press on it copying just the number. The tests only record what the app hands to the share sheet.
- The camera in Foto struk, and how fast and how well the OCR reads on a mid-range phone. The tests used a clean receipt drawn on a canvas on a computer.
- Thai receipts from real photos. Only text fixtures and a drawn receipt were read.
- A first receipt scan served from the deployed Hosting: the content type and compression of the OCR files under `/ocr/` (with `X-Content-Type-Options: nosniff`), and that the worker keeps them. Locally they come from the Vite server.
- The motion pass on a real iPhone Home Screen app and a real installed Android app: how smooth the plane loop and the scan line run, and sheets with the on-screen keyboard open. The tests run in desktop Edge with phone emulation.
- VoiceOver and TalkBack reading the loader, the slow-connection line, and the saving, saved and queued states aloud. The tests check the text of the status lines, not what a screen reader says.
- A low-end Android phone: whether the loops, the sheet slide and the skeleton shimmer hold their frame rate.
- A receipt save with many guests on the live project. The Rules test saves one with 20 guests in one batch on the emulator, but the expression limit there may not match production exactly.
- Screen readers (TalkBack, VoiceOver) on the new chips, the person picker in Bagi menu and the new dialogs.
- The reminder worker was not touched in this redesign. Its H-1 push text, "Cek jadwal dan barang bawaan." (`apps-script/Core.js`), still mentions packing, which the UI no longer has. Changing it needs a `clasp push` by the owner.

## Live setup

### 1. Firebase project (Spark)

1. Go to https://console.firebase.google.com with your personal Gmail and create a project. Skip Google Analytics. Leave the plan on Spark and don't add a billing account.
2. **Authentication** → Get started → enable **Email/Password**. Leave email link sign-in off. `<project-id>.web.app` and `<project-id>.firebaseapp.com` are already authorized domains.
3. **Firestore Database** → Create database in production mode. Pick a region close to you (for example `asia-southeast2`, Jakarta). The region can't be changed later.
4. **Project settings** → Your apps → add a **Web** app. Copy the config values into `.env.local` and set `VITE_USE_EMULATORS=false` (see `.env.example`).
5. **Project settings** → **Cloud Messaging** → Web configuration → **Generate key pair**. Put the public key in `.env.local` as `VITE_FCM_VAPID_KEY`. Without it the app works, but push stays off and says so in Pengaturan. It also blocks onboarding (see Deploy).

### 2. Deploy

Before building, check that `.env.production.local` (or the environment of the build) sets `VITE_FCM_VAPID_KEY`. Vite bakes it in at build time. Without it, the push step says "Notifikasi belum disiapkan di aplikasi ini." and every user is stuck on "Siapkan HP ini", because Lanjut needs the push step to complete.

```powershell
npx firebase login
```

```powershell
npx firebase use --add
```

```powershell
npm run build
```

```powershell
npx firebase deploy --only hosting,firestore:rules,firestore:indexes
```

The app is then live at `https://<project-id>.web.app`. Sign up there with your own email and verify it. Then add yourself as an organizer (next section) before you create the trip. Invite friends from **Rombongan** by email. An invite is accepted only by a signed-in, verified account with that exact address (letter case doesn't matter).

To ship an update, run `npm run build` and deploy hosting again. Open apps show "Versi baru sudah siap" and reload only when the person taps it.

### 3. Who can create trips

Anyone can sign up to the app, so two controls keep strangers out. Both are keyed by Firebase uid, so no email address is written into the repo. Both work on Spark.

**Organizers (Firestore Rules).** A trip can only be created by a verified account that has a document at `organizers/<uid>`. Everyone else can still sign up, accept invites and use the trips they were invited to, but the app hides "Buat trip" for them and explains that an organizer has to invite them.

1. Sign up in the app and verify your email.
2. Firebase console → **Authentication** → Users. Copy the **User UID** of your account.
3. **Firestore Database** → Data → **Start collection**. Collection ID `organizers`, document ID the uid you copied. Add any field, for example `note` (string) `saya`. Save.
4. Reload the app. "Buat trip" appears on the trip list.

To let a friend start their own trips, add a document for their uid the same way. Delete the document to take that right away; trips they already own keep working. Members you invite never need an entry.

Once you are an app admin (below), you can do the same from the app: **Admin aplikasi** → Akun → **Admin** or **Member**. Other accounts can read only their own entry and can't list, add or edit entries. The rules ship with the normal deploy (`firestore:rules` above), so nothing else needs deploying.

**App admin (one-time bootstrap).** App admins manage who may create trips and can delete any trip. The app never makes anyone an app admin; add yourself once in the console:

1. Firebase console → **Authentication** → Users. Copy your uid from the **User UID** column.
2. **Firestore Database** → Data → collection **`admins`** (start it if it doesn't exist) → **Add document**. Document ID: your uid. No fields needed. Save.
3. Reload the app. **Admin aplikasi** appears in the account menu.

Keep your own `organizers` entry too, so you can still create trips. To remove an app admin, delete their `admins` document in the console.

**Reminder worker (`OWNER_UIDS`).** The worker mails from your Gmail and reads Firestore as you, outside the Rules. It only reads trips owned by the uids in its `OWNER_UIDS` script property (next section). Put the same uid(s) there as in `organizers`. A trip owned by anyone else gets no reminders and its members are never read or messaged, even if someone got a trip in some other way.

### 4. Reminder worker (Google Apps Script)

The worker runs every 10 minutes under your Google account. It reads Firestore and sends push (FCM HTTP v1) and email (MailApp). It authenticates as you through Google OAuth, so it bypasses the Firestore Rules. Keep the script private and don't share edit access.

The worker mails from your Gmail, so it only reads trips whose owner is listed in `OWNER_UIDS` (see "Who can create trips" above); a stranger's trip, its members and its invites are never read or messaged.

1. With the same Gmail that owns the Firebase project, create a project at https://script.google.com.
2. Copy in `apps-script/Core.js`, `FirestoreRest.js`, `Send.js` and `Main.js`. Under Project Settings, turn on **Show "appsscript.json" manifest file**, then replace its contents with `apps-script/appsscript.json`. That file sets the time zone to Asia/Jakarta and lists the scopes:
   - `datastore`: read and write Firestore.
   - `firebase.messaging`: send push.
   - `script.external_request`: call Google APIs.
   - `script.send_mail`: send email as you.
   - `script.scriptapp`: install the trigger.
   - `userinfo.email`

   With clasp instead: copy `apps-script/.clasp.json.example` to `apps-script/.clasp.json`, paste your script ID, then run `npx @google/clasp login` and `npx @google/clasp push` from `apps-script/`.
3. In the Google Cloud console (https://console.cloud.google.com), for the Firebase project, make sure **Cloud Firestore API** and **Firebase Cloud Messaging API** are enabled. Each request sends `x-goog-user-project: <your project id>`, so quota is counted against your Firebase project.
   - If a run still fails with "API has not been used in project …", the error names Apps Script's own hidden project. Then go to Apps Script Project Settings → Google Cloud Platform project and switch to your Firebase project's project number.
   - That switch requires an OAuth consent screen in the Firebase project. Choose External and add yourself as a test user. Then publish it as **In production**: while it's in Testing, Google expires the authorization after 7 days and the trigger stops. A personal, unverified app works; you'll see a warning screen once when you authorize it.
4. Under **Script Properties**, set:

   | Property | Value |
   | --- | --- |
   | `FIREBASE_PROJECT_ID` | your project ID |
   | `APP_URL` | `https://<project-id>.web.app` |
   | `OWNER_UIDS` | required. Your own uid, from Firebase console → Authentication → Users (the User UID column of the account you signed up with in step 2). Use the same uid(s) as your `organizers` documents. Comma-separated if a friend also owns trips. Without it every run stops with an error. |
   | `ONLY_SEND_TO` | your own uid or email for now (comma-separated emails or uids). Either one lets your push and your email through and holds everything else, including invite emails to other people. |
   | `TEST_TRIP_ID`, `TEST_RECIPIENT_UID`, `TEST_CHANNEL` | only for `sendTestToConfiguredUser`; channel is `push`, `email` or `both` |

5. Run `dryRun` from the editor and approve the permissions. It logs what it would send and changes nothing.
6. Run `sendTestToConfiguredUser`, set up for yourself, and check that the email and push arrive.
   - Owners can also send a test from the app: Pengaturan → Kirim notifikasi tes. You pick one member and a channel, and the next run sends it to that person only.
7. Run `installTrigger` once. It installs a `run` trigger every 10 minutes. `removeTrigger` stops it.
8. When everything works, clear `ONLY_SEND_TO` so reminders go to everyone in the trip.

Find a member's uid in Firebase console → Authentication → Users, or in Firestore under `trips/<tripId>/members`.

### 5. Drive links for tickets and photos

The app stores links only, never files. Every Drive link is treated as private:

- Share each file in Drive with the specific people who need it.
- Being a trip member doesn't give anyone access to a file in Drive.
- The app never assumes a link is public. Each booking with a Drive link has a note: if it won't open, ask the person who saved the file for access in Drive.

A device marked as trusted keeps trip data for offline use, but never the files behind Drive links. The service worker caches only the app's own files, not Firestore data or Drive content.

## Free-tier limits

| Service | Limit (per day unless noted) | What it means here |
| --- | --- | --- |
| Firestore (Spark) | 50,000 reads, 20,000 writes, 20,000 deletes, 1 GiB stored | Plenty for one group. Each open phone listens only to the screens in use. |
| Reminder worker | 144 runs | A quiet run costs about 1 read per owner plus 3 per open trip, and 1 more per trip from a day before it starts until it ends, when it also looks for Fix plans starting within a day. For one trip that is about 600 reads a day, about 720 on trip days. It reads members and devices only when something is due. Archived trips and trips of owners not in `OWNER_UIDS` aren't read. |
| MailApp (personal Gmail) | About 100 recipients | The worker checks the remaining quota before each email. When fewer than 20 are left, only the meetup reminders (H-1 and one hour) may use them; change alerts, plan reminders, invites and tests wait for a later run. If the quota is used up, an email waits for the next run that still falls within its window. |
| Apps Script triggers | 90 minutes total runtime | A run usually takes a few seconds. |
| FCM | No message charge | Dead tokens are removed automatically. |
| Hosting (Spark) | 10 GB stored, 360 MB transferred per day | The app itself is small, but the first receipt scan on each phone downloads about 7 to 8 MB of OCR files (cached on the phone after that). Roughly 40 first scans in one day would use the whole day's transfer, so the OCR files are never part of the normal app load. The OCR files add about 16 MB to the 10 GB. |

## Credits and placeholders

- Seed cover photo: Wat Arun, Bangkok, by Diego Delso, CC BY-SA 3.0, via Wikimedia Commons. The credit shows on the cover. Each trip can set its own photo URL and credit.
- The app icon (the "JB" ticket stub) is a placeholder. Edit `scripts/icon.html` and run `npm run icons` to replace it.
