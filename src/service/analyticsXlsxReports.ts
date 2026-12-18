import type {
  AttendanceRecord,
  AttendanceStatus,
  ClassSession,
  EntryMethod,
  HallPass,
  Student,
} from '../db/types.ts';
import { evaluateHallPassTiming } from '../utils/hallPass.ts';
import {
  formatDateDisplay,
  formatShortDateDisplay,
  formatTime12h,
  isValidTimeHHmm,
  parseLocalDateTime,
} from '../utils/time.ts';
import type { SectionAnalyticsResult } from './analytics.ts';
import { compareStudentsByName } from './roster.ts';
import {
  canvasToXlsxSheet,
  createSheetCanvas,
  setMergedRangeStyle,
  type CellStyleName,
  type SheetCanvas,
  type XlsxCell,
  type XlsxSheet,
} from './xlsxBuilder.ts';

export interface TabularReportDatasetInput {
  sectionName: string;
  sessionsChronological: ClassSession[];
  recordsBySession: Map<string, AttendanceRecord[]>;
  passesBySession: Map<string, HallPass[]>;
  studentsById: Map<string, Student>;
  analytics: SectionAnalyticsResult;
  nowMs: number;
}

export const ATTENDANCE_STATUS_STYLE: Record<AttendanceStatus, CellStyleName> =
  {
    Present: 'statusPresent',
    Late: 'statusLate',
    Absent: 'statusAbsent',
    Excused: 'statusExcused',
  };

export function formatEntryMethodLabel(method: EntryMethod): string {
  return method === 'qr' ? 'QR Scan' : 'Manual';
}

export function roundTenths(value: number): number {
  return (Math.sign(value) * Math.round(Math.abs(value) * 10)) / 10 || 0;
}

export function formatReportingPeriodLabel(
  analytics: SectionAnalyticsResult,
  sessions: ClassSession[],
): string {
  if (analytics.bounds.kind === 'session' && sessions[0]) {
    const sess = sessions[0];
    const startTime = formatTime12h(
      parseLocalDateTime(sess.date, sess.scheduledStartTime),
    );
    return `${formatDateDisplay(sess.date)} · ${startTime}${sess.label ? ` (${sess.label})` : ''}`;
  }
  return analytics.bounds.label;
}

/** Populate rows 1-2 with the merged title and reporting-period metadata banner (row 3 left blank). */
export function addReportBanner(
  canvas: SheetCanvas,
  options: {
    bannerTitle: string;
    totalCols: number;
    analytics: SectionAnalyticsResult;
    sessionsChronological: ClassSession[];
  },
): void {
  const { bannerTitle, totalCols, analytics, sessionsChronological } = options;
  const periodLabel = formatReportingPeriodLabel(
    analytics,
    sessionsChronological,
  );
  const sessionCount = sessionsChronological.length;
  const sessionCountText = `${sessionCount} Class ${sessionCount === 1 ? 'Session' : 'Sessions'}`;

  canvas.rowHeights.set(1, 26);
  canvas.rowHeights.set(2, 20);
  setMergedRangeStyle(
    canvas.rowsMap,
    canvas.merges,
    1,
    1,
    1,
    totalCols,
    { value: bannerTitle, style: 'bannerTitle' },
    'bannerTitle',
  );
  setMergedRangeStyle(
    canvas.rowsMap,
    canvas.merges,
    2,
    1,
    2,
    totalCols,
    {
      value: `Period: ${periodLabel}  |  ${sessionCountText}`,
      style: 'bannerMeta',
    },
    'bannerMeta',
  );
}

interface TabularColumnDef {
  header: string;
  width: number;
  headerStyle?: CellStyleName;
}

