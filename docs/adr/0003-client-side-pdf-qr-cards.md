# Zero-dependency client-side A4 PDF for Printable QR Cards

iOS Safari and AirPrint drop thin vertical dashed CSS grid borders and override `@page { size: A4 portrait; margin: 10mm; }` with printer-enforced margins and shrink-to-fit scaling. We decided to replace `window.print()` with a pure-TypeScript, zero-dependency PDF 1.4 vector builder (`src/service/printableCardsPdf.ts`) backed by `uqr`'s `encode()` matrix and delivered via `shareOrDownloadFile` (`navigator.share` on iOS/mobile, `<a download>` on desktop).

## Considered Options

- **CSS `@media print` tweaks (`window.print()`)**: Dropped because iOS `UIPrintPageRenderer` enforces hardware margins and shrink-to-fit scaling regardless of `@page`, making `50.5 × 57.8 mm` card dimensions (4 mm margins) and vertical dashed cutting lines unreliable across AirPrint printers.
- **Third-party PDF library (`jspdf` / `pdf-lib`)**: Dropped to avoid adding ~100–350 KB to the offline PWA bundle when `uqr`'s `encode()` already provides the raw module grid and PDF Type1 built-in fonts (`WinAnsiEncoding`) cover CheckR's Latin roster fields.

## Consequences

- Card names and **Section** labels use PDF Standard 14 Type1 fonts (`Helvetica-Bold`, `Helvetica`, `Courier-Bold`) with `WinAnsiEncoding`; Latin characters and `Ñ`/`ñ` accents render cleanly, while non-Latin scripts (e.g., CJK or Arabic) fall back to diacritic-stripped ASCII or `?` unless a font-embedding library is added later.
- CheckR owns the PDF byte-offset (`xref`) and layout geometry directly in `src/service/printableCardsPdf.ts` instead of maintaining `@media print` overrides in `src/index.css`.
