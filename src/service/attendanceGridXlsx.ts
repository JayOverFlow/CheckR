import type {
  AttendanceRecord,
  AttendanceStatus,
  ClassSession,
  HallPass,
} from '../db/types.ts';
import {
  formatDateDisplay,
  formatDateIso,
  formatTime12h,
  MONTH_NAMES,
  parseLocalDateTime,
} from '../utils/time.ts';
import type { SectionAnalyticsResult, StudentAnalyticsSummary } from './analytics.ts';
import { compareStudentsByName } from './roster.ts';
import {
  colIndexToLetter,
  type CellStyleName,
  type XlsxCell,
  type XlsxMerge,
  type XlsxSheet,
} from './xlsxBuilder.ts';

const ATTENDANCE_CODE: Record<AttendanceStatus, string> = {
  Present: 'P',
  Late: 'L',
  Absent: 'A',
  Excused: 'E',
};

const ATTENDANCE_CELL_STYLE: Record<AttendanceStatus, CellStyleName> = {
  Present: 'statusPresent',
  Late: 'statusLate',
  Absent: 'statusAbsent',
  Excused: 'statusExcused',
};

type CalendarColumnSlot =
  | {
      kind: 'no-session';
      dateIso: string;
      monthKey: string;
      monthLabel: string;
      dayNumber: number;
    }
  | {
      kind: 'single-session';
      dateIso: string;
      monthKey: string;
      monthLabel: string;
      dayNumber: number;
      session: ClassSession;
    }
  | {
      kind: 'multi-session';
      dateIso: string;
      monthKey: string;
      monthLabel: string;
      dayNumber: number;
      session: ClassSession;
      timeLabel: string;
    };

export interface AttendanceGridDatasetInput {
  sectionName: string;
  sessionsChronological: ClassSession[];
  recordsBySession: Map<string, AttendanceRecord[]>;
  passesBySession?: Map<string, HallPass[]>;
  analytics: SectionAnalyticsResult;
}

function enumerateDates(startDateIso: string, endDateIso: string): string[] {
  const start = parseLocalDateTime(startDateIso, '00:00');
  const end = parseLocalDateTime(endDateIso, '00:00');
  const dates: string[] = [];
  let cursor = start;
  while (cursor.getTime() <= end.getTime()) {
    dates.push(formatDateIso(cursor));
    cursor = new Date(
      cursor.getFullYear(),
      cursor.getMonth(),
      cursor.getDate() + 1,
    );
  }
  return dates;
}

function formatMonthYear(dateIso: string): {
  monthKey: string;
  monthLabel: string;
  dayNumber: number;
} {
  const year = Number(dateIso.slice(0, 4));
  const month = Number(dateIso.slice(5, 7));
  const dayNumber = Number(dateIso.slice(8, 10));
  return {
    monthKey: dateIso.slice(0, 7),
    monthLabel: `${MONTH_NAMES[month - 1]} ${year}`,
    dayNumber,
  };
}