function buildTabularReportSheet(options: {
  sheetName: string;
  bannerTitle: string;
  analytics: SectionAnalyticsResult;
  sessionsChronological: ClassSession[];
  columns: TabularColumnDef[];
  dataRows: XlsxCell[][];
  emptyMessage: string;
}): XlsxSheet {
  const {
    sheetName,
    bannerTitle,
    analytics,
    sessionsChronological,
    columns,
    dataRows,
    emptyMessage,
  } = options;
  const totalCols = columns.length;
  const canvas = createSheetCanvas(columns.map((c) => c.width));

  addReportBanner(canvas, {
    bannerTitle,
    totalCols,
    analytics,
    sessionsChronological,
  });

  // Row 4: Column headers
  canvas.rowHeights.set(4, 22);
  const headerCells: Record<number, XlsxCell> = {};
  columns.forEach((col, idx) => {
    headerCells[idx + 1] = {
      value: col.header,
      style: col.headerStyle ?? 'colHeader',
    };
  });
  canvas.rowsMap.set(4, headerCells);

  if (dataRows.length === 0) {
    canvas.rowHeights.set(5, 20);
    setMergedRangeStyle(
      canvas.rowsMap,
      canvas.merges,
      5,
      1,
      5,
      totalCols,
      { value: emptyMessage, style: 'dataLeft' },
      'dataLeft',
    );
  } else {
    dataRows.forEach((rowValues, rowIdx) => {
      const rowNumber = 5 + rowIdx;
      canvas.rowHeights.set(rowNumber, 20);
      const rowCells: Record<number, XlsxCell> = {};
      rowValues.forEach((cell, colIdx) => {
        rowCells[colIdx + 1] = cell;
      });
      canvas.rowsMap.set(rowNumber, rowCells);
    });
  }

  return canvasToXlsxSheet(sheetName, canvas);
}

export function buildAttendanceLogSheet(
  input: TabularReportDatasetInput,
): { sheet: XlsxSheet; rowCount: number } {
  const {
    sectionName,
    sessionsChronological,
    recordsBySession,
    studentsById,
    analytics,
  } = input;

  const dataRows: XlsxCell[][] = [];
  for (const session of sessionsChronological) {
    const scheduledMs = parseLocalDateTime(
      session.date,
      session.scheduledStartTime,
    ).getTime();
    const records = [...(recordsBySession.get(session.id) ?? [])].sort(
      (a, b) => {
        const tsCmp = a.recordedAt.localeCompare(b.recordedAt);
        if (tsCmp !== 0) return tsCmp;
        const stA = studentsById.get(a.studentId);
        const stB = studentsById.get(b.studentId);
        if (stA && stB) return compareStudentsByName(stA, stB);
        return a.studentId.localeCompare(b.studentId);
      },
    );

    for (const rec of records) {
      const student = studentsById.get(rec.studentId);
      if (!student) continue;
      const minutesFromStart = roundTenths(
        (new Date(rec.recordedAt).getTime() - scheduledMs) / 60_000,
      );

      dataRows.push([
        { value: formatShortDateDisplay(session.date), style: 'dataLeft' },
        { value: session.label ?? '', style: 'dataLeft' },
        {
          value: `${student.lastName}, ${student.firstName}`,
          style: 'dataLeft',
        },
        { value: rec.status, style: ATTENDANCE_STATUS_STYLE[rec.status] },
        { value: formatTime12h(rec.recordedAt), style: 'dataCenter' },
        { value: minutesFromStart, style: 'dataNumberGeneral' },
        { value: formatEntryMethodLabel(rec.entryMethod), style: 'dataCenter' },
        { value: rec.note ?? '', style: 'dataLeft' },
      ]);
    }
  }

  const sheet = buildTabularReportSheet({
    sheetName: 'Attendance Log',
    bannerTitle: `Attendance Log — ${sectionName}`,
    analytics,
    sessionsChronological,
    columns: [
      { header: 'Date', width: 15, headerStyle: 'colHeaderLeft' },
      { header: 'Session Label', width: 18, headerStyle: 'colHeaderLeft' },
      { header: 'Student', width: 24, headerStyle: 'colHeaderLeft' },
      { header: 'Attendance Status', width: 18, headerStyle: 'colHeader' },
      { header: 'Recorded Time', width: 15, headerStyle: 'colHeader' },
      {
        header: 'Minutes from Scheduled Start',
        width: 26,
        headerStyle: 'colHeader',
      },
      { header: 'Entry Method', width: 14, headerStyle: 'colHeader' },
      { header: 'Note', width: 28, headerStyle: 'colHeaderLeft' },
    ],
    dataRows,
    emptyMessage: 'No Attendance Records in this reporting period.',
  });

  return { sheet, rowCount: dataRows.length };
}

