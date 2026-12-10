import { encode } from 'uqr';
import { slugifySegment } from './analytics.ts';
import type { PrintableCard } from './printableCards.ts';

export type PrintableCardPdfInput = Pick<
  PrintableCard,
  'sectionName' | 'displayName' | 'scanCode'
>;

type PdfFontRole = 'bold' | 'regular';

const FONT_RESOURCE: Record<PdfFontRole, string> = {
  bold: '/F1',
  regular: '/F2',
};

const MM_TO_PT = 72 / 25.4;
const A4_WIDTH_MM = 210;
const A4_HEIGHT_MM = 297;
const MARGIN_MM = 4;
const COLS = 4;
const ROWS = 5;
export const CARDS_PER_PAGE = COLS * ROWS;
const CARD_WIDTH_MM = 50.5;
const CARD_HEIGHT_MM = 57.8;
const CARD_PAD_X_MM = 2.5;
const CARD_PAD_TOP_MM = 2;
const QR_SIZE_MM = 42;
const NAME_GAP_MM = 1.1;
const NAME_FONT_PT = 8.5;
const NAME_LINE_HEIGHT_PT = NAME_FONT_PT * 1.15;
const FOOTER_FONT_PT = 6.2;
const LOGO_SIZE_MM = 3.0;
const FOOTER_GAP_MM = 1.5;

const A4_WIDTH_PT = (A4_WIDTH_MM * MM_TO_PT).toFixed(2);
const A4_HEIGHT_PT = (A4_HEIGHT_MM * MM_TO_PT).toFixed(2);

const WINANSI_EXTENDED: Record<number, number> = {
  0x20ac: 0x80,
  0x201a: 0x82,
  0x0192: 0x83,
  0x201e: 0x84,
  0x2026: 0x85,
  0x2020: 0x86,
  0x2021: 0x87,
  0x02c6: 0x88,
  0x2030: 0x89,
  0x0160: 0x8a,
  0x2039: 0x8b,
  0x0152: 0x8c,
  0x017d: 0x8e,
  0x2018: 0x91,
  0x2019: 0x92,
  0x201c: 0x93,
  0x201d: 0x94,
  0x2022: 0x95,
  0x2013: 0x96,
  0x2014: 0x97,
  0x02dc: 0x98,
  0x2122: 0x99,
  0x0161: 0x9a,
  0x203a: 0x9b,
  0x0153: 0x9c,
  0x017e: 0x9e,
  0x0178: 0x9f,
};

const EXTRA_GLYPH_WIDTHS: Record<number, number> = {
  0x85: 1000,
  0x96: 556,
  0x97: 1000,
  0xb7: 278,
};

// Standard PDF Type1 widths (in 1/1000 em) for ASCII 32..126.
const HELVETICA_WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

const HELVETICA_BOLD_WIDTHS = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

function fmtPt(value: number): string {
  return value.toFixed(2);
}

function toPdfX(xMm: number): number {
  return xMm * MM_TO_PT;
}

function toPdfY(topMm: number): number {
  return (A4_HEIGHT_MM - topMm) * MM_TO_PT;
}

// shortcut: WinAnsi-only encoding falls back to '?' for non-Latin scripts; upgrade to font embedding if CJK/Arabic names are needed.
function toWinAnsiByte(char: string): number {
  const code = char.codePointAt(0) ?? 0x3f;
  if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) {
    return code;
  }
  const extended = WINANSI_EXTENDED[code];
  if (extended !== undefined) return extended;

  const stripped = char.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (stripped.length > 0 && stripped !== char) {
    const baseCode = stripped.codePointAt(0) ?? 0x3f;
    if (
      (baseCode >= 0x20 && baseCode <= 0x7e) ||
      (baseCode >= 0xa0 && baseCode <= 0xff)
    ) {
      return baseCode;
    }
  }
  return 0x3f;
}