function formatReportingPeriodLabel(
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

function buildCalendarSlots(
  dates: string[],
  sessionsChronological: ClassSession[],
): CalendarColumnSlot[] {
  const sessionsByDate = new Map<string, ClassSession[]>();
  for (const session of sessionsChronological) {
    const list = sessionsByDate.get(session.date) ?? [];
    list.push(session);
    sessionsByDate.set(session.date, list);
  }

  const slots: CalendarColumnSlot[] = [];
  for (const dateIso of dates) {
    const { monthKey, monthLabel, dayNumber } = formatMonthYear(dateIso);
    const daySessions = sessionsByDate.get(dateIso) ?? [];

    if (daySessions.length === 0) {
      slots.push({
        kind: 'no-session',
        dateIso,
        monthKey,
        monthLabel,
        dayNumber,
      });
    } else if (daySessions.length === 1) {
      slots.push({
        kind: 'single-session',
        dateIso,
        monthKey,
        monthLabel,
        dayNumber,
        session: daySessions[0],
      });
    } else {
      for (const session of daySessions) {
        const timeLabel = formatTime12h(
          parseLocalDateTime(session.date, session.scheduledStartTime),
        );
        slots.push({
          kind: 'multi-session',
          dateIso,
          monthKey,
          monthLabel,
          dayNumber,
          session,
          timeLabel,
        });
      }
    }
  }
  return slots;
}

function setMergedRangeStyle(
  rowsMap: Map<number, Record<number, XlsxCell>>,
  merges: XlsxMerge[],
  startRow: number,
  startCol: number,
  endRow: number,
  endCol: number,
  topLeftCell: XlsxCell,
  fillStyle: CellStyleName,
) {
  for (let r = startRow; r <= endRow; r += 1) {
    const rowCells = rowsMap.get(r) ?? {};
    for (let c = startCol; c <= endCol; c += 1) {
      if (r === startRow && c === startCol) {
        rowCells[c] = topLeftCell;
      } else {
        rowCells[c] = { style: fillStyle };
      }
    }
    rowsMap.set(r, rowCells);
  }
  if (endRow > startRow || endCol > startCol) {
    merges.push({ startRow, startCol, endRow, endCol });
  }
}

interface StudentBlockRefs {
  presentRefs: string[];
  lateRefs: string[];
  absentRefs: string[];
  excusedRefs: string[];
  passesRefs: string[];
}

const SUMMARY_WIDTHS = [9, 8, 9, 9, 14, 12] as const;

function partitionCalendarBlocks(
  kind: SectionAnalyticsResult['bounds']['kind'],
  slots: CalendarColumnSlot[],
  sessionsChronological: ClassSession[],
): { blocks: CalendarColumnSlot[][]; isMultiMonth: boolean } {
  if (slots.length === 0) {
    return { blocks: [], isMultiMonth: false };
  }

  if (kind === 'custom' || kind === 'all') {
    const byMonth = new Map<string, CalendarColumnSlot[]>();
    for (const slot of slots) {
      const list = byMonth.get(slot.monthKey) ?? [];
      list.push(slot);
      byMonth.set(slot.monthKey, list);
    }

    const monthKeys =
      kind === 'all'
        ? (() => {
            const sessionMonths = new Set(
              sessionsChronological.map((s) => s.date.slice(0, 7)),
            );
            return Array.from(byMonth.keys()).filter((k) =>
              sessionMonths.has(k),
            );
          })()
        : Array.from(byMonth.keys());

    if (monthKeys.length >= 2) {
      return {
        blocks: monthKeys.map((k) => byMonth.get(k)!),
        isMultiMonth: true,
      };
    }
  }

  return { blocks: [slots], isMultiMonth: false };
}

function ensureColWidth(colWidths: number[], col1Based: number, width: number) {
  const idx = col1Based - 1;
  while (colWidths.length <= idx) {
    colWidths.push(0);
  }
  colWidths[idx] = Math.max(colWidths[idx], width);
}

function renderRegisterBlock(params: {
  blockSlots: CalendarColumnSlot[];
  startRow: number;
  sortedSummaries: StudentAnalyticsSummary[];
  recordLookup: Map<string, Map<string, AttendanceRecord>>;
  passCountLookup: Map<string, Map<string, number>> | null;
  rowsMap: Map<number, Record<number, XlsxCell>>;
  rowHeights: Map<number, number>;
  merges: XlsxMerge[];
  colWidths: number[];
  studentBlockRefs: Map<string, StudentBlockRefs>;
}): { lastRow: number; totalCols: number } {
  const {
    blockSlots,
    startRow,
    sortedSummaries,
    recordLookup,
    passCountLookup,
    rowsMap,
    rowHeights,
    merges,
    colWidths,
    studentBlockRefs,
  } = params;

  const firstCalCol = 2;
  const lastCalCol = firstCalCol + blockSlots.length - 1;
  const spacerCol = lastCalCol + 1;
  const presentCol = spacerCol + 1;
  const lateCol = spacerCol + 2;
  const absentCol = spacerCol + 3;
  const excusedCol = spacerCol + 4;
  const rateCol = spacerCol + 5;
  const passesCol = spacerCol + 6;
  const totalCols = passesCol;

  // Month + Year merged header spans across calendar columns
  rowHeights.set(startRow, 21);
  const monthSpanCounts = new Map<number, number>();
  let spanStartIdx = 0;
  while (spanStartIdx < blockSlots.length) {
    const key = blockSlots[spanStartIdx].monthKey;
    const label = blockSlots[spanStartIdx].monthLabel;
    let spanEndIdx = spanStartIdx;
    while (
      spanEndIdx + 1 < blockSlots.length &&
      blockSlots[spanEndIdx + 1].monthKey === key
    ) {
      spanEndIdx += 1;
    }
    const startCol = firstCalCol + spanStartIdx;
    const endCol = firstCalCol + spanEndIdx;
    const spanLen = endCol - startCol + 1;
    for (let c = startCol; c <= endCol; c += 1) {
      monthSpanCounts.set(c, spanLen);
    }
    setMergedRangeStyle(
      rowsMap,
      merges,
      startRow,
      startCol,
      startRow,
      endCol,
      { value: label, style: 'monthHeader' },
      'monthHeader',
    );
    spanStartIdx = spanEndIdx + 1;
  }

  ensureColWidth(colWidths, 1, 26);
  blockSlots.forEach((slot, idx) => {
    const col = firstCalCol + idx;
    const spanLen = monthSpanCounts.get(col) ?? 1;
    const baseWidth = slot.kind === 'multi-session' ? 9.5 : 5;
    // Widen columns when a month header spans only 1-2 columns (e.g. Single Class Session)
    const minForMonthHeader = spanLen <= 2 ? Math.ceil(16 / spanLen) : 0;
    ensureColWidth(colWidths, col, Math.max(baseWidth, minForMonthHeader));
  });
  ensureColWidth(colWidths, spacerCol, 2.5);
  SUMMARY_WIDTHS.forEach((w, idx) => {
    ensureColWidth(colWidths, presentCol + idx, w);
  });

  // Day row (and sub-time row when any date in this block has multiple sessions)
  const hasMultiSessionDay = blockSlots.some((s) => s.kind === 'multi-session');
  const dayRow = startRow + 1;
  const subTimeRow = dayRow + 1;
  const headerBottomRow = hasMultiSessionDay ? subTimeRow : dayRow;
  rowHeights.set(dayRow, 22);
  if (hasMultiSessionDay) {
    rowHeights.set(subTimeRow, 20);
  }

  setMergedRangeStyle(
    rowsMap,
    merges,
    dayRow,
    1,
    headerBottomRow,
    1,
    { value: 'Student', style: 'colHeaderLeft' },
    'colHeaderLeft',
  );

  let slotIdx = 0;
  while (slotIdx < blockSlots.length) {
    const slot = blockSlots[slotIdx];
    const col = firstCalCol + slotIdx;
    if (slot.kind === 'multi-session') {
      let groupEnd = slotIdx;
      while (
        groupEnd + 1 < blockSlots.length &&
        blockSlots[groupEnd + 1].dateIso === slot.dateIso
      ) {
        groupEnd += 1;
      }
      const endCol = firstCalCol + groupEnd;
      setMergedRangeStyle(
        rowsMap,
        merges,
        dayRow,
        col,
        dayRow,
        endCol,
        { value: slot.dayNumber, style: 'dayHeader' },
        'dayHeader',
      );
      const subRowCells = rowsMap.get(subTimeRow) ?? {};
      for (let i = slotIdx; i <= groupEnd; i += 1) {
        const subSlot = blockSlots[i];
        if (subSlot.kind === 'multi-session') {
          subRowCells[firstCalCol + i] = {
            value: subSlot.timeLabel,
            style: 'subTimeHeader',
          };
        }
      }
      rowsMap.set(subTimeRow, subRowCells);
      slotIdx = groupEnd + 1;
    } else {
      const style: CellStyleName =
        slot.kind === 'no-session' ? 'dayHeaderNoSession' : 'dayHeader';
      setMergedRangeStyle(
        rowsMap,
        merges,
        dayRow,
        col,
        headerBottomRow,
        col,
        { value: slot.dayNumber, style },
        style,
      );
      slotIdx += 1;
    }
  }

  const summaryHeaders: Array<{
    col: number;
    label: string;
    style: CellStyleName;
  }> = [
    { col: presentCol, label: 'Present', style: 'summaryHeaderPresent' },
    { col: lateCol, label: 'Late', style: 'summaryHeaderLate' },
    { col: absentCol, label: 'Absent', style: 'summaryHeaderAbsent' },
    { col: excusedCol, label: 'Excused', style: 'summaryHeaderExcused' },
    { col: rateCol, label: 'Attendance %', style: 'summaryHeaderNeutral' },
    { col: passesCol, label: 'Hall Passes', style: 'summaryHeaderNeutral' },
  ];
  for (const h of summaryHeaders) {
    setMergedRangeStyle(
      rowsMap,
      merges,
      dayRow,
      h.col,
      headerBottomRow,
      h.col,
      { value: h.label, style: h.style },
      h.style,
    );
  }

  const firstStudentRow = headerBottomRow + 1;
  if (sortedSummaries.length === 0) {
    rowsMap.set(firstStudentRow, {
      1: {
        value: 'No Students in this Section for this reporting period.',
        style: 'studentName',
      },
    });
    return { lastRow: firstStudentRow, totalCols };
  }

  const firstCalLetter = colIndexToLetter(firstCalCol);
  const lastCalLetter = colIndexToLetter(lastCalCol);
  const presentLetter = colIndexToLetter(presentCol);
  const lateLetter = colIndexToLetter(lateCol);
  const absentLetter = colIndexToLetter(absentCol);
  const excusedLetter = colIndexToLetter(excusedCol);
  const passesLetter = colIndexToLetter(passesCol);

  let totalPresent = 0;
  let totalLate = 0;
  let totalAbsent = 0;
  let totalExcused = 0;
  let totalHallPasses = 0;
  const sessionPresentCounts = new Array<number>(blockSlots.length).fill(0);

  sortedSummaries.forEach((summary, idx) => {
    const r = firstStudentRow + idx;
    rowHeights.set(r, 20);
    const { student } = summary;
    const rowCells: Record<number, XlsxCell> = {
      1: {
        value: `${student.lastName}, ${student.firstName}`,
        style: 'studentName',
      },
    };

    let blockPresent = 0;
    let blockLate = 0;
    let blockAbsent = 0;
    let blockExcused = 0;
    let blockPasses = 0;

    blockSlots.forEach((slot, sIdx) => {
      const col = firstCalCol + sIdx;
      if (slot.kind === 'no-session') {
        rowCells[col] = { style: 'noSessionCell' };
        return;
      }
      if (passCountLookup) {
        blockPasses +=
          passCountLookup.get(slot.session.id)?.get(student.id) ?? 0;
      }
      const rec = recordLookup.get(slot.session.id)?.get(student.id);
      if (!rec) {
        rowCells[col] = { style: 'statusBlank' };
        return;
      }
      if (rec.status === 'Present') {
        blockPresent += 1;
        sessionPresentCounts[sIdx] += 1;
      } else if (rec.status === 'Late') {
        blockLate += 1;
      } else if (rec.status === 'Absent') {
        blockAbsent += 1;
      } else if (rec.status === 'Excused') {
        blockExcused += 1;
      }
      rowCells[col] = {
        value: ATTENDANCE_CODE[rec.status],
        style: ATTENDANCE_CELL_STYLE[rec.status],
      };
    });

    const effectivePasses = passCountLookup ? blockPasses : summary.hallPassCount;
    const calRange = `${firstCalLetter}${r}:${lastCalLetter}${r}`;
    const denom = blockPresent + blockLate + blockAbsent;
    const cachedRate =
      denom === 0 ? '' : (blockPresent + blockLate) / denom;

    rowCells[presentCol] = {
      formula: `COUNTIF(${calRange},"P")`,
      cachedValue: blockPresent,
      style: 'summaryNumber',
    };
    rowCells[lateCol] = {
      formula: `COUNTIF(${calRange},"L")`,
      cachedValue: blockLate,
      style: 'summaryNumber',
    };
    rowCells[absentCol] = {
      formula: `COUNTIF(${calRange},"A")`,
      cachedValue: blockAbsent,
      style: 'summaryNumber',
    };
    rowCells[excusedCol] = {
      formula: `COUNTIF(${calRange},"E")`,
      cachedValue: blockExcused,
      style: 'summaryNumber',
    };
    rowCells[rateCol] = {
      formula: `IFERROR((${presentLetter}${r}+${lateLetter}${r})/(${presentLetter}${r}+${lateLetter}${r}+${absentLetter}${r}),"")`,
      cachedValue: cachedRate,
      style: 'summaryPercent',
    };
    rowCells[passesCol] = {
      value: effectivePasses,
      style: 'summaryNumber',
    };

    const refs = studentBlockRefs.get(student.id) ?? {
      presentRefs: [],
      lateRefs: [],
      absentRefs: [],
      excusedRefs: [],
      passesRefs: [],
    };
    refs.presentRefs.push(`${presentLetter}${r}`);
    refs.lateRefs.push(`${lateLetter}${r}`);
    refs.absentRefs.push(`${absentLetter}${r}`);
    refs.excusedRefs.push(`${excusedLetter}${r}`);
    refs.passesRefs.push(`${passesLetter}${r}`);
    studentBlockRefs.set(student.id, refs);

    totalPresent += blockPresent;
    totalLate += blockLate;
    totalAbsent += blockAbsent;
    totalExcused += blockExcused;
    totalHallPasses += effectivePasses;

    rowsMap.set(r, rowCells);
  });

  const lastStudentRow = firstStudentRow + sortedSummaries.length - 1;
  // Empty spacer row at lastStudentRow + 1; Totals (Present) at lastStudentRow + 2
  const totalsRow = lastStudentRow + 2;
  rowHeights.set(totalsRow, 22);

  const totalsCells: Record<number, XlsxCell> = {
    1: { value: 'Totals (Present)', style: 'totalsLabel' },
  };

  blockSlots.forEach((slot, sIdx) => {
    const col = firstCalCol + sIdx;
    if (slot.kind === 'no-session') {
      totalsCells[col] = { style: 'totalsNoSession' };
      return;
    }
    const colLetter = colIndexToLetter(col);
    totalsCells[col] = {
      formula: `COUNTIF(${colLetter}${firstStudentRow}:${colLetter}${lastStudentRow},"P")`,
      cachedValue: sessionPresentCounts[sIdx],
      style: 'totalsNumber',
    };
  });

  const totalDenom = totalPresent + totalLate + totalAbsent;
  const cachedTotalRate =
    totalDenom === 0 ? '' : (totalPresent + totalLate) / totalDenom;

  totalsCells[presentCol] = {
    formula: `SUM(${presentLetter}${firstStudentRow}:${presentLetter}${lastStudentRow})`,
    cachedValue: totalPresent,
    style: 'totalsSummaryNumber',
  };
  totalsCells[lateCol] = {
    formula: `SUM(${lateLetter}${firstStudentRow}:${lateLetter}${lastStudentRow})`,
    cachedValue: totalLate,
    style: 'totalsSummaryNumber',
  };
  totalsCells[absentCol] = {
    formula: `SUM(${absentLetter}${firstStudentRow}:${absentLetter}${lastStudentRow})`,
    cachedValue: totalAbsent,
    style: 'totalsSummaryNumber',
  };
  totalsCells[excusedCol] = {
    formula: `SUM(${excusedLetter}${firstStudentRow}:${excusedLetter}${lastStudentRow})`,
    cachedValue: totalExcused,
    style: 'totalsSummaryNumber',
  };
  totalsCells[rateCol] = {
    formula: `IFERROR((${presentLetter}${totalsRow}+${lateLetter}${totalsRow})/(${presentLetter}${totalsRow}+${lateLetter}${totalsRow}+${absentLetter}${totalsRow}),"")`,
    cachedValue: cachedTotalRate,
    style: 'totalsPercent',
  };
  totalsCells[passesCol] = {
    formula: `SUM(${passesLetter}${firstStudentRow}:${passesLetter}${lastStudentRow})`,
    cachedValue: totalHallPasses,
    style: 'totalsSummaryNumber',
  };

  rowsMap.set(totalsRow, totalsCells);
  return { lastRow: totalsRow, totalCols };
}

function renderOverallSummaryBlock(params: {
  startRow: number;
  sortedSummaries: StudentAnalyticsSummary[];
  studentBlockRefs: Map<string, StudentBlockRefs>;
  rowsMap: Map<number, Record<number, XlsxCell>>;
  rowHeights: Map<number, number>;
  merges: XlsxMerge[];
  colWidths: number[];
}) {
  const {
    startRow,
    sortedSummaries,
    studentBlockRefs,
    rowsMap,
    rowHeights,
    merges,
    colWidths,
  } = params;

  ensureColWidth(colWidths, 1, 26);
  SUMMARY_WIDTHS.forEach((w, idx) => {
    ensureColWidth(colWidths, 2 + idx, w);
  });

  rowHeights.set(startRow, 21);
  setMergedRangeStyle(
    rowsMap,
    merges,
    startRow,
    1,
    startRow,
    7,
    { value: 'Overall Summary', style: 'monthHeader' },
    'monthHeader',
  );

  const headerRow = startRow + 1;
  rowHeights.set(headerRow, 22);
  rowsMap.set(headerRow, {
    1: { value: 'Student', style: 'colHeaderLeft' },
    2: { value: 'Present', style: 'summaryHeaderPresent' },
    3: { value: 'Late', style: 'summaryHeaderLate' },
    4: { value: 'Absent', style: 'summaryHeaderAbsent' },
    5: { value: 'Excused', style: 'summaryHeaderExcused' },
    6: { value: 'Attendance %', style: 'summaryHeaderNeutral' },
    7: { value: 'Hall Passes', style: 'summaryHeaderNeutral' },
  });

  const firstStudentRow = headerRow + 1;
  if (sortedSummaries.length === 0) {
    rowsMap.set(firstStudentRow, {
      1: {
        value: 'No Students in this Section for this reporting period.',
        style: 'studentName',
      },
    });
    return;
  }

  let totalPresent = 0;
  let totalLate = 0;
  let totalAbsent = 0;
  let totalExcused = 0;
  let totalHallPasses = 0;

  sortedSummaries.forEach((summary, idx) => {
    const r = firstStudentRow + idx;
    rowHeights.set(r, 20);
    const { student } = summary;
    const refs = studentBlockRefs.get(student.id)!;
    const denom =
      summary.presentCount + summary.lateCount + summary.absentCount;
    const cachedRate =
      denom === 0 ? '' : (summary.presentCount + summary.lateCount) / denom;

    rowsMap.set(r, {
      1: {
        value: `${student.lastName}, ${student.firstName}`,
        style: 'studentName',
      },
      2: {
        formula: `SUM(${refs.presentRefs.join(',')})`,
        cachedValue: summary.presentCount,
        style: 'summaryNumber',
      },
      3: {
        formula: `SUM(${refs.lateRefs.join(',')})`,
        cachedValue: summary.lateCount,
        style: 'summaryNumber',
      },
      4: {
        formula: `SUM(${refs.absentRefs.join(',')})`,
        cachedValue: summary.absentCount,
        style: 'summaryNumber',
      },
      5: {
        formula: `SUM(${refs.excusedRefs.join(',')})`,
        cachedValue: summary.excusedCount,
        style: 'summaryNumber',
      },
      6: {
        formula: `IFERROR((B${r}+C${r})/(B${r}+C${r}+D${r}),"")`,
        cachedValue: cachedRate,
        style: 'summaryPercent',
      },
      7: {
        formula: `SUM(${refs.passesRefs.join(',')})`,
        cachedValue: summary.hallPassCount,
        style: 'summaryNumber',
      },
    });

    totalPresent += summary.presentCount;
    totalLate += summary.lateCount;
    totalAbsent += summary.absentCount;
    totalExcused += summary.excusedCount;
    totalHallPasses += summary.hallPassCount;
  });

  const lastStudentRow = firstStudentRow + sortedSummaries.length - 1;
  const totalsRow = lastStudentRow + 2;
  rowHeights.set(totalsRow, 22);

  const totalDenom = totalPresent + totalLate + totalAbsent;
  const cachedTotalRate =
    totalDenom === 0 ? '' : (totalPresent + totalLate) / totalDenom;

  rowsMap.set(totalsRow, {
    1: { value: 'Section Total', style: 'totalsLabel' },
    2: {
      formula: `SUM(B${firstStudentRow}:B${lastStudentRow})`,
      cachedValue: totalPresent,
      style: 'totalsSummaryNumber',
    },
    3: {
      formula: `SUM(C${firstStudentRow}:C${lastStudentRow})`,
      cachedValue: totalLate,
      style: 'totalsSummaryNumber',
    },
    4: {
      formula: `SUM(D${firstStudentRow}:D${lastStudentRow})`,
      cachedValue: totalAbsent,
      style: 'totalsSummaryNumber',
    },
    5: {
      formula: `SUM(E${firstStudentRow}:E${lastStudentRow})`,
      cachedValue: totalExcused,
      style: 'totalsSummaryNumber',
    },
    6: {
      formula: `IFERROR((B${totalsRow}+C${totalsRow})/(B${totalsRow}+C${totalsRow}+D${totalsRow}),"")`,
      cachedValue: cachedTotalRate,
      style: 'totalsPercent',
    },
    7: {
      formula: `SUM(G${firstStudentRow}:G${lastStudentRow})`,
      cachedValue: totalHallPasses,
      style: 'totalsSummaryNumber',
    },
  });
}

export function buildAttendanceGridSheet(
  input: AttendanceGridDatasetInput,
): XlsxSheet {
  const {
    sectionName,
    sessionsChronological,
    recordsBySession,
    passesBySession,
    analytics,
  } = input;
  const { bounds } = analytics;

  const dates =
    bounds.startDate && bounds.endDate
      ? enumerateDates(bounds.startDate, bounds.endDate)
      : sessionsChronological.length > 0
        ? enumerateDates(
            sessionsChronological[0].date,
            sessionsChronological[sessionsChronological.length - 1].date,
          )
        : [];

  const slots = buildCalendarSlots(dates, sessionsChronological);
  const periodLabel = formatReportingPeriodLabel(
    analytics,
    sessionsChronological,
  );
  const sessionCount = sessionsChronological.length;
  const sessionCountText = `${sessionCount} Class ${sessionCount === 1 ? 'Session' : 'Sessions'}`;

  const rowsMap = new Map<number, Record<number, XlsxCell>>();
  const rowHeights = new Map<number, number>();
  const merges: XlsxMerge[] = [];

  if (slots.length === 0) {
    const fallbackCols = 8;
    rowHeights.set(1, 26);
    rowHeights.set(2, 20);
    setMergedRangeStyle(
      rowsMap,
      merges,
      1,
      1,
      1,
      fallbackCols,
      { value: `Attendance Grid — ${sectionName}`, style: 'bannerTitle' },
      'bannerTitle',
    );
    setMergedRangeStyle(
      rowsMap,
      merges,
      2,
      1,
      2,
      fallbackCols,
      {
        value: `Period: ${periodLabel}  |  ${sessionCountText}`,
        style: 'bannerMeta',
      },
      'bannerMeta',
    );
    rowsMap.set(4, {
      1: {
        value: 'No Class Sessions recorded in this reporting period.',
        style: 'studentName',
      },
    });
    return {
      name: 'Attendance Grid',
      columnWidths: [28, 12, 12, 12, 12, 12, 14, 12],
      rows: Array.from(rowsMap.entries()).map(([rowNumber, cells]) => ({
        rowNumber,
        height: rowHeights.get(rowNumber),
        cells,
      })),
      merges,
    };
  }

  // Record & Hall Pass lookup maps: sessionId -> studentId -> value
  const recordLookup = new Map<string, Map<string, AttendanceRecord>>();
  const passCountLookup = passesBySession
    ? new Map<string, Map<string, number>>()
    : null;
  for (const session of sessionsChronological) {
    const byStudent = new Map<string, AttendanceRecord>();
    for (const rec of recordsBySession.get(session.id) ?? []) {
      byStudent.set(rec.studentId, rec);
    }
    recordLookup.set(session.id, byStudent);

    if (passCountLookup && passesBySession) {
      const counts = new Map<string, number>();
      for (const pass of passesBySession.get(session.id) ?? []) {
        counts.set(pass.studentId, (counts.get(pass.studentId) ?? 0) + 1);
      }
      passCountLookup.set(session.id, counts);
    }
  }

  const sortedSummaries = [...analytics.studentSummaries].sort((a, b) =>
    compareStudentsByName(a.student, b.student),
  );

  const { blocks, isMultiMonth } = partitionCalendarBlocks(
    bounds.kind,
    slots,
    sessionsChronological,
  );

  const colWidths: number[] = [];
  const studentBlockRefs = new Map<string, StudentBlockRefs>();
  let maxCols = isMultiMonth ? 7 : 0;
  let currentRow = 4;

  for (const blockSlots of blocks) {
    const { lastRow, totalCols } = renderRegisterBlock({
      blockSlots,
      startRow: currentRow,
      sortedSummaries,
      recordLookup,
      passCountLookup,
      rowsMap,
      rowHeights,
      merges,
      colWidths,
      studentBlockRefs,
    });
    maxCols = Math.max(maxCols, totalCols);
    currentRow = lastRow + 3; // 2 blank spacer rows between stacked blocks
  }

  if (isMultiMonth) {
    renderOverallSummaryBlock({
      startRow: currentRow,
      sortedSummaries,
      studentBlockRefs,
      rowsMap,
      rowHeights,
      merges,
      colWidths,
    });
  }

  // Banner Rows 1 & 2 (Row 3 is an empty spacer row)
  rowHeights.set(1, 26);
  rowHeights.set(2, 20);
  setMergedRangeStyle(
    rowsMap,
    merges,
    1,
    1,
    1,
    maxCols,
    { value: `Attendance Grid — ${sectionName}`, style: 'bannerTitle' },
    'bannerTitle',
  );
  setMergedRangeStyle(
    rowsMap,
    merges,
    2,
    1,
    2,
    maxCols,
    {
      value: `Period: ${periodLabel}  |  ${sessionCountText}`,
      style: 'bannerMeta',
    },
    'bannerMeta',
  );

  return {
    name: 'Attendance Grid',
    columnWidths: colWidths,
    rows: Array.from(rowsMap.entries()).map(([rowNumber, cells]) => ({
      rowNumber,
      height: rowHeights.get(rowNumber),
      cells,
    })),
    merges,
  };
}
