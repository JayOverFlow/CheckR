import type { CheckRDatabase } from '../db/database.ts';
import {
  DEFAULT_APP_SETTINGS,
  PASS_REASONS,
  type AttendanceRecord,
  type AttendanceStatus,
  type ClassSession,
  type HallPass,
  type PassReason,
  type Section,
  type Student,
} from '../db/types.ts';
import {
  formatDateIso,
  formatTime24h,
  parseLocalDateTime,
} from '../utils/time.ts';
import { compareStudentsByName } from './roster.ts';

export type AnalyticsPeriod =
  | { kind: 'week'; referenceDate: string }
  | { kind: 'month'; year: number; month: number }
  | { kind: 'all' }
  | { kind: 'session'; classSessionId: string };

export interface PeriodBounds {
  kind: AnalyticsPeriod['kind'];
  startDate: string | null;
  endDate: string | null;
  slug: string;
  label: string;
}

export interface AttendanceKpis {
  sessionsHeld: number;
  presentCount: number;
  lateCount: number;
  absentCount: number;
  excusedCount: number;
  unmarkedCount: number;
  attendanceRate: number | null;
}

export interface HallPassKpis {
  totalPasses: number;
  returnedCount: number;
  activeCount: number;
  unreturnedCount: number;
  overdueCount: number;
  averageDurationMinutes: number | null;
  reasonBreakdown: Record<PassReason, number>;
}

export interface StudentSessionRecordDetail {
  session: ClassSession;
  attendanceRecord: AttendanceRecord | null;
  hallPasses: Array<{
    hallPass: HallPass;
    durationMinutes: number | null;
    isOverdue: boolean;
  }>;
}

export interface StudentAnalyticsSummary {
  student: Student;
  presentCount: number;
  lateCount: number;
  absentCount: number;
  excusedCount: number;
  unmarkedCount: number;
  attendanceRate: number | null;
  hallPassCount: number;
  overduePassCount: number;
  unreturnedPassCount: number;
  totalPassMinutes: number;
  records: StudentSessionRecordDetail[];
}

export interface SessionAnalyticsSummary {
  session: ClassSession;
  presentCount: number;
  lateCount: number;
  absentCount: number;
  excusedCount: number;
  unmarkedCount: number;
  attendanceRate: number | null;
  totalPasses: number;
  overduePasses: number;
  unreturnedPasses: number;
  firstScanTime: string | null;
  lastPresentScanTime: string | null;
  lastScanTime: string | null;
  onTimeScanSpanSeconds: number | null;
  qrCount: number;
  manualCount: number;
}

export interface SectionAnalyticsResult {
  section: Section;
  bounds: PeriodBounds;
  attendance: AttendanceKpis;
  hallPasses: HallPassKpis;
  studentSummaries: StudentAnalyticsSummary[];
  sessionHistory: SessionAnalyticsSummary[];
}

export interface GetSectionAnalyticsInput {
  sectionId: string;
  period: AnalyticsPeriod;
  now?: Date | string;
}

export type AnalyticsCsvReport =
  | 'attendance_grid'
  | 'attendance_log'
  | 'hall_pass_log'
  | 'session_summary';

export interface ExportAnalyticsCsvInput {
  sectionId: string;
  report: AnalyticsCsvReport;
  period: AnalyticsPeriod;
  anonymize?: boolean;
  now?: Date | string;
}