function encodeWinAnsiPdfString(text: string): string {
  let out = '(';
  for (const ch of text) {
    const byte = toWinAnsiByte(ch);
    if (byte === 0x28 || byte === 0x29 || byte === 0x5c) {
      out += `\\${String.fromCharCode(byte)}`;
    } else if (byte >= 0x20 && byte <= 0x7e) {
      out += String.fromCharCode(byte);
    } else {
      out += `\\${byte.toString(8).padStart(3, '0')}`;
    }
  }
  return `${out})`;
}

// shortcut: accented Latin glyphs use NFD base-character widths and unmapped symbols default to 556; upgrade to a full AFM table if ligatures/symbols need exact fit.
function measureTextPt(
  text: string,
  font: PdfFontRole,
  fontSizePt: number,
): number {
  const table = font === 'bold' ? HELVETICA_BOLD_WIDTHS : HELVETICA_WIDTHS;
  let total = 0;
  for (const ch of text) {
    const byte = toWinAnsiByte(ch);
    if (byte >= 32 && byte <= 126) {
      total += table[byte - 32];
      continue;
    }
    const extra = EXTRA_GLYPH_WIDTHS[byte];
    if (extra !== undefined) {
      total += extra;
      continue;
    }
    const baseCode = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').codePointAt(0);
    total +=
      baseCode !== undefined && baseCode >= 32 && baseCode <= 126
        ? table[baseCode - 32]
        : 556;
  }
  return (total / 1000) * fontSizePt;
}

function truncateTextToWidth(
  text: string,
  font: PdfFontRole,
  fontSizePt: number,
  maxWidthPt: number,
  forceEllipsis = false,
): string {
  if (!forceEllipsis && measureTextPt(text, font, fontSizePt) <= maxWidthPt) {
    return text;
  }
  const ellipsis = '...';
  if (forceEllipsis && measureTextPt(`${text}${ellipsis}`, font, fontSizePt) <= maxWidthPt) {
    return `${text}${ellipsis}`;
  }
  const chars = Array.from(text);
  while (chars.length > 0) {
    chars.pop();
    const candidate = `${chars.join('').trimEnd()}${ellipsis}`;
    if (measureTextPt(candidate, font, fontSizePt) <= maxWidthPt) {
      return candidate;
    }
  }
  return ellipsis;
}

function wrapLines(
  text: string,
  font: PdfFontRole,
  fontSizePt: number,
  maxWidthPt: number,
  maxLines: number,
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];

  const lines: string[] = [];
  let current = '';

  const pushWord = (word: string) => {
    const candidate = current ? `${current} ${word}` : word;
    if (measureTextPt(candidate, font, fontSizePt) <= maxWidthPt) {
      current = candidate;
      return;
    }
    if (current) {
      lines.push(current);
      current = '';
    }
    if (measureTextPt(word, font, fontSizePt) <= maxWidthPt) {
      current = word;
      return;
    }
    let piece = '';
    for (const ch of word) {
      if (measureTextPt(`${piece}${ch}`, font, fontSizePt) <= maxWidthPt) {
        piece += ch;
      } else {
        if (piece) lines.push(piece);
        piece = ch;
      }
    }
    current = piece;
  };

  for (const word of words) {
    pushWord(word);
  }
  if (current) lines.push(current);

  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = truncateTextToWidth(
    kept[maxLines - 1],
    font,
    fontSizePt,
    maxWidthPt,
    true,
  );
  return kept;
}

function buildCutGuideCommands(cardCount: number): string[] {
  const hKeys = new Set<string>();
  const vKeys = new Set<string>();
  const lines: string[] = ['q', '0.60 w', '[3 2] 0 d', '0.392 0.455 0.545 RG'];

  const emitHorizontal = (row: number, col: number) => {
    const key = `${row}:${col}`;
    if (hKeys.has(key)) return;
    hKeys.add(key);
    const x1 = toPdfX(MARGIN_MM + col * CARD_WIDTH_MM);
    const x2 = toPdfX(MARGIN_MM + (col + 1) * CARD_WIDTH_MM);
    const y = toPdfY(MARGIN_MM + row * CARD_HEIGHT_MM);
    lines.push(`${fmtPt(x1)} ${fmtPt(y)} m ${fmtPt(x2)} ${fmtPt(y)} l S`);
  };

  const emitVertical = (col: number, row: number) => {
    const key = `${col}:${row}`;
    if (vKeys.has(key)) return;
    vKeys.add(key);
    const x = toPdfX(MARGIN_MM + col * CARD_WIDTH_MM);
    const y1 = toPdfY(MARGIN_MM + row * CARD_HEIGHT_MM);
    const y2 = toPdfY(MARGIN_MM + (row + 1) * CARD_HEIGHT_MM);
    lines.push(`${fmtPt(x)} ${fmtPt(y1)} m ${fmtPt(x)} ${fmtPt(y2)} l S`);
  };

  for (let i = 0; i < cardCount; i += 1) {
    const row = Math.floor(i / COLS);
    const col = i % COLS;
    emitHorizontal(row, col);
    emitHorizontal(row + 1, col);
    emitVertical(col, row);
    emitVertical(col + 1, row);
  }

  lines.push('Q');
  return lines;
}

