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

describe('CheckR Analytics .xlsx Attendance Grid', () => {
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
            cells: { 1: { value: 'Hello', style: 'studentName' } },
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
});
