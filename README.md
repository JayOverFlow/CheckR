<div align="center">
  <img src="public/icons/icon-192.png" alt="CheckR icon" width="72" height="72" />
  <h1>CheckR</h1>
  <p>Offline iPhone classroom attendance and hall pass tracker for a single teacher.</p>
</div>

CheckR runs on your iPhone with no internet connection, user accounts, or cloud servers. You print QR **Scan Code** cards for each **Section**, scan **Students** at the door with your phone camera, track **Hall Passes** with live **Overdue** timers, and export spreadsheets for Microsoft Excel whenever you need them.

Every **Section**, **Student**, **Attendance Record**, and **Hall Pass** stays on your device unless you export a backup or CSV report.

## Teacher User Manual

### 1. Install CheckR on your iPhone

Open CheckR from your iPhone Home Screen rather than a regular Safari tab. iOS protects offline storage and camera access for Home Screen apps, and CheckR displays an **Add CheckR to Home Screen** reminder banner whenever you open it in a normal browser tab.

1. Open CheckR in Safari on your iPhone.
2. Tap **Share** at the bottom of Safari.
3. Scroll down, tap **Add to Home Screen**, and tap **Add**.
4. Open CheckR from the new icon on your Home Screen.

> [!IMPORTANT]
> Save a weekly backup file. Because CheckR stores everything on your phone and never uploads data to a server, clearing Safari website data or losing your phone erases your records unless you have a backup.

#### Back up and move data between a laptop and an iPhone

CheckR shows a reminder banner if 7 days pass with new records that have not been backed up. You can also export or restore a backup at any time:

1. Tap **Settings** in the top-right corner (or open **More** and tap **Settings & Backups**).
2. Under **Storage & Backup**, tap **Request Persistent Storage** if the status badge says **Best-Effort** instead of **Persistent**.
3. Tap **Export Full Backup (JSON)** and save the `.json` file to iCloud Drive, Files, AirDrop, or your laptop.
4. To restore on the same iPhone or transfer data from a laptop to your iPhone, open **Settings**, tap **Restore from JSON Backup**, select the `.json` file, and check the preview counts before confirming.

> [!WARNING]
> Restoring a JSON backup replaces all **Sections**, **Students**, **Class Sessions**, and settings currently on that device. Many teachers enter rosters and print cards on a laptop first, export a JSON backup, and restore it onto their iPhone before school starts.

### 2. Set up Sections and Students

Open the **Sections** tab at the bottom of the screen to set up your **Sections** and rosters.

1. Tap **New Section** and enter a name such as `Grade 10 - Rizal`.
2. Tap the **Section** under **Your Sections** to select it, then use **Section Setup** to add **Students**.

To add one **Student** at a time, tap **Add Student to Roster** and enter their Last name, First name, and an optional Student ID / LRN. To add a full roster at once, tap **Bulk Import Students**, paste lines (`Last, First`, `First Last`, or spreadsheet rows with optional IDs) or tap **Choose CSV / TSV** to load a file, review duplicates or edit rows in the preview, and import the checked rows.

CheckR automatically gives each **Student** a short, unique **Scan Code** with no personal information in it.

Tap **Edit** next to any **Student** in **Section Roster** to update their details, mark them **Inactive** for future **Class Sessions**, or **Transfer** them to another **Section** while keeping their past records. If a **Student** loses their card, tap **Regenerate Scan Code** inside that same sheet. Regenerating retires the old **Scan Code** right away so the lost card stops scanning, while keeping all past **Attendance Records** and **Hall Passes**.

### 3. Print A4 QR Scan Code cards

1. Open **More** and tap **Printable QR Cards**.
2. Choose the **Section** you want to print.
3. Keep **All Active** selected to print the full roster, or switch to **Select Subset** to search and check specific **Students**. (If you just regenerated a lost card, tap **Print Replacement Card** in the **Student** editor to jump straight here with that **Student** selected.)
4. Tap **Print PDF (...)** to save or share an A4 portrait PDF with 20 cards per page (4 columns by 5 rows), 4 mm margins, and dashed cutting guides.

> [!TIP]
> Print the PDF at **100% / Actual Size** and turn off "Fit to Page" so each QR square prints at roughly 42 mm wide. Cut along the dashed lines, and laminate the cards or put them in ID sleeves if **Students** will reuse them all term.

### 4. Run a Class Session and scan attendance

Before scanning at the door, open a **Class Session** for the active **Section**:

