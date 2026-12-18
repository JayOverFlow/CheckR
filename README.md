<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/icons/checkr-horizontal-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="public/icons/checkr-horizontal-light.svg" />
    <img src="public/icons/checkr-horizontal-light.svg" alt="CheckR" width="240" />
  </picture>
  <p>Offline iPhone classroom attendance and Hall Pass tracker for a single teacher.</p>
</div>

CheckR runs on your iPhone with no internet connection, user accounts, or cloud servers. Navigate across five tabs (`Sections · Roster · Scanner · Passes · Settings`), open **Analytics** from the top-right corner, or swipe right from the left edge of the screen to go back.

You can set up **Sections** and rosters, print A4 QR **Scan Code** cards, scan **Students** at the door with your phone camera, monitor **Hall Passes** against a **Time Limit** with live app-wide **Over Time** alerts, and export formatted Excel (`.xlsx`) reports. Every **Section**, **Student**, **Class Session**, **Attendance Record**, and **Hall Pass** stays on your device unless you export an `.xlsx` workbook or a schema v2 JSON backup.

## Teacher User Manual

### 1. Install CheckR on your iPhone

Open CheckR from your iPhone Home Screen. Regular Safari tabs can drop camera permissions or clear offline data, so CheckR shows an **Add CheckR to Home Screen** reminder whenever you open it in a browser tab.

1. Open CheckR in Safari on your iPhone.
2. Tap **Share** at the bottom of Safari.
3. Scroll down, tap **Add to Home Screen**, and tap **Add**.
4. Open CheckR from the new icon on your Home Screen.

> [!IMPORTANT]
> Save a weekly backup file. Because CheckR stores everything on your phone and never uploads data to a server, clearing Safari website data or losing your phone erases your records unless you have a backup.

#### Move around CheckR

The bottom bar holds five tabs in order: `Sections · Roster · Scanner · Passes · Settings`. Tap the **Section** name in the top-left header to jump back to **Sections**, or tap the **Analytics** chart button in the top-right corner. On secondary screens, swipe right from the left edge of the screen to go back. When you save, edit, transfer, back up, export, or hit an error, a snackbar notice appears at the bottom (including over open sheets). Success notices clear on their own, and error notices include a dismiss button.

#### Back up and configure Settings

Open the **Settings** tab to adjust **Class Session Defaults** (**Late Grace Period**, **Time Limit**, **Scan Audio Tone**, and **Preferred Camera**), open **Tools & Guide** (**Printable QR Cards** and this offline **Teacher User Manual**), switch **Appearance** themes, manage backups, or delete data under **Delete Data**.

Under **Appearance**, switch **Theme** between **Light**, **Dark**, and **Pink** at any time. CheckR defaults to **Light** and saves your choice on that device only, so restoring a JSON backup from another device keeps the current device's theme. Printable QR cards stay black-on-white, and the live camera viewfinder stays dark.

CheckR also shows a banner if 7 days pass with new records that have not been backed up (**Back Up Now** or **Remind Later**). You can export or restore a schema v2 JSON backup at any time:

1. Open the **Settings** tab at the bottom right.
2. Under **Storage & Backup**, tap **Request Persistent Storage** if the **On-Device Storage** badge says **Best-Effort** instead of **Persistent**.
3. Tap **Export Full Backup (JSON)** and save the `.json` file to iCloud Drive, Files, AirDrop, or your laptop.
4. To restore on the same iPhone or move data from a laptop to your iPhone, tap **Restore from JSON Backup**, select the `.json` file, and review the counts before tapping **Replace & Restore**.

> [!WARNING]
> Restoring a JSON backup replaces all **Sections**, **Students**, **Class Sessions**, **Attendance Records**, **Hall Passes**, and settings currently on that device. Many teachers enter rosters and print cards on a laptop first, export a JSON backup, and restore it onto their iPhone before school starts.

### 2. Set up Sections and Students

Open the **Sections** tab at the bottom left to set up your **Sections** and rosters.

1. Tap **New Section** in the top-right corner, enter a name such as `Grade 10 - Rizal`, and optionally set a **Default End Time** (or tap **Clear** to leave it unset).
2. Under **Your Sections**, use the **Section** dropdown switcher to pick a **Section**.
3. Tap the pencil button beside the **Section** dropdown to open **Edit Section** and change the name or **Default End Time** (changes apply to future **Class Sessions** only), or tap **Open New Class Session** directly underneath when you are ready to take attendance.

To add one **Student** at a time under **Section Roster**, tap **Add Student to Roster** and enter their **Last name** and **First name**. Tap **Save & Add Next** to keep adding **Students** in a row, or tap **Save** to close the sheet.

