import { encode } from 'uqr';
import { describe, expect, it } from 'vitest';
import {
  buildPrintableCardsPdfFilename,
  renderPrintableCardsPdf,
} from '../src/service/printableCardsPdf.ts';

function decodePdfAscii(bytes: Uint8Array): string {
  return new TextDecoder('ascii').decode(bytes);
}

describe('CheckR Printable Cards PDF Builder', () => {
  it('generates a structurally valid A4 PDF 1.4 document with exact xref byte offsets', () => {
    const pdf = renderPrintableCardsPdf([
      {
        sectionName: 'Grade 10 - Rizal',
        displayName: 'ALVAREZ, Ana',
        scanCode: 'CHK:2A3B',
      },
    ]);

    expect(pdf).toBeInstanceOf(Uint8Array);
    const text = decodePdfAscii(pdf);

    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(text).toContain('/MediaBox [0 0 595.28 841.89]');
    expect(text).toContain('/Type /Pages');
    expect(text).toContain('/Count 1');

    // Verify startxref points to the actual xref table and every in-use entry points to its object header.
    const startXrefMatch = text.match(/startxref\s+(\d+)\s+%%EOF\s*$/);
    expect(startXrefMatch).not.toBeNull();
    const xrefOffset = Number(startXrefMatch![1]);
    expect(text.slice(xrefOffset, xrefOffset + 4)).toBe('xref');

    const xrefSection = text.slice(xrefOffset).split('trailer')[0];
    const entryMatches = [...xrefSection.matchAll(/^(\d{10}) (\d{5}) ([fn]) ?$/gm)];
    expect(entryMatches.length).toBeGreaterThan(4);

    for (const [index, match] of entryMatches.entries()) {
      const offset = Number(match[1]);
      const flag = match[3];
      if (index === 0) {
        expect(flag).toBe('f');
        continue;
      }
      expect(flag).toBe('n');
      expect(text.slice(offset)).toMatch(new RegExp(`^${index} 0 obj\\b`));
    }
  });

  it('rejects empty card lists and paginates at 20 cards per A4 page', () => {
    expect(() => renderPrintableCardsPdf([])).toThrow(
      'Cannot generate PDF with no cards.',
    );

    const cards = Array.from({ length: 21 }, (_, idx) => ({
      sectionName: 'Grade 10 - Rizal',
      displayName: `STUDENT ${idx + 1}, Test`,
      scanCode: `CHK:${String(idx + 2).padStart(4, 'A').slice(0, 4)}`.replace(
        /[^2-9A-HJ-NP-Z:]/g,
        '2',
      ),
    }));

    const text = decodePdfAscii(renderPrintableCardsPdf(cards));
    expect(text).toContain('/Count 2');
    const pageObjects = text.match(/\/Type \/Page\b/g) ?? [];
    expect(pageObjects).toHaveLength(2);
  });

  it('draws deduplicated horizontal and vertical dashed cutting lines with 4mm margins', () => {
    const text = decodePdfAscii(
      renderPrintableCardsPdf([
        {
          sectionName: 'Grade 10 - Rizal',
          displayName: 'ALVAREZ, Ana',
          scanCode: 'CHK:2A3B',
        },
        {
          sectionName: 'Grade 10 - Rizal',
          displayName: 'BAUTISTA, Marco',
          scanCode: 'CHK:3C4D',
        },
      ]),
    );

    // Expect dashed stroke setup and exact 4mm margin coordinates:
    // x0 = 4mm -> 11.34pt, x1 = 54.5mm -> 154.49pt, x2 = 105mm -> 297.64pt
    // y0 = 293mm -> 830.55pt, y1 = 235.2mm -> 666.71pt
    expect(text).toContain('[3 2] 0 d');
    const strokeMatches = text.match(/^\d+\.\d{2} \d+\.\d{2} m \d+\.\d{2} \d+\.\d{2} l S$/gm) ?? [];
    // 2 adjacent cards in row 0 -> 4 horizontal segments + 3 deduplicated vertical segments = 7
    expect(strokeMatches).toHaveLength(7);
    expect(strokeMatches).toContain('11.34 830.55 m 154.49 830.55 l S');
    expect(strokeMatches).toContain('154.49 830.55 m 154.49 666.71 l S');
    expect(strokeMatches).toContain('297.64 830.55 m 297.64 666.71 l S');
  });

  it('renders 42mm vector QR modules matching uqr encode(), wraps names, truncates long sections, and WinAnsi-encodes accents', () => {
    const text = decodePdfAscii(
      renderPrintableCardsPdf([
        {
          sectionName: 'Grade 10 - Jose Rizal Special Science Program',
          displayName: 'PEÑA-DELA CRUZ, Niño Francisco (Jr.)',
          scanCode: 'CHK:2A3B',
        },
      ]),
    );

    // 42mm QR box = 119.06pt at x = 8.25mm (23.39pt), yBottom = 297 - 4 - 2 - 42 = 249mm (705.83pt)
    const qrSizePt = (42 * 72) / 25.4;
    const qrX = (8.25 * 72) / 25.4;
    const qrBottomY = ((297 - 48) * 72) / 25.4;
    expect(text).toContain(
      `1 1 1 rg\n${qrX.toFixed(2)} ${qrBottomY.toFixed(2)} ${qrSizePt.toFixed(2)} ${qrSizePt.toFixed(2)} re f`,
    );

    // Reconstruct the 29x29 QR matrix from PDF black fill rectangles and verify it matches uqr encode()
    const expectedQr = encode('CHK:2A3B', { ecc: 'M', border: 4 });
    const modulePt = qrSizePt / expectedQr.size;
    const blackSection = text.split('0 0 0 rg\n')[1].split('\nQ')[0];
    const rectMatches = [
      ...blackSection.matchAll(
        /^(\d+\.\d{2}) (\d+\.\d{2}) (\d+\.\d{2}) (\d+\.\d{2}) re f$/gm,
      ),
    ];
    expect(rectMatches.length).toBeGreaterThan(0);

    const reconstructed: boolean[][] = Array.from(
      { length: expectedQr.size },
      () => Array(expectedQr.size).fill(false),
    );
    for (const match of rectMatches) {
      const rx = Number(match[1]);
      const ry = Number(match[2]);
      const rw = Number(match[3]);
      const colStart = Math.round((rx - qrX) / modulePt);
      const colSpan = Math.round(rw / modulePt);
      const row = Math.round((qrBottomY + qrSizePt - ry) / modulePt) - 1;
      for (let c = colStart; c < colStart + colSpan; c += 1) {
        reconstructed[row][c] = true;
      }
    }
    expect(reconstructed).toEqual(expectedQr.data);

    // WinAnsi octal escapes for Ñ (\321), ñ (\361), escaped parens, and truncated long Section
    expect(text).toContain('\\321');
    expect(text).toContain('\\361');
    expect(text).toContain('\\(Jr.\\)');
    expect(text).toContain('CHK:2A3B');
    expect(text).toContain('(CheckR) Tj');
    expect(text).toContain('...) Tj');
  });

  it('adds ellipsis on line 2 when a Student name overflows 2 lines and measures accented glyphs accurately', () => {
    const text = decodePdfAscii(
      renderPrintableCardsPdf([
        {
          sectionName: 'ÑOÑO-ÁÉÍÓÚ',
          displayName:
            'DELA CRUZ-VILLANUEVA, Maria Concepcion Guadalupe Evangelista',
          scanCode: 'CHK:2A3B',
        },
      ]),
    );

    // Name wraps to 2 lines and ends line 2 with ellipsis rather than silently dropping words
    const nameMatch = text.match(/\/F1 8\.50 Tf [\d. ]+ Tm \(([^)]+)\) Tj/g) ?? [];
    expect(nameMatch).toHaveLength(2);
    expect(nameMatch[1]).toContain('...) Tj');

    // 'ÑOÑO-ÁÉÍÓÚ' at 6.2pt Helvetica has exact base-glyph widths:
    // N(722)+O(778)+N(722)+O(778)+-(333)+A(667)+E(667)+I(278)+O(778)+U(722) = 6445 -> 6.445 * 6.2 = 39.959pt
    // Inner left = 6.5mm -> 18.425pt; code X = 18.425 + 39.959 = 58.38pt (vs flat 556 -> 52.90pt)
    const codeMatch = text.match(
      /\/F3 6\.20 Tf 1 0 0 1 ([\d.]+) [\d.]+ Tm \(\\267 CHK:2A3B|\/F3 6\.20 Tf 1 0 0 1 ([\d.]+) [\d.]+ Tm \( \\267 CHK:2A3B/,
    );
    expect(codeMatch).not.toBeNull();
    const codeX = Number(codeMatch![1] ?? codeMatch![2]);
    expect(codeX).toBeGreaterThan(58);
  });

  it('builds a clean slugified PDF filename for the Section', () => {
    expect(buildPrintableCardsPdfFilename('Grade 10 - Rizal')).toBe(
      'checkr-qr-cards-grade-10-rizal.pdf',
    );
    expect(buildPrintableCardsPdfFilename('   ')).toBe(
      'checkr-qr-cards-section.pdf',
    );
  });
});
