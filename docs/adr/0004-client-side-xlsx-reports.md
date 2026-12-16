# Zero-dependency client-side OOXML (.xlsx) Analytics reports

CheckR exports attendance and **Hall Pass** analytics for teachers to review on laptops or share with administrators and parents offline. We decided to replace flat CSV downloads with styled, human-readable OOXML (`.xlsx`) workbooks generated entirely in the browser via a pure-TypeScript PKZIP (`STORE`) and SpreadsheetML builder (`src/service/xlsxBuilder.ts`), delivered through the existing `shareOrDownloadFile` adapter.

## Considered Options

- **Keep UTF-8 BOM CSV exports**: Dropped because CSV cannot render merged month calendar headers, color-coded **Attendance Status** fills, visual spacer rows/columns, or live `COUNTIF`/`SUM`/`IFERROR` formulas.
- **Third-party spreadsheet libraries (`xlsx`/SheetJS or `exceljs`)**: Dropped because SheetJS's open-source build omits cell fills and styling, while `exceljs` adds heavy bundle weight and Node stream/Buffer shims to an offline PWA whose QR scanner Wasm binary already occupies precache budget.
- **Server-side workbook generation**: Dropped to preserve CheckR's local-only on-device storage guarantee (`docs/adr/0001-local-only-storage.md`) and offline classroom operation.

## Consequences

- Zero new runtime dependencies are added, keeping the offline PWA bundle small and predictable.
- PKZIP uses uncompressed `STORE` (method `0`) with IEEE CRC-32 checksums, producing valid `.xlsx` archives typically well under 50 KB for classroom rosters without requiring a compression dependency.
- CheckR owns OOXML generation directly: stylesheet fills reserve built-in indices `0` (`none`) and `1` (`gray125`), `<mergeCells>` is omitted when empty, all user-supplied text uses XML-escaped `inlineStr` cells (preventing formula injection), and formula cells omit leading `=`, embed cached `<v>` values (`t="str"` empty string for zero-denominator `Attendance %`), and set `fullCalcOnLoad="1"` so desktop Excel, LibreOffice, Apple Numbers, and mobile viewers all render accurately.
