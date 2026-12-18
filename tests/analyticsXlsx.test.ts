import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createCheckRDatabase,
  type CheckRDatabase,
} from '../src/db/database.ts';
import {
  createCheckRService,
  XLSX_MIME_TYPE,
} from '../src/service/index.ts';
import { buildXlsxWorkbook } from '../src/service/xlsxBuilder.ts';

const dbsToClose: CheckRDatabase[] = [];

function makeTestService() {
  const db = createCheckRDatabase(
    `checkr-analytics-xlsx-test-${crypto.randomUUID()}`,
  );
  dbsToClose.push(db);
  return { db, service: createCheckRService(db) };
}

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  while (dbsToClose.length > 0) {
    const db = dbsToClose.pop()!;
    await db.delete();
  }
});

// Independent IEEE 802.3 CRC-32 and PKZIP unpacker for verifying generated .xlsx binaries
function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function unpackZip(bytes: Uint8Array): Map<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8');

  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid ZIP: EOCD signature not found');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const files = new Map<string, string>();

  let cursor = cdOffset;
  for (let idx = 0; idx < totalEntries; idx += 1) {
    const cdSig = view.getUint32(cursor, true);
    if (cdSig !== 0x02014b50) {
      throw new Error(`Invalid ZIP central directory signature at ${cursor}`);
    }
    const method = view.getUint16(cursor + 10, true);
    const expectedCrc = view.getUint32(cursor + 16, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    expect(method).toBe(0);
    expect(compressedSize).toBe(uncompressedSize);

    const name = decoder.decode(
      bytes.subarray(cursor + 46, cursor + 46 + nameLen),
    );
    cursor += 46 + nameLen + extraLen + commentLen;

    const localSig = view.getUint32(localHeaderOffset, true);
    if (localSig !== 0x04034b50) {
      throw new Error(`Invalid local header signature for ${name}`);
    }
    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const data = bytes.subarray(dataStart, dataStart + compressedSize);

    expect(computeCrc32(data)).toBe(expectedCrc);
    files.set(name, decoder.decode(data));
  }

  return files;
}

function getCellXml(sheetXml: string, ref: string): string {
  const escaped = ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = sheetXml.match(
    new RegExp(`<c r="${escaped}"([^>]*)(?:/>|>([\\s\\S]*?)</c>)`),
  );
  if (!match) {
    throw new Error(`Cell ${ref} not found in sheet XML`);
  }
  return match[0];
}

function getCellStyleIndex(cellXml: string): number {
  const match = cellXml.match(/\bs="(\d+)"/);
  return match ? Number(match[1]) : 0;
}

function getCellInlineText(cellXml: string): string {
  const match = cellXml.match(/<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/);
  return match ? match[1] : '';
}

function getStyleFillId(stylesXml: string, xfIndex: number): number {
  const cellXfsMatch = stylesXml.match(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/);
  if (!cellXfsMatch) throw new Error('cellXfs not found');
  const xfs = [...cellXfsMatch[1].matchAll(/<xf\b([^>]*)\/?>/g)];
  const xf = xfs[xfIndex];
  if (!xf) throw new Error(`xf index ${xfIndex} not found`);
  const fillMatch = xf[1].match(/\bfillId="(\d+)"/);
  return fillMatch ? Number(fillMatch[1]) : 0;
}

function getFillsList(stylesXml: string): string[] {
  const fillsMatch = stylesXml.match(/<fills[^>]*>([\s\S]*?)<\/fills>/);
  if (!fillsMatch) throw new Error('fills not found');
  return [...fillsMatch[1].matchAll(/<fill>[\s\S]*?<\/fill>/g)].map((m) => m[0]);
}

