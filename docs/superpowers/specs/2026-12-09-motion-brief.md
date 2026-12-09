# Owner brief: Jalan Bareng mobile animations (verbatim, 2026-12-09)

Claude Code Prompt — Jalan Bareng Mobile Animations
Add motion to the existing Jalan Bareng mobile PWA. Start from the current implementation. This pass covers loading, meaningful screen transitions, and interaction feedback across existing features. Use Antislop to review the rendered mobile UI and Superpowers to plan, implement, and verify. Keep the current cream, deep green, and lime design and the existing Firebase Spark setup at Rp0. Retain the current navigation and interaction flows.
Start with the attached iPhone onboarding screen
The current Siapkan HP ini screen leaves most of the display blank and shows only Memuat…. Keep its title and move the loading state into a compact centered group in the upper-middle of the available space. Give it:
- A small, cohesive travel animation. Use a plane following a dotted travel route or gliding through clouds in the app palette. Keep it around 112–144 CSS px so the screen still feels like the existing app.
- One short Indonesian status under it based on real state, such as Mengecek perangkat… while checking device readiness. Move straight into the relevant install, push, or offline step when ready.
- A readable static fallback if motion is reduced, the player is still loading, or the asset fails. Avoid a blank frame during player startup.
- Clear Coba lagi feedback if a real readiness request fails or stalls. Reproduce a slow and a failed check. Preserve authentication and the existing install and open PWA → push → offline order. Wait for user gestures at each existing permission step. Animation playback must never govern readiness or delay navigation.
Show the illustrated loader for an actual wait and avoid a flash for operations that finish almost immediately. Ordinary content fetches should use layout-matched skeletons where they improve stability. Saving uses a small, local indicator in the action button, keeping the rest of the screen readable.
Where motion should appear
Area	Motion and feedback
Onboarding	Short, directional transition from one completed step to the next. A once-only checkmark for a confirmed step. Keep the current action reachable with one thumb.
Home and countdown	A short reveal when the trip opens and a clear transition when the countdown gives way to the next trip state. Keep digits aligned and easy to read on normal ticks. Check-in selection gives a short press response, and the updated status appears promptly when saved.
Jadwal, Booking and Patungan	A compact active-tab or segmented-control indicator, a brief content transition for a deliberate selection, and clear open/close animation for drawers or bottom sheets. Preserve scroll position and focus. Sheets should work with the keyboard and safe areas.
Receipt scanning	In the receipt feature when available, animate a fine scan line over the photo or a small paper-scan illustration while OCR is working. Use Membaca struk… and show a percentage only if the existing scan emits a real one. On finish reveal the editable result once. Animate avatar and share changes gently as items are assigned. Avoid running the OCR effect while a user is simply picking members or editing prices after scanning has finished.
Booking and expense saves	Button feedback during save, then a short one-shot checkmark and a concise status such as Pengeluaran tersimpan after the actual save. Preserve the distinction between queued offline, confirmed saved, and failed. Keep Bagikan ke WhatsApp available on the saved record. For clipboard copy use Nomor rekening disalin only after success. Keep WhatsApp delivery manual and avoid claiming a message was sent by the app.
Empty, error and offline states	A small ticket, route, or receipt illustration and one direct action where useful. Play once on first appearance and leave it at rest. Use concise, visible recovery wording when an action fails.


Runtime and assets
Use one existing or lightweight Lottie/dotLottie runtime for the few illustrated moments. Prefer ordinary CSS transitions for tab indicators, touch feedback, skeletons, bottom sheets, and small content changes. Use a shared short/standard duration and easing consistent with the app, roughly 120–180 ms for control feedback and 180–260 ms for transitions. Keep one visual event prominent at a time. Realtime updates and normal countdown ticks must not replay entrance effects or reset focus.

Prefer self-hosted, reviewed assets. The small asset files and any required player code must not block startup, auth, installation, or forms. Record asset source, creator, and applicable license in the repository. Keep playback paused or unmounted offscreen. Respect prefers-reduced-motion for both Lottie playback and CSS, with static states or minimal fades and the same readable feedback. Keep loading and save states accessible to screen readers without announcing every frame. Avoid animation libraries or render loops for interactions that CSS already handles.

References for the visual direction and candidate assets:
- LottieFiles loading gallery
- Flying Airplane by Valentin Minchenko for the onboarding loop
- Scan Receipt by Henry Zarak for the receipt transition
- Success Checkmark by Dheerendra Chaturvedi for a one-shot confirmation
- Lottie Simple License
- MDN reduced motion
Verify on phones
Check 360–430px widths and installed iPhone and Android contexts where available. In the emulator, verify quick and slow startup, loading failure and retry, PWA onboarding, switching tabs, opening a bottom sheet with the keyboard, receipt scanning where available, confirmed/pending/failed saves, and reduced motion. Ensure content never waits for an animation to finish. Run the repository's usual checks and build. Show a short recording or screenshots of the onboarding loader and at least two interactions. Identify any physical-device checks still pending.

## Owner answers

- Illustrations: "Drawn in SVG" (hand-drawn inline SVG with CSS, no Lottie runtime, no third-party animation files). The LottieFiles references are visual direction only.
- The "attached iPhone onboarding screen" did not arrive; work from the current screen.