1. On the **Sections** tab, tap **Open New Class Session**.
2. Check the **Date**, **Scheduled Start** time, and optional **Period / Label** (for example, `Period 2`).
3. Confirm the **Late Grace Period** (default `5` minutes) and **Overdue Threshold** (default `10` minutes), then tap **Open Class Session**.

CheckR opens the **Scanner** tab in **Attendance** mode. Hold a **Student**'s QR card about 20 cm (8 inches) from the camera. Scans within the **Late Grace Period** record `Present`; scans after it record `Late`.

Above the bottom buttons, you can switch between **Auto**, **Force Present**, and **Force Late** if you want every scan in line to receive a specific **Attendance Status**. Tap **Undo** on the confirmation banner within 5 seconds to reverse an accidental scan, tap **Flip** to switch cameras, or tap **Audio** / **Muted** to toggle scan tones. If a **Student** does not have their card, tap **Manual Lookup** (or tap **Manual** on the **Roster** tab) to search by name, **Scan Code**, or ID and tap `Present`, `Late`, `Absent`, or `Excused` with an optional note.

On the **Roster** tab, you can filter **Students** by `All`, `Unmarked`, `Present`, `Late`, `Absent`, or `Excused`, and tap any row to change their **Attendance Status** or add a note.

When the **Class Session** ends, open the **Roster** tab and tap **Close Session**. CheckR marks any active **Student** who is still **Unmarked** as `Absent` using the close time. You can still edit **Attendance Records** and **Hall Passes** on the **Roster** or **Passes** tab after a **Class Session** is closed.

### 5. Track Hall Passes

You can log **Hall Passes** during any Open **Class Session** without leaving the **Scanner** tab.

1. On the **Scanner** tab, switch the mode toggle from **Attendance** to **Hall Pass**.
2. Scan a **Student**'s QR card (or tap **Issue Hall Pass** on the **Passes** tab or inside **Manual Lookup**) to start a pass. Pick a **Pass Reason** (`Restroom`, `Clinic`, `Errand`, `Office/Guidance`, or `Other`) and add an optional note.
3. When the **Student** comes back, scan their card again or tap **Mark Returned** on the **Passes** tab. Their **Hall Pass Status** changes from `Active` to `Returned` with the exact return time and duration.

While issuing a **Hall Pass**, CheckR warns you if other **Students** are already out for `Restroom`. If the **Student** is still **Unmarked** or marked `Absent`, starting a **Hall Pass** also sets their **Attendance Status** to `Present` or `Late` based on the current time.

If you scan the same card within 30 seconds of starting a pass, CheckR treats it as a possible double-scan and asks **Mark Returned?** or **Keep Active** before closing the pass.

The **Passes** tab shows live timers for every `Active` **Hall Pass** and a **Log** view for completed passes. When an `Active` pass exceeds the **Overdue** threshold, its card turns red and the **Passes** tab shows an **Overdue** alert badge. If any **Hall Pass** is still `Active` when you tap **Close Session**, CheckR asks you to choose **Mark Returned Now** or **Leave Unreturned** for each one before closing.

### 6. Review Analytics and export CSV reports

Tap **Analytics** in the top-right corner (or open **More** and tap **Analytics & CSV Exports**) to view trends and download spreadsheets.

Switch between **This Week** (Monday to Friday), **This Month**, and **All Time**, and use the arrow buttons to step through earlier weeks or months. The screen shows Attendance Rate, Late Rate, Passes / Session, Avg Pass Time, **Attendance Status** counts, **Pass Reason** shares, **Class Session** history, and per-**Student** summaries. Tap any **Student** row to inspect their records across each **Class Session**.

Under **CSV Reports**, choose an **Export scope** (the current window or a single **Class Session**) and download any of four Excel-ready reports:

| Report | What it includes |
| --- | --- |
| **Attendance Grid** | `Present`, `Late`, `Absent`, and `Excused` matrix per **Student** and **Class Session** |
| **Attendance Log** | One row per **Attendance Record** with 24-hour timestamps and notes |
| **Hall Pass Log** | Every **Hall Pass** with **Pass Reason**, time out, time back, duration, and **Hall Pass Status** |
| **Session Summary** | Per-**Class Session** attendance counts and timing totals |

Turn on **Anonymize export** before downloading if you need to share data without names or Student IDs. CheckR uses **Scan Codes** instead of personal names, omits Student ID / LRN values, and adds `_anon` to the filename.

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