export function buildHallPassLogSheet(
  input: TabularReportDatasetInput,
): { sheet: XlsxSheet; rowCount: number } {
  const {
    sectionName,
    sessionsChronological,
    passesBySession,
    studentsById,
    analytics,
    nowMs,
  } = input;

  const dataRows: XlsxCell[][] = [];
  for (const session of sessionsChronological) {
    const passes = [...(passesBySession.get(session.id) ?? [])].sort((a, b) =>
      a.timeOut.localeCompare(b.timeOut),
    );
    for (const pass of passes) {
      const student = studentsById.get(pass.studentId);
      if (!student) continue;
      const metrics = evaluateHallPassTiming(
        pass,
        session.passTimeLimitMinutes,
        nowMs,
      );

      dataRows.push([
        { value: formatShortDateDisplay(session.date), style: 'dataLeft' },
        { value: session.label ?? '', style: 'dataLeft' },
        {
          value: `${student.lastName}, ${student.firstName}`,
          style: 'dataLeft',
        },
        { value: formatTime12h(pass.timeOut), style: 'dataCenter' },
        {
          value: pass.timeBack ? formatTime12h(pass.timeBack) : '',
          style: 'dataCenter',
        },
        metrics.durationMinutes !== null
          ? { value: roundTenths(metrics.durationMinutes), style: 'dataNumberGeneral' }
          : { value: '', style: 'dataCenter' },
        { value: pass.reason, style: 'dataLeft' },
        { value: pass.reasonNote ?? '', style: 'dataLeft' },
        {
          value: metrics.isOverTime ? 'Yes' : 'No',
          style: metrics.isOverTime ? 'alertCenter' : 'dataCenter',
        },
        {
          value: pass.status,
          style: pass.status === 'Unreturned' ? 'warningCenter' : 'dataCenter',
        },
        { value: formatEntryMethodLabel(pass.entryMethod), style: 'dataCenter' },
      ]);
    }
  }

  const sheet = buildTabularReportSheet({
    sheetName: 'Hall Pass Log',
    bannerTitle: `Hall Pass Log — ${sectionName}`,
    analytics,
    sessionsChronological,
    columns: [
      { header: 'Date', width: 15, headerStyle: 'colHeaderLeft' },
      { header: 'Session Label', width: 18, headerStyle: 'colHeaderLeft' },
      { header: 'Student', width: 24, headerStyle: 'colHeaderLeft' },
      { header: 'Time Out', width: 13, headerStyle: 'colHeader' },
      { header: 'Time Back', width: 13, headerStyle: 'colHeader' },
      { header: 'Duration (min)', width: 15, headerStyle: 'colHeader' },
      { header: 'Pass Reason', width: 18, headerStyle: 'colHeaderLeft' },
      { header: 'Reason Note', width: 24, headerStyle: 'colHeaderLeft' },
      { header: 'Over Time', width: 12, headerStyle: 'colHeader' },
      { header: 'Hall Pass Status', width: 17, headerStyle: 'colHeader' },
      { header: 'Entry Method', width: 14, headerStyle: 'colHeader' },
    ],
    dataRows,
    emptyMessage: 'No Hall Passes in this reporting period.',
  });

  return { sheet, rowCount: dataRows.length };
}