To add a full roster at once, tap **Import Students**. Tap **CSV Template** to download a ready-to-fill spreadsheet with `Last Name` and `First Name` columns for that **Section**, fill in your **Students**, and tap **Choose CSV / TSV** to load the file (or paste `Last, First` or `First Last` lines directly). Check or edit names in the preview, then tap **Import ... Students**. CheckR assigns each **Student** a short, unique **Scan Code** with no personal information.

Tap **Edit** next to any **Student** in **Section Roster** to update their name, tap **Print Replacement Card**, **Mark Inactive for future Class Sessions** (or **Mark Active**), or **Transfer Student** to another **Section** while keeping past records. If a **Student** loses their card, tap **Regenerate Scan Code** in that sheet. Regenerating retires the old **Scan Code** immediately so the lost card stops scanning, while keeping all past **Attendance Records** and **Hall Passes**.

### 3. Print A4 QR Scan Code cards

1. Open the **Settings** tab and under **Tools & Guide** tap **Printable QR Cards** (or tap **Print Replacement Card** inside a **Student**'s editor).
2. Choose the **Section** you want to print.
3. Keep **All Active** selected to print the full roster, or switch to **Select Subset** to search and check specific **Students**.
4. Tap **Print PDF (...)** to save or share an A4 portrait PDF with 20 cards per page (4 columns by 5 rows), 4 mm margins, and dashed cutting guides.

Each card shows the QR code, the **Student**'s name, the **Section** name, and the CheckR icon without printed **Scan Code** text. If you regenerate a **Student**'s **Scan Code**, the old card stops scanning right away and the newly printed card scans normally.

> [!TIP]
> Print the PDF at **100% / Actual Size** and turn off "Fit to Page" so each QR square measures about 42 mm wide. Cut along the dashed lines, and laminate the cards or place them in ID sleeves if **Students** will reuse them all term.

### 4. Run a Class Session and scan attendance

Before scanning at the door, open a **Class Session** for the active **Section**:

1. On the **Sections** tab, tap **Open New Class Session** directly under the **Section** dropdown. If today's **Default End Time** has already passed or a **Class Session** for that **Section** already closed today, CheckR asks you to confirm and lets you tap **Open Without End Time** to continue to **Start Class Session** with **Scheduled End** cleared.
2. Check the **Date** (shown inside the app in `Month DD, YYYY` format, such as `December 10, 2026`), **Scheduled Start** time, optional **Scheduled End** time (pre-filled from the **Section**'s **Default End Time**, with a **Clear** button if you want to close manually), and optional **Period / Label** (for example, `Period 2`). If you enter a new **Scheduled End**, you can check **Save as default end time** to update the **Section** for future **Class Sessions**.
3. Confirm the **Late Grace Period** (default `5` minutes) and **Time Limit** (default `10` minutes), then tap **Open Class Session**.

CheckR opens the **Scanner** tab in **Attendance** mode. Hold a **Student**'s QR card about 20 cm (8 inches) from the camera. Scans within the **Late Grace Period** record `Present`; scans after it record `Late`.

Above the bottom action row, switch between **Auto**, **Force Present**, and **Force Late** if you want every scan in line to receive a specific **Attendance Status**. Tap **Undo** on the confirmation banner within 5 seconds to reverse an accidental scan, tap **Flip** to switch cameras, or tap **Audio** / **Muted** to toggle scan tones. If a **Student** forgot their card, tap **Manual Lookup** to search by name or **Scan Code** and mark `Present`, `Late`, `Absent`, or `Excused` with an optional note.

On the **Roster** tab, filter **Students** by `All`, `Unmarked`, `Present`, `Late`, `Absent`, or `Excused`, search by name or **Scan Code**, or switch **Class Sessions** for that **Section**. While a **Class Session** is `Open`, tap the **Scheduled End** button (or **Set Scheduled End**) under the title to change its end time or tap **Clear** and **Save** to switch back to manual closing. Tap any **Student** row to expand the quick-edit tray, change their **Attendance Status**, or add or edit an attendance note.

If a **Scheduled End** time is set, CheckR closes the **Class Session** automatically when that time arrives (or when you reopen the app after it has passed), marking any **Unmarked** active **Students** as `Absent` and any `Active` **Hall Passes** as `Unreturned` at the **Scheduled End** time. To end a **Class Session** early or resolve `Active` **Hall Passes** yourself, tap **Close Session** on the **Roster** tab. You can still edit **Attendance Records** and **Hall Passes** on the **Roster** or **Passes** tab after a **Class Session** is closed.

### 5. Track Hall Passes

You can log **Hall Passes** during any Open **Class Session** without leaving the **Scanner** tab.

1. On the **Scanner** tab, switch the mode toggle from **Attendance** to **Hall Pass**.
2. Scan a **Student**'s QR card (or tap **Issue Hall Pass** on the **Passes** tab or open **Manual Lookup**) and choose a **Pass Reason** (`Restroom`, `Clinic`, `Errand`, `Office/Guidance`, or `Other`) with an optional note.
3. When the **Student** returns, scan their card again or tap **Mark Returned** on the **Passes** tab. Their **Hall Pass Status** changes from `Active` to `Returned` with the exact return time and duration.

CheckR warns you while issuing a **Hall Pass** if other **Students** are already out for `Restroom`. If the **Student** is still `Unmarked` or marked `Absent`, starting a **Hall Pass** also sets their **Attendance Status** to `Present` or `Late` based on the current time.

If you scan the same card within 30 seconds of starting a pass, CheckR treats it as a possible double-scan and asks **Mark Returned** or **Keep Active** before closing the pass.

The **Passes** tab shows live timers under **Active** and completed passes under **Log**. When an `Active` pass goes past the **Class Session**'s **Time Limit**, its card turns red with an **Over Time** badge, the **Passes** tab badge turns red, and an app-wide **Over Time Hall Pass** alert banner appears at the top of the screen with a **View Passes** button (plus a warning chime when **Scan Audio Tone** is unmuted). If any **Hall Pass** is still `Active` when you tap **Close Session**, CheckR asks you to choose **Mark Returned Now** or **Leave Unreturned** for each one before closing.

### 6. Review Analytics and export Excel reports

Tap the **Analytics** button in the top-right corner of the header to review trends and export Excel (`.xlsx`) spreadsheets.

Switch between **Week** (Monday to Friday), **Month**, **Custom** (**From** and **To** dates), and **All Time**. Use the arrow buttons beside the title to step through earlier or later weeks or months when **Week** or **Month** is selected. If you edit a **Custom** date past the other bound, CheckR keeps **From** on or before **To**. If you have multiple **Sections**, use the **Section** switcher at the top. The screen shows `Attendance Rate`, `Late Rate`, `Passes / Session`, `Avg Pass Time`, **Attendance Breakdown**, **Hall Passes & Pass Reasons**, **Class Session History**, and **Student Summaries**. Tap any **Student** row to inspect their records across each **Class Session** or jump to **Roster**.

Under **Reports**, set **Export scope** to the current window or a **Single Class Session**. Tap **Download Full Report Workbook (.xlsx)** to export one `.xlsx` file with all four sheets as tabs, or tap any individual report row below it. All reports use readable calendar dates and 12-hour AM/PM times, and keep inactive **Students** only when they have **Attendance Records** or **Hall Passes** during that window.

| Report | What it includes |
| --- | --- |
| **Attendance Grid** | Color-coded calendar register (`P`, `L`, `A`, `E`, blank for **Unmarked** in Open **Class Sessions**) with live formulas, daily `Totals (Present)`, and stacked monthly blocks with an **Overall Summary** for multi-month windows |
| **Attendance Log** | One row per **Attendance Record** with readable dates, 12-hour AM/PM recorded times, **Entry Method** (`QR Scan` or `Manual`), color-coded **Attendance Status**, and notes |
| **Hall Pass Log** | Every **Hall Pass** with **Pass Reason**, 12-hour AM/PM time out and time back, duration, **Entry Method**, and flagged **Over Time** and `Unreturned` passes |
| **Session Summary** | Per-**Class Session** `Scheduled Start`, `Scheduled End`, `Session Opened`, `Session Closed`, attendance counts, `Attendance %`, **Hall Pass** counts, and 12-hour AM/PM scan times |

## Developer Quick Setup

CheckR is a static client-side PWA built with React 19, TypeScript, Vite, Tailwind CSS v4, Dexie.js (IndexedDB), `vite-plugin-pwa`, `barcode-detector` with pinned local `zxing-wasm`, `uqr`, and Vitest (`fake-indexeddb`), deployed to Cloudflare Pages.

### Prerequisites

- Node.js (v24 recommended)
- `pnpm`

### Commands

```bash
pnpm install             # Installs dependencies and copies zxing_reader.wasm into public/wasm/
pnpm dev                 # Starts the local Vite development server
pnpm test                # Runs the Vitest test suite
pnpm exec tsc --noEmit   # Checks TypeScript types across the project
pnpm build               # Builds the production PWA bundle in dist/
```