function buildQrCommands(
  scanCode: string,
  cardLeftMm: number,
  cardTopMm: number,
): string[] {
  const qr = encode(scanCode, { ecc: 'M', border: 4 });
  const qrLeftMm = cardLeftMm + (CARD_WIDTH_MM - QR_SIZE_MM) / 2;
  const qrTopMm = cardTopMm + CARD_PAD_TOP_MM;
  const qrX = toPdfX(qrLeftMm);
  const qrBottomY = toPdfY(qrTopMm + QR_SIZE_MM);
  const qrSizePt = QR_SIZE_MM * MM_TO_PT;
  const qrTopY = qrBottomY + qrSizePt;
  const modulePt = qrSizePt / qr.size;

  const lines: string[] = [
    'q',
    '1 1 1 rg',
    `${fmtPt(qrX)} ${fmtPt(qrBottomY)} ${fmtPt(qrSizePt)} ${fmtPt(qrSizePt)} re f`,
    '0 0 0 rg',
  ];

  for (let r = 0; r < qr.size; r += 1) {
    const row = qr.data[r];
    let c = 0;
    while (c < qr.size) {
      if (!row[c]) {
        c += 1;
        continue;
      }
      const start = c;
      while (c < qr.size && row[c]) {
        c += 1;
      }
      const rx = qrX + start * modulePt;
      const ry = qrTopY - (r + 1) * modulePt;
      const rw = (c - start) * modulePt;
      lines.push(
        `${fmtPt(rx)} ${fmtPt(ry)} ${fmtPt(rw)} ${fmtPt(modulePt)} re f`,
      );
    }
  }

  lines.push('Q');
  return lines;
}

/**
 * Emits pure 7-bit ASCII PDF vector commands for the emerald CheckR badge logo
 * (matching `public/favicon.svg`) so brand artwork can be swapped in one place.
 */