export interface CsvExportResult {
  csv: string;
  filename: string;
  mimeType: 'text/csv;charset=utf-8;';
  anonymized: boolean;
  rowCount: number;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const SHORT_MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

function formatShortDate(date: Date): string {
  return `${SHORT_MONTH_NAMES[date.getMonth()]} ${date.getDate()}`;
}

function toNowMs(now?: Date | string): number {
  if (now === undefined) return Date.now();
  const parsed = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid timestamp: ${String(now)}`);
  }
  return parsed.getTime();
}

export function computeAttendanceRate(
  presentCount: number,
  lateCount: number,
  absentCount: number,
): number | null {
  const denominator = presentCount + lateCount + absentCount;
  if (denominator === 0) return null;
  return (presentCount + lateCount) / denominator;
}

function createEmptyReasonBreakdown(): Record<PassReason, number> {
  const breakdown = {} as Record<PassReason, number>;
  for (const reason of PASS_REASONS) {
    breakdown[reason] = 0;
  }
  return breakdown;
}

function compareSessionsChronological(a: ClassSession, b: ClassSession): number {
  const dateCmp = a.date.localeCompare(b.date);
  if (dateCmp !== 0) return dateCmp;
  const startCmp = a.scheduledStartTime.localeCompare(b.scheduledStartTime);
  if (startCmp !== 0) return startCmp;
  return a.openedAt.localeCompare(b.openedAt);
}

function slugifySegment(value: string, fallback = 'item'): string {
  const slug = value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || fallback;
}

function evaluateHallPassMetrics(
  pass: HallPass,
  session: ClassSession,
  nowMs: number,
): { durationMs: number | null; durationMinutes: number | null; isOverdue: boolean } {
  const thresholdMs = session.overdueThresholdMinutes * 60_000;
  const timeOutMs = new Date(pass.timeOut).getTime();

  if (pass.status === 'Active') {
    const elapsedMs = Math.max(0, nowMs - timeOutMs);
    return {
      durationMs: elapsedMs,
      durationMinutes: elapsedMs / 60_000,
      isOverdue: elapsedMs > thresholdMs,
    };
  }
  if (pass.status === 'Returned' && pass.timeBack) {
    const elapsedMs = Math.max(0, new Date(pass.timeBack).getTime() - timeOutMs);
    return {
      durationMs: elapsedMs,
      durationMinutes: elapsedMs / 60_000,
      isOverdue: elapsedMs > thresholdMs,
    };
  }
  return {
    durationMs: null,
    durationMinutes: null,
    isOverdue: false,
  };
}

export function stepWeek(dateIso: string, delta: number): string {
  const base = parseLocalDateTime(dateIso, '00:00');
  const shifted = new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate() + delta * 7,
  );
  return formatDateIso(shifted);
}

export function stepMonth(
  year: number,
  month: number,
  delta: number,
): { year: number; month: number } {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12
  ) {
    throw new Error(`Invalid year/month: ${year}-${month}`);
  }
  const shifted = new Date(year, month - 1 + delta, 1);
  return {
    year: shifted.getFullYear(),
    month: shifted.getMonth() + 1,
  };
}

export function getPeriodBounds(period: AnalyticsPeriod): PeriodBounds {
  if (period.kind === 'week') {
    const ref = parseLocalDateTime(period.referenceDate, '00:00');
    const dayOfWeek = ref.getDay();
    const offsetToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = new Date(
      ref.getFullYear(),
      ref.getMonth(),
      ref.getDate() + offsetToMonday,
    );
    const friday = new Date(
      monday.getFullYear(),
      monday.getMonth(),
      monday.getDate() + 4,
    );
    const startDate = formatDateIso(monday);
    const endDate = formatDateIso(friday);
    const yearLabel =
      monday.getFullYear() === friday.getFullYear()
        ? String(friday.getFullYear())
        : `${monday.getFullYear()}/${friday.getFullYear()}`;
    return {
      kind: 'week',
      startDate,
      endDate,
      slug: `${startDate}_to_${endDate}`,
      label: `${formatShortDate(monday)} – ${formatShortDate(friday)}, ${yearLabel}`,
    };
  }

  if (period.kind === 'month') {
    if (
      !Number.isInteger(period.year) ||
      !Number.isInteger(period.month) ||
      period.month < 1 ||
      period.month > 12
    ) {
      throw new Error(`Invalid month period: ${period.year}-${period.month}`);
    }
    const start = new Date(period.year, period.month - 1, 1);
    const end = new Date(period.year, period.month, 0);
    const mm = String(period.month).padStart(2, '0');
    return {
      kind: 'month',
      startDate: formatDateIso(start),
      endDate: formatDateIso(end),
      slug: `${period.year}-${mm}`,
      label: `${MONTH_NAMES[period.month - 1]} ${period.year}`,
    };
  }

  if (period.kind === 'session') {
    return {
      kind: 'session',
      startDate: null,
      endDate: null,
      slug: 'session',
      label: 'Single Class Session',
    };
  }

  return {
    kind: 'all',
    startDate: null,
    endDate: null,
    slug: 'all-time',
    label: 'All Time',
  };
}

interface LoadedAnalyticsDataset {
  section: Section;
  bounds: PeriodBounds;
  sessionsChronological: ClassSession[];
  recordsBySession: Map<string, AttendanceRecord[]>;
  passesBySession: Map<string, HallPass[]>;
  studentsById: Map<string, Student>;
  sortedStudents: Student[];
  nowMs: number;
}

async function loadAnalyticsDataset(
  db: CheckRDatabase,
  input: GetSectionAnalyticsInput,
): Promise<LoadedAnalyticsDataset> {
  const nowMs = toNowMs(input.now);
  const section = await db.sections.get(input.sectionId);
  if (!section) {
    throw new Error('Section not found.');
  }

  let bounds = getPeriodBounds(input.period);
  const allSectionSessions = await db.classSessions
    .where('sectionId')
    .equals(input.sectionId)
    .toArray();

  let filteredSessions: ClassSession[];
  if (input.period.kind === 'session') {
    const targetId = input.period.classSessionId;
    const match = allSectionSessions.find((s) => s.id === targetId);
    if (!match) {
      throw new Error('Class Session not found for this Section.');
    }
    filteredSessions = [match];
    const labelSuffix = match.label
      ? `-${slugifySegment(match.label, 'session')}`
      : `-${slugifySegment(match.scheduledStartTime, 'session')}`;
    bounds = {
      kind: 'session',
      startDate: match.date,
      endDate: match.date,
      slug: `session-${match.date}${labelSuffix}`,
      label: `${match.date}${match.label ? ` · ${match.label}` : ''}`,
    };
  } else if (bounds.startDate && bounds.endDate) {
    const start = bounds.startDate;
    const end = bounds.endDate;
    filteredSessions = allSectionSessions.filter(
      (s) => s.date >= start && s.date <= end,
    );
  } else {
    filteredSessions = allSectionSessions;
  }

  const sessionsChronological = [...filteredSessions].sort(
    compareSessionsChronological,
  );
  const sessionIds = sessionsChronological.map((s) => s.id);

  const [sectionStudents, allRecords, allPasses] = await Promise.all([
    db.students.where('sectionId').equals(input.sectionId).toArray(),
    sessionIds.length > 0
      ? db.attendanceRecords.where('classSessionId').anyOf(sessionIds).toArray()
      : Promise.resolve([] as AttendanceRecord[]),
    sessionIds.length > 0
      ? db.hallPasses.where('classSessionId').anyOf(sessionIds).toArray()
      : Promise.resolve([] as HallPass[]),
  ]);

  const recordsBySession = new Map<string, AttendanceRecord[]>();
  const passesBySession = new Map<string, HallPass[]>();
  for (const s of sessionsChronological) {
    recordsBySession.set(s.id, []);
    passesBySession.set(s.id, []);
  }
  const recordedStudentIds = new Set<string>();
  for (const r of allRecords) {
    recordsBySession.get(r.classSessionId)?.push(r);
    recordedStudentIds.add(r.studentId);
  }
  for (const p of allPasses) {
    passesBySession.get(p.classSessionId)?.push(p);
    recordedStudentIds.add(p.studentId);
  }

  const studentsById = new Map<string, Student>();
  for (const student of sectionStudents) {
    if (student.active || recordedStudentIds.has(student.id)) {
      studentsById.set(student.id, student);
    }
  }

  const missingIds = Array.from(recordedStudentIds).filter(
    (id) => !studentsById.has(id),
  );
  if (missingIds.length > 0) {
    const extraStudents = await db.students.bulkGet(missingIds);
    for (const student of extraStudents) {
      if (student) {
        studentsById.set(student.id, student);
      }
    }
  }

  const sortedStudents = Array.from(studentsById.values()).sort(
    compareStudentsByName,
  );

  return {
    section,
    bounds,
    sessionsChronological,
    recordsBySession,
    passesBySession,
    studentsById,
    sortedStudents,
    nowMs,
  };
}

function buildSectionAnalytics(dataset: LoadedAnalyticsDataset): SectionAnalyticsResult {
  const {
    section,
    bounds,
    sessionsChronological,
    recordsBySession,
    passesBySession,
    sortedStudents,
    nowMs,
  } = dataset;

  const activeStudentsInSection = sortedStudents.filter(
    (s) => s.sectionId === section.id && s.active,
  );

  let totalPresent = 0;
  let totalLate = 0;
  let totalAbsent = 0;
  let totalExcused = 0;
  let totalUnmarked = 0;

  let totalPasses = 0;
  let returnedCount = 0;
  let activeCount = 0;
  let unreturnedCount = 0;
  let overdueCount = 0;
  let durationSumMinutes = 0;
  let durationSampleCount = 0;
  const reasonBreakdown = createEmptyReasonBreakdown();

  const studentStatsMap = new Map<string, StudentAnalyticsSummary>();
  for (const student of sortedStudents) {
    studentStatsMap.set(student.id, {
      student,
      presentCount: 0,
      lateCount: 0,
      absentCount: 0,
      excusedCount: 0,
      unmarkedCount: 0,
      attendanceRate: null,
      hallPassCount: 0,
      overduePassCount: 0,
      unreturnedPassCount: 0,
      totalPassMinutes: 0,
      records: [],
    });
  }

  const sessionSummariesChronological: SessionAnalyticsSummary[] = [];

  for (const session of sessionsChronological) {
    const records = recordsBySession.get(session.id) ?? [];
    const passes = passesBySession.get(session.id) ?? [];

    let sPresent = 0;
    let sLate = 0;
    let sAbsent = 0;
    let sExcused = 0;
    let sQrCount = 0;
    let sManualCount = 0;

    let firstQrMs: number | null = null;
    let firstScanTime: string | null = null;
    let lastQrMs: number | null = null;
    let lastScanTime: string | null = null;
    let firstPresentQrMs: number | null = null;
    let lastPresentQrMs: number | null = null;
    let lastPresentScanTime: string | null = null;

    const recordByStudentId = new Map<string, AttendanceRecord>();

    for (const r of records) {
      recordByStudentId.set(r.studentId, r);
      if (r.status === 'Present') sPresent += 1;
      else if (r.status === 'Late') sLate += 1;
      else if (r.status === 'Absent') sAbsent += 1;
      else if (r.status === 'Excused') sExcused += 1;

      if (r.entryMethod === 'qr') {
        sQrCount += 1;
        const tsMs = new Date(r.recordedAt).getTime();
        if (firstQrMs === null || tsMs < firstQrMs) {
          firstQrMs = tsMs;
          firstScanTime = r.recordedAt;
        }
        if (lastQrMs === null || tsMs > lastQrMs) {
          lastQrMs = tsMs;
          lastScanTime = r.recordedAt;
        }
        if (r.status === 'Present') {
          if (firstPresentQrMs === null || tsMs < firstPresentQrMs) {
            firstPresentQrMs = tsMs;
          }
          if (lastPresentQrMs === null || tsMs > lastPresentQrMs) {
            lastPresentQrMs = tsMs;
            lastPresentScanTime = r.recordedAt;
          }
        }
      } else {
        sManualCount += 1;
      }

      const studentStat = studentStatsMap.get(r.studentId);
      if (studentStat) {
        if (r.status === 'Present') studentStat.presentCount += 1;
        else if (r.status === 'Late') studentStat.lateCount += 1;
        else if (r.status === 'Absent') studentStat.absentCount += 1;
        else if (r.status === 'Excused') studentStat.excusedCount += 1;
      }
    }

    let sUnmarked = 0;
    if (session.status === 'Open') {
      for (const student of activeStudentsInSection) {
        if (!recordByStudentId.has(student.id)) {
          sUnmarked += 1;
          const studentStat = studentStatsMap.get(student.id);
          if (studentStat) {
            studentStat.unmarkedCount += 1;
          }
        }
      }
    }

    let sTotalPasses = 0;
    let sOverduePasses = 0;
    let sUnreturnedPasses = 0;

    const passesByStudentId = new Map<
      string,
      StudentSessionRecordDetail['hallPasses']
    >();

    for (const pass of passes) {
      sTotalPasses += 1;
      totalPasses += 1;
      reasonBreakdown[pass.reason] += 1;

      if (pass.status === 'Returned') returnedCount += 1;
      else if (pass.status === 'Active') activeCount += 1;
      else if (pass.status === 'Unreturned') {
        unreturnedCount += 1;
        sUnreturnedPasses += 1;
      }

      const metrics = evaluateHallPassMetrics(pass, session, nowMs);
      if (metrics.isOverdue) {
        overdueCount += 1;
        sOverduePasses += 1;
      }
      if (pass.status === 'Returned' && metrics.durationMinutes !== null) {
        durationSumMinutes += metrics.durationMinutes;
        durationSampleCount += 1;
      }

      const studentStat = studentStatsMap.get(pass.studentId);
      if (studentStat) {
        studentStat.hallPassCount += 1;
        if (metrics.isOverdue) studentStat.overduePassCount += 1;
        if (pass.status === 'Unreturned') studentStat.unreturnedPassCount += 1;
        if (pass.status === 'Returned' && metrics.durationMinutes !== null) {
          studentStat.totalPassMinutes += metrics.durationMinutes;
        }
      }

      const list = passesByStudentId.get(pass.studentId) ?? [];
      list.push({
        hallPass: pass,
        durationMinutes: metrics.durationMinutes,
        isOverdue: metrics.isOverdue,
      });
      passesByStudentId.set(pass.studentId, list);
    }

    for (const student of sortedStudents) {
      const record = recordByStudentId.get(student.id) ?? null;
      const studentPasses = passesByStudentId.get(student.id) ?? [];
      if (
        record !== null ||
        studentPasses.length > 0 ||
        (session.status === 'Open' &&
          student.sectionId === section.id &&
          student.active)
      ) {
        studentStatsMap.get(student.id)?.records.push({
          session,
          attendanceRecord: record,
          hallPasses: studentPasses,
        });
      }
    }

    totalPresent += sPresent;
    totalLate += sLate;
    totalAbsent += sAbsent;
    totalExcused += sExcused;
    totalUnmarked += sUnmarked;

    const onTimeScanSpanSeconds =
      firstPresentQrMs !== null && lastPresentQrMs !== null
        ? Math.max(0, Math.round((lastPresentQrMs - firstPresentQrMs) / 1000))
        : null;

    sessionSummariesChronological.push({
      session,
      presentCount: sPresent,
      lateCount: sLate,
      absentCount: sAbsent,
      excusedCount: sExcused,
      unmarkedCount: sUnmarked,
      attendanceRate: computeAttendanceRate(sPresent, sLate, sAbsent),
      totalPasses: sTotalPasses,
      overduePasses: sOverduePasses,
      unreturnedPasses: sUnreturnedPasses,
      firstScanTime,
      lastPresentScanTime,
      lastScanTime,
      onTimeScanSpanSeconds,
      qrCount: sQrCount,
      manualCount: sManualCount,
    });
  }

  const studentSummaries = sortedStudents.map((student) => {
    const entry = studentStatsMap.get(student.id)!;
    entry.attendanceRate = computeAttendanceRate(
      entry.presentCount,
      entry.lateCount,
      entry.absentCount,
    );
    entry.records.reverse(); // newest session first for drilldown UI
    return entry;
  });

  const sessionHistory = [...sessionSummariesChronological].reverse();

  return {
    section,
    bounds,
    attendance: {
      sessionsHeld: sessionsChronological.length,
      presentCount: totalPresent,
      lateCount: totalLate,
      absentCount: totalAbsent,
      excusedCount: totalExcused,
      unmarkedCount: totalUnmarked,
      attendanceRate: computeAttendanceRate(totalPresent, totalLate, totalAbsent),
    },
    hallPasses: {
      totalPasses,
      returnedCount,
      activeCount,
      unreturnedCount,
      overdueCount,
      averageDurationMinutes:
        durationSampleCount > 0
          ? durationSumMinutes / durationSampleCount
          : null,
      reasonBreakdown,
    },
    studentSummaries,
    sessionHistory,
  };
}

export function createAnalyticsService(db: CheckRDatabase) {
  return {
    getPeriodBounds,
    stepWeek,
    stepMonth,

    async getSectionAnalytics(
      input: GetSectionAnalyticsInput,
    ): Promise<SectionAnalyticsResult> {
      const dataset = await loadAnalyticsDataset(db, input);
      return buildSectionAnalytics(dataset);
    },

    async exportAnalyticsCsv(
      input: ExportAnalyticsCsvInput,
    ): Promise<CsvExportResult> {
      const [dataset, storedSettings] = await Promise.all([
        loadAnalyticsDataset(db, input),
        db.settings.get('app'),
      ]);
      const settings = storedSettings
        ? { ...DEFAULT_APP_SETTINGS, ...storedSettings }
        : DEFAULT_APP_SETTINGS;
      const anonymize = input.anonymize ?? settings.anonymizeExportDefault;

      const analytics = buildSectionAnalytics(dataset);
      const { headers, rows } = buildReportTable(
        input.report,
        dataset,
        analytics,
        anonymize,
      );

      const sectionSlug = slugifySegment(dataset.section.name, 'section');
      const anonSuffix = anonymize ? '_anon' : '';
      const filename = `checkr_${sectionSlug}_${input.report}_${dataset.bounds.slug}${anonSuffix}.csv`;

      return {
        csv: serializeCsv(headers, rows),
        filename,
        mimeType: 'text/csv;charset=utf-8;',
        anonymized: anonymize,
        rowCount: rows.length,
      };
    },
  };
}

type CsvCell = string | number | null | undefined;

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;
const CSV_QUOTE_NEEDED_RE = /[,"\n\r]/;

function formatCsvCell(value: CsvCell): string {
  if (value === null || value === undefined) return '';
  let text: string;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    text = String(value);
  } else {
    text = value;
    if (FORMULA_PREFIX_RE.test(text)) {
      text = `'${text}`;
    }
  }
  if (CSV_QUOTE_NEEDED_RE.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function serializeCsv(headers: string[], rows: CsvCell[][]): string {
  const lines = [
    headers.map((h) => formatCsvCell(h)).join(','),
    ...rows.map((row) => row.map((cell) => formatCsvCell(cell)).join(',')),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}

const ATTENDANCE_CODE: Record<AttendanceStatus, string> = {
  Present: 'P',
  Late: 'L',
  Absent: 'A',
  Excused: 'E',
};

function roundTenths(value: number): number {
  return (Math.sign(value) * Math.round(Math.abs(value) * 10)) / 10 || 0;
}

function formatAttendancePercent(rate: number | null): string {
  if (rate === null) return '';
  return `${(rate * 100).toFixed(1)}%`;
}

function studentLabel(student: Student, anonymize: boolean): string {
  return anonymize
    ? student.scanCode
    : `${student.lastName}, ${student.firstName}`;
}

function compareStudentsForExport(
  a: Student,
  b: Student,
  anonymize: boolean,
): number {
  if (anonymize) {
    return a.scanCode.localeCompare(b.scanCode);
  }
  return compareStudentsByName(a, b);
}

function formatSessionHeader(session: ClassSession): string {
  return `${session.date} ${session.scheduledStartTime}${session.label ? ` (${session.label})` : ''}`;
}

function buildReportTable(
  report: AnalyticsCsvReport,
  dataset: LoadedAnalyticsDataset,
  analytics: SectionAnalyticsResult,
  anonymize: boolean,
): { headers: string[]; rows: CsvCell[][] } {
  const sessions = dataset.sessionsChronological;
  const sessionById = new Map(sessions.map((s) => [s.id, s]));

  if (report === 'attendance_grid') {
    const headers: string[] = [
      anonymize ? 'Scan Code' : 'Student',
      ...(anonymize ? [] : ['Student ID / LRN']),
      ...sessions.map(formatSessionHeader),
      'Present',
      'Late',
      'Absent',
      'Excused',
      'Attendance %',
      'Hall Passes',
    ];

    const recordLookupBySession = new Map<string, Map<string, AttendanceRecord>>();
    for (const session of sessions) {
      const map = new Map<string, AttendanceRecord>();
      for (const rec of dataset.recordsBySession.get(session.id) ?? []) {
        map.set(rec.studentId, rec);
      }
      recordLookupBySession.set(session.id, map);
    }

    const sortedSummaries = [...analytics.studentSummaries].sort((a, b) =>
      compareStudentsForExport(a.student, b.student, anonymize),
    );

    const rows: CsvCell[][] = sortedSummaries.map((summary) => {
      const { student } = summary;
      const sessionCells = sessions.map((session) => {
        const rec = recordLookupBySession.get(session.id)?.get(student.id);
        return rec ? ATTENDANCE_CODE[rec.status] : '';
      });
      return [
        studentLabel(student, anonymize),
        ...(anonymize ? [] : [student.studentId ?? '']),
        ...sessionCells,
        summary.presentCount,
        summary.lateCount,
        summary.absentCount,
        summary.excusedCount,
        formatAttendancePercent(summary.attendanceRate),
        summary.hallPassCount,
      ];
    });

    return { headers, rows };
  }

  if (report === 'attendance_log') {
    const headers: string[] = [
      'Date',
      'Session Label',
      anonymize ? 'Scan Code' : 'Student',
      ...(anonymize ? [] : ['Student ID / LRN']),
      'Attendance Status',
      'Recorded Time',
      'Minutes from Scheduled Start',
      'Entry Method',
      'Note',
    ];

    const rows: CsvCell[][] = [];
    for (const session of sessions) {
      const scheduledMs = parseLocalDateTime(
        session.date,
        session.scheduledStartTime,
      ).getTime();
      const records = [...(dataset.recordsBySession.get(session.id) ?? [])].sort(
        (a, b) => {
          const tsCmp = a.recordedAt.localeCompare(b.recordedAt);
          if (tsCmp !== 0) return tsCmp;
          const stA = dataset.studentsById.get(a.studentId);
          const stB = dataset.studentsById.get(b.studentId);
          if (stA && stB) return compareStudentsForExport(stA, stB, anonymize);
          return a.studentId.localeCompare(b.studentId);
        },
      );

      for (const rec of records) {
        const student = dataset.studentsById.get(rec.studentId);
        if (!student) continue;
        const minutesFromStart = roundTenths(
          (new Date(rec.recordedAt).getTime() - scheduledMs) / 60_000,
        );

        rows.push([
          session.date,
          session.label ?? '',
          studentLabel(student, anonymize),
          ...(anonymize ? [] : [student.studentId ?? '']),
          rec.status,
          formatTime24h(rec.recordedAt),
          minutesFromStart,
          rec.entryMethod,
          rec.note ?? '',
        ]);
      }
    }

    return { headers, rows };
  }

  if (report === 'hall_pass_log') {
    const headers: string[] = [
      'Date',
      'Session Label',
      anonymize ? 'Scan Code' : 'Student',
      ...(anonymize ? [] : ['Student ID / LRN']),
      'Time Out',
      'Time Back',
      'Duration (min)',
      'Pass Reason',
      'Reason Note',
      'Overdue',
      'Hall Pass Status',
      'Entry Method',
      'Return Entry Method',
    ];

    const rows: CsvCell[][] = [];
    for (const session of sessions) {
      const passes = [...(dataset.passesBySession.get(session.id) ?? [])].sort(
        (a, b) => a.timeOut.localeCompare(b.timeOut),
      );
      for (const pass of passes) {
        const student = dataset.studentsById.get(pass.studentId);
        if (!student) continue;
        const metrics = evaluateHallPassMetrics(pass, session, dataset.nowMs);
        const durationCell =
          metrics.durationMinutes !== null
            ? roundTenths(metrics.durationMinutes)
            : '';

        rows.push([
          session.date,
          session.label ?? '',
          studentLabel(student, anonymize),
          ...(anonymize ? [] : [student.studentId ?? '']),
          formatTime24h(pass.timeOut),
          pass.timeBack ? formatTime24h(pass.timeBack) : '',
          durationCell,
          pass.reason,
          pass.reasonNote ?? '',
          metrics.isOverdue ? 'Yes' : 'No',
          pass.status,
          pass.entryMethod,
          pass.returnEntryMethod ?? '',
        ]);
      }
    }

    return { headers, rows };
  }

  // session_summary
  const headers: string[] = [
    'Date',
    'Session Label',
    'Status',
    'Scheduled Start',
    'Session Opened',
    'Session Closed',
    'Present',
    'Late',
    'Absent',
    'Excused',
    'Unmarked',
    'Attendance %',
    'Total Hall Passes',
    'Overdue Passes',
    'Unreturned Passes',
    'First Scan Time',
    'Last Present Scan Time',
    'Last Scan Time',
    'On-Time Scan Span (sec)',
    'QR Count',
    'Manual Count',
  ];

  const summariesChronological = [...analytics.sessionHistory].reverse();
  const rows: CsvCell[][] = summariesChronological.map((s) => {
    const sess = sessionById.get(s.session.id) ?? s.session;
    return [
      sess.date,
      sess.label ?? '',
      sess.status,
      formatTime24h(parseLocalDateTime(sess.date, sess.scheduledStartTime)),
      formatTime24h(sess.openedAt),
      sess.closedAt ? formatTime24h(sess.closedAt) : '',
      s.presentCount,
      s.lateCount,
      s.absentCount,
      s.excusedCount,
      s.unmarkedCount,
      formatAttendancePercent(s.attendanceRate),
      s.totalPasses,
      s.overduePasses,
      s.unreturnedPasses,
      s.firstScanTime ? formatTime24h(s.firstScanTime) : '',
      s.lastPresentScanTime ? formatTime24h(s.lastPresentScanTime) : '',
      s.lastScanTime ? formatTime24h(s.lastScanTime) : '',
      s.onTimeScanSpanSeconds !== null ? s.onTimeScanSpanSeconds : '',
      s.qrCount,
      s.manualCount,
    ];
  });

  return { headers, rows };
}
