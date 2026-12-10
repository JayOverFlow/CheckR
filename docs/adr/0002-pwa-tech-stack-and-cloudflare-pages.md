# Vite + React + Dexie offline PWA on Cloudflare Pages

CheckR is a single-teacher, local-only iPhone Home Screen PWA with no Mac hardware available for native iOS builds and spotty classroom Wi-Fi. We decided to build it with **Vite + React + TypeScript** (`pnpm`), **Tailwind CSS v4** with single-URL in-app tab state (no router), **`vite-plugin-pwa`** (Workbox `generateSW`, `registerType: 'prompt'`), **`barcode-detector/ponyfill` + exact-pinned local `zxing-wasm/reader`** for QR scanning, **`uqr`** for printable SVG QR cards, **`Dexie.js`** (`dexie-react-hooks`) over IndexedDB, **`lucide-react`**, and **`Vitest` + `fake-indexeddb`**, deployed via **Cloudflare Pages** direct GitHub integration on `*.pages.dev`.

## Considered Options

- **Preact or Vanilla TypeScript**: Dropped because React's ~45 KB gzipped footprint is negligible beside the locally precached ~1 MiB QR WASM binary, and React keeps mobile sheets, live **Over Time** **Hall Pass** timers, and printable views simpler.
- **`nimiq/qr-scanner` (pure JS)**: Dropped because it has been frozen since November 2022, whereas `zxing-wasm/reader` (ZXing-C++ Wasm) handles poor classroom lighting and glare faster and more reliably.
- **`idb` (thin IndexedDB wrapper)**: Dropped in favor of `Dexie.js` to avoid manual schema migration, cursor queries, and transaction boilerplate across six stores (`sections`, `students`, `classSessions`, `attendanceRecords`, `hallPasses`, `settings`).
- **GitHub Pages (via GitHub Actions)**: Dropped because it forces `/CheckR/` subpath handling across Vite, the PWA manifest, and WASM paths, lacks automatic HTTPS PR preview URLs for testing on a real iPhone without a Mac, and prevents setting `Cache-Control: no-cache` on `/sw.js`.

## Consequences

- `zxing-wasm` must stay pinned to an exact version, with `zxing_reader.wasm` copied into `public/wasm/` during build and precached by the Service Worker so scanning works 100% offline.
- Single-URL in-app tab state (no hash routing) keeps the iOS camera `MediaStream` alive across Attendance ↔ **Hall Pass** switches and avoids standalone PWA camera permission resets.
- Using `registerType: 'prompt'` plus `public/_headers` (`Cache-Control: no-cache, no-store, must-revalidate` on `/sw.js`) avoids iOS Safari's offline `location.reload()` freeze bug and stale Service Worker caching.
- IndexedDB and JSON backup envelopes both carry an explicit `schemaVersion` (`1` initially) so full-replace restores validate compatibility before writing atomically.
- Deployment requires creating a free Cloudflare account and connecting the `JayOverFlow/CheckR` repository once in the Cloudflare Pages dashboard (`pnpm build` → `dist`, Node 24).
