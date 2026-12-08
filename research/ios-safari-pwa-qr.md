# iOS Safari PWA Camera QR Scanning & Offline Storage Reliability

> **Ticket**: [JayOverFlow/CheckR#2](https://github.com/JayOverFlow/CheckR/issues/2)  
> **Parent Map**: [JayOverFlow/CheckR#1](https://github.com/JayOverFlow/CheckR/issues/1)  
> **Target Context**: Single-teacher, iPhone-operated QR classroom attendance & out-of-room pass MVP (1–2 sections, ~30–80 students), no Mac available for native iOS builds, free static HTTPS hosting, offline-capable for spotty classroom Wi-Fi/cellular.

---

## Executive Summary & Recommendations

Running CheckR as an **offline-first Progressive Web App (PWA)** deployed on free HTTPS static hosting (e.g., Cloudflare Pages, GitHub Pages, or Netlify) and installed on the teacher's iPhone via **Safari → Share → Add to Home Screen** (`display: standalone`) is viable and requires no Mac or App Store pipeline—provided the app designs around specific iOS WebKit quirks.

| Area | Recommendation | Key Caveat / Mitigation |
| :--- | :--- | :--- |
| **Delivery Mode** | **Home Screen PWA** (`display: standalone`) over HTTPS | Exempt from Safari's 7-day tab storage wipe; requires explicit recovery from camera backgrounding & permission resets. |
| **QR Scanner** | **`barcode-detector` (`barcode-detector/ponyfill`)** backed by **`zxing-wasm/reader`** | **Must bundle `zxing_reader.wasm` (~1.04 MiB) locally**, configure `prepareZXingModule({ overrides: { locateFile } })`, and precache it in the Service Worker (default loads from CDN, which fails offline). |
| **Offline Storage** | **IndexedDB** (JSON/records) + **Cache API** (app shell + `.wasm`) + `navigator.storage.persist()` | Never treat iOS local storage as permanent archival storage; include **1-tap CSV export** (via `navigator.share` / iOS Files) and **JSON backup/restore** to protect against >7-day holiday breaks or OS eviction. |
| **QR Card Generator** | **`uqr`** (UnJS) using `renderSVG()` (runner-up: `paulmillr/qr`) | Zero-dependency, single-`<path>` vector SVG for crisp A4/Letter `@media print` card sheets. Encode short IDs (`CHK:01`) at ECC `M`/`Q` printed ≥3.5–5 cm wide so iPhone Pro cameras scan cleanly at 15–30 cm without macro blur. |

---

## 1. Camera `getUserMedia` on iOS Safari vs. Standalone Home Screen PWA

### 1.1 HTTPS / Secure Context Requirement
- `navigator.mediaDevices.getUserMedia()` and Service Workers **strictly require a Secure Context (`https://`)** on iOS (outside `localhost`).
- Free static HTTPS hosts (Cloudflare Pages, GitHub Pages, Netlify, Vercel) satisfy this out of the box with zero Mac/Xcode involvement.
- **Note for local testing without a Mac**: Accessing a local dev server over plain `http://192.168.x.x` from an iPhone will block `getUserMedia` and Service Workers; test on iPhone via an HTTPS preview deploy or HTTPS tunnel.

### 1.2 Safari Tab vs. Standalone Home Screen PWA (`display: standalone`)
Both iOS Safari tabs and Home Screen standalone PWAs support `getUserMedia` (since iOS 13.4+ for standalone PWAs), but standalone mode introduces distinct lifecycle quirks:

1. **Permission Re-Prompting Quirks**
   - While regular Safari persists per-site camera grants reliably across navigations, iOS standalone PWAs can drop transient camera grants when the app is cold-restarted, when the `<video>`/stream context is torn down across hash-based route changes (`/#/scan`), or across certain iOS releases.
   - **Mitigations**:
     - Use History API routing (`pushState`) or single-screen tab state—**avoid hash routing** for scanner views.
     - Keep the camera `MediaStream` alive when switching CheckR modes (e.g., *Attendance Check-In* ↔ *Out-of-Room Pass*) instead of tearing down and re-requesting `getUserMedia` on every mode toggle.
     - Include a one-time setup tip: in **iOS Settings → Safari → Camera** (or per-site Website Settings), set Camera to **Allow** instead of **Ask** to eliminate repeat prompts.

2. **Mandatory `<video>` Attributes & User Gesture**
   - iOS Safari requires a **user gesture** (tap) to reliably initiate camera capture and autoplay without stalls, and strictly requires inline playback attributes:
     ```html
     <video id="scanner-video" autoplay playsinline muted></video>
     ```
   - Omitting `playsinline` causes iOS to hijack the feed into native fullscreen video or display a black rectangle in standalone mode.

3. **Background / Screen-Lock Black-Screen Bug**
   - When the teacher locks their iPhone or switches apps and returns to the standalone PWA, iOS mutes the active `MediaStreamTrack` for privacy. On return, WebKit often reports `track.readyState === 'live'` with no error while rendering a **black or frozen frame**.
   - **Mitigation**: Listen to `document.visibilitychange` and `track.onunmute`. When returning to `visible`, detach and re-attach `srcObject` (or re-acquire `getUserMedia` if `readyState === 'ended'`):
     ```js
     document.addEventListener('visibilitychange', async () => {
       if (document.visibilityState !== 'visible' || !stream) return;
       const [track] = stream.getVideoTracks();
       if (!track || track.readyState === 'ended') {
         await startCamera(); // re-acquire stream
         return;
       }
       video.srcObject = null;
       await new Promise((r) => setTimeout(r, 100));
       video.srcObject = stream;
       await video.play().catch(() => {});
     });
     ```

### 1.3 Autofocus & Close-Focus / Macro Blur Quirk (iPhone Pro Multi-Lens Issue)
- **The Problem**: iPhone 13/14/15/16 Pro models have a large primary "Wide" sensor with a **~15–20 cm minimum focus distance**. Native iOS apps automatically switch to the Ultra Wide lens for macro close-ups, but `getUserMedia` in iOS WebKit does **not** reliably trigger auto-macro switching and **ignores standard WebRTC focus constraints** (`focusMode`, `focusDistance`). Holding a small QR code 5–10 cm from the lens produces an unusable blurry feed.
- **Technical Workarounds (Secondary)**:
  - Requesting `{ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } }` keeps the feed sharp enough to decode QR codes from further away.
  - Applying a moderate `zoom` constraint (e.g., `1.5–2.0`, where supported by `track.getCapabilities().zoom`) encourages the user to hold the phone further back inside the lens's sharp focal range.
  - Since iOS 16.3+, `enumerateDevices()` (post-permission) exposes separate back lenses (e.g., `Back Ultra Wide Camera`), but labels are **localized** by OS language and `deviceId`s rotate—making label-matching brittle as a primary strategy.
- **Best Mitigation for CheckR (Physical + UX Design)**:
  - **Design the printed QR cards so macro focus is never needed.** Keep QR payloads short (e.g., `CHK:001` → Version 1, 21×21 modules) and print each QR code at **3.5–5 cm square**. At that module size, the teacher naturally holds the iPhone **15–30 cm away**, squarely inside every iPhone's sharp autofocus zone—and much faster for scanning a line of students!
  - Draw a clean viewfinder guide sized for ~20 cm scanning distance with a subtle helper cue if no code is detected for a few seconds (*"Hold slightly further back"*).

---

## 2. JavaScript QR Scanning Library Comparison on iOS Safari

iOS Safari **still lacks native `BarcodeDetector` API support**, so every iOS web scanner needs a JavaScript or WebAssembly decoder. Several historically popular JS libraries are now frozen or unmaintained.

### 2.1 Library Comparison Matrix

| Library | Engine / Tech | Approx. Footprint | Maintenance Status | iOS Safari Speed & Reliability | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`barcode-detector`** (`Sec-ant/barcode-detector`, backed by `zxing-wasm`) | **Wasm** (ZXing-C++) + native `BarcodeDetector` pass-through | ~few KB JS + **~1.04 MiB** `.wasm` (`zxing-wasm/reader`) | **Active** | **Excellent** — fast, handles angled/dim/glare codes well | Standard W3C `BarcodeDetector` API. **Requires local `.wasm` bundling for offline PWAs.** |
| **`zxing-wasm/reader`** (direct) | **Wasm** (ZXing-C++) | **~1.04 MiB** `.wasm` (reader only); ~1.46 MiB full | **Active** | **Excellent** — lowest overhead if you don't need the `BarcodeDetector` wrapper | Full control over `tryHarder`, formats (`["QRCode"]`), and frame throttling. |
| **`qr-scanner`** (`nimiq/qr-scanner`) | Pure JS + Web Worker (uses native `BarcodeDetector` when present) | **~16.3 KB gzipped** (~59 KB min; ~5.6 KB gzipped if native) | **Frozen / Stable** (`v1.4.2`, Nov 2022) | **Good** — off-thread Worker avoids UI jank; QR-only | Tiny bundle and built-in camera helper, but no updates since 2022. |
| **`html5-qrcode`** (`mebjas/html5-qrcode`) | Pure JS (bundles ZXing) + opinionated DOM UI | **~105 KB gzipped** (~390 KB min) | **Unmaintained / Maintenance mode** (`v2.3.8`, Apr 2023) | **Moderate** — works, but heavy UI coupling and lingering iOS lifecycle quirks | Avoid for new builds; hard to customize iOS camera lifecycle/recovery cleanly. |
| **`@zxing/browser`** (`+ @zxing/library`) | Pure JS port of ZXing (multi-format) | **~100–110 KB gzipped** (~350–400 KB min) | **Low / Maintenance mode** (occasional tooling upkeep; `v0.2.1`) | **Moderate** — noticeably slower than Wasm on high-res iPhone streams | Multi-format overhead unnecessary for QR-only classroom scanning. |
| **`jsQR`** (`cozmo/jsQR`) | Pure JS (main-thread RGBA scan) | Lightweight (~45 KB min) | **Abandoned** (frozen ~2021) | **Fair to Poor** on high-res video — main-thread decoding janks unless manually downscaled in a Worker | Only suitable for one-off still images, not live classroom scanning. |

### 2.2 Recommendation for CheckR

- **Primary Pick: `barcode-detector` (`barcode-detector/ponyfill`) backed by `zxing-wasm/reader`** (or `zxing-wasm/reader` directly with a thin ~50-line custom `<video>` + `requestAnimationFrame`/throttled canvas loop).
  - **Why**: ZXing-C++ compiled to WebAssembly decodes significantly faster and more reliably under poor classroom fluorescent lighting, slight motion blur, or laminated-card glare than pure-JS decoders. Using a small custom camera controller also gives full control over iOS `playsinline`, `visibilitychange` recovery, continuous-scan cooldown/debouncing (critical so one student isn't logged 5 times per second), and audio/visual feedback.
  - **Conditional Loading**: Use `barcode-detector/ponyfill` only when `'BarcodeDetector' in window` is absent (which is true on iOS Safari), or load `zxing-wasm/reader` consistently so scanning behavior is identical across devices.
- **CRITICAL Offline PWA Bundling Requirement for `zxing-wasm`**:
  - By default, `zxing-wasm` fetches `zxing_reader.wasm` from jsDelivr CDN—which **breaks completely offline**.
  - **Required setup**:
    1. Pin `zxing-wasm` to an exact version in `package.json` (no `^`, so JS wrapper and `.wasm` binary never drift).
    2. Copy `node_modules/zxing-wasm/dist/reader/zxing_reader.wasm` to `public/wasm/zxing_reader.wasm` during build.
    3. Precache `/wasm/zxing_reader.wasm` in the Service Worker during `install` (Cache-First).
    4. Configure `prepareZXingModule` before creating the detector:
       ```js
       import { prepareZXingModule } from 'zxing-wasm/reader';
       import { BarcodeDetector } from 'barcode-detector/ponyfill';

       prepareZXingModule({
         overrides: {
           locateFile: (path, prefix) =>
             path.endsWith('.wasm') ? `/wasm/${path}` : prefix + path,
         },
       });

       const detector = new BarcodeDetector({ formats: ['qr_code'] });
       ```
- **Lean Alternative (if ~1 MiB Wasm precache is undesired)**: `nimiq/qr-scanner` (~16 KB gzipped, built-in Web Worker) works well for clean, high-contrast printed QR codes, at the trade-off of relying on a library last published in November 2022.

---

## 3. Offline Persistence, Storage Eviction & Service Worker Gotchas on iOS Safari

### 3.1 The 7-Day ITP Eviction Cap vs. Home Screen PWA Exemption
- **Standard Safari Tabs (Non-Installed)**: Under Apple's Intelligent Tracking Prevention (ITP), WebKit enforces a **7-day cap on all script-writable storage** (`IndexedDB`, `Cache Storage`, `Service Worker` registrations, `localStorage`, `sessionStorage`). If the user does not interact with the site in Safari for 7 days of Safari use, **all local data is silently wiped**.
- **Installed Home Screen PWAs (`display: standalone`)**:
  - Home Screen web apps run in an isolated container with an **independent usage clock** and are **exempt** from the Safari browser-tab 7-day ITP sweep (WebKit explicitly treats storage deletion of an actively used Home Screen web app as a bug).
  - **Crucial Practical Risk for a School Pilot**: If the teacher does **not open the installed PWA for >7 days** (e.g., during a school break/holiday), or if the iPhone hits **low device storage pressure** (LRU eviction), iOS can still purge script-writable origin data silently.

### 3.2 Safari 17+ Storage Quotas & `navigator.storage.persist()`
- Starting in **Safari 17 / iOS 17** (WebKit's August 2023 *Updates to Storage Policy*), origin storage quotas were massively expanded:
  - Browser apps and Home Screen PWAs can store up to **60% of total disk space per origin** (80% overall across origins), without legacy 1 GB quota pop-up prompts.
  - CheckR's pilot data (30–80 students + a semester of attendance/pass logs) is **well under 5 MB**, so raw quota limits will never be a bottleneck.
- Safari 17+ also added full support for `navigator.storage.estimate()`, `navigator.storage.persisted()`, and `navigator.storage.persist()`.
  - **Best practice**: Call `await navigator.storage.persist()` after launch/install to request persistence, and display persistence status in a subtle diagnostics/settings section.
  - **Caveat**: WebKit grants/enforces persistence conservatively via internal heuristics (e.g., Home Screen installation and engagement). **`navigator.storage.persist()` is a helpful safeguard, NOT an absolute durability guarantee on iOS.**

### 3.3 IndexedDB Reliability on iOS WebKit
- **Use IndexedDB** (with a lightweight wrapper like `idb` or `Dexie`) for all structured data (roster, attendance events, out-of-room passes), **not `localStorage`** (5 MB cap, synchronous main-thread blocking, unavailable in Service Workers).
- **iOS IndexedDB Gotchas**:
  - **Memory-pressure transaction aborts**: Keep transactions short and atomic; wrap writes in `try/catch` (handling `AbortError` / `QuotaExceededError`) and verify writes before showing "Saved".
  - **Avoid large Blobs in IndexedDB**: Store only JSON/text records in IndexedDB; keep static assets and `.wasm` binaries in the **Cache API**.
  - **Safari Private Browsing**: Restricted/ephemeral storage—installing to the Home Screen avoids Private Mode entirely.

### 3.4 Service Worker Gotchas on iOS Safari
1. **`sw.js` Caching ("Stale Prison")**: Serve `sw.js` with `Cache-Control: no-cache, no-store, must-revalidate` so Safari checks for updates cleanly instead of trapping the PWA on an old version.
2. **Offline `window.location.reload()` Freeze Bug**: Calling `location.reload()` programmatically in standalone mode while offline can leave the iOS WebKit view frozen on a blank white screen. Avoid forced page reloads—use client-side state resets/routing and an explicit user-triggered update banner (*"Update ready — tap when online"*).
3. **Precache Everything Needed to Scan Offline**: The Service Worker `install` step must precache HTML, JS, CSS, web manifest, icons, **and `/wasm/zxing_reader.wasm`**.
4. **No Background Sync API**: iOS Safari does not support `BackgroundSync`. Because CheckR's MVP is local-first on one device with manual CSV export, this does not block the MVP—just keep it in mind if server sync is ever added later.

### 3.5 Why Explicit Export & Backup Still Matter for CheckR
For an action-research pilot, losing two weeks of attendance and pass logs over a holiday break or accidental icon deletion would compromise the study. Design CheckR with:
1. **Home Screen Install Gate / Reminder**: Detect `window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true`. If opened in a regular Safari tab, show a prominent banner instructing the teacher to **Add to Home Screen** before collecting real pilot data.
2. **One-Tap CSV Export**: Export attendance and out-of-room logs using `navigator.share({ files: [csvFile] })` (native iOS Share Sheet → save to iCloud Drive / Files / AirDrop / Email) with a standard `<a download>` fallback.
3. **Full JSON Backup & Restore**: One-tap export of the entire IndexedDB state (roster + all logs) plus an import/restore flow, with a gentle weekly reminder (*"Last backup: 6 days ago — Save backup to Files"*).

---

## 4. Lightweight Client-Side QR Code Generation for Printable Sheets

For printing student QR cards (A4 or US Letter), **vector SVG output is strictly superior to Canvas/PNG**: SVGs stay razor-sharp at any print DPI, produce tiny DOM/PDF payloads for 30–80 cards, and require zero image decoding.

### 4.1 Library Comparison Matrix

| Library | Approx. Gzipped Size | Dependencies | SVG Output Quality | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **`uqr`** (`unjs/uqr`) | **Tiny (~3–5 KB)** (tree-shakeable ESM) | **0** | **Optimized single `<path>`** via `renderSVG()` | Modern, universal (browser/Node/edge), clean TS types, ideal for crisp print sheets. |
| **`qr`** (`paulmillr/qr`) | **~5.4 KB** (encoder) | **0** | Clean SVG via `encodeQR(text, 'svg')` | Audited, ultra-lean modern ESM; great runner-up. |
| **`lean-qr`** | Very lean (modular) | **0** | SVG & Canvas + framework wrappers | Good if using React/Vue/Preact bindings directly. |
| **`qrcode-generator`** | ~7 KB | **0** | Table / Canvas / SVG (via `createSvgTag`) | Battle-tested classic; slightly older imperative API. |
| **`qrcode`** (`soldair/node-qrcode`) | Larger (~15–30+ KB depending on bundler) | Several sub-deps | `QRCode.toString(text, { type: 'svg' })` | Heavyweight veteran; good only if Canvas/DataURL/Node CLI features are also needed. |
| **`qrcode.react`** | ~6–8 KB (+ React peer dep) | React | `<QRCodeSVG />` | Fine if already committed to React, but locks generation to React components. |

### 4.2 Recommendation & Printable Sheet Best Practices
- **Primary Pick**: **`uqr`** (`renderSVG(payload, { ecc: 'M', border: 4 })`). Zero dependencies, framework-agnostic, and emits a single compact `<path>` element per student card—80 cards render instantaneously and print cleanly.
- **Physical QR Card Design Rules (Directly Improves iPhone Scan Speed)**:
  - **Short Payload**: Encode compact opaque tokens like `CHK:S01` (or `S01` + short check prefix), **never** long JSON blobs or full student names inside the QR payload. Keeping payloads under ~14 alphanumeric characters produces **Version 1 (21×21 modules)**—the largest, easiest-to-read square blocks possible.
  - **Error Correction**: Use **`M` (15%)** or **`Q` (25%)** so slightly scuffed, creased, or taped student cards still scan cleanly without bloating module density.
  - **Size & Quiet Zone**: Print each QR code at **3.5–5.0 cm square** with at least a **4-module white border** (`border: 4`), pure `#000000` on `#ffffff` (no low-contrast tints or overlaid logos), and the student's **name + section + human-readable ID** directly below the QR code (for manual fallback if a card is lost/damaged).
  - **Print CSS**: Render a dedicated print view using CSS Grid (e.g., 3×4 = 12 cards/page or 2×4 = 8 larger cards/page → 30–80 students fit on 3–7 sheets) with:
    ```css
    @page { size: A4 portrait; margin: 10mm; } /* or Letter toggle */
    @media print {
      .no-print { display: none !important; }
      .qr-card { break-inside: avoid; page-break-inside: avoid; }
    }
    ```
  - Printing works via `window.print()` from any desktop browser (recommended for batch printing/PDF saving) or iOS AirPrint / Save to PDF.

---

## 5. Pre-Pilot Smoke-Test Checklist (On the Teacher's Real iPhone)

Because desktop Chrome DevTools cannot emulate iOS WebKit camera or storage quirks, run this 5-minute check on the actual iPhone before piloting:
1. Open the HTTPS URL in Safari → **Add to Home Screen** → launch from Home Screen (verify standalone mode banner clears).
2. Grant camera permission → verify viewfinder renders inline (not fullscreen) and scans a printed 4 cm test QR card from ~20 cm away under classroom lighting.
3. Lock the iPhone screen for 10 seconds, unlock, and return to the PWA → verify the camera preview recovers (not black/frozen).
4. Toggle **Airplane Mode ON**, force-close the PWA, relaunch from Home Screen → verify app loads offline, scans a card, and saves the log to IndexedDB.
5. Tap **Export CSV** → verify the iOS Share Sheet saves a readable `.csv` file to iOS Files.

---

## Sources

1. **WebKit Storage Policy (Safari 17+ 60% Origin Quota & Storage API)**: WebKit Blog — [Updates to Storage Policy](https://webkit.org/blog/14411/updates-to-storage-policy/) (Aug 2023)
2. **WebKit 7-Day Script-Writable Storage Cap & Home Screen Web App Exemption**: WebKit Blog — [Full Third-Party Cookie Blocking and More](https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/) (Mar 2020)
3. **Storage Persistence API**: MDN / web.dev — [Storage for the web](https://web.dev/articles/storage-for-the-web)
4. **ZXing-C++ WebAssembly Engine**: GitHub — [Sec-ant/zxing-wasm](https://github.com/Sec-ant/zxing-wasm) (and npm `zxing-wasm` for `prepareZXingModule` / `locateFile` offline bundling & ~1.04 MiB reader WASM size)
5. **Barcode Detection API Ponyfill**: GitHub — [Sec-ant/barcode-detector](https://github.com/Sec-ant/barcode-detector)
6. **Lightweight Pure-JS QR Scanner**: GitHub — [nimiq/qr-scanner](https://github.com/nimiq/qr-scanner) (`v1.4.2`, ~16.3 KB gzipped)
7. **Legacy/Maintenance Scanners**: GitHub — [mebjas/html5-qrcode](https://github.com/mebjas/html5-qrcode) (`v2.3.8`, maintenance mode), [zxing-js/browser](https://github.com/zxing-js/browser), [cozmo/jsQR](https://github.com/cozmo/jsQR)
8. **Lightweight SVG QR Generators**: GitHub — [unjs/uqr](https://github.com/unjs/uqr), [paulmillr/qr](https://github.com/paulmillr/qr), [davidje13/lean-qr](https://github.com/davidje13/lean-qr), [soldair/node-qrcode](https://github.com/soldair/node-qrcode)
9. **iOS Safari Camera `getUserMedia` Macro Focus, Standalone Permissions & Backgrounding Quirks**: WebKit Bugzilla & developer field reports (iOS 16.3+ `enumerateDevices` multi-lens exposure, lack of `focusMode`/`focusDistance` in WebKit, `playsinline` requirement, `visibilitychange` `srcObject` re-attach workaround).
