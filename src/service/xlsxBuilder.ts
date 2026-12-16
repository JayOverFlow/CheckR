const textEncoder = new TextEncoder();

// Precompute IEEE 802.3 CRC-32 lookup table once.
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let bit = 0; bit < 8; bit += 1) {
      c = (c & 1) !== 0 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

/** Build an uncompressed (STORE method 0) PKZIP archive. */
export function buildZip(entries: ZipEntry[]): Uint8Array {
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1; // 2026-01-01
  const utf8Flag = 0x0800;

  const prepared = entries.map((entry) => {
    const nameBytes = textEncoder.encode(entry.name);
    return {
      nameBytes,
      data: entry.data,
      crc: crc32(entry.data),
      localHeaderOffset: 0,
    };
  });

  let localTotalSize = 0;
  let centralTotalSize = 0;
  for (const item of prepared) {
    item.localHeaderOffset = localTotalSize;
    localTotalSize += 30 + item.nameBytes.length + item.data.length;
    centralTotalSize += 46 + item.nameBytes.length;
  }

  const out = new Uint8Array(localTotalSize + centralTotalSize + 22);
  const view = new DataView(out.buffer);
  let pos = 0;

  for (const item of prepared) {
    view.setUint32(pos, 0x04034b50, true);
    view.setUint16(pos + 4, 20, true);
    view.setUint16(pos + 6, utf8Flag, true);
    view.setUint16(pos + 8, 0, true);
    view.setUint16(pos + 10, dosTime, true);
    view.setUint16(pos + 12, dosDate, true);
    view.setUint32(pos + 14, item.crc, true);
    view.setUint32(pos + 18, item.data.length, true);
    view.setUint32(pos + 22, item.data.length, true);
    view.setUint16(pos + 26, item.nameBytes.length, true);
    view.setUint16(pos + 28, 0, true);
    pos += 30;

    out.set(item.nameBytes, pos);
    pos += item.nameBytes.length;
    out.set(item.data, pos);
    pos += item.data.length;
  }

  const centralOffset = pos;
  for (const item of prepared) {
    view.setUint32(pos, 0x02014b50, true);
    view.setUint16(pos + 4, 20, true);
    view.setUint16(pos + 6, 20, true);
    view.setUint16(pos + 8, utf8Flag, true);
    view.setUint16(pos + 10, 0, true);
    view.setUint16(pos + 12, dosTime, true);
    view.setUint16(pos + 14, dosDate, true);
    view.setUint32(pos + 16, item.crc, true);
    view.setUint32(pos + 20, item.data.length, true);
    view.setUint32(pos + 24, item.data.length, true);
    view.setUint16(pos + 28, item.nameBytes.length, true);
    view.setUint16(pos + 30, 0, true);
    view.setUint16(pos + 32, 0, true);
    view.setUint16(pos + 34, 0, true);
    view.setUint16(pos + 36, 0, true);
    view.setUint32(pos + 38, 0, true);
    view.setUint32(pos + 42, item.localHeaderOffset, true);
    pos += 46;

    out.set(item.nameBytes, pos);
    pos += item.nameBytes.length;
  }

  view.setUint32(pos, 0x06054b50, true);
  view.setUint16(pos + 4, 0, true);
  view.setUint16(pos + 6, 0, true);
  view.setUint16(pos + 8, prepared.length, true);
  view.setUint16(pos + 10, prepared.length, true);
  view.setUint32(pos + 12, centralTotalSize, true);
  view.setUint32(pos + 16, centralOffset, true);
  view.setUint16(pos + 20, 0, true);

  return out;
}

/** Convert a 1-based column index to an Excel column letter (1 -> A, 27 -> AA). */
export function colIndexToLetter(col: number): string {
  if (!Number.isInteger(col) || col < 1) {
    throw new Error(`Invalid 1-based column index: ${col}`);
  }
  let n = col;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

const INVALID_SHEET_NAME_CHARS_RE = /[\\/?*[\]:]/g;
const INVALID_XML_CONTROL_CHARS_RE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

/** Sanitize a worksheet tab name to Excel's <=31-char and forbidden-character limits. */
export function sanitizeSheetName(
  name: string,
  usedNames: Set<string>,
): string {
  let base = name
    .replace(INVALID_SHEET_NAME_CHARS_RE, ' ')
    .replace(INVALID_XML_CONTROL_CHARS_RE, '')
    .trim()
    .replace(/^'+|'+$/g, '');
  if (!base) {
    base = 'Sheet';
  }
  base = base.slice(0, 31).replace(/'+$/g, '') || 'Sheet';

  let candidate = base;
  let suffix = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    const suffixText = ` (${suffix})`;
    candidate = `${base.slice(0, 31 - suffixText.length)}${suffixText}`;
    suffix += 1;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

function stripIllegalXmlChars(value: string): string {
  return value.replace(INVALID_XML_CONTROL_CHARS_RE, '');
}

function escapeXmlElementText(value: string): string {
  return stripIllegalXmlChars(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\t/g, '&#x9;')
    .replace(/\n/g, '&#xA;')
    .replace(/\r/g, '&#xD;');
}

function escapeXmlAttr(value: string): string {
  return escapeXmlElementText(value)
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export type CellStyleName =
  | 'default'
  | 'bannerTitle'
  | 'bannerMeta'
  | 'monthHeader'
  | 'colHeader'
  | 'colHeaderLeft'
  | 'dayHeader'
  | 'dayHeaderNoSession'
  | 'subTimeHeader'
  | 'summaryHeaderNeutral'
  | 'summaryHeaderPresent'
  | 'summaryHeaderLate'
  | 'summaryHeaderAbsent'
  | 'summaryHeaderExcused'
  | 'dataLeft'
  | 'statusPresent'
  | 'statusLate'
  | 'statusAbsent'
  | 'statusExcused'
  | 'statusBlank'
  | 'noSessionCell'
  | 'summaryNumber'
  | 'summaryPercent'
  | 'totalsLabel'
  | 'totalsNumber'
  | 'totalsSummaryNumber'
  | 'totalsPercent'
  | 'totalsNoSession'
  | 'dataCenter'
  | 'dataNumberGeneral'
  | 'alertCenter'
  | 'warningCenter';

interface StyleDef {
  numFmtId: number;
  fontId: number;
  fillId: number;
  borderId: number;
  horizontal?: 'left' | 'center' | 'right';
  vertical?: 'center' | 'top' | 'bottom';
}

const STYLE_DEFS: Array<[CellStyleName, StyleDef]> = [
  ['default', { numFmtId: 0, fontId: 0, fillId: 0, borderId: 0 }],
  [
    'bannerTitle',
    {
      numFmtId: 0,
      fontId: 2,
      fillId: 2,
      borderId: 0,
      horizontal: 'left',
      vertical: 'center',
    },
  ],
  [
    'bannerMeta',
    {
      numFmtId: 0,
      fontId: 3,
      fillId: 3,
      borderId: 1,
      horizontal: 'left',
      vertical: 'center',
    },
  ],
  [
    'monthHeader',
    {
      numFmtId: 0,
      fontId: 1,
      fillId: 4,
      borderId: 1,
      horizontal: 'center',
      vertical: 'center',
    },
  ],
  [
    'colHeader',
    {
      numFmtId: 0,
      fontId: 1,
      fillId: 4,
      borderId: 2,
      horizontal: 'center',
      vertical: 'center',
    },
  ],
  [
    'colHeaderLeft',
    {
      numFmtId: 0,
      fontId: 1,
      fillId: 4,
      borderId: 2,
      horizontal: 'left',
      vertical: 'center',
    },
  ],
  [
    'dayHeader',
    {
      numFmtId: 0,
      fontId: 1,
      fillId: 4,
      borderId: 2,
      horizontal: 'center',
      vertical: 'center',
    },
  ],
  [
    'dayHeaderNoSession',
    {
      numFmtId: 0,
      fontId: 8,
      fillId: 5,
      borderId: 2,
      horizontal: 'center',
      vertical: 'center',
    },
  ],
  [
    'subTimeHeader',
    {
      numFmtId: 0,
      fontId: 8,
      fillId: 4,
      borderId: 2,
      horizontal: 'center',
      vertical: 'center',
    },
  ],
  [
    'summaryHeaderNeutral',
    {
      numFmtId: 0,
      fontId: 1,
      fillId: 0,
      borderId: 2,
      horizontal: 'center',
      vertical: 'center',
    },
  ],
  [
    'summaryHeaderPresent',
    {
      numFmtId: 0,
      fontId: 4,
      fillId: 6,
      borderId: 2,
      horizontal: 'center',
      vertical: 'center',
    },
  ],
  [
    'summaryHeaderLate',
    {
      numFmtId: 0,
      fontId: 5,
      fillId: 7,
      borderId: 2,
      horizontal: 'center',
      vertical: 'center',
    },
  ],
  [
    'summaryHeaderAbsent',
    {
      numFmtId: 0,
      fontId: 6,
      fillId: 8,
      borderId: 2,
      horizontal: 'center',
      vertical: 'center',
    },
  ],
  [
    'summaryHeaderExcused',
    {
      numFmtId: 0,
      fontId: 7,
      fillId: 9,
      borderId: 2,
      horizontal: 'center',
      vertical: 'center',
    },
  ],
  [
    'dataLeft',
    {
      numFmtId: 0,
      fontId: 0,
      fillId: 0,
      borderId: 1,
      horizontal: 'left',
      vertical: 'center',
    },
  ],
  [
    'statusPresent',
    {
      numFmtId: 0,
      fontId: 4,
      fillId: 6,
      borderId: 1,
      horizontal: 'center',
      vertical: 'center',
    },
  ],
  [
    'statusLate',
    {
      numFmtId: 0,
      fontId: 5,
      fillId: 7,
      borderId: 1,
      horizontal: 'center',
      vertical: 'center',
    },
  ],
  [
    'statusAbsent',
    {
      numFmtId: 0,
      fontId: 6,
      fillId: 8,
      borderId: 1,
      horizontal: 'center',
      vertical: 'center',
    },
  ],
  [
    'statusExcused',
    {
      numFmtId: 0,
      fontId: 7,
      fillId: 9,
      borderId: 1,
      horizontal: 'center',
      vertical: 'center',
    },
  ],
  [
    'statusBlank',
    {
      numFmtId: 0,
      fontId: 0,
      fillId: 0,
      borderId: 1,
      horizontal: 'center',
      vertical: 'center',
    },
  ],
  [
    'noSessionCell',
    {
      numFmtId: 0,
      fontId: 0,
      fillId: 5,
      borderId: 1,
      horizontal: 'center',
      vertical: 'center',
    },
  ],
  [
    'summaryNumber',
    {
      numFmtId: 1,
      fontId: 0,
      fillId: 0,
      borderId: 1,
      horizontal: 'right',
      vertical: 'center',
    },
  ],
  [
    'summaryPercent',
    {
      numFmtId: 164,
      fontId: 0,
      fillId: 0,
      borderId: 1,
      horizontal: 'right',
      vertical: 'center',
    },
  ],
  [
    'totalsLabel',
    {
      numFmtId: 0,
      fontId: 1,
      fillId: 0,
      borderId: 3,
      horizontal: 'left',
      vertical: 'center',
    },
  ],
  [
    'totalsNumber',
    {
      numFmtId: 1,
      fontId: 1,
      fillId: 0,
      borderId: 3,
      horizontal: 'center',
      vertical: 'center',
    },
  ],
  [
    'totalsSummaryNumber',
    {
      numFmtId: 1,
      fontId: 1,
      fillId: 0,
      borderId: 3,
      horizontal: 'right',
      vertical: 'center',
    },
  ],
  [
    'totalsPercent',
    {
      numFmtId: 164,
      fontId: 1,
      fillId: 0,
      borderId: 3,
      horizontal: 'right',
      vertical: 'center',
    },
  ],
  [
    'totalsNoSession',
    {
      numFmtId: 0,
      fontId: 0,
      fillId: 5,
      borderId: 3,
      horizontal: 'center',
      vertical: 'center',
    },
  ],
  [
    'dataCenter',
    {
      numFmtId: 0,
      fontId: 0,
      fillId: 0,
      borderId: 1,
      horizontal: 'center',
      vertical: 'center',
    },
  ],
  [
    'dataNumberGeneral',
    {
      numFmtId: 0,
      fontId: 0,
      fillId: 0,
      borderId: 1,
      horizontal: 'right',
      vertical: 'center',
    },
  ],
  [
    'alertCenter',
    {
      numFmtId: 0,
      fontId: 6,
      fillId: 8,
      borderId: 1,
      horizontal: 'center',
      vertical: 'center',
    },
  ],
  [
    'warningCenter',
    {
      numFmtId: 0,
      fontId: 5,
      fillId: 7,
      borderId: 1,
      horizontal: 'center',
      vertical: 'center',
    },
  ],
];

const STYLE_INDEX_MAP = new Map<CellStyleName, number>(
  STYLE_DEFS.map(([name], index) => [name, index]),
);

function buildStylesXml(): string {
  const cellXfsXml = STYLE_DEFS.map(([, def]) => {
    const attrs = [
      `numFmtId="${def.numFmtId}"`,
      `fontId="${def.fontId}"`,
      `fillId="${def.fillId}"`,
      `borderId="${def.borderId}"`,
      `xfId="0"`,
    ];
    if (def.numFmtId !== 0) attrs.push('applyNumberFormat="1"');
    if (def.fontId !== 0) attrs.push('applyFont="1"');
    if (def.fillId !== 0) attrs.push('applyFill="1"');
    if (def.borderId !== 0) attrs.push('applyBorder="1"');

    if (def.horizontal || def.vertical) {
      attrs.push('applyAlignment="1"');
      const alignAttrs: string[] = [];
      if (def.horizontal) alignAttrs.push(`horizontal="${def.horizontal}"`);
      if (def.vertical) alignAttrs.push(`vertical="${def.vertical}"`);
      return `<xf ${attrs.join(' ')}><alignment ${alignAttrs.join(' ')}/></xf>`;
    }
    return `<xf ${attrs.join(' ')}/>`;
  }).join('');

  // Fills 0 (none) and 1 (gray125) are reserved by OOXML before solid fills.
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1">
    <numFmt numFmtId="164" formatCode="0.0%"/>
  </numFmts>
  <fonts count="9">
    <font><sz val="11"/><color rgb="FF1E293B"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF1E293B"/><name val="Calibri"/></font>
    <font><b/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><sz val="10"/><color rgb="FF475569"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF166534"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF9A3412"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF991B1B"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF1E40AF"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF475569"/><name val="Calibri"/></font>
  </fonts>
  <fills count="10">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E293B"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDCFCE7"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFEDD5"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEE2E2"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDBEAFE"/></patternFill></fill>
  </fills>
  <borders count="4">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left style="thin"><color rgb="FF94A3B8"/></left>
      <right style="thin"><color rgb="FF94A3B8"/></right>
      <top style="thin"><color rgb="FF94A3B8"/></top>
      <bottom style="medium"><color rgb="FF475569"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FF475569"/></top>
      <bottom style="double"><color rgb="FF1E293B"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="${STYLE_DEFS.length}">${cellXfsXml}</cellXfs>
  <cellStyles count="1">
    <cellStyle name="Normal" xfId="0" builtinId="0"/>
  </cellStyles>
</styleSheet>`;
}

export interface XlsxCell {
  value?: string | number;
  formula?: string;
  cachedValue?: string | number;
  style?: CellStyleName;
}

export interface XlsxRow {
  rowNumber: number;
  height?: number;
  cells: Record<number, XlsxCell>;
}

export interface XlsxMerge {
  startRow: number;
  startCol: number;
  endRow: number;
  endCol: number;
}

export interface XlsxSheet {
  name: string;
  columnWidths?: number[];
  rows: XlsxRow[];
  merges?: XlsxMerge[];
}

export interface SheetCanvas {
  rowsMap: Map<number, Record<number, XlsxCell>>;
  rowHeights: Map<number, number>;
  merges: XlsxMerge[];
  colWidths: number[];
}

/** Create a mutable worksheet canvas for assembling rows, heights, merges, and column widths. */
export function createSheetCanvas(colWidths: number[] = []): SheetCanvas {
  return {
    rowsMap: new Map(),
    rowHeights: new Map(),
    merges: [],
    colWidths,
  };
}

/** Materialize a SheetCanvas into an XlsxSheet for workbook serialization. */
export function canvasToXlsxSheet(
  name: string,
  canvas: SheetCanvas,
): XlsxSheet {
  return {
    name,
    columnWidths: canvas.colWidths,
    rows: Array.from(canvas.rowsMap.entries()).map(([rowNumber, cells]) => ({
      rowNumber,
      height: canvas.rowHeights.get(rowNumber),
      cells,
    })),
    merges: canvas.merges,
  };
}

/** Populate a contiguous rectangular range of cells and record a merge when size > 1x1. */
export function setMergedRangeStyle(
  rowsMap: Map<number, Record<number, XlsxCell>>,
  merges: XlsxMerge[],
  startRow: number,
  startCol: number,
  endRow: number,
  endCol: number,
  topLeftCell: XlsxCell,
  fillStyle: CellStyleName,
): void {
  for (let r = startRow; r <= endRow; r += 1) {
    const rowCells = rowsMap.get(r) ?? {};
    for (let c = startCol; c <= endCol; c += 1) {
      rowCells[c] =
        r === startRow && c === startCol ? topLeftCell : { style: fillStyle };
    }
    rowsMap.set(r, rowCells);
  }
  if (endRow > startRow || endCol > startCol) {
    merges.push({ startRow, startCol, endRow, endCol });
  }
}

function renderCellXml(ref: string, cell: XlsxCell): string {
  const styleIdx = cell.style ? (STYLE_INDEX_MAP.get(cell.style) ?? 0) : 0;
  const sAttr = styleIdx > 0 ? ` s="${styleIdx}"` : '';

  if (cell.formula !== undefined) {
    const cleanFormula = cell.formula.startsWith('=')
      ? cell.formula.slice(1)
      : cell.formula;
    const formulaXml = `<f>${escapeXmlElementText(cleanFormula)}</f>`;
    if (typeof cell.cachedValue === 'string') {
      return `<c r="${ref}" t="str"${sAttr}>${formulaXml}<v>${escapeXmlElementText(cell.cachedValue)}</v></c>`;
    }
    if (
      typeof cell.cachedValue === 'number' &&
      Number.isFinite(cell.cachedValue)
    ) {
      return `<c r="${ref}"${sAttr}>${formulaXml}<v>${cell.cachedValue}</v></c>`;
    }
    return `<c r="${ref}"${sAttr}>${formulaXml}</c>`;
  }

  if (typeof cell.value === 'number') {
    if (!Number.isFinite(cell.value)) {
      return `<c r="${ref}"${sAttr}/>`;
    }
    return `<c r="${ref}"${sAttr}><v>${cell.value}</v></c>`;
  }

  if (typeof cell.value === 'string') {
    const stripped = stripIllegalXmlChars(cell.value);
    const needsPreserve = /^\s|\s$/.test(stripped);
    const spaceAttr = needsPreserve ? ' xml:space="preserve"' : '';
    return `<c r="${ref}" t="inlineStr"${sAttr}><is><t${spaceAttr}>${escapeXmlElementText(stripped)}</t></is></c>`;
  }

  return `<c r="${ref}"${sAttr}/>`;
}

function buildWorksheetXml(sheet: XlsxSheet): string {
  const colsXml =
    sheet.columnWidths && sheet.columnWidths.length > 0
      ? `<cols>${sheet.columnWidths
          .map(
            (width, idx) =>
              `<col min="${idx + 1}" max="${idx + 1}" width="${width}" customWidth="1"/>`,
          )
          .join('')}</cols>`
      : '';

  const sortedRows = [...sheet.rows].sort((a, b) => a.rowNumber - b.rowNumber);
  const rowsXml = sortedRows
    .map((row) => {
      const colNumbers = Object.keys(row.cells)
        .map(Number)
        .filter((n) => Number.isInteger(n) && n >= 1)
        .sort((a, b) => a - b);
      if (colNumbers.length === 0) return '';
      const htAttr =
        row.height !== undefined ? ` ht="${row.height}" customHeight="1"` : '';
      const cellsXml = colNumbers
        .map((col) =>
          renderCellXml(
            `${colIndexToLetter(col)}${row.rowNumber}`,
            row.cells[col],
          ),
        )
        .join('');
      return `<row r="${row.rowNumber}"${htAttr}>${cellsXml}</row>`;
    })
    .filter(Boolean)
    .join('');

  const validMerges = (sheet.merges ?? []).filter(
    (m) => m.endRow > m.startRow || m.endCol > m.startCol,
  );
  const mergeCellsXml =
    validMerges.length > 0
      ? `<mergeCells count="${validMerges.length}">${validMerges
          .map(
            (m) =>
              `<mergeCell ref="${colIndexToLetter(m.startCol)}${m.startRow}:${colIndexToLetter(m.endCol)}${m.endRow}"/>`,
          )
          .join('')}</mergeCells>`
      : '';

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews><sheetView workbookViewId="0"/></sheetViews>
  <sheetFormatPr defaultRowHeight="18"/>
  ${colsXml}
  <sheetData>${rowsXml}</sheetData>
  ${mergeCellsXml}
</worksheet>`;
}

export interface BuiltWorkbook {
  bytes: Uint8Array;
  sheetNames: string[];
}

/** Build a complete OOXML .xlsx binary workbook from one or more worksheet definitions. */
export function buildXlsxWorkbook(sheets: XlsxSheet[]): BuiltWorkbook {
  if (sheets.length === 0) {
    throw new Error('Cannot build an .xlsx workbook with zero sheets.');
  }

  const usedNames = new Set<string>();
  const sheetNames = sheets.map((s) => sanitizeSheetName(s.name, usedNames));

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${sheetNames
    .map(
      (_, idx) =>
        `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join('\n  ')}
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${sheetNames
      .map(
        (name, idx) =>
          `<sheet name="${escapeXmlAttr(name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`,
      )
      .join('\n    ')}
  </sheets>
  <calcPr calcId="191029" fullCalcOnLoad="1"/>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheetNames
    .map(
      (_, idx) =>
        `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`,
    )
    .join('\n  ')}
  <Relationship Id="rId${sheetNames.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const entries: ZipEntry[] = [
    { name: '[Content_Types].xml', data: textEncoder.encode(contentTypesXml) },
    { name: '_rels/.rels', data: textEncoder.encode(rootRelsXml) },
    { name: 'xl/workbook.xml', data: textEncoder.encode(workbookXml) },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: textEncoder.encode(workbookRelsXml),
    },
    { name: 'xl/styles.xml', data: textEncoder.encode(buildStylesXml()) },
    ...sheets.map((sheet, idx) => ({
      name: `xl/worksheets/sheet${idx + 1}.xml`,
      data: textEncoder.encode(buildWorksheetXml(sheet)),
    })),
  ];

  return {
    bytes: buildZip(entries),
    sheetNames,
  };
}