describe('CheckR Analytics .xlsx Reports', () => {
  it('exports a valid single-month Attendance Grid .xlsx register with OOXML styles, merges, formulas, cached values, and spacers', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { service } = makeTestService();

    const section = await service.createSection('Grade 10 - Rizal');
    const ana = await service.createStudent({
      sectionId: section.id,
      lastName: 'Reyes',
      firstName: 'Ana',
    });
    const ben = await service.createStudent({
      sectionId: section.id,
      lastName: 'Cruz',
      firstName: 'Ben',
    });
    const cara = await service.createStudent({
      sectionId: section.id,
      lastName: 'Santos',
      firstName: 'Cara',
    });
    await service.createStudent({
      sectionId: section.id,
      lastName: 'Lim',
      firstName: 'Dave',
    });

    // Session 1: Oct 5, 2026 (Closed)
    const s1 = await service.openClassSession({
      sectionId: section.id,
      date: '2026-10-05',
      scheduledStartTime: '08:00',
      label: 'Morning',
      now: new Date(2026, 9, 5, 7, 55, 0),
    });
    await service.recordManualAttendance({
      classSessionId: s1.id,
      studentId: ana.id,
      status: 'Present',
      now: new Date(2026, 9, 5, 8, 1, 0),
    });
    await service.recordManualAttendance({
      classSessionId: s1.id,
      studentId: ben.id,
      status: 'Late',
      now: new Date(2026, 9, 5, 8, 9, 0),
    });
    await service.recordManualAttendance({
      classSessionId: s1.id,
      studentId: cara.id,
      status: 'Excused',
      now: new Date(2026, 9, 5, 8, 10, 0),
    });
    // Dave unmarked -> Absent on close
    await service.confirmHallPassDeparture({
      classSessionId: s1.id,
      studentId: ana.id,
      reason: 'Restroom',
      timeOut: new Date(2026, 9, 5, 8, 15, 0),
      entryMethod: 'qr',
    });
    await service.closeClassSession(s1.id, {
      now: new Date(2026, 9, 5, 8, 45, 0),
    });

    // Session 2: Oct 6, 2026 (Open) — Ana Present, others Unmarked
    const s2 = await service.openClassSession({
      sectionId: section.id,
      date: '2026-10-06',
      scheduledStartTime: '08:00',
      now: new Date(2026, 9, 6, 7, 55, 0),
    });
    await service.recordManualAttendance({
      classSessionId: s2.id,
      studentId: ana.id,
      status: 'Present',
      now: new Date(2026, 9, 6, 8, 0, 30),
    });

    const result = await service.exportAnalyticsReport({
      sectionId: section.id,
      report: 'attendance_grid',
      period: { kind: 'month', year: 2026, month: 10 },
    });

    expect(result.bytes).toBeInstanceOf(Uint8Array);
    expect(result.mimeType).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(result.filename).toBe(
      'checkr_grade-10-rizal_attendance_grid_2026-10.xlsx',
    );
    expect(result.sheetNames).toEqual(['Attendance Grid']);
    expect(result.rowCount).toBe(4);

    const files = unpackZip(result.bytes);
    expect(files.has('[Content_Types].xml')).toBe(true);
    expect(files.has('_rels/.rels')).toBe(true);
    expect(files.has('xl/workbook.xml')).toBe(true);
    expect(files.has('xl/_rels/workbook.xml.rels')).toBe(true);
    expect(files.has('xl/styles.xml')).toBe(true);
    expect(files.has('xl/worksheets/sheet1.xml')).toBe(true);

    const workbookXml = files.get('xl/workbook.xml')!;
    expect(workbookXml).toContain('<sheet name="Attendance Grid"');
    expect(workbookXml).toContain('fullCalcOnLoad="1"');

    const stylesXml = files.get('xl/styles.xml')!;
    const fills = getFillsList(stylesXml);
    expect(fills[0]).toContain('patternType="none"');
    expect(fills[1]).toContain('patternType="gray125"');

    const sheetXml = files.get('xl/worksheets/sheet1.xml')!;

    // Metadata banner (rows 1 & 2)
    expect(getCellInlineText(getCellXml(sheetXml, 'A1'))).toContain(
      'Grade 10 - Rizal',
    );
    expect(getCellInlineText(getCellXml(sheetXml, 'A1'))).toContain(
      'Attendance Grid',
    );
    expect(getCellInlineText(getCellXml(sheetXml, 'A2'))).toContain(
      'October 2026',
    );
    expect(getCellInlineText(getCellXml(sheetXml, 'A2'))).toContain(
      '2 Class Sessions',
    );

    // Month banner merged across 31 days (B4:AF4) and day numbers 1..31 in row 5
    expect(getCellInlineText(getCellXml(sheetXml, 'B4'))).toBe('October 2026');
    expect(sheetXml).toContain('<mergeCell ref="B4:AF4"/>');
    expect(getCellXml(sheetXml, 'B5')).toContain('<v>1</v>');
    expect(getCellXml(sheetXml, 'AF5')).toContain('<v>31</v>');

    // Spacer column AG (col 33), Summary headers AH..AM (cols 34..39)
    expect(sheetXml).not.toContain('<c r="AG5"');
    expect(getCellInlineText(getCellXml(sheetXml, 'AH5'))).toBe('Present');
    expect(getCellInlineText(getCellXml(sheetXml, 'AI5'))).toBe('Late');
    expect(getCellInlineText(getCellXml(sheetXml, 'AJ5'))).toBe('Absent');
    expect(getCellInlineText(getCellXml(sheetXml, 'AK5'))).toBe('Excused');
    expect(getCellInlineText(getCellXml(sheetXml, 'AL5'))).toBe('Attendance %');
    expect(getCellInlineText(getCellXml(sheetXml, 'AM5'))).toBe('Hall Passes');

    // Only Present, Late, Absent, Excused summary headers have color fills (> 1);
    // Attendance %, Hall Passes headers and numeric cells below have fillId 0 (uncolored).
    const presentHeaderFill = getStyleFillId(
      stylesXml,
      getCellStyleIndex(getCellXml(sheetXml, 'AH5')),
    );
    const lateHeaderFill = getStyleFillId(
      stylesXml,
      getCellStyleIndex(getCellXml(sheetXml, 'AI5')),
    );
    const absentHeaderFill = getStyleFillId(
      stylesXml,
      getCellStyleIndex(getCellXml(sheetXml, 'AJ5')),
    );
    const excusedHeaderFill = getStyleFillId(
      stylesXml,
      getCellStyleIndex(getCellXml(sheetXml, 'AK5')),
    );
    expect(presentHeaderFill).toBeGreaterThan(1);
    expect(lateHeaderFill).toBeGreaterThan(1);
    expect(absentHeaderFill).toBeGreaterThan(1);
    expect(excusedHeaderFill).toBeGreaterThan(1);
    expect(
      new Set([
        presentHeaderFill,
        lateHeaderFill,
        absentHeaderFill,
        excusedHeaderFill,
      ]).size,
    ).toBe(4);

    expect(
      getStyleFillId(stylesXml, getCellStyleIndex(getCellXml(sheetXml, 'AL5'))),
    ).toBe(0);
    expect(
      getStyleFillId(stylesXml, getCellStyleIndex(getCellXml(sheetXml, 'AM5'))),
    ).toBe(0);

    // Alphabetical students start at Row 6:
    // Row 6: Cruz, Ben (Oct 5 = F6 'L', Oct 6 = G6 blank Unmarked)
    // Row 7: Lim, Dave (Oct 5 = F7 'A', Oct 6 = G7 blank Unmarked)
    // Row 8: Reyes, Ana (Oct 5 = F8 'P', Oct 6 = G8 'P')
    // Row 9: Santos, Cara (Oct 5 = F9 'E', Oct 6 = G9 blank Unmarked -> 0 denominator for Attendance %)
    expect(getCellInlineText(getCellXml(sheetXml, 'A6'))).toBe('Cruz, Ben');
    expect(getCellInlineText(getCellXml(sheetXml, 'A7'))).toBe('Lim, Dave');
    expect(getCellInlineText(getCellXml(sheetXml, 'A8'))).toBe('Reyes, Ana');
    expect(getCellInlineText(getCellXml(sheetXml, 'A9'))).toBe('Santos, Cara');

    // Lightly shaded blank column on no-session day (Oct 1 = B6)
    const noSessionFill = getStyleFillId(
      stylesXml,
      getCellStyleIndex(getCellXml(sheetXml, 'B6')),
    );
    expect(noSessionFill).toBeGreaterThan(1);

    // Status codes & matching color fills
    const anaOct5 = getCellXml(sheetXml, 'F8');
    const benOct5 = getCellXml(sheetXml, 'F6');
    const daveOct5 = getCellXml(sheetXml, 'F7');
    const caraOct5 = getCellXml(sheetXml, 'F9');
    expect(getCellInlineText(anaOct5)).toBe('P');
    expect(getCellInlineText(benOct5)).toBe('L');
    expect(getCellInlineText(daveOct5)).toBe('A');
    expect(getCellInlineText(caraOct5)).toBe('E');
    expect(getStyleFillId(stylesXml, getCellStyleIndex(anaOct5))).toBe(
      presentHeaderFill,
    );
    expect(getStyleFillId(stylesXml, getCellStyleIndex(benOct5))).toBe(
      lateHeaderFill,
    );
    expect(getStyleFillId(stylesXml, getCellStyleIndex(daveOct5))).toBe(
      absentHeaderFill,
    );
    expect(getStyleFillId(stylesXml, getCellStyleIndex(caraOct5))).toBe(
      excusedHeaderFill,
    );

    // Unmarked in Open session (Oct 6 = G6 for Ben) is blank
    expect(getCellInlineText(getCellXml(sheetXml, 'G6'))).toBe('');

    // Student numeric summary cells are neutral (fillId 0) and use formulas without leading '=' + cached <v>
    const anaPresentCell = getCellXml(sheetXml, 'AH8');
    expect(getStyleFillId(stylesXml, getCellStyleIndex(anaPresentCell))).toBe(0);
    expect(anaPresentCell).toContain('<f>COUNTIF(B8:AF8,"P")</f>');
    expect(anaPresentCell).toContain('<v>2</v>');
    expect(anaPresentCell).not.toContain('<f>=');

    const anaRateCell = getCellXml(sheetXml, 'AL8');
    expect(anaRateCell).toContain(
      '<f>IFERROR((AH8+AI8)/(AH8+AI8+AJ8),"")</f>',
    );
    expect(anaRateCell).toContain('<v>1</v>');

    const anaPassCell = getCellXml(sheetXml, 'AM8');
    expect(anaPassCell).toContain('<v>1</v>');

    // Zero-denominator Attendance % for Santos, Cara (row 9: 0 P, 0 L, 0 A, 1 E)
    const caraRateCell = getCellXml(sheetXml, 'AL9');
    expect(caraRateCell).toContain('t="str"');
    expect(caraRateCell).toContain('<v></v>');

    // Spacer row 10, Totals (Present) at row 11
    expect(sheetXml).not.toContain('<row r="10"');
    expect(getCellInlineText(getCellXml(sheetXml, 'A11'))).toBe(
      'Totals (Present)',
    );
    const oct5Total = getCellXml(sheetXml, 'F11');
    expect(oct5Total).toContain('<f>COUNTIF(F6:F9,"P")</f>');
    expect(oct5Total).toContain('<v>1</v>');

    const oct6Total = getCellXml(sheetXml, 'G11');
    expect(oct6Total).toContain('<f>COUNTIF(G6:G9,"P")</f>');
    expect(oct6Total).toContain('<v>1</v>');

    const grandPresentTotal = getCellXml(sheetXml, 'AH11');
    expect(grandPresentTotal).toContain('<f>SUM(AH6:AH9)</f>');
    expect(grandPresentTotal).toContain('<v>2</v>');

    const grandRateTotal = getCellXml(sheetXml, 'AL11');
    expect(grandRateTotal).toContain(
      '<f>IFERROR((AH11+AI11)/(AH11+AI11+AJ11),"")</f>',
    );
    // 2 P + 1 L out of 2 P + 1 L + 1 A = 3 / 4 = 0.75
    expect(grandRateTotal).toContain('<v>0.75</v>');

    const grandPassTotal = getCellXml(sheetXml, 'AM11');
    expect(grandPassTotal).toContain('<f>SUM(AM6:AM9)</f>');
    expect(grandPassTotal).toContain('<v>1</v>');
  });

  it('expands multi-session dates into 12-hour AM/PM sub-columns while keeping single-session dates as day numbers, and supports Single Class Session export', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { service } = makeTestService();

    const section = await service.createSection('Grade 11 - Newton');
    const ana = await service.createStudent({
      sectionId: section.id,
      lastName: 'Alvarez',
      firstName: 'Ana',
    });
    const ben = await service.createStudent({
      sectionId: section.id,
      lastName: 'Bautista',
      firstName: 'Ben',
    });

    // Two sessions on Monday 2026-09-07: 08:00 and 13:30
    const amSession = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-07',
      scheduledStartTime: '08:00',
      label: 'Morning',
      now: new Date(2026, 8, 7, 7, 55, 0),
    });
    await service.recordManualAttendance({
      classSessionId: amSession.id,
      studentId: ana.id,
      status: 'Present',
      now: new Date(2026, 8, 7, 8, 0, 0),
    });
    await service.closeClassSession(amSession.id, {
      now: new Date(2026, 8, 7, 9, 0, 0),
    });

    const pmSession = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-07',
      scheduledStartTime: '13:30',
      label: 'Afternoon',
      now: new Date(2026, 8, 7, 13, 25, 0),
    });
    await service.recordManualAttendance({
      classSessionId: pmSession.id,
      studentId: ana.id,
      status: 'Late',
      now: new Date(2026, 8, 7, 13, 40, 0),
    });
    await service.closeClassSession(pmSession.id, {
      now: new Date(2026, 8, 7, 14, 30, 0),
    });

    // One session on Tuesday 2026-09-08: 09:00
    const tueSession = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-08',
      scheduledStartTime: '09:00',
      now: new Date(2026, 8, 8, 8, 55, 0),
    });
    await service.recordManualAttendance({
      classSessionId: tueSession.id,
      studentId: ben.id,
      status: 'Present',
      now: new Date(2026, 8, 8, 9, 0, 0),
    });
    await service.closeClassSession(tueSession.id, {
      now: new Date(2026, 8, 8, 10, 0, 0),
    });

    const weekResult = await service.exportAnalyticsReport({
      sectionId: section.id,
      report: 'attendance_grid',
      period: { kind: 'week', referenceDate: '2026-09-07' },
    });
    expect(weekResult.mimeType).toBe(XLSX_MIME_TYPE);
    const weekFiles = unpackZip(weekResult.bytes);
    const weekSheet = weekFiles.get('xl/worksheets/sheet1.xml')!;

    // 5 days (Sep 7..11), with Sep 7 split into 2 cols (B, C) -> 6 calendar cols (B..G)
    expect(weekSheet).toContain('<mergeCell ref="B4:G4"/>');
    expect(weekSheet).toContain('<mergeCell ref="B5:C5"/>');
    expect(getCellXml(weekSheet, 'B5')).toContain('<v>7</v>');
    expect(getCellInlineText(getCellXml(weekSheet, 'B6'))).toBe('8:00 AM');
    expect(getCellInlineText(getCellXml(weekSheet, 'C6'))).toBe('1:30 PM');
    expect(weekSheet).not.toContain('08:00');
    expect(weekSheet).not.toContain('13:30');

    // Single-session Tuesday Sep 8 (D5:D6 merged vertically) shows only day number 8
    expect(weekSheet).toContain('<mergeCell ref="D5:D6"/>');
    expect(getCellXml(weekSheet, 'D5')).toContain('<v>8</v>');

    // Student rows start at Row 7; Ana (Alvarez, Ana): Sep 7 AM = P, Sep 7 PM = L, Sep 8 = A
    expect(getCellInlineText(getCellXml(weekSheet, 'A7'))).toBe('Alvarez, Ana');
    expect(getCellInlineText(getCellXml(weekSheet, 'B7'))).toBe('P');
    expect(getCellInlineText(getCellXml(weekSheet, 'C7'))).toBe('L');
    expect(getCellInlineText(getCellXml(weekSheet, 'D7'))).toBe('A');

    // Single Class Session export for pmSession only
    const singleResult = await service.exportAnalyticsReport({
      sectionId: section.id,
      report: 'attendance_grid',
      period: { kind: 'session', classSessionId: pmSession.id },
    });
    expect(singleResult.filename).toBe(
      'checkr_grade-11-newton_attendance_grid_session-2026-09-07-afternoon.xlsx',
    );
    const singleFiles = unpackZip(singleResult.bytes);
    const singleSheet = singleFiles.get('xl/worksheets/sheet1.xml')!;
    expect(getCellInlineText(getCellXml(singleSheet, 'A2'))).toContain(
      'September 7, 2026 · 1:30 PM (Afternoon)',
    );
    expect(getCellInlineText(getCellXml(singleSheet, 'A2'))).toContain(
      '1 Class Session',
    );
    // Only 1 calendar column (B), spacer at C, Present at D
    expect(getCellXml(singleSheet, 'B5')).toContain('<v>7</v>');
    expect(getCellInlineText(getCellXml(singleSheet, 'D5'))).toBe('Present');
    expect(getCellInlineText(getCellXml(singleSheet, 'B6'))).toBe('L');
  });

  it('retains inactive Students only with records, preserves alphabetical order, neutralizes formula/control-char text via inlineStr, and omits empty mergeCells', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { service } = makeTestService();

    const section = await service.createSection('Grade 12 - Curie');
    const evilStudent = await service.createStudent({
      sectionId: section.id,
      lastName: '=CMD("calc")',
      firstName: 'Ana\tMid\r\u0000End',
    });
    const inactiveWithPass = await service.createStudent({
      sectionId: section.id,
      lastName: 'Zebra @SUM(A1)',
      firstName: 'Ben',
    });
    const inactiveNoRecord = await service.createStudent({
      sectionId: section.id,
      lastName: 'Dropped',
      firstName: 'Ghost',
    });
    await service.setStudentActive(inactiveNoRecord.id, false);

    const sess = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-10',
      scheduledStartTime: '08:00',
      now: new Date(2026, 8, 10, 7, 55, 0),
    });
    await service.recordManualAttendance({
      classSessionId: sess.id,
      studentId: evilStudent.id,
      status: 'Present',
      now: new Date(2026, 8, 10, 8, 1, 0),
    });
    await service.confirmHallPassDeparture({
      classSessionId: sess.id,
      studentId: inactiveWithPass.id,
      reason: 'Clinic',
      timeOut: new Date(2026, 8, 10, 8, 10, 0),
      entryMethod: 'manual',
    });
    // Deactivate while session is Open so inactiveWithPass only has a Hall Pass (no AttendanceRecord)
    await service.setStudentActive(inactiveWithPass.id, false);

    const result = await service.exportAnalyticsReport({
      sectionId: section.id,
      report: 'attendance_grid',
      period: { kind: 'month', year: 2026, month: 9 },
    });
    expect(result.rowCount).toBe(2);

    const files = unpackZip(result.bytes);
    const sheetXml = files.get('xl/worksheets/sheet1.xml')!;
    expect(sheetXml).not.toContain('Dropped, Ghost');

    // Alphabetical: =CMD("calc") before Zebra @SUM(A1)
    const cellA6 = getCellXml(sheetXml, 'A6');
    const cellA7 = getCellXml(sheetXml, 'A7');
    expect(cellA6).toContain('t="inlineStr"');
    expect(cellA6).not.toContain('<f>');
    expect(getCellInlineText(cellA6)).toBe('=CMD("calc"), Ana&#x9;Mid&#xD;End');
    expect(cellA6).not.toContain('\u0000');
    expect(cellA7).toContain('t="inlineStr"');
    expect(cellA7).not.toContain('<f>');
    expect(getCellInlineText(cellA7)).toBe('Zebra @SUM(A1), Ben');

    // Empty <mergeCells> omission & sheet name sanitization check on builder
    const plain = buildXlsxWorkbook([
      {
        name: 'Bad:Sheet/[Name]*?LongerThan31Chars',
        rows: [
          {
            rowNumber: 1,
            cells: { 1: { value: 'Hello', style: 'dataLeft' } },
          },
        ],
      },
    ]);
    expect(plain.sheetNames[0].length).toBeLessThanOrEqual(31);
    expect(plain.sheetNames[0]).not.toMatch(/[\\/?*[\]:]/);
    const plainFiles = unpackZip(plain.bytes);
    expect(plainFiles.get('xl/worksheets/sheet1.xml')).not.toContain(
      '<mergeCells',
    );
  });

  it('handles zero-session All Time and zero-student Sections cleanly without invalid formula ranges', async () => {
    const { service } = makeTestService();
    const section = await service.createSection('Empty Section');

    const zeroSession = await service.exportAnalyticsReport({
      sectionId: section.id,
      report: 'attendance_grid',
      period: { kind: 'all' },
    });
    expect(zeroSession.rowCount).toBe(0);
    const zeroSessionXml = unpackZip(zeroSession.bytes).get(
      'xl/worksheets/sheet1.xml',
    )!;
    expect(zeroSessionXml).toContain('No Class Sessions recorded');
    expect(zeroSessionXml).not.toContain('<f>');

    await service.openClassSession({
      sectionId: section.id,
      date: '2026-10-01',
      scheduledStartTime: '08:00',
      now: new Date(2026, 9, 1, 7, 55, 0),
    });

    const zeroStudents = await service.exportAnalyticsReport({
      sectionId: section.id,
      report: 'attendance_grid',
      period: { kind: 'month', year: 2026, month: 10 },
    });
    expect(zeroStudents.rowCount).toBe(0);
    const zeroStudentsXml = unpackZip(zeroStudents.bytes).get(
      'xl/worksheets/sheet1.xml',
    )!;
    expect(zeroStudentsXml).toContain('No Students in this Section');
    expect(zeroStudentsXml).not.toContain('<f>');
  });

  it('stacks multi-month Custom ranges vertically across every month from From to To with an Overall Summary table using cross-block formulas', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { service } = makeTestService();

    const section = await service.createSection('Grade 10 - Mabini');
    const ben = await service.createStudent({
      sectionId: section.id,
      lastName: 'Cruz',
      firstName: 'Ben',
    });
    const ana = await service.createStudent({
      sectionId: section.id,
      lastName: 'Reyes',
      firstName: 'Ana',
    });
    const cara = await service.createStudent({
      sectionId: section.id,
      lastName: 'Santos',
      firstName: 'Cara',
    });

    // Sep 29 AM & PM (multi-session day)
    const sepAm = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-29',
      scheduledStartTime: '08:00',
      now: new Date(2026, 8, 29, 7, 55, 0),
    });
    await service.recordManualAttendance({
      classSessionId: sepAm.id,
      studentId: ana.id,
      status: 'Present',
      now: new Date(2026, 8, 29, 8, 0, 0),
    });
    await service.recordManualAttendance({
      classSessionId: sepAm.id,
      studentId: ben.id,
      status: 'Late',
      now: new Date(2026, 8, 29, 8, 8, 0),
    });
    await service.recordManualAttendance({
      classSessionId: sepAm.id,
      studentId: cara.id,
      status: 'Excused',
      now: new Date(2026, 8, 29, 8, 10, 0),
    });
    await service.confirmHallPassDeparture({
      classSessionId: sepAm.id,
      studentId: ana.id,
      reason: 'Restroom',
      timeOut: new Date(2026, 8, 29, 8, 15, 0),
      entryMethod: 'qr',
    });
    await service.closeClassSession(sepAm.id, {
      now: new Date(2026, 8, 29, 9, 0, 0),
    });

    const sepPm = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-29',
      scheduledStartTime: '13:30',
      now: new Date(2026, 8, 29, 13, 25, 0),
    });
    await service.recordManualAttendance({
      classSessionId: sepPm.id,
      studentId: ben.id,
      status: 'Excused',
      now: new Date(2026, 8, 29, 13, 31, 0),
    });
    await service.recordManualAttendance({
      classSessionId: sepPm.id,
      studentId: cara.id,
      status: 'Excused',
      now: new Date(2026, 8, 29, 13, 32, 0),
    });
    // Ana unmarked -> Absent on close
    await service.closeClassSession(sepPm.id, {
      now: new Date(2026, 8, 29, 14, 30, 0),
    });

    // October intentionally has 0 sessions

    // Nov 2 single session
    const novSess = await service.openClassSession({
      sectionId: section.id,
      date: '2026-11-02',
      scheduledStartTime: '09:00',
      now: new Date(2026, 10, 2, 8, 55, 0),
    });
    await service.recordManualAttendance({
      classSessionId: novSess.id,
      studentId: ana.id,
      status: 'Present',
      now: new Date(2026, 10, 2, 9, 0, 0),
    });
    await service.recordManualAttendance({
      classSessionId: novSess.id,
      studentId: ben.id,
      status: 'Excused',
      now: new Date(2026, 10, 2, 9, 1, 0),
    });
    await service.recordManualAttendance({
      classSessionId: novSess.id,
      studentId: cara.id,
      status: 'Excused',
      now: new Date(2026, 10, 2, 9, 2, 0),
    });
    const benPass1 = await service.confirmHallPassDeparture({
      classSessionId: novSess.id,
      studentId: ben.id,
      reason: 'Clinic',
      timeOut: new Date(2026, 10, 2, 9, 10, 0),
      entryMethod: 'manual',
    });
    vi.setSystemTime(new Date(2026, 10, 2, 9, 15, 0));
    await service.markHallPassReturned({
      hallPassId: benPass1.hallPass.id,
    });
    await service.confirmHallPassDeparture({
      classSessionId: novSess.id,
      studentId: ben.id,
      reason: 'Errand',
      timeOut: new Date(2026, 10, 2, 9, 25, 0),
      entryMethod: 'manual',
    });
    await service.closeClassSession(novSess.id, {
      now: new Date(2026, 10, 2, 10, 0, 0),
    });

    const result = await service.exportAnalyticsReport({
      sectionId: section.id,
      report: 'attendance_grid',
      period: {
        kind: 'custom',
        startDate: '2026-09-29',
        endDate: '2026-11-02',
      },
    });

    expect(result.filename).toBe(
      'checkr_grade-10-mabini_attendance_grid_2026-09-29_to_2026-11-02.xlsx',
    );
    const files = unpackZip(result.bytes);
    const sheetXml = files.get('xl/worksheets/sheet1.xml')!;

    // Block 1: September 2026 (rows 4..11)
    expect(getCellInlineText(getCellXml(sheetXml, 'B4'))).toBe('September 2026');
    expect(sheetXml).toContain('<mergeCell ref="B4:D4"/>');
    expect(sheetXml).toContain('<mergeCell ref="B5:C5"/>');
    expect(getCellInlineText(getCellXml(sheetXml, 'B6'))).toBe('8:00 AM');
    expect(getCellInlineText(getCellXml(sheetXml, 'C6'))).toBe('1:30 PM');
    expect(getCellInlineText(getCellXml(sheetXml, 'A8'))).toBe('Reyes, Ana');
    expect(getCellXml(sheetXml, 'F8')).toContain('<f>COUNTIF(B8:D8,"P")</f>');
    expect(getCellXml(sheetXml, 'F8')).toContain('<v>1</v>');
    expect(getCellXml(sheetXml, 'K8')).toContain('<v>1</v>'); // Ana Sep Hall Passes
    expect(getCellInlineText(getCellXml(sheetXml, 'A11'))).toBe(
      'Totals (Present)',
    );

    // Block 2: October 2026 (no-session calendar month 1..31, rows 14..20)
    expect(getCellInlineText(getCellXml(sheetXml, 'B14'))).toBe('October 2026');
    expect(sheetXml).toContain('<mergeCell ref="B14:AF14"/>');
    expect(getCellXml(sheetXml, 'B15')).toContain('<v>1</v>');
    expect(getCellXml(sheetXml, 'AF15')).toContain('<v>31</v>');
    expect(getCellXml(sheetXml, 'AH17')).toContain('<v>0</v>'); // Ana Oct Present
    expect(getCellInlineText(getCellXml(sheetXml, 'A20'))).toBe(
      'Totals (Present)',
    );

    // Block 3: November 2026 (rows 23..29)
    expect(getCellInlineText(getCellXml(sheetXml, 'B23'))).toBe('November 2026');
    expect(sheetXml).toContain('<mergeCell ref="B23:C23"/>');
    expect(getCellXml(sheetXml, 'J25')).toContain('<v>2</v>'); // Ben Nov Hall Passes
    expect(getCellXml(sheetXml, 'E26')).toContain('<v>1</v>'); // Ana Nov Present
    expect(getCellInlineText(getCellXml(sheetXml, 'A29'))).toBe(
      'Totals (Present)',
    );

    // Overall Summary table below final monthly block (rows 32..38)
    expect(getCellInlineText(getCellXml(sheetXml, 'A32'))).toBe(
      'Overall Summary',
    );
    expect(sheetXml).toContain('<mergeCell ref="A32:G32"/>');
    expect(getCellInlineText(getCellXml(sheetXml, 'A33'))).toBe('Student');
    expect(getCellInlineText(getCellXml(sheetXml, 'B33'))).toBe('Present');
    expect(getCellInlineText(getCellXml(sheetXml, 'F33'))).toBe('Attendance %');
    expect(getCellInlineText(getCellXml(sheetXml, 'G33'))).toBe('Hall Passes');

    // Cruz, Ben (row 34): 0 P, 1 L, 0 A, 2 E, 100%, 2 Hall Passes
    expect(getCellInlineText(getCellXml(sheetXml, 'A34'))).toBe('Cruz, Ben');
    expect(getCellXml(sheetXml, 'B34')).toContain('<f>SUM(F7,AH16,E25)</f>');
    expect(getCellXml(sheetXml, 'B34')).toContain('<v>0</v>');
    expect(getCellXml(sheetXml, 'C34')).toContain('<f>SUM(G7,AI16,F25)</f>');
    expect(getCellXml(sheetXml, 'C34')).toContain('<v>1</v>');
    expect(getCellXml(sheetXml, 'E34')).toContain('<f>SUM(I7,AK16,H25)</f>');
    expect(getCellXml(sheetXml, 'E34')).toContain('<v>2</v>');
    expect(getCellXml(sheetXml, 'F34')).toContain(
      '<f>IFERROR((B34+C34)/(B34+C34+D34),"")</f>',
    );
    expect(getCellXml(sheetXml, 'F34')).toContain('<v>1</v>');
    expect(getCellXml(sheetXml, 'G34')).toContain('<f>SUM(K7,AM16,J25)</f>');
    expect(getCellXml(sheetXml, 'G34')).toContain('<v>2</v>');

    // Reyes, Ana (row 35): 2 P, 0 L, 1 A, 0 E, 2/3, 1 Hall Pass
    expect(getCellXml(sheetXml, 'B35')).toContain('<f>SUM(F8,AH17,E26)</f>');
    expect(getCellXml(sheetXml, 'B35')).toContain('<v>2</v>');
    expect(getCellXml(sheetXml, 'D35')).toContain('<f>SUM(H8,AJ17,G26)</f>');
    expect(getCellXml(sheetXml, 'D35')).toContain('<v>1</v>');
    expect(getCellXml(sheetXml, 'G35')).toContain('<v>1</v>');

    // Santos, Cara (row 36): zero-denominator Attendance % -> t="str" empty <v></v>
    const caraOverallRate = getCellXml(sheetXml, 'F36');
    expect(caraOverallRate).toContain('t="str"');
    expect(caraOverallRate).toContain('<v></v>');

    // Section Total row (row 38): 2 P, 1 L, 1 A, 5 E, 0.75, 3 Hall Passes
    expect(getCellInlineText(getCellXml(sheetXml, 'A38'))).toBe(
      'Section Total',
    );
    expect(getCellXml(sheetXml, 'B38')).toContain('<f>SUM(B34:B36)</f>');
    expect(getCellXml(sheetXml, 'B38')).toContain('<v>2</v>');
    expect(getCellXml(sheetXml, 'F38')).toContain(
      '<f>IFERROR((B38+C38)/(B38+C38+D38),"")</f>',
    );
    expect(getCellXml(sheetXml, 'F38')).toContain('<v>0.75</v>');
    expect(getCellXml(sheetXml, 'G38')).toContain('<f>SUM(G34:G36)</f>');
    expect(getCellXml(sheetXml, 'G38')).toContain('<v>3</v>');
  });

  it('stacks multi-month All Time across only months containing Class Sessions and retains historical inactive Students in Overall Summary', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { service } = makeTestService();

    const section = await service.createSection('Grade 9 - Luna');
    const activeStudent = await service.createStudent({
      sectionId: section.id,
      lastName: 'Alvarez',
      firstName: 'Bea',
    });
    const formerStudent = await service.createStudent({
      sectionId: section.id,
      lastName: 'Dizon',
      firstName: 'Carl',
    });

    // Sep 2026 session: formerStudent was Present, then deactivated
    const sepSess = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-28',
      scheduledStartTime: '08:00',
      now: new Date(2026, 8, 28, 7, 55, 0),
    });
    await service.recordManualAttendance({
      classSessionId: sepSess.id,
      studentId: activeStudent.id,
      status: 'Present',
      now: new Date(2026, 8, 28, 8, 1, 0),
    });
    await service.recordManualAttendance({
      classSessionId: sepSess.id,
      studentId: formerStudent.id,
      status: 'Present',
      now: new Date(2026, 8, 28, 8, 2, 0),
    });
    await service.closeClassSession(sepSess.id, {
      now: new Date(2026, 8, 28, 9, 0, 0),
    });
    await service.setStudentActive(formerStudent.id, false);

    // October 2026 has NO Class Sessions -> omitted in All Time

    // Nov 2026 session
    const novSess = await service.openClassSession({
      sectionId: section.id,
      date: '2026-11-03',
      scheduledStartTime: '08:00',
      now: new Date(2026, 10, 3, 7, 55, 0),
    });
    await service.recordManualAttendance({
      classSessionId: novSess.id,
      studentId: activeStudent.id,
      status: 'Late',
      now: new Date(2026, 10, 3, 8, 10, 0),
    });
    await service.confirmHallPassDeparture({
      classSessionId: novSess.id,
      studentId: activeStudent.id,
      reason: 'Office/Guidance',
      timeOut: new Date(2026, 10, 3, 8, 20, 0),
      entryMethod: 'qr',
    });
    await service.closeClassSession(novSess.id, {
      now: new Date(2026, 10, 3, 9, 0, 0),
    });

    const result = await service.exportAnalyticsReport({
      sectionId: section.id,
      report: 'attendance_grid',
      period: { kind: 'all' },
    });
    expect(result.rowCount).toBe(2);

    const sheetXml = unpackZip(result.bytes).get('xl/worksheets/sheet1.xml')!;
    expect(sheetXml).toContain('September 2026');
    expect(sheetXml).toContain('November 2026');
    expect(sheetXml).not.toContain('October 2026');

    // Sep 28..30 -> 3 calendar cols (B..D), spacer E, summary F..K (rows 4..9)
    expect(getCellInlineText(getCellXml(sheetXml, 'B4'))).toBe('September 2026');
    expect(sheetXml).toContain('<mergeCell ref="B4:D4"/>');
    expect(getCellXml(sheetXml, 'B5')).toContain('<v>28</v>');
    expect(getCellXml(sheetXml, 'D5')).toContain('<v>30</v>');

    // Nov 1..3 -> 3 calendar cols (B..D), spacer E, summary F..K (rows 12..17)
    expect(getCellInlineText(getCellXml(sheetXml, 'B12'))).toBe('November 2026');
    expect(sheetXml).toContain('<mergeCell ref="B12:D12"/>');
    expect(getCellXml(sheetXml, 'B13')).toContain('<v>1</v>');
    expect(getCellXml(sheetXml, 'D13')).toContain('<v>3</v>');

    // Overall Summary starts at row 20
    expect(getCellInlineText(getCellXml(sheetXml, 'A20'))).toBe(
      'Overall Summary',
    );
    // Alvarez, Bea (row 22): 1 P, 1 L, 0 A, 0 E, 100%, 1 Hall Pass
    expect(getCellInlineText(getCellXml(sheetXml, 'A22'))).toBe('Alvarez, Bea');
    expect(getCellXml(sheetXml, 'B22')).toContain('<f>SUM(F6,F14)</f>');
    expect(getCellXml(sheetXml, 'B22')).toContain('<v>1</v>');
    expect(getCellXml(sheetXml, 'C22')).toContain('<f>SUM(G6,G14)</f>');
    expect(getCellXml(sheetXml, 'C22')).toContain('<v>1</v>');
    expect(getCellXml(sheetXml, 'G22')).toContain('<f>SUM(K6,K14)</f>');
    expect(getCellXml(sheetXml, 'G22')).toContain('<v>1</v>');

    // Dizon, Carl (row 23): 1 P (from Sep), 0 L, 0 A, 0 E, 100%, 0 Hall Passes
    expect(getCellInlineText(getCellXml(sheetXml, 'A23'))).toBe('Dizon, Carl');
    expect(getCellXml(sheetXml, 'B23')).toContain('<f>SUM(F7,F15)</f>');
    expect(getCellXml(sheetXml, 'B23')).toContain('<v>1</v>');

    // Section Total (row 25): 2 P, 1 L, 0 A, 0 E, 100%, 1 Hall Pass
    expect(getCellInlineText(getCellXml(sheetXml, 'A25'))).toBe(
      'Section Total',
    );
    expect(getCellXml(sheetXml, 'B25')).toContain('<v>2</v>');
    expect(getCellXml(sheetXml, 'C25')).toContain('<v>1</v>');
    expect(getCellXml(sheetXml, 'F25')).toContain('<v>1</v>');
    expect(getCellXml(sheetXml, 'G25')).toContain('<v>1</v>');
  });

  it('does not add Overall Summary for single-month Custom, single-month All Time, or cross-month Week, and handles zero-student multi-month Custom cleanly', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { service } = makeTestService();

    const section = await service.createSection('Grade 8 - Rizal');
    const student = await service.createStudent({
      sectionId: section.id,
      lastName: 'Ramos',
      firstName: 'Leo',
    });

    const s1 = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-30',
      scheduledStartTime: '08:00',
      now: new Date(2026, 8, 30, 7, 55, 0),
    });
    await service.recordManualAttendance({
      classSessionId: s1.id,
      studentId: student.id,
      status: 'Present',
      now: new Date(2026, 8, 30, 8, 0, 0),
    });

    const singleCustom = await service.exportAnalyticsReport({
      sectionId: section.id,
      report: 'attendance_grid',
      period: {
        kind: 'custom',
        startDate: '2026-09-28',
        endDate: '2026-09-30',
      },
    });
    const singleCustomXml = unpackZip(singleCustom.bytes).get(
      'xl/worksheets/sheet1.xml',
    )!;
    expect(singleCustomXml).not.toContain('Overall Summary');
    expect(singleCustomXml).toContain('Totals (Present)');

    const singleAllTime = await service.exportAnalyticsReport({
      sectionId: section.id,
      report: 'attendance_grid',
      period: { kind: 'all' },
    });
    const singleAllTimeXml = unpackZip(singleAllTime.bytes).get(
      'xl/worksheets/sheet1.xml',
    )!;
    expect(singleAllTimeXml).not.toContain('Overall Summary');

    const crossMonthWeek = await service.exportAnalyticsReport({
      sectionId: section.id,
      report: 'attendance_grid',
      period: { kind: 'week', referenceDate: '2026-09-30' },
    });
    const crossMonthWeekXml = unpackZip(crossMonthWeek.bytes).get(
      'xl/worksheets/sheet1.xml',
    )!;
    expect(crossMonthWeekXml).toContain('September 2026');
    expect(crossMonthWeekXml).toContain('October 2026');
    expect(crossMonthWeekXml).not.toContain('Overall Summary');

    // Zero-student multi-month Custom
    const emptySection = await service.createSection('Empty Multi-Month');
    const zeroStudentMulti = await service.exportAnalyticsReport({
      sectionId: emptySection.id,
      report: 'attendance_grid',
      period: {
        kind: 'custom',
        startDate: '2026-09-28',
        endDate: '2026-10-03',
      },
    });
    const zeroStudentMultiXml = unpackZip(zeroStudentMulti.bytes).get(
      'xl/worksheets/sheet1.xml',
    )!;
    expect(zeroStudentMultiXml).toContain('September 2026');
    expect(zeroStudentMultiXml).toContain('October 2026');
    expect(zeroStudentMultiXml).toContain('Overall Summary');
    expect(zeroStudentMultiXml).toContain('No Students in this Section');
    expect(zeroStudentMultiXml).not.toContain('<f>');
  });

  it('exports a human-readable Attendance Log .xlsx report with readable dates, 12h AM/PM times, Entry Method labels, status colors, and inlineStr safety', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { service } = makeTestService();

    const section = await service.createSection('Grade 10 - Rizal');
    const ana = await service.createStudent({
      sectionId: section.id,
      lastName: '=CMD("calc")',
      firstName: 'Ana, Jr.',
    });
    const ben = await service.createStudent({
      sectionId: section.id,
      lastName: '@SUM(A1)',
      firstName: 'Ben "B"',
    });
    const cara = await service.createStudent({
      sectionId: section.id,
      lastName: 'Santos',
      firstName: 'Cara',
    });
    await service.createStudent({
      sectionId: section.id,
      lastName: 'Zebra',
      firstName: 'Cal',
    });

    const session1 = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-07',
      scheduledStartTime: '08:00',
      label: 'Period 1, AM',
      lateGracePeriodMinutes: 5,
      now: new Date(2026, 8, 7, 7, 50, 0),
    });
    await service.handleScan({
      rawPayload: ana.scanCode,
      classSessionId: session1.id,
      mode: 'attendance',
      now: new Date(2026, 8, 7, 7, 58, 15),
    });
    await service.recordManualAttendance({
      classSessionId: session1.id,
      studentId: ben.id,
      status: 'Late',
      note: '=HYPERLINK("http://evil")',
      now: new Date(2026, 8, 7, 8, 10, 30),
    });
    await service.recordManualAttendance({
      classSessionId: session1.id,
      studentId: cara.id,
      status: 'Excused',
      note: 'Mid\tTab\rNote',
      now: new Date(2026, 8, 7, 8, 12, 0),
    });
    // Zebra, Cal Unmarked -> Absent at close (08:45)
    await service.closeClassSession(session1.id, {
      now: new Date(2026, 8, 7, 8, 45, 5),
    });

    const session2 = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-08',
      scheduledStartTime: '13:00',
      label: 'Afternoon',
      now: new Date(2026, 8, 8, 12, 55, 0),
    });
    await service.handleScan({
      rawPayload: ana.scanCode,
      classSessionId: session2.id,
      mode: 'attendance',
      now: new Date(2026, 8, 8, 13, 2, 4),
    });

    const log = await service.exportAnalyticsReport({
      sectionId: section.id,
      report: 'attendance_log',
      period: { kind: 'week', referenceDate: '2026-09-07' },
    });
    expect(log.mimeType).toBe(XLSX_MIME_TYPE);
    expect(log.filename).toBe(
      'checkr_grade-10-rizal_attendance_log_2026-09-07_to_2026-09-11.xlsx',
    );
    expect(log.sheetNames).toEqual(['Attendance Log']);
    expect(log.rowCount).toBe(5);

    const files = unpackZip(log.bytes);
    const stylesXml = files.get('xl/styles.xml')!;
    const sheetXml = files.get('xl/worksheets/sheet1.xml')!;

    // Metadata banner (rows 1 & 2)
    expect(getCellInlineText(getCellXml(sheetXml, 'A1'))).toBe(
      'Attendance Log — Grade 10 - Rizal',
    );
    expect(getCellInlineText(getCellXml(sheetXml, 'A2'))).toContain(
      'Sep 7 – Sep 11, 2026',
    );
    expect(getCellInlineText(getCellXml(sheetXml, 'A2'))).toContain(
      '2 Class Sessions',
    );

    // Row 4 headers
    expect(getCellInlineText(getCellXml(sheetXml, 'A4'))).toBe('Date');
    expect(getCellInlineText(getCellXml(sheetXml, 'B4'))).toBe(
      'Session Label',
    );
    expect(getCellInlineText(getCellXml(sheetXml, 'C4'))).toBe('Student');
    expect(getCellInlineText(getCellXml(sheetXml, 'D4'))).toBe(
      'Attendance Status',
    );
    expect(getCellInlineText(getCellXml(sheetXml, 'E4'))).toBe(
      'Recorded Time',
    );
    expect(getCellInlineText(getCellXml(sheetXml, 'F4'))).toBe(
      'Minutes from Scheduled Start',
    );
    expect(getCellInlineText(getCellXml(sheetXml, 'G4'))).toBe('Entry Method');
    expect(getCellInlineText(getCellXml(sheetXml, 'H4'))).toBe('Note');

    // Row 5: Ana QR Scan at 7:58 AM (-1.8 min)
    expect(getCellInlineText(getCellXml(sheetXml, 'A5'))).toBe('Sep 7, 2026');
    expect(getCellInlineText(getCellXml(sheetXml, 'B5'))).toBe('Period 1, AM');
    const c5 = getCellXml(sheetXml, 'C5');
    expect(c5).toContain('t="inlineStr"');
    expect(c5).not.toContain('<f>');
    expect(getCellInlineText(c5)).toBe('=CMD("calc"), Ana, Jr.');
    expect(getCellInlineText(getCellXml(sheetXml, 'D5'))).toBe('Present');
    expect(getCellInlineText(getCellXml(sheetXml, 'E5'))).toBe('7:58 AM');
    expect(getCellXml(sheetXml, 'F5')).toContain('<v>-1.8</v>');
    expect(getCellInlineText(getCellXml(sheetXml, 'G5'))).toBe('QR Scan');

    // Row 6: Ben Manual Late at 8:10 AM (+10.5 min) + neutralized note
    expect(getCellInlineText(getCellXml(sheetXml, 'D6'))).toBe('Late');
    expect(getCellInlineText(getCellXml(sheetXml, 'E6'))).toBe('8:10 AM');
    expect(getCellXml(sheetXml, 'F6')).toContain('<v>10.5</v>');
    expect(getCellInlineText(getCellXml(sheetXml, 'G6'))).toBe('Manual');
    const h6 = getCellXml(sheetXml, 'H6');
    expect(h6).toContain('t="inlineStr"');
    expect(h6).not.toContain('<f>');
    expect(getCellInlineText(h6)).toBe('=HYPERLINK("http://evil")');

    // Row 7: Cara Excused with tab/CR control characters escaped
    expect(getCellInlineText(getCellXml(sheetXml, 'D7'))).toBe('Excused');
    expect(getCellInlineText(getCellXml(sheetXml, 'H7'))).toBe(
      'Mid&#x9;Tab&#xD;Note',
    );

    // Row 8: Zebra Absent at 8:45 AM
    expect(getCellInlineText(getCellXml(sheetXml, 'C8'))).toBe('Zebra, Cal');
    expect(getCellInlineText(getCellXml(sheetXml, 'D8'))).toBe('Absent');

    // Row 9: Afternoon session 1:02 PM (no military 13:02)
    expect(getCellInlineText(getCellXml(sheetXml, 'A9'))).toBe('Sep 8, 2026');
    expect(getCellInlineText(getCellXml(sheetXml, 'E9'))).toBe('1:02 PM');
    expect(sheetXml).not.toContain('13:02');
    expect(sheetXml).not.toContain('07:58');

    // Distinct status color fills (> 1) for Present, Late, Excused, Absent
    const fillPresent = getStyleFillId(
      stylesXml,
      getCellStyleIndex(getCellXml(sheetXml, 'D5')),
    );
    const fillLate = getStyleFillId(
      stylesXml,
      getCellStyleIndex(getCellXml(sheetXml, 'D6')),
    );
    const fillExcused = getStyleFillId(
      stylesXml,
      getCellStyleIndex(getCellXml(sheetXml, 'D7')),
    );
    const fillAbsent = getStyleFillId(
      stylesXml,
      getCellStyleIndex(getCellXml(sheetXml, 'D8')),
    );
    expect(fillPresent).toBeGreaterThan(1);
    expect(fillLate).toBeGreaterThan(1);
    expect(fillExcused).toBeGreaterThan(1);
    expect(fillAbsent).toBeGreaterThan(1);
    expect(new Set([fillPresent, fillLate, fillExcused, fillAbsent]).size).toBe(
      4,
    );
  });

  it('exports a Hall Pass Log .xlsx report with 12h Time Out/Time Back, Entry Method labels, Over Time alert fills, Unreturned warning fills, and Single Class Session scope', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { service } = makeTestService();

    const section = await service.createSection('Grade 10 - Rizal');
    const ana = await service.createStudent({
      sectionId: section.id,
      lastName: 'Reyes',
      firstName: 'Ana',
    });
    const ben = await service.createStudent({
      sectionId: section.id,
      lastName: 'Cruz',
      firstName: 'Ben',
    });

    const session = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-10',
      scheduledStartTime: '08:00',
      label: 'Morning',
      passTimeLimitMinutes: 10,
      now: new Date(2026, 8, 10, 7, 50, 0),
    });

    // Pass 1: Ana Restroom 12m (Returned, Over Time = Yes, QR Scan)
    await service.confirmHallPassDeparture({
      classSessionId: session.id,
      studentId: ana.id,
      reason: 'Restroom',
      reasonNote: '=2nd floor',
      timeOut: new Date(2026, 8, 10, 8, 15, 0),
      entryMethod: 'qr',
    });
    await service.handleScan({
      rawPayload: ana.scanCode,
      classSessionId: session.id,
      mode: 'hallPass',
      now: new Date(2026, 8, 10, 8, 27, 0),
    });

    // Pass 2: Ben Office/Guidance (left Unreturned at close, Over Time = No, Manual)
    await service.confirmHallPassDeparture({
      classSessionId: session.id,
      studentId: ben.id,
      reason: 'Office/Guidance',
      timeOut: new Date(2026, 8, 10, 8, 30, 0),
      entryMethod: 'manual',
    });

    await service.closeClassSession(session.id, {
      now: new Date(2026, 8, 10, 8, 45, 0),
    });

    // Afternoon session with Returned normal pass (4 min -> Over Time = No)
    const pmSession = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-10',
      scheduledStartTime: '13:00',
      label: 'Afternoon',
      passTimeLimitMinutes: 10,
      now: new Date(2026, 8, 10, 12, 55, 0),
    });
    const pmPass = await service.confirmHallPassDeparture({
      classSessionId: pmSession.id,
      studentId: ana.id,
      reason: 'Clinic',
      timeOut: new Date(2026, 8, 10, 13, 5, 0),
      entryMethod: 'qr',
    });
    await service.markHallPassReturned({
      hallPassId: pmPass.hallPass.id,
      now: new Date(2026, 8, 10, 13, 9, 0),
      entryMethod: 'qr',
    });

    // 1. Single Class Session scope (Morning only)
    const singleHpLog = await service.exportAnalyticsReport({
      sectionId: section.id,
      report: 'hall_pass_log',
      period: { kind: 'session', classSessionId: session.id },
    });
    expect(singleHpLog.mimeType).toBe(XLSX_MIME_TYPE);
    expect(singleHpLog.filename).toBe(
      'checkr_grade-10-rizal_hall_pass_log_session-2026-09-10-morning.xlsx',
    );
    expect(singleHpLog.sheetNames).toEqual(['Hall Pass Log']);
    expect(singleHpLog.rowCount).toBe(2);

    const files = unpackZip(singleHpLog.bytes);
    const stylesXml = files.get('xl/styles.xml')!;
    const sheetXml = files.get('xl/worksheets/sheet1.xml')!;

    expect(getCellInlineText(getCellXml(sheetXml, 'A1'))).toBe(
      'Hall Pass Log — Grade 10 - Rizal',
    );
    expect(getCellInlineText(getCellXml(sheetXml, 'A2'))).toContain(
      'September 10, 2026 · 8:00 AM (Morning)',
    );
    expect(getCellInlineText(getCellXml(sheetXml, 'A2'))).toContain(
      '1 Class Session',
    );

    // Headers
    expect(getCellInlineText(getCellXml(sheetXml, 'A4'))).toBe('Date');
    expect(getCellInlineText(getCellXml(sheetXml, 'D4'))).toBe('Time Out');
    expect(getCellInlineText(getCellXml(sheetXml, 'E4'))).toBe('Time Back');
    expect(getCellInlineText(getCellXml(sheetXml, 'F4'))).toBe(
      'Duration (min)',
    );
    expect(getCellInlineText(getCellXml(sheetXml, 'G4'))).toBe('Pass Reason');
    expect(getCellInlineText(getCellXml(sheetXml, 'H4'))).toBe('Reason Note');
    expect(getCellInlineText(getCellXml(sheetXml, 'I4'))).toBe('Over Time');
    expect(getCellInlineText(getCellXml(sheetXml, 'J4'))).toBe(
      'Hall Pass Status',
    );
    expect(getCellInlineText(getCellXml(sheetXml, 'K4'))).toBe('Entry Method');

    // Row 5: Ana Restroom, 8:15 AM -> 8:27 AM, 12 min, Over Time = Yes (alert fill), Returned (neutral), QR Scan
    expect(getCellInlineText(getCellXml(sheetXml, 'A5'))).toBe('Sep 10, 2026');
    expect(getCellInlineText(getCellXml(sheetXml, 'C5'))).toBe('Reyes, Ana');
    expect(getCellInlineText(getCellXml(sheetXml, 'D5'))).toBe('8:15 AM');
    expect(getCellInlineText(getCellXml(sheetXml, 'E5'))).toBe('8:27 AM');
    expect(getCellXml(sheetXml, 'F5')).toContain('<v>12</v>');
    expect(getCellInlineText(getCellXml(sheetXml, 'G5'))).toBe('Restroom');
    const h5 = getCellXml(sheetXml, 'H5');
    expect(h5).toContain('t="inlineStr"');
    expect(h5).not.toContain('<f>');
    expect(getCellInlineText(h5)).toBe('=2nd floor');
    expect(getCellInlineText(getCellXml(sheetXml, 'I5'))).toBe('Yes');
    expect(getCellInlineText(getCellXml(sheetXml, 'J5'))).toBe('Returned');
    expect(getCellInlineText(getCellXml(sheetXml, 'K5'))).toBe('QR Scan');

    // Row 6: Ben Office/Guidance, 8:30 AM -> blank, Over Time = No (neutral), Unreturned (warning fill), Manual
    expect(getCellInlineText(getCellXml(sheetXml, 'C6'))).toBe('Cruz, Ben');
    expect(getCellInlineText(getCellXml(sheetXml, 'D6'))).toBe('8:30 AM');
    expect(getCellInlineText(getCellXml(sheetXml, 'E6'))).toBe('');
    expect(getCellInlineText(getCellXml(sheetXml, 'I6'))).toBe('No');
    expect(getCellInlineText(getCellXml(sheetXml, 'J6'))).toBe('Unreturned');
    expect(getCellInlineText(getCellXml(sheetXml, 'K6'))).toBe('Manual');

    const overTimeYesFill = getStyleFillId(
      stylesXml,
      getCellStyleIndex(getCellXml(sheetXml, 'I5')),
    );
    const overTimeNoFill = getStyleFillId(
      stylesXml,
      getCellStyleIndex(getCellXml(sheetXml, 'I6')),
    );
    const returnedFill = getStyleFillId(
      stylesXml,
      getCellStyleIndex(getCellXml(sheetXml, 'J5')),
    );
    const unreturnedFill = getStyleFillId(
      stylesXml,
      getCellStyleIndex(getCellXml(sheetXml, 'J6')),
    );
    expect(overTimeYesFill).toBeGreaterThan(1);
    expect(unreturnedFill).toBeGreaterThan(1);
    expect(overTimeYesFill).not.toBe(unreturnedFill);
    expect(overTimeNoFill).toBe(0);
    expect(returnedFill).toBe(0);

    // 2. Window scope includes Afternoon session (1:05 PM -> 1:09 PM)
    const monthHpLog = await service.exportAnalyticsReport({
      sectionId: section.id,
      report: 'hall_pass_log',
      period: { kind: 'month', year: 2026, month: 9 },
    });
    expect(monthHpLog.rowCount).toBe(3);
    const monthXml = unpackZip(monthHpLog.bytes).get(
      'xl/worksheets/sheet1.xml',
    )!;
    expect(getCellInlineText(getCellXml(monthXml, 'D7'))).toBe('1:05 PM');
    expect(getCellInlineText(getCellXml(monthXml, 'E7'))).toBe('1:09 PM');
    expect(monthXml).not.toContain('13:05');
  });

  it('exports a Session Summary .xlsx report with readable dates, 12h AM/PM times, header-only status colors, neutral numeric cells, and empty-period handling', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { service } = makeTestService();

    const section = await service.createSection('Grade 10 - Rizal');
    const ana = await service.createStudent({
      sectionId: section.id,
      lastName: 'Reyes',
      firstName: 'Ana',
    });
    const ben = await service.createStudent({
      sectionId: section.id,
      lastName: 'Cruz',
      firstName: 'Ben',
    });
    const cara = await service.createStudent({
      sectionId: section.id,
      lastName: 'Santos',
      firstName: 'Cara',
    });

    // Session 1 (Closed): Morning Sep 10 (with Scheduled End 09:00)
    const s1 = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-10',
      scheduledStartTime: '08:00',
      scheduledEndTime: '09:00',
      label: 'Morning',
      lateGracePeriodMinutes: 5,
      passTimeLimitMinutes: 10,
      now: new Date(2026, 8, 10, 7, 50, 0),
    });
    await service.handleScan({
      rawPayload: ana.scanCode,
      classSessionId: s1.id,
      mode: 'attendance',
      now: new Date(2026, 8, 10, 7, 58, 10),
    });
    await service.handleScan({
      rawPayload: ben.scanCode,
      classSessionId: s1.id,
      mode: 'attendance',
      now: new Date(2026, 8, 10, 7, 59, 25),
    });
    await service.handleScan({
      rawPayload: cara.scanCode,
      classSessionId: s1.id,
      mode: 'attendance',
      now: new Date(2026, 8, 10, 8, 7, 0),
    });
    await service.confirmHallPassDeparture({
      classSessionId: s1.id,
      studentId: ana.id,
      reason: 'Restroom',
      timeOut: new Date(2026, 8, 10, 8, 15, 0),
      entryMethod: 'qr',
    });
    await service.handleScan({
      rawPayload: ana.scanCode,
      classSessionId: s1.id,
      mode: 'hallPass',
      now: new Date(2026, 8, 10, 8, 27, 0),
    });
    await service.confirmHallPassDeparture({
      classSessionId: s1.id,
      studentId: ben.id,
      reason: 'Office/Guidance',
      timeOut: new Date(2026, 8, 10, 8, 30, 0),
      entryMethod: 'manual',
    });
    await service.closeClassSession(s1.id, {
      now: new Date(2026, 8, 10, 8, 45, 0),
    });

    // Session 2 (Open): Afternoon Sep 11 — 1 Excused manual, 2 Unmarked -> null Attendance %, blank closed/scan times
    const s2 = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-11',
      scheduledStartTime: '13:00',
      label: 'Afternoon',
      now: new Date(2026, 8, 11, 12, 55, 0),
    });
    await service.recordManualAttendance({
      classSessionId: s2.id,
      studentId: ana.id,
      status: 'Excused',
      now: new Date(2026, 8, 11, 13, 1, 0),
    });

    const summary = await service.exportAnalyticsReport({
      sectionId: section.id,
      report: 'session_summary',
      period: { kind: 'month', year: 2026, month: 9 },
    });
    expect(summary.mimeType).toBe(XLSX_MIME_TYPE);
    expect(summary.filename).toBe(
      'checkr_grade-10-rizal_session_summary_2026-09.xlsx',
    );
    expect(summary.sheetNames).toEqual(['Session Summary']);
    expect(summary.rowCount).toBe(2);

    const files = unpackZip(summary.bytes);
    const stylesXml = files.get('xl/styles.xml')!;
    const sheetXml = files.get('xl/worksheets/sheet1.xml')!;

    expect(getCellInlineText(getCellXml(sheetXml, 'A1'))).toBe(
      'Session Summary — Grade 10 - Rizal',
    );
    expect(getCellInlineText(getCellXml(sheetXml, 'A2'))).toContain(
      'September 2026',
    );
    expect(getCellInlineText(getCellXml(sheetXml, 'A2'))).toContain(
      '2 Class Sessions',
    );

    // Headers
    expect(getCellInlineText(getCellXml(sheetXml, 'A4'))).toBe('Date');
    expect(getCellInlineText(getCellXml(sheetXml, 'D4'))).toBe(
      'Scheduled Start',
    );
    expect(getCellInlineText(getCellXml(sheetXml, 'E4'))).toBe(
      'Scheduled End',
    );
    expect(getCellInlineText(getCellXml(sheetXml, 'F4'))).toBe(
      'Session Opened',
    );
    expect(getCellInlineText(getCellXml(sheetXml, 'G4'))).toBe(
      'Session Closed',
    );
    expect(getCellInlineText(getCellXml(sheetXml, 'H4'))).toBe('Present');
    expect(getCellInlineText(getCellXml(sheetXml, 'I4'))).toBe('Late');
    expect(getCellInlineText(getCellXml(sheetXml, 'J4'))).toBe('Absent');
    expect(getCellInlineText(getCellXml(sheetXml, 'K4'))).toBe('Excused');
    expect(getCellInlineText(getCellXml(sheetXml, 'L4'))).toBe('Unmarked');
    expect(getCellInlineText(getCellXml(sheetXml, 'M4'))).toBe('Attendance %');
    expect(getCellInlineText(getCellXml(sheetXml, 'V4'))).toBe('Manual Count');

    // Header-only colors on Present(H4), Late(I4), Absent(J4), Excused(K4)
    const pHeadFill = getStyleFillId(
      stylesXml,
      getCellStyleIndex(getCellXml(sheetXml, 'H4')),
    );
    const lHeadFill = getStyleFillId(
      stylesXml,
      getCellStyleIndex(getCellXml(sheetXml, 'I4')),
    );
    const aHeadFill = getStyleFillId(
      stylesXml,
      getCellStyleIndex(getCellXml(sheetXml, 'J4')),
    );
    const eHeadFill = getStyleFillId(
      stylesXml,
      getCellStyleIndex(getCellXml(sheetXml, 'K4')),
    );
    expect(new Set([pHeadFill, lHeadFill, aHeadFill, eHeadFill]).size).toBe(4);
    expect(pHeadFill).toBeGreaterThan(1);

    // Row 5: Morning Closed session (Scheduled End populated)
    expect(getCellInlineText(getCellXml(sheetXml, 'A5'))).toBe('Sep 10, 2026');
    expect(getCellInlineText(getCellXml(sheetXml, 'B5'))).toBe('Morning');
    expect(getCellInlineText(getCellXml(sheetXml, 'C5'))).toBe('Closed');
    expect(getCellInlineText(getCellXml(sheetXml, 'D5'))).toBe('8:00 AM');
    expect(getCellInlineText(getCellXml(sheetXml, 'E5'))).toBe('9:00 AM');
    expect(getCellInlineText(getCellXml(sheetXml, 'F5'))).toBe('7:50 AM');
    expect(getCellInlineText(getCellXml(sheetXml, 'G5'))).toBe('8:45 AM');
    expect(getCellXml(sheetXml, 'H5')).toContain('<v>2</v>');
    expect(getCellXml(sheetXml, 'I5')).toContain('<v>1</v>');
    expect(getCellXml(sheetXml, 'J5')).toContain('<v>0</v>');
    expect(getCellXml(sheetXml, 'K5')).toContain('<v>0</v>');
    expect(getCellXml(sheetXml, 'L5')).toContain('<v>0</v>');
    expect(getCellXml(sheetXml, 'M5')).toContain('<v>1</v>'); // 100.0%
    expect(getCellXml(sheetXml, 'N5')).toContain('<v>2</v>');
    expect(getCellXml(sheetXml, 'O5')).toContain('<v>1</v>');
    expect(getCellXml(sheetXml, 'P5')).toContain('<v>1</v>');
    expect(getCellInlineText(getCellXml(sheetXml, 'Q5'))).toBe('7:58 AM');
    expect(getCellInlineText(getCellXml(sheetXml, 'R5'))).toBe('7:59 AM');
    expect(getCellInlineText(getCellXml(sheetXml, 'S5'))).toBe('8:07 AM');
    expect(getCellXml(sheetXml, 'T5')).toContain('<v>75</v>');
    expect(getCellXml(sheetXml, 'U5')).toContain('<v>3</v>');
    expect(getCellXml(sheetXml, 'V5')).toContain('<v>0</v>');

    // Numeric cells under Present/Late/Absent/Excused remain neutral (fillId 0)
    for (const ref of ['H5', 'I5', 'J5', 'K5', 'L5', 'M5', 'N5', 'T5', 'U5']) {
      expect(
        getStyleFillId(stylesXml, getCellStyleIndex(getCellXml(sheetXml, ref))),
      ).toBe(0);
    }

    // Row 6: Afternoon Open session (Scheduled End unset -> blank)
    expect(getCellInlineText(getCellXml(sheetXml, 'A6'))).toBe('Sep 11, 2026');
    expect(getCellInlineText(getCellXml(sheetXml, 'C6'))).toBe('Open');
    expect(getCellInlineText(getCellXml(sheetXml, 'D6'))).toBe('1:00 PM');
    expect(getCellInlineText(getCellXml(sheetXml, 'E6'))).toBe('');
    expect(getCellInlineText(getCellXml(sheetXml, 'F6'))).toBe('12:55 PM');
    expect(getCellInlineText(getCellXml(sheetXml, 'G6'))).toBe('');
    expect(getCellXml(sheetXml, 'K6')).toContain('<v>1</v>');
    expect(getCellXml(sheetXml, 'L6')).toContain('<v>2</v>');
    expect(getCellInlineText(getCellXml(sheetXml, 'M6'))).toBe('');
    expect(getCellXml(sheetXml, 'V6')).toContain('<v>1</v>');
    expect(sheetXml).not.toContain('13:00');
    expect(sheetXml).not.toContain('09:00');
    expect(sheetXml).not.toContain('07:50');

    // Empty period across all three tabular reports returns rowCount 0 and clean empty message
    for (const report of [
      'attendance_log',
      'hall_pass_log',
      'session_summary',
    ] as const) {
      const empty = await service.exportAnalyticsReport({
        sectionId: section.id,
        report,
        period: { kind: 'custom', startDate: '2026-12-01', endDate: '2026-12-05' },
      });
      expect(empty.rowCount).toBe(0);
      const emptyXml = unpackZip(empty.bytes).get('xl/worksheets/sheet1.xml')!;
      expect(emptyXml).toContain('No ');
    }
  });

  it('exports a 4-tab Full Report Workbook (.xlsx) with valid relationships, content types, multi-month Attendance Grid, and Single Class Session scope', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { service } = makeTestService();

    const section = await service.createSection('Grade 10 - Bonifacio');
    const ana = await service.createStudent({
      sectionId: section.id,
      lastName: 'Reyes',
      firstName: 'Ana',
    });
    const ben = await service.createStudent({
      sectionId: section.id,
      lastName: 'Cruz',
      firstName: 'Ben',
    });

    const sepSession = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-28',
      scheduledStartTime: '08:00',
      label: 'Period 1',
      lateGracePeriodMinutes: 5,
      passTimeLimitMinutes: 10,
      now: new Date(2026, 8, 28, 7, 55, 0),
    });
    await service.handleScan({
      rawPayload: ana.scanCode,
      classSessionId: sepSession.id,
      mode: 'attendance',
      now: new Date(2026, 8, 28, 8, 1, 0),
    });
    await service.recordManualAttendance({
      classSessionId: sepSession.id,
      studentId: ben.id,
      status: 'Late',
      now: new Date(2026, 8, 28, 8, 9, 0),
    });
    await service.confirmHallPassDeparture({
      classSessionId: sepSession.id,
      studentId: ana.id,
      reason: 'Restroom',
      timeOut: new Date(2026, 8, 28, 8, 15, 0),
      entryMethod: 'qr',
    });
    await service.closeClassSession(sepSession.id, {
      now: new Date(2026, 8, 28, 9, 0, 0),
    });

    const octSession = await service.openClassSession({
      sectionId: section.id,
      date: '2026-10-02',
      scheduledStartTime: '13:30',
      label: 'Period 2',
      now: new Date(2026, 9, 2, 13, 25, 0),
    });
    await service.recordManualAttendance({
      classSessionId: octSession.id,
      studentId: ana.id,
      status: 'Present',
      now: new Date(2026, 9, 2, 13, 30, 0),
    });
    await service.recordManualAttendance({
      classSessionId: octSession.id,
      studentId: ben.id,
      status: 'Excused',
      now: new Date(2026, 9, 2, 13, 31, 0),
    });
    await service.closeClassSession(octSession.id, {
      now: new Date(2026, 9, 2, 14, 30, 0),
    });

    const full = await service.exportAnalyticsReport({
      sectionId: section.id,
      report: 'full_workbook',
      period: {
        kind: 'custom',
        startDate: '2026-09-25',
        endDate: '2026-10-05',
      },
    });

    expect(full.mimeType).toBe(XLSX_MIME_TYPE);
    expect(full.filename).toBe(
      'checkr_grade-10-bonifacio_full_workbook_2026-09-25_to_2026-10-05.xlsx',
    );
    expect(full.sheetNames).toEqual([
      'Attendance Grid',
      'Attendance Log',
      'Hall Pass Log',
      'Session Summary',
    ]);
    for (const name of full.sheetNames) {
      expect(name.length).toBeLessThanOrEqual(31);
      expect(name).not.toMatch(/[\\/?*[\]:]/);
    }

    const files = unpackZip(full.bytes);
    const contentTypesXml = files.get('[Content_Types].xml')!;
    const workbookXml = files.get('xl/workbook.xml')!;
    const relsXml = files.get('xl/_rels/workbook.xml.rels')!;

    for (let i = 1; i <= 4; i += 1) {
      expect(contentTypesXml).toContain(
        `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
      );
      expect(relsXml).toContain(
        `<Relationship Id="rId${i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i}.xml"/>`,
      );
      expect(files.has(`xl/worksheets/sheet${i}.xml`)).toBe(true);
    }
    expect(relsXml).toContain(
      '<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
    );

    expect(workbookXml).toContain(
      '<sheet name="Attendance Grid" sheetId="1" r:id="rId1"/>',
    );
    expect(workbookXml).toContain(
      '<sheet name="Attendance Log" sheetId="2" r:id="rId2"/>',
    );
    expect(workbookXml).toContain(
      '<sheet name="Hall Pass Log" sheetId="3" r:id="rId3"/>',
    );
    expect(workbookXml).toContain(
      '<sheet name="Session Summary" sheetId="4" r:id="rId4"/>',
    );

    const gridXml = files.get('xl/worksheets/sheet1.xml')!;
    const attLogXml = files.get('xl/worksheets/sheet2.xml')!;
    const passLogXml = files.get('xl/worksheets/sheet3.xml')!;
    const summaryXml = files.get('xl/worksheets/sheet4.xml')!;

    // Sheet 1: multi-month Attendance Grid with September 2026, October 2026, and Overall Summary
    expect(getCellInlineText(getCellXml(gridXml, 'A1'))).toBe(
      'Attendance Grid — Grade 10 - Bonifacio',
    );
    expect(gridXml).toContain('September 2026');
    expect(gridXml).toContain('October 2026');
    expect(gridXml).toContain('Overall Summary');

    // Sheet 2: Attendance Log (4 records across both sessions)
    expect(getCellInlineText(getCellXml(attLogXml, 'A1'))).toBe(
      'Attendance Log — Grade 10 - Bonifacio',
    );
    expect(getCellInlineText(getCellXml(attLogXml, 'A5'))).toBe('Sep 28, 2026');
    expect(getCellInlineText(getCellXml(attLogXml, 'A8'))).toBe('Oct 2, 2026');

    // Sheet 3: Hall Pass Log (1 pass from Sep 28)
    expect(getCellInlineText(getCellXml(passLogXml, 'A1'))).toBe(
      'Hall Pass Log — Grade 10 - Bonifacio',
    );
    expect(getCellInlineText(getCellXml(passLogXml, 'A5'))).toBe(
      'Sep 28, 2026',
    );
    expect(getCellInlineText(getCellXml(passLogXml, 'G5'))).toBe('Restroom');

    // Sheet 4: Session Summary (2 sessions)
    expect(getCellInlineText(getCellXml(summaryXml, 'A1'))).toBe(
      'Session Summary — Grade 10 - Bonifacio',
    );
    expect(getCellInlineText(getCellXml(summaryXml, 'B5'))).toBe('Period 1');
    expect(getCellInlineText(getCellXml(summaryXml, 'B6'))).toBe('Period 2');

    // Single Class Session scope restricts all 4 tabs to that single session
    const singleSessionFull = await service.exportAnalyticsReport({
      sectionId: section.id,
      report: 'full_workbook',
      period: { kind: 'session', classSessionId: octSession.id },
    });
    expect(singleSessionFull.filename).toBe(
      'checkr_grade-10-bonifacio_full_workbook_session-2026-10-02-period-2.xlsx',
    );
    expect(singleSessionFull.sheetNames).toEqual([
      'Attendance Grid',
      'Attendance Log',
      'Hall Pass Log',
      'Session Summary',
    ]);

    const singleFiles = unpackZip(singleSessionFull.bytes);
    const singleGridXml = singleFiles.get('xl/worksheets/sheet1.xml')!;
    const singlePassXml = singleFiles.get('xl/worksheets/sheet3.xml')!;
    const singleSummaryXml = singleFiles.get('xl/worksheets/sheet4.xml')!;

    expect(getCellInlineText(getCellXml(singleGridXml, 'A2'))).toContain(
      '1 Class Session',
    );
    expect(singleGridXml).not.toContain('Overall Summary');
    expect(singlePassXml).toContain(
      'No Hall Passes in this reporting period.',
    );
    expect(getCellInlineText(getCellXml(singleSummaryXml, 'B5'))).toBe(
      'Period 2',
    );
    expect(singleSummaryXml).not.toContain('Period 1');
  });
});