function buildCheckRLogoCommands(
  xPt: number,
  bottomYPt: number,
  sizePt: number,
): string[] {
  const scale = sizePt / 64;
  const k = 0.5522847;
  const px = (sx: number) => fmtPt(xPt + sx * scale);
  const py = (sy: number) => fmtPt(bottomYPt + (64 - sy) * scale);

  const roundedRectFill = (
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    sr: number,
  ): string => {
    const x0 = xPt + sx * scale;
    const x1 = xPt + (sx + sw) * scale;
    const yTop = bottomYPt + (64 - sy) * scale;
    const yBot = bottomYPt + (64 - (sy + sh)) * scale;
    const r = sr * scale;
    const rk = r * k;
    return [
      `${fmtPt(x0 + r)} ${fmtPt(yBot)} m`,
      `${fmtPt(x1 - r)} ${fmtPt(yBot)} l`,
      `${fmtPt(x1 - r + rk)} ${fmtPt(yBot)} ${fmtPt(x1)} ${fmtPt(yBot + r - rk)} ${fmtPt(x1)} ${fmtPt(yBot + r)} c`,
      `${fmtPt(x1)} ${fmtPt(yTop - r)} l`,
      `${fmtPt(x1)} ${fmtPt(yTop - r + rk)} ${fmtPt(x1 - r + rk)} ${fmtPt(yTop)} ${fmtPt(x1 - r)} ${fmtPt(yTop)} c`,
      `${fmtPt(x0 + r)} ${fmtPt(yTop)} l`,
      `${fmtPt(x0 + r - rk)} ${fmtPt(yTop)} ${fmtPt(x0)} ${fmtPt(yTop - r + rk)} ${fmtPt(x0)} ${fmtPt(yTop - r)} c`,
      `${fmtPt(x0)} ${fmtPt(yBot + r)} l`,
      `${fmtPt(x0)} ${fmtPt(yBot + r - rk)} ${fmtPt(x0 + r - rk)} ${fmtPt(yBot)} ${fmtPt(x0 + r)} ${fmtPt(yBot)} c`,
      'h f',
    ].join(' ');
  };

  const c2 = 2 * k;
  return [
    'q',
    // Emerald rounded-square badge (#135D4B)
    '0.075 0.365 0.294 rg',
    roundedRectFill(0, 0, 64, 64, 14),
    // Mint corner accents (#A7F3D0)
    '1 J',
    '1 j',
    `${fmtPt(3.5 * scale)} w`,
    '0.655 0.953 0.816 RG',
    '0.655 0.953 0.816 rg',
    `${px(14)} ${py(23)} m ${px(14)} ${py(16)} l ${px(14)} ${py(16 - c2)} ${px(16 - c2)} ${py(14)} ${px(16)} ${py(14)} c ${px(23)} ${py(14)} l S`,
    `${px(41)} ${py(14)} m ${px(48)} ${py(14)} l ${px(48 + c2)} ${py(14)} ${px(50)} ${py(16 - c2)} ${px(50)} ${py(16)} c ${px(50)} ${py(23)} l S`,
    `${px(14)} ${py(41)} m ${px(14)} ${py(48)} l ${px(14)} ${py(48 + c2)} ${px(16 - c2)} ${py(50)} ${px(16)} ${py(50)} c ${px(23)} ${py(50)} l S`,
    roundedRectFill(44, 44, 6, 6, 1.5),
    // White checkmark (#FFFFFF)
    '1 1 1 RG',
    `${fmtPt(6.5 * scale)} w`,
    `${px(21)} ${py(33.5)} m ${px(28.5)} ${py(41)} l ${px(44)} ${py(24.5)} l S`,
    'Q',
  ];
}

function buildCardTextCommands(
  card: PrintableCardPdfInput,
  cardLeftMm: number,
  cardTopMm: number,
): string[] {
  const innerWidthPt = (CARD_WIDTH_MM - 2 * CARD_PAD_X_MM) * MM_TO_PT;
  const innerLeftPt = toPdfX(cardLeftMm + CARD_PAD_X_MM);
  const innerRightPt = toPdfX(cardLeftMm + CARD_WIDTH_MM - CARD_PAD_X_MM);
  const centerXPt = toPdfX(cardLeftMm + CARD_WIDTH_MM / 2);

  const lines: string[] = ['q'];

  const nameLines = wrapLines(
    card.displayName,
    'bold',
    NAME_FONT_PT,
    innerWidthPt,
    2,
  );
  const nameFirstBaselineY =
    toPdfY(cardTopMm + CARD_PAD_TOP_MM + QR_SIZE_MM + NAME_GAP_MM) -
    NAME_FONT_PT * 0.82;
  lines.push('0 0 0 rg');
  for (let i = 0; i < nameLines.length; i += 1) {
    const line = nameLines[i];
    const lineWidth = measureTextPt(line, 'bold', NAME_FONT_PT);
    const x = centerXPt - lineWidth / 2;
    const y = nameFirstBaselineY - i * NAME_LINE_HEIGHT_PT;
    lines.push(
      `BT ${FONT_RESOURCE.bold} ${fmtPt(NAME_FONT_PT)} Tf 1 0 0 1 ${fmtPt(x)} ${fmtPt(y)} Tm ${encodeWinAnsiPdfString(line)} Tj ET`,
    );
  }

  const footerBaselineY = toPdfY(cardTopMm + CARD_HEIGHT_MM - 2.3);
  const logoSizePt = LOGO_SIZE_MM * MM_TO_PT;
  const logoXPt = innerRightPt - logoSizePt;
  const logoBottomYPt = toPdfY(cardTopMm + CARD_HEIGHT_MM - 1.8);

  const sectionBudgetPt = Math.max(
    12,
    innerWidthPt - logoSizePt - FOOTER_GAP_MM * MM_TO_PT,
  );
  const sectionLabel = truncateTextToWidth(
    card.sectionName,
    'regular',
    FOOTER_FONT_PT,
    sectionBudgetPt,
  );

  lines.push('0.204 0.255 0.333 rg');
  lines.push(
    `BT ${FONT_RESOURCE.regular} ${fmtPt(FOOTER_FONT_PT)} Tf 1 0 0 1 ${fmtPt(innerLeftPt)} ${fmtPt(footerBaselineY)} Tm ${encodeWinAnsiPdfString(sectionLabel)} Tj ET`,
  );

  lines.push(...buildCheckRLogoCommands(logoXPt, logoBottomYPt, logoSizePt));

  lines.push('Q');
  return lines;
}

