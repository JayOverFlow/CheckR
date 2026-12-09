# CheckR — Build-Ready MVP Specification

> **Status**: Consolidated MVP specification for implementation handoff  
> **Parent Map**: [CheckR: QR Classroom Attendance & Out-of-Room Pass MVP](https://github.com/JayOverFlow/CheckR/issues/1)  
> **Canonical Vocabulary**: [`GLOSSARY.md`](../GLOSSARY.md)

---

## 1. Overview, Scope & Source Artifacts

CheckR is a single-teacher, single-iPhone, offline-first Home Screen PWA (`display: standalone`) for QR-based **Attendance Record** and **Hall Pass** tracking in a small high school action-research pilot (1–2 **Sections**, ~30–80 **Students**), built and deployed with zero Mac hardware.

### Explicit Out of Scope
- Native iOS / Swift / App Store app (no Mac available; unnecessary for a small pilot).
- Multi-teacher accounts, admin portals, or school-wide LMS/SIS integration (single-teacher pilot for 1–2 **Sections**).
- **Student**-side mobile app or **Students** scanning with their own phones (the teacher's iPhone is the only scanning device).
- Action-research methodology, survey instruments, or statistical hypothesis testing beyond in-app attendance/**Hall Pass** summaries and CSV exports.

### Source Artifacts & Settled Decisions
- **Domain Glossary**: [`GLOSSARY.md`](../GLOSSARY.md)
- **Architecture Decision Records**:
  - [`docs/adr/0001-local-only-storage.md`](adr/0001-local-only-storage.md) — Local-only on-device storage with manual JSON backup
  - [`docs/adr/0002-pwa-tech-stack-and-cloudflare-pages.md`](adr/0002-pwa-tech-stack-and-cloudflare-pages.md) — Vite + React + Dexie offline PWA on Cloudflare Pages
- **Technical Research**: [`research/ios-safari-pwa-qr.md`](../research/ios-safari-pwa-qr.md)
- **Interactive UI Prototype (Throwaway Branch)**: [`prototype/iphone-ui-prototype.html`](https://github.com/JayOverFlow/CheckR/blob/prototype/iphone-ui/prototype/iphone-ui-prototype.html)
- **Settled Wayfinder Tickets**:
  - [iOS Safari PWA camera QR scanning and offline storage reliability](https://github.com/JayOverFlow/CheckR/issues/2)
  - [Define classroom attendance and out-of-room pass rules and domain model](https://github.com/JayOverFlow/CheckR/issues/3)
  - [Decide classroom QR scanning ergonomics and mode-switching flow](https://github.com/JayOverFlow/CheckR/issues/4)
  - [Decide student data privacy, local vs. cloud storage, and access control](https://github.com/JayOverFlow/CheckR/issues/5)
  - [Choose tech stack, offline persistence strategy, and free deployment target](https://github.com/JayOverFlow/CheckR/issues/6)
  - [Specify roster onboarding, printable QR card format, and CSV/report exports](https://github.com/JayOverFlow/CheckR/issues/7)
  - [Prototype iPhone mobile UI, scanner viewfinder, and mode-switching flow](https://github.com/JayOverFlow/CheckR/issues/9)

---

## 2. Domain Model & Classroom Rules

### Hierarchy & Entities
- **Flat hierarchy**: **Section** → **Students** and **Section** → **Class Sessions** (no subjects, timetables, or multi-teacher sharing).
- **Student**:
  - Required `lastName` and `firstName` (stored separately so rosters, printed cards, and CSVs sort cleanly by Last Name).
  - Assigned to a single **Section** at a time.
  - Optional Student ID / LRN (blank by default and mostly unused).
  - Unique opaque **Scan Code** (`CHK:<4-char>`) plus `retiredScanCodes[]`.
  - `active` boolean (`Active` / `Inactive`). Deactivating or transferring a **Student** affects future **Class Sessions** only; all historical **Attendance Records** and **Hall Passes** are preserved.
- **Class Session**:
  - Belongs to one **Section**.
  - Fields: `date` (`YYYY-MM-DD`), `scheduledStartTime` (`HH:mm`), optional label, configurable **Late Grace Period** (minutes), configurable **Overdue** threshold (minutes; default `10`), lifecycle (`Open` | `Closed`), and silently captured `openedAt` / `closedAt` timestamps.

### Attendance Rules
- **Attendance Record**: unique per `(Class Session, Student)`. Captures **Attendance Status** (`Present`, `Late`, `Absent`, `Excused`), exact `recordedAt` timestamp (always logged—including close time when auto-converted to `Absent`), `entryMethod` (`qr` | `manual`), and optional note.
- **Late cutoff**: automatic classification comparing scan/record time against `scheduledStartTime + Late Grace Period`, paired with an `Auto` / `Force Present` / `Force Late` arrival classification control on the Scanner and inline quick-edit overrides on the Roster.
- **Unmarked → Absent**: active **Students** without an **Attendance Record** remain **Unmarked** while the **Class Session** is `Open` and automatically convert to `Absent` (stamped with `closedAt`) when the **Class Session** transitions to `Closed`.
- **Edge cases**:
  - **Duplicate scan**: safe no-op with a dismissible notice (never overwrites `Present` with `Late`).
  - **Wrong-Section scan**: rejected with a red warning naming the **Student**'s actual **Section** (never silently added).
  - **Post-close edits**: **Attendance Records** remain editable even on `Closed` **Class Sessions**.

### Hall Pass Rules
- **Hall Pass**: tied to a **Class Session**. Always logs exact **Time Out** (`timeOut`), logs exact **Time Back** (`timeBack`) upon return (empty only while `Active` or `Unreturned`), **Pass Reason** (`Restroom`, `Clinic`, `Errand`, `Office/Guidance`, or `Other` with optional note), **Hall Pass Status** (`Active`, `Returned`, `Unreturned`), and `entryMethod` (`qr` | `manual`, plus `returnEntryMethod`).
- **Overdue**: derived condition (`elapsed > overdueThresholdMinutes`, default `10` min), evaluated both live (elapsed timer + warning highlight) and in post-session analysis.
- **Classroom constraints & edge cases**:
  - **Soft warnings only**: never hard-block a **Hall Pass** scan. Multiple **Students** may be out simultaneously; show a subtle soft notice in the **Pass Reason** sheet if another **Student** is already out for `Restroom`.
  - **Per-Student concurrency**: at most one `Active` **Hall Pass** per **Student** at a time; unlimited sequential **Hall Passes** per **Class Session**.
  - **Unmarked or `Absent` Student taking a Hall Pass**: allow the **Hall Pass** and automatically record the **Student** as `Present` or `Late` per the current cutoff (with a clear notice so the teacher can override if needed).
  - **Open passes at Class Session close**: prompt per `Active` **Hall Pass** to either **Mark Returned Now** (logs exact return time) or **Leave Unreturned** (`Unreturned`, leaving **Time Back** empty with no fabricated timestamp).
  - **Post-close edits**: **Hall Passes** remain editable (including forgotten **Time Back**) and deletable even on `Closed` **Class Sessions**.

---

## 3. Data Schema, Local Persistence & Backup/Restore

### IndexedDB Schema (`Dexie.js`, `schemaVersion: 1`)
Use `Dexie.js` + `dexie-react-hooks` over six object stores:

| Store | Primary Key & Indexes | Fields |
| :--- | :--- | :--- |
| `sections` | `id`, `name` | `id`, `name`, `createdAt`, `updatedAt` |
| `students` | `id`, `sectionId`, `&scanCode`, `active`, `lastName` | `id`, `sectionId`, `lastName`, `firstName`, `studentId?`, `scanCode`, `retiredScanCodes[]`, `active`, `createdAt`, `updatedAt` |
| `classSessions` | `id`, `sectionId`, `date`, `status`, `[sectionId+date]` | `id`, `sectionId`, `date`, `scheduledStartTime`, `label?`, `lateGracePeriodMinutes`, `overdueThresholdMinutes`, `status`, `openedAt`, `closedAt` |
| `attendanceRecords` | `id`, `&[classSessionId+studentId]`, `classSessionId`, `studentId` | `id`, `classSessionId`, `studentId`, `status`, `recordedAt`, `entryMethod`, `note?`, `updatedAt` |
| `hallPasses` | `id`, `classSessionId`, `studentId`, `status`, `[classSessionId+status]` | `id`, `classSessionId`, `studentId`, `reason`, `reasonNote?`, `timeOut`, `timeBack?`, `status`, `entryMethod`, `returnEntryMethod?`, `updatedAt` |
| `settings` | `id` (singleton `"app"`) | `id`, `defaultLateGracePeriodMinutes`, `defaultOverdueThresholdMinutes`, `soundMuted`, `preferredCamera`, `lastBackupAt?`, `lastDataMutationAt?`, `lastBackupReminderDismissedAt?` |

- Keep Dexie transactions short and atomic, wrapped in `try/catch` to surface iOS `AbortError` / `QuotaExceededError` explicitly before confirming saves.
- Store only JSON/text records in IndexedDB (never large Blobs; static assets and `.wasm` live in Cache Storage).

### Privacy, Access Control & iOS Eviction Guardrails
- **Local-only storage**: zero cloud backend, zero accounts, zero **Student** PII leaving the device unless explicitly exported.
- **Minimal PII**: only **Student** name is required; Student ID / LRN is optional and blank by default. No photos, birthdates, guardian contacts, or grades.
- **Access control**: rely on the iPhone's native device lock (Face ID / Touch ID / passcode) only; no separate in-app PIN for MVP.
- **Persistence & reminders**:
  - Call `await navigator.storage.persist()` on launch and display persistence status in Settings.
  - Detect standalone mode (`window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true`); show a non-blocking **Home Screen install warning** when opened in a regular Safari tab.
  - Show a dismissible **7-day backup reminder** when `≥7` days have passed since `lastBackupAt` and new **Attendance Records** or **Hall Passes** exist (`lastDataMutationAt > lastBackupAt`).

### JSON Backup, Restore & Data Wipe
- **1-tap JSON backup**: exports `{ app: "CheckR", schemaVersion: 1, exportedAt, data: { sections, students, classSessions, attendanceRecords, hallPasses, settings } }` via `navigator.share({ files })` (iOS Share Sheet to Files / iCloud Drive / AirDrop) with `<a download>` fallback. Also supports laptop → iPhone roster/card transfer.
- **Full-replace JSON restore**: validates `app === "CheckR"` and `schemaVersion: 1` (and schema integrity) before showing a confirmation dialog displaying the backup timestamp and counts of **Sections**, **Students**, and **Class Sessions**, then runs an atomic full-replace Dexie transaction.
- **Data wipe**: Settings includes double-confirmed **Delete Section** and **Clear All App Data** actions, each prompting the teacher to export a backup first.

---

## 4. iPhone Mobile UI, Ergonomics & Scanning Flow

### Design System (`CheckR iOS`) & Offline Assets
- **Visual language**: Light-mode Apple HIG inset-grouped layout (`#F2F2F7` canvas, `#FFFFFF` inset cards, `1px` `#D1D1D6` hairlines, `#111111` primary chrome/actions, `10px` card/input radii, `8px` control radii, `9999px` pills, PWA `theme_color: #F2F2F7`) paired with the dark `#090D12` optical viewfinder chamber.
- **Restrained semantic accents** (always paired with icons + labels): Attendance / `Present` emerald (`#135D4B` / `#15803D`), **Hall Pass** / `Late` amber (`#B45309`), **Overdue** / `Absent` / errors / destructive actions red (`#C81E1E`), `Excused` cool slate-blue (`#334155` / `#E2E8F0`), and **Unmarked** neutral gray.
- **Typography & icons**: Self-hosted, Workbox-precached `@fontsource/plus-jakarta-sans` (Large Titles & headings), `@fontsource/instrument-sans` (body & controls), and `@fontsource/source-code-pro` (`tabular-nums` for **Scan Codes**, timers, and counts), paired with bundled `lucide-react` SVGs — zero external CDN fetches.
- **Touch targets & safe areas**: Every interactive control enforces `>= 44px` minimum hit area, and headers, bottom tab bars, and native `<dialog>` bottom sheets respect `viewport-fit=cover` + `env(safe-area-inset-top/bottom)`.

### Navigation & Time Formatting Rules
- **Single-URL in-app view state**: Manage active views (`Sections`, `Scanner`, `Roster`, `Passes`, `Printable QR Cards`, `Analytics`, `Settings`) in React state with **no URL hash routing** and **no client-side router**, keeping the iOS `MediaStream` alive across mode switches and preventing standalone PWA camera permission resets.
- **App chrome**:
  - Sticky `52px` top header with the `C` brand badge + tappable active **Section** pill on the left and quick `Analytics` and `Settings` circular icon buttons on the right.
  - Fixed 5-tab iOS bottom bar (`Sections`, `Scanner`, `Roster`, `Passes` with live active-pass count badge turning red on **Overdue**, and `More`).
  - Tapping **`More`** opens a lightweight native `<dialog>` bottom sheet linking to **Printable QR Cards**, **Analytics & CSV Exports**, and **Settings & Backups** without tearing down the live Scanner unless navigating away.
  - Global non-blocking banners (`PwaUpdateBanner`, Home Screen install warning, and 7-day JSON backup reminder) render cleanly below the header and stay hidden on the live `Open` Scanner.
- **Time display**: Render **all** in-app UI and scan feedback timestamps in **12-hour standard time with AM/PM** (`8:04:12 AM` on recorded timestamps, `8:00 AM` on scheduled start times), while storing exact ISO/epoch seconds internally and formatting CSV exports in 24-hour `HH:mm:ss`.

### Open Class Session — Live Scanner (`100dvh` Thumb Deck)
- **Scanner screen** (viewport-locked `100dvh` between the compact `52px` top bar and fixed 5-tab bottom bar, omitting redundant page title and duplicate nav pills so the viewfinder maximizes height even on compact iPhones):
  - **Edge-to-edge optical viewfinder**: `<video autoplay playsinline muted>` (`facingMode: 'environment'` default, `1920×1080` ideal), minimal HUD pills (`<Section or Label> · marked/total` and tappable `Active / Overdue` chip), subtle emerald/amber framing reticle with animated scanline sized for ~20 cm scan distance (with 4-second blur hint), and a bottom-anchored non-shifting confirmation banner directly above the Thumb Deck.
  - **Compact CheckR iOS Thumb Deck**:
    - Full-width color-coded 2-way `Attendance` (emerald) | `Hall Pass` (amber) segmented mode switch that keeps the `MediaStream` alive across switches.
    - Contextual strip: 3-way `Auto (Present/Late)` | `Force Present` | `Force Late` segmented control in `Attendance` mode, or tappable active-pass summary card in `Hall Pass` mode.
    - Thumb action row: `Flip`, `Audio` / `Muted`, and `Manual Lookup`.
- **Roster & Passes views**:
  - **Roster**: Compact iOS inset **Student** rows with summary strip (`Present`, `Late`, `Absent`, `Excused`, `Unmarked`), search (`Student`, **Scan Code**, or `LRN`), status filter pills, active **Hall Pass** indicator, and an inline expandable status + note editor on tap; includes **Class Session** switcher, **Close Session** modal (with per-active-pass resolution), session **Hall Passes** list, `Scan Attendance`, and `Manual` lookup.
  - **Passes**: Non-overlapping **`Active (N)` | `Log (N)`** segmented tabs (defaulting to `Log` on `Closed` **Class Sessions**, with `Log` showing both `Returned` and `Unreturned` passes + edit buttons), live 1-second elapsed timers, **Overdue** red border/badge alerts, 1-tap `Mark Returned`, `+ Issue Hall Pass`, `Scan Hall Pass`, and **Hall Pass** edit/delete sheet.

### Camera Lifecycle & iOS Recovery
- Request Screen Wake Lock (`navigator.wakeLock`) while the Scanner view is active.
- Auto-pause the camera on screen lock or tab switch; provide a 1-tap **Resume Camera** button (or tab switch) to re-acquire the camera and unlock Web Audio via user gesture.
- **Context-aware starting mode**: A newly opened **Class Session** starts in `Attendance` mode; the selected mode remains sticky across screen locks; tapping **Scan Attendance** from Roster opens `Attendance` mode; tapping **Scan Hall Pass** from Passes opens `Hall Pass` mode (never auto-switched on a timer).
- **Flip Camera**: Toggles between `environment` and `user`; horizontally mirrors the `<video>` preview when front-facing while decoding unmirrored frames.
- **Black/frozen frame recovery**: Listen to `document.visibilitychange` (`visible`) and `track.onunmute`; if `track.readyState === 'ended'`, re-acquire `getUserMedia`; otherwise reset `video.srcObject = null`, wait `100ms`, re-attach `stream`, and call `video.play()`.

### Hall Pass Scan Flow & Instant Feedback
- **Automatic Out / Return detection** in `Hall Pass` mode:
  - **Out** (no `Active` **Hall Pass**): capture exact **Time Out**, pause scanning, and open the canonical native `<dialog>` **Pass Reason** bottom sheet (`Restroom`, `Clinic`, `Errand`, `Office/Guidance`, `Other` + optional note), showing any soft `Restroom` concurrency notice and auto-attendance notice, plus **Cancel** to abort accidental scans.
  - **Return** (`Active` **Hall Pass** exists): if elapsed `≥ 30` seconds, log `Returned` with exact **Time Back** immediately (0 extra taps, banner displays elapsed duration and exact return time); if `< 30` seconds since **Time Out**, show a persistent amber *"Just left Xs ago — Mark Returned?"* confirmation guard (`Mark Returned` / `Keep Active`) to prevent lingering-card phantom returns.
- **Feedback, Cooldown & Manual Sheet**:
  - Full-width semantic banners (`green` = logged `Present` / **Hall Pass** started or returned, `amber` = `Late` / auto-attendance / early-return guard, `neutral` = duplicate scan with `X` dismiss, `red` = wrong **Section** or unrecognized QR with direct `Lookup` CTA) + distinct Web Audio synthesized chimes/buzzes (respecting mute toggle) + compact `Undo` button (~5 seconds) on logged scans.
  - **3-second per-Student cooldown** (and 3-second cooldown for unrecognized QR codes) so a lingering card never spams while the next **Student** scans immediately.
  - Native `<dialog>` **Manual** quick-search sheet smart-sorted by active mode (**Unmarked** first in `Attendance`; `Active` **Hall Pass** holders first in `Hall Pass`).

### Secondary Views
- **Sections**: Open **Class Session** summary card (`marked/total`, **Unmarked**, `Active Passes`, `Open Scanner` / `View Roster`), inset-grouped **Section** switcher with per-**Section** active **Student** count and session status, **Section Setup** actions, `New Section` and `Start Class Session` modal sheets, recent **Class Sessions**, and the full active/inactive **Student** roster with `Rename`, `Add Student`, `Bulk Import`, and `Edit Student` (`Transfer`, `Print Replacement Card`, and confirmation-guarded `Regenerate Scan Code`).
- **Printable QR Cards**: CheckR iOS controls, subset search/filter input, live A4 `4 × 5` preview (wide desktop container preserved) with **100% / Actual Size** reminder, direct client-side A4 PDF export (with `#000`/`#fff` vector QR modules and dashed cutting guides), and no 1-tap regeneration buttons on preview tiles.
- **Analytics & CSV Exports**: **Section** switcher, `This Week` / `This Month` / `All Time` + `< Prev / Next >`, 2×2 KPI grid (`Attendance Rate`, `Late Rate` = `Late / (Present + Late)`, `Passes / Session`, `Avg Pass Time`), `Present` / `Late` / `Absent` / `Excused` breakdown, `Overdue` / `Unreturned` counts, all 5 **Pass Reasons** with `% (count)` bars, **Anonymize export** switch, **Export scope** selector, all 4 Excel-safe CSV exports, **Class Session History**, and per-**Student** drilldown sheet.
- **Settings & Data Safety**: Editable **Late Grace Period** and **Overdue** threshold defaults, `Scan Audio Tone` switch, `Preferred Camera` selector, **Anonymize export by default** switch, persistent storage status + request button, `Last backup` timestamp, JSON backup & restore preview modal, **Section** picker for **Delete Section**, and double-confirmed **Clear All App Data**.

---

## 5. Roster Onboarding, Scan Codes & Printable A4 QR Cards

### Roster Onboarding & Duplicate Guard
- Support both a single-**Student** form (`lastName`, `firstName`, optional `studentId`) and bulk paste/CSV import into a **Section** (`Last, First`, `First Last`, or CSV/TSV columns with optional Student ID / LRN).
- Display an editable preview table before saving (allowing manual correction of compound last names) and auto-flag matching names or Student IDs / LRNs already in that **Section** as duplicates (unchecked by default so re-imports never mint duplicate **Scan Codes**).

### Scan Code Format & Lifecycle
- Format: `CHK:<4-char>` using an unambiguous uppercase alphabet (`23456789ABCDEFGHJKMNPQRSTUVWXYZ`, excluding `0/O` and `1/I/L`), unique across all active, inactive, and retired **Scan Codes**.
- Scanner validation: accept only payloads matching `/^CHK:[2-9A-HJ-NP-Z]{4}$/`; treat anything else as an unrecognized QR (red banner + 3-second cooldown). Keeps QR payload at Version 1 (`21×21` modules) with zero PII.
- **Regenerate Scan Code**: requires confirmation on a **Student** profile; immediately moves the old code to `retiredScanCodes[]`, assigns a fresh unique code, preserves all historical **Attendance Records** and **Hall Passes**, and offers a 1-tap **Print Replacement Card** shortcut.

### Printable A4 QR Card Format (`uqr` + PDF)
- Generate preview SVGs with `uqr`: `renderSVG(student.scanCode, { ecc: 'M', border: 4 })` (single compact `<path>` vector, `#000000` on `#ffffff`), and export ready-to-print A4 PDFs using `uqr` `encode()` vector rectangles via `shareOrDownloadFile`.
- **Page layout**: A4 portrait PDF (`210 × 297 mm`, `10 mm` margins), `4 × 5 = 20 cards/page`, card dimensions `47.5 × 55.2 mm`, QR square `39 mm` (clean 15–30 cm scan distance without iPhone Pro macro blur), deduplicated dashed cut lines around every occupied card.
- **Card face**: bold **Student** name (`LAST, First`, up to 2 lines) below the QR code, `<Section> · CHK:XXXX` on the lower-left, subtle `CheckR` mark on the lower-right, and **zero** Student ID / LRN.
- Print-preview header reminds the user to print the exported PDF at **100% / Actual Size**; supports exporting all active **Students** in a **Section** or a selected subset.

---

## 6. In-App Analytics, Session History & CSV Exports

### In-App Analytics & Session History
- **Filters**: active **Section** + period selector: **This Week** (**Monday–Friday** school week, with `< Prev / Next >` week stepping), **This Month** (calendar month with `< Prev / Next >`), or **All Time**.
- **KPIs & Breakdowns**:
  - **Class Sessions** held, attendance rate computed as `(Present + Late) / (Present + Late + Absent)` (`Excused` shown separately; **Unmarked** excluded while a **Class Session** is `Open`), counts of `Present`, `Late`, `Absent`, and `Excused`.
  - Total **Hall Passes**, average duration, **Overdue** count, `Unreturned` count, and **Pass Reason** breakdown.
- **Drilldowns**: tappable per-**Student** summary list (retaining `Inactive` **Students** who have records in the selected period) and tappable **Class Session** history list to inspect or edit past records.

### Four Excel-Safe CSV Exports
- **Encoding & safety**: UTF-8 with BOM (`\uFEFF`), `YYYY-MM-DD` dates, **24-hour `HH:mm:ss`** times, RFC 4180 quoting, and formula-injection neutralization (prefix values starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with `'`).
- **Delivery & naming**: `checkr_<section>_<report>_<period>[_anon].csv` delivered via `navigator.share({ files })` with `<a download>` fallback.
- **Scope & anonymization**: scoped to the active **Section** + period (Single **Class Session**, Week, Month, or All Time), honoring the **"Anonymize export"** toggle (substitutes **Scan Code** for **Student** name and omits Student ID / LRN):
  1. **Attendance Grid CSV**: **Students** × **Class Sessions** (`P`/`L`/`A`/`E`) + right-hand summary columns (`Present`, `Late`, `Absent`, `Excused`, `Attendance %`, `Hall Passes`).
  2. **Attendance Log CSV**: one tidy row per **Attendance Record** (date, session label, **Student** name or **Scan Code**, Student ID / LRN when non-anonymized, **Attendance Status**, recorded time, minutes from `scheduledStartTime`, `entryMethod`, note).
  3. **Hall Pass Log CSV**: one row per **Hall Pass** (date, session label, **Student** name or **Scan Code**, **Time Out**, **Time Back**, duration in minutes, **Pass Reason**, note, `Overdue` flag, **Hall Pass Status**, `entryMethod`).
  4. **Class Session Summary CSV**: one row per **Class Session** with attendance & **Hall Pass** totals plus action-research timing metrics (`Session Opened`, `Session Closed`, `First Scan Time`, `Last Present Scan Time`, `Last Scan Time`, `On-Time Scan Span (sec)`, `QR Count`, `Manual Count`).

---

## 7. Tech Stack, PWA Bundling, Testing & Deployment

### Stack & Libraries
- **Core**: **Vite + React + TypeScript** (`pnpm`, Node 24), **Tailwind CSS v4**, **`lucide-react`**.
- **Persistence**: **`Dexie.js`** + **`dexie-react-hooks`**.
- **QR Scanning**: **`barcode-detector/ponyfill`** backed by **exact-pinned `zxing-wasm/reader`** (no `^` range in `package.json`).
- **QR Generation**: **`uqr`**.
- **PWA**: **`vite-plugin-pwa`** (Workbox `generateSW`, `registerType: 'prompt'`).

### Critical Offline WASM & Service Worker Rules
1. Copy `node_modules/zxing-wasm/dist/reader/zxing_reader.wasm` into `public/wasm/zxing_reader.wasm` during build/postinstall so zero CDN fetches occur.
2. Precache the app shell, icons, manifest, and `/wasm/zxing_reader.wasm` in Workbox `generateSW`.
3. Configure `prepareZXingModule` before instantiating `BarcodeDetector({ formats: ['qr_code'] })`:
   ```ts
   import { prepareZXingModule } from 'zxing-wasm/reader';
   import { BarcodeDetector } from 'barcode-detector/ponyfill';

   prepareZXingModule({
     overrides: {
       locateFile: (path, prefix) =>
         path.endsWith('.wasm') ? `/wasm/${path}` : prefix + path,
     },
   });
   ```
4. Use `registerType: 'prompt'` with an in-app *"Update ready — tap when online"* banner; **never** trigger forced offline `window.location.reload()` (prevents iOS standalone white-screen freeze).
5. Include `public/_headers` setting `Cache-Control: no-cache, no-store, must-revalidate` on `/sw.js`.

### Automated Testing (`Vitest` + `fake-indexeddb`)
- Unit and integration suite covering:
  - **Late Grace Period** & **Attendance Status** classification, duplicate no-op, wrong-**Section** rejection, and `Unmarked` → `Absent` on **Class Session** close.
  - **Hall Pass** `Active`/`Returned`/`Unreturned` transitions, derived **Overdue** threshold, 30-second early-return guard, auto-attendance for **Unmarked**/`Absent` **Students**, and close-time open-pass handling.
  - **Scan Code** generation (alphabet & uniqueness), regex validation, and retirement/regeneration preserving historical records.
  - Dexie CRUD, atomic transactions, and full-replace JSON backup/restore version & integrity validation.
  - All 4 CSV exports (UTF-8 BOM, 24-hour `HH:mm:ss`, Mon–Fri week bounds, **"Anonymize export"**, and formula-injection neutralization).

### Deployment (Cloudflare Pages)
- Connect `JayOverFlow/CheckR` directly in Cloudflare Pages (`pnpm build` → `dist`, Node 24) on the default `*.pages.dev` HTTPS domain (automatic production deploys from `main` + automatic HTTPS preview URLs per branch/PR for real-iPhone testing without a Mac).

---

## 8. Pre-Pilot Real-iPhone Classroom-Lighting Smoke-Test Checklist

Run this 5–10 minute verification on the teacher's actual iPhone against the live Cloudflare Pages HTTPS deployment before Day 1 of the pilot:

- [ ] **1. Install & Standalone Persistence**: Open the `*.pages.dev` HTTPS URL in iOS Safari → tap **Share → Add to Home Screen** → launch CheckR from the Home Screen icon → confirm the non-standalone install warning clears, Settings reports persistent storage status, and (recommended) set **iOS Settings → Safari → Camera** (or Website Settings) to **Allow**.
- [ ] **2. A4 Print Verification**: Print a test A4 `4 × 5` QR card sheet at **100% / Actual Size** → confirm each QR square measures ~`38–40 mm`, dashed cut lines align cleanly, bold `LAST, First` and `<Section> · CHK:XXXX` are crisp, and zero Student ID / LRN appears on the card.
- [ ] **3. Classroom-Lighting Scan Distance & Speed**: Under actual classroom lighting (and through lamination if cards are laminated), open a **Class Session** and scan printed cards from **15–30 cm** → confirm the viewfinder renders inline (not fullscreen), autofocuses sharply without iPhone Pro macro blur, decodes rapidly, plays the Web Audio chime, displays a green banner with **12-hour AM/PM** timestamp, and enforces the 3-second cooldown without duplicate spam.
- [ ] **4. Mode-Switching, Safety Guards & Ergonomics**: Toggle `Attendance` ↔ `Hall Pass` on the Thumb Deck → confirm the live `MediaStream` stays active with zero permission re-prompts; verify **Flip Camera** (mirrored preview, valid decode), **Pass Reason** `<dialog>` sheet (including soft `Restroom` notice and **Cancel**), `< 30s` early-return guard, `≥ 30s` 0-tap instant return, 5-second `Undo`, and `Manual` quick-search sheet.
- [ ] **5. Screen-Lock & App-Switch Camera Recovery**: Lock the iPhone for 10–15 seconds (and switch to another app and back) while on the Scanner → return to CheckR → confirm the camera preview recovers (not black or frozen) and the selected scan mode stayed sticky.
- [ ] **6. True Offline Airplane-Mode Run**: Enable **Airplane Mode**, force-close CheckR from the iOS App Switcher, and relaunch from the Home Screen → confirm the app shell and local `/wasm/zxing_reader.wasm` load offline, scan **Attendance Records** and **Hall Passes**, close the **Class Session** (confirming **Unmarked** → `Absent` and the open-pass close prompt), then force-close and relaunch once more offline to verify all records persist intact.
- [ ] **7. JSON Backup/Restore & CSV Share-Sheet Verification**: Export a JSON backup via the iOS Share Sheet to Files / iCloud Drive; inspect the full-replace restore confirmation dialog (timestamp + counts); export both standard and **"Anonymize export"** CSVs via the iOS Share Sheet and open them in Excel / Numbers / Google Sheets to verify UTF-8 BOM encoding, `YYYY-MM-DD` dates, 24-hour `HH:mm:ss` times, and anonymized **Scan Codes**.