export function buildSessionSummarySheet(
  input: TabularReportDatasetInput,
): { sheet: XlsxSheet; rowCount: number } {
  const { sectionName, sessionsChronological, analytics } = input;
  const sessionById = new Map(sessionsChronological.map((s) => [s.id, s]));
  const summariesChronological = [...analytics.sessionHistory].reverse();

  const dataRows: XlsxCell[][] = summariesChronological.map((s) => {
    const sess = sessionById.get(s.session.id) ?? s.session;
    return [
      { value: formatShortDateDisplay(sess.date), style: 'dataLeft' },
      { value: sess.label ?? '', style: 'dataLeft' },
      { value: sess.status, style: 'dataCenter' },
      {
        value: formatTime12h(
          parseLocalDateTime(sess.date, sess.scheduledStartTime),
        ),
        style: 'dataCenter',
      },
      {
        value:
          sess.scheduledEndTime && isValidTimeHHmm(sess.scheduledEndTime)
            ? formatTime12h(
                parseLocalDateTime(sess.date, sess.scheduledEndTime),
              )
            : '',
        style: 'dataCenter',
      },
      { value: formatTime12h(sess.openedAt), style: 'dataCenter' },
      {
        value: sess.closedAt ? formatTime12h(sess.closedAt) : '',
        style: 'dataCenter',
      },
      { value: s.presentCount, style: 'summaryNumber' },
      { value: s.lateCount, style: 'summaryNumber' },
      { value: s.absentCount, style: 'summaryNumber' },
      { value: s.excusedCount, style: 'summaryNumber' },
      { value: s.unmarkedCount, style: 'summaryNumber' },
      s.attendanceRate !== null
        ? { value: s.attendanceRate, style: 'summaryPercent' }
        : { value: '', style: 'summaryPercent' },
      { value: s.totalPasses, style: 'summaryNumber' },
      { value: s.overTimePasses, style: 'summaryNumber' },
      { value: s.unreturnedPasses, style: 'summaryNumber' },
      {
        value: s.firstScanTime ? formatTime12h(s.firstScanTime) : '',
        style: 'dataCenter',
      },
      {
        value: s.lastPresentScanTime
          ? formatTime12h(s.lastPresentScanTime)
          : '',
        style: 'dataCenter',
      },
      {
        value: s.lastScanTime ? formatTime12h(s.lastScanTime) : '',
        style: 'dataCenter',
      },
      s.onTimeScanSpanSeconds !== null
        ? { value: s.onTimeScanSpanSeconds, style: 'summaryNumber' }
        : { value: '', style: 'dataCenter' },
      { value: s.qrCount, style: 'summaryNumber' },
      { value: s.manualCount, style: 'summaryNumber' },
    ];
  });

  const sheet = buildTabularReportSheet({
    sheetName: 'Session Summary',
    bannerTitle: `Session Summary — ${sectionName}`,
    analytics,
    sessionsChronological,
    columns: [
      { header: 'Date', width: 15, headerStyle: 'colHeaderLeft' },
      { header: 'Session Label', width: 18, headerStyle: 'colHeaderLeft' },
      { header: 'Status', width: 11, headerStyle: 'colHeader' },
      { header: 'Scheduled Start', width: 16, headerStyle: 'colHeader' },
      { header: 'Scheduled End', width: 16, headerStyle: 'colHeader' },
      { header: 'Session Opened', width: 16, headerStyle: 'colHeader' },
      { header: 'Session Closed', width: 16, headerStyle: 'colHeader' },
      { header: 'Present', width: 10, headerStyle: 'summaryHeaderPresent' },
      { header: 'Late', width: 10, headerStyle: 'summaryHeaderLate' },
      { header: 'Absent', width: 10, headerStyle: 'summaryHeaderAbsent' },
      { header: 'Excused', width: 10, headerStyle: 'summaryHeaderExcused' },
      { header: 'Unmarked', width: 11, headerStyle: 'colHeader' },
      { header: 'Attendance %', width: 14, headerStyle: 'colHeader' },
      { header: 'Total Hall Passes', width: 17, headerStyle: 'colHeader' },
      { header: 'Over Time Passes', width: 17, headerStyle: 'colHeader' },
      { header: 'Unreturned Passes', width: 18, headerStyle: 'colHeader' },
      { header: 'First Scan Time', width: 16, headerStyle: 'colHeader' },
      {
        header: 'Last Present Scan Time',
        width: 22,
        headerStyle: 'colHeader',
      },
      { header: 'Last Scan Time', width: 16, headerStyle: 'colHeader' },
      {
        header: 'On-Time Scan Span (sec)',
        width: 23,
        headerStyle: 'colHeader',
      },
      { header: 'QR Count', width: 11, headerStyle: 'colHeader' },
      { header: 'Manual Count', width: 14, headerStyle: 'colHeader' },
    ],
    dataRows,
    emptyMessage: 'No Class Sessions in this reporting period.',
  });

  return { sheet, rowCount: dataRows.length };
}