function renderPageStream(pageCards: ReadonlyArray<PrintableCardPdfInput>): string {
  const commands: string[] = [];

  for (let i = 0; i < pageCards.length; i += 1) {
    const row = Math.floor(i / COLS);
    const col = i % COLS;
    const cardLeftMm = MARGIN_MM + col * CARD_WIDTH_MM;
    const cardTopMm = MARGIN_MM + row * CARD_HEIGHT_MM;
    commands.push(
      ...buildQrCommands(pageCards[i].scanCode, cardLeftMm, cardTopMm),
      ...buildCardTextCommands(pageCards[i], cardLeftMm, cardTopMm),
    );
  }

  commands.push(...buildCutGuideCommands(pageCards.length));
  return commands.join('\n');
}

// shortcut: uses string .length for /Length and xref byte offsets, which is exact only while all strings use 7-bit ASCII (enforced by encodeWinAnsiPdfString); switch to TextEncoder byte lengths if raw UTF-8/binary streams are added.
function buildPdfDocument(pageStreams: string[]): Uint8Array {
  const objects: string[] = [];
  const addObject = (body: string): number => {
    objects.push(body);
    return objects.length;
  };

  const catalogId = addObject('');
  const pagesId = addObject('');
  const helveticaBoldId = addObject(
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  );
  const helveticaId = addObject(
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  );

  const pageIds: number[] = [];
  for (const stream of pageStreams) {
    const contentId = addObject(
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    );
    const pageId = addObject(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${A4_WIDTH_PT} ${A4_HEIGHT_PT}] /Resources << /Font << ${FONT_RESOURCE.bold} ${helveticaBoldId} 0 R ${FONT_RESOURCE.regular} ${helveticaId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] =
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  const chunks: string[] = ['%PDF-1.4\n'];
  let byteOffset = chunks[0].length;
  const offsets: number[] = [0];

  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(byteOffset);
    const entry = `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
    chunks.push(entry);
    byteOffset += entry.length;
  }

  const xrefOffset = byteOffset;
  chunks.push(`xref\n0 ${objects.length + 1}\n`);
  chunks.push('0000000000 65535 f \n');
  for (let i = 1; i <= objects.length; i += 1) {
    chunks.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }

  chunks.push(
    `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  );

  return new TextEncoder().encode(chunks.join(''));
}

export function buildPrintableCardsPdfFilename(sectionName: string): string {
  return `checkr-qr-cards-${slugifySegment(sectionName, 'section')}.pdf`;
}

export function renderPrintableCardsPdf(
  cards: ReadonlyArray<PrintableCardPdfInput>,
): Uint8Array {
  if (cards.length === 0) {
    throw new Error('Cannot generate PDF with no cards.');
  }

  const pageStreams: string[] = [];
  for (let i = 0; i < cards.length; i += CARDS_PER_PAGE) {
    pageStreams.push(renderPageStream(cards.slice(i, i + CARDS_PER_PAGE)));
  }
  return buildPdfDocument(pageStreams);
}
