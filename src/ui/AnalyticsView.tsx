import { useId, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  BarChart3,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Lock,
  X,
} from 'lucide-react';
import { shareOrDownloadFile } from '../adapters/exportFile.ts';
import { PASS_REASONS, type Section } from '../db/types.ts';
import {
  getPeriodBounds,
  stepMonth,
  stepWeek,
  type AnalyticsCsvReport,
  type AnalyticsPeriod,
  type AnalyticsXlsxReport,
  type CheckRService,
  type StudentAnalyticsSummary,
} from '../service/index.ts';
import {
  formatDateDisplay,
  formatDateIso,
  formatTime12h,
  parseLocalDateTime,
} from '../utils/time.ts';
import {
  computeLateRate,
  computePassReasonPercent,
  computePassesPerSession,
  syncCustomDateRange,
  type CustomDateRange,
} from './analyticsMetrics.ts';
import { STATUS_BADGE_CLASSES } from './attendanceStatusStyles.ts';
import { useModalDialog, useRetainedValue } from './useModalDialog.ts';
import { useTransientFeedback } from './useTransientFeedback.ts';

interface AnalyticsViewProps {
  service: CheckRService;
  sections: Section[];
  activeSectionId: string | null;
  onSelectSection: (sectionId: string) => void;
  onOpenSessionRoster: (classSessionId: string) => void;
  onOpenSections: () => void;
  onToast?: (message: string) => void;
}

type PeriodKind = 'week' | 'month' | 'custom' | 'all';
type ExportReportId = AnalyticsXlsxReport | AnalyticsCsvReport;

const EXPORT_REPORTS: Array<{
  id: ExportReportId;
  label: string;
  formatLabel: 'Excel .xlsx' | 'CSV';
  hint: string;
}> = [
  {
    id: 'attendance_grid',
    label: 'Attendance Grid',
    formatLabel: 'Excel .xlsx',
    hint: 'Color-coded calendar register with live formulas',
  },
  {
    id: 'attendance_log',
    label: 'Attendance Log',
    formatLabel: 'CSV',
    hint: 'Per-record 24h timestamps & notes',
  },
  {
    id: 'hall_pass_log',
    label: 'Hall Pass Log',
    formatLabel: 'CSV',
    hint: 'Time out, time back & durations',
  },
  {
    id: 'session_summary',
    label: 'Session Summary',
    formatLabel: 'CSV',
    hint: 'Class Session attendance & timing metrics',
  },
];

function formatRatePercent(rate: number | null): string {
  if (rate === null) return '—';
  return `${(rate * 100).toFixed(1)}%`;
}

function formatDurationMinutes(minutes: number | null): string {
  if (minutes === null) return '—';
  return `${minutes.toFixed(1)}m`;
}

export function AnalyticsView({
  service,
  sections,
  activeSectionId,
  onSelectSection,
  onOpenSessionRoster,
  onOpenSections,
  onToast,
}: AnalyticsViewProps) {
  const [periodKind, setPeriodKind] = useState<PeriodKind>('week');
  const [weekRefDate, setWeekRefDate] = useState<string>(() =>
    formatDateIso(new Date()),
  );
  const [monthCursor, setMonthCursor] = useState<{
    year: number;
    month: number;
  }>(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() + 1 };
  });
  const [customRange, setCustomRange] = useState<CustomDateRange>(() => {
    const weekBounds = getPeriodBounds({
      kind: 'week',
      referenceDate: formatDateIso(new Date()),
    });
    return {
      startDate: weekBounds.startDate ?? formatDateIso(new Date()),
      endDate: weekBounds.endDate ?? formatDateIso(new Date()),
    };
  });
  const [exportScope, setExportScope] = useState<string>('window');
  const [exportingReport, setExportingReport] =
    useState<ExportReportId | null>(null);
  const [exportNotice, setExportNotice] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(
    null,
  );
  const exportFeedback = useTransientFeedback();

  const studentDialogRef = useRef<HTMLDialogElement | null>(null);
  const studentDialogTitleId = useId();
  useModalDialog(
    studentDialogRef,
    selectedStudentId !== null,
    () => setSelectedStudentId(null),
  );

  const activeSection =
    sections.find((s) => s.id === activeSectionId) ?? sections[0] ?? null;

  const activePeriod: AnalyticsPeriod = useMemo(() => {
    if (periodKind === 'week') {
      return { kind: 'week', referenceDate: weekRefDate };
    }
    if (periodKind === 'month') {
      return {
        kind: 'month',
        year: monthCursor.year,
        month: monthCursor.month,
      };
    }
    if (periodKind === 'custom') {
      return {
        kind: 'custom',
        startDate: customRange.startDate,
        endDate: customRange.endDate,
      };
    }
    return { kind: 'all' };
  }, [periodKind, weekRefDate, monthCursor, customRange]);

  const bounds = useMemo(() => getPeriodBounds(activePeriod), [activePeriod]);

  const analytics = useLiveQuery(
    () =>
      activeSection
        ? service.getSectionAnalytics({
            sectionId: activeSection.id,
            period: activePeriod,
          })
        : Promise.resolve(null),
    [service, activeSection?.id, bounds.kind, bounds.slug],
    null,
  );

  const selectedStudentSummary: StudentAnalyticsSummary | null = useMemo(() => {
    if (!analytics || !selectedStudentId) return null;
    return (
      analytics.studentSummaries.find(
        (s) => s.student.id === selectedStudentId,
      ) ?? null
    );
  }, [analytics, selectedStudentId]);

  const renderedStudentSummary = useRetainedValue(selectedStudentSummary);

  const effectiveExportSessionId = useMemo(() => {
    if (exportScope === 'window' || !analytics) return null;
    return analytics.sessionHistory.some((s) => s.session.id === exportScope)
      ? exportScope
      : null;
  }, [exportScope, analytics]);

  if (!activeSection) {
    return (
      <div className="p-4">
        <div className="ios-card p-5 space-y-3">
          <div className="flex items-center gap-2 text-[var(--ink)]">
            <BarChart3 className="h-5 w-5" aria-hidden="true" />
            <h1 className="font-display text-lg font-bold">
              No Section selected
            </h1>
          </div>
          <p className="text-sm text-[var(--ink-muted)]">
            Create a Section and run a Class Session to inspect attendance
            trends, Hall Pass metrics, and report exports.
          </p>
          <button
            type="button"
            onClick={onOpenSections}
            className="ios-btn-primary"
          >
            Go to Sections
          </button>
        </div>
      </div>
    );
  }

  function handleSelectPeriodKind(nextKind: PeriodKind) {
    setPeriodKind(nextKind);
    setExportScope('window');
    if (nextKind === 'week' && periodKind === 'week') {
      setWeekRefDate(formatDateIso(new Date()));
    } else if (nextKind === 'month' && periodKind === 'month') {
      const now = new Date();
      setMonthCursor({ year: now.getFullYear(), month: now.getMonth() + 1 });
    }
  }

  function handleStepPeriod(delta: -1 | 1) {
    setExportScope('window');
    if (periodKind === 'week') {
      setWeekRefDate((prev) => stepWeek(prev, delta));
    } else if (periodKind === 'month') {
      setMonthCursor((prev) => stepMonth(prev.year, prev.month, delta));
    }
  }

  function handleCustomDateChange(
    field: keyof CustomDateRange,
    nextValue: string,
  ) {
    setExportScope('window');
    setCustomRange((prev) => syncCustomDateRange(prev, field, nextValue));
  }

  async function handleExportReport(report: ExportReportId) {
    if (!activeSection) return;
    setExportNotice(null);
    exportFeedback.clear(report);
    setExportingReport(report);
    try {
      const targetPeriod: AnalyticsPeriod = effectiveExportSessionId
        ? { kind: 'session', classSessionId: effectiveExportSessionId }
        : activePeriod;

      let filename: string;
      let rowCount: number;
      let outcome: Awaited<ReturnType<typeof shareOrDownloadFile>>;

      if (report === 'attendance_grid') {
        const result = await service.exportAnalyticsReport({
          sectionId: activeSection.id,
          report: 'attendance_grid',
          period: targetPeriod,
        });
        filename = result.filename;
        rowCount = result.rowCount;
        outcome = await shareOrDownloadFile(
          result.filename,
          new Blob([result.bytes.slice()], { type: result.mimeType }),
          result.mimeType,
        );
      } else {
        const result = await service.exportAnalyticsCsv({
          sectionId: activeSection.id,
          report,
          period: targetPeriod,
        });
        filename = result.filename;
        rowCount = result.rowCount;
        outcome = await shareOrDownloadFile(
          result.filename,
          result.csv,
          result.mimeType,
        );
      }

      if (outcome === 'cancelled') {
        setExportNotice({
          tone: 'error',
          text: `Export cancelled (${filename}).`,
        });
      } else {
        const countLabel =
          report === 'attendance_grid'
            ? rowCount === 1
              ? 'Student'
              : 'Students'
            : rowCount === 1
              ? 'row'
              : 'rows';
        setExportNotice({
          tone: 'success',
          text: `${outcome === 'shared' ? 'Shared' : 'Downloaded'} ${filename} (${rowCount} ${countLabel}).`,
        });
        exportFeedback.trigger(report);
        onToast?.(
          `${outcome === 'shared' ? 'Shared' : 'Downloaded'} ${filename}.`,
        );
      }
    } catch (err) {
      setExportNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Could not export report.',
      });
    } finally {
      setExportingReport(null);
    }
  }

  const attendance = analytics?.attendance;
  const hallPasses = analytics?.hallPasses;
  const lateRate = attendance
    ? computeLateRate(attendance.presentCount, attendance.lateCount)
    : null;
  const passesPerSession =
    attendance && hallPasses
      ? computePassesPerSession(hallPasses.totalPasses, attendance.sessionsHeld)
      : null;

  const attTotalForBar = attendance
    ? attendance.presentCount + attendance.lateCount + attendance.absentCount
    : 0;

  return (
    <div className="space-y-5 p-4 pb-6">
      {/* Large iOS Title & Window Controls */}
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h1 className="ios-title">Analytics</h1>
            <p className="tabular mt-0.5 text-xs text-[var(--ink-muted)]">
              {bounds.label} ·{' '}
              {attendance
                ? `${attendance.sessionsHeld} Class ${
                    attendance.sessionsHeld === 1 ? 'Session' : 'Sessions'
                  }`
                : 'Loading…'}
              {periodKind === 'week' ? ' · Mon–Fri' : ''}
            </p>
          </div>

          {(periodKind === 'week' || periodKind === 'month') && (
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleStepPeriod(-1)}
                aria-label={
                  periodKind === 'week' ? 'Previous week' : 'Previous month'
                }
                className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-low)]"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => handleStepPeriod(1)}
                aria-label={
                  periodKind === 'week' ? 'Next week' : 'Next month'
                }
                className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-low)]"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>

        {/* Section Switcher when >1 Section */}
        {sections.length > 1 && (
          <label className="ios-card flex items-center gap-2 px-3 py-1 text-xs font-medium text-[var(--ink-muted)]">
            <span className="shrink-0">Section</span>
            <select
              aria-label="Analytics Section"
              value={activeSection.id}
              onChange={(e) => {
                setExportScope('window');
                setSelectedStudentId(null);
                onSelectSection(e.target.value);
              }}
              className="min-w-0 flex-1 bg-transparent text-right text-xs font-semibold text-[var(--ink)]"
            >
              {sections.map((sec) => (
                <option key={sec.id} value={sec.id}>
                  {sec.name}
                </option>
              ))}
            </select>
          </label>
        )}

        {/* Reporting Window Segmented Control */}
        <div
          role="group"
          aria-label="Reporting window"
          className="ios-segmented grid-cols-4"
        >
          {(
            [
              { id: 'week', label: 'Week' },
              { id: 'month', label: 'Month' },
              { id: 'custom', label: 'Custom' },
              { id: 'all', label: 'All Time' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={periodKind === item.id}
              onClick={() => handleSelectPeriodKind(item.id)}
              className="ios-seg-btn px-2 text-xs whitespace-nowrap"
            >
              {item.label}
            </button>
          ))}
        </div>

        {periodKind === 'custom' && (
          <div className="ios-list">
            <label className="flex items-center justify-between gap-3 px-3.5 py-2">
              <span className="shrink-0 text-sm font-medium text-[var(--ink)]">
                From
              </span>
              <input
                type="date"
                value={customRange.startDate}
                onChange={(e) =>
                  handleCustomDateChange('startDate', e.target.value)
                }
                className="ios-input tabular w-auto min-w-0 max-w-full text-right text-sm font-medium"
              />
            </label>
            <label className="flex items-center justify-between gap-3 px-3.5 py-2">
              <span className="shrink-0 text-sm font-medium text-[var(--ink)]">
                To
              </span>
              <input
                type="date"
                value={customRange.endDate}
                onChange={(e) =>
                  handleCustomDateChange('endDate', e.target.value)
                }
                className="ios-input tabular w-auto min-w-0 max-w-full text-right text-sm font-medium"
              />
            </label>
          </div>
        )}
      </div>

      {/* Key Metrics 2x2 Grid */}
      <section aria-label="Key metrics">
        <div className="tabular grid grid-cols-2 gap-2.5">
          <div className="ios-card p-3.5">
            <p className="text-xs font-medium text-[var(--ink-muted)]">
              Attendance Rate
            </p>
            <p className="font-display mt-1 text-2xl font-bold text-[var(--attendance-strong)]">
              {formatRatePercent(attendance?.attendanceRate ?? null)}
            </p>
          </div>
          <div className="ios-card p-3.5">
            <p className="text-xs font-medium text-[var(--ink-muted)]">
              Late Rate
            </p>
            <p className="font-display mt-1 text-2xl font-bold text-[var(--hallpass-ink)]">
              {formatRatePercent(lateRate)}
            </p>
          </div>
          <div className="ios-card p-3.5">
            <p className="text-xs font-medium text-[var(--ink-muted)]">
              Passes / Session
            </p>
            <p className="font-display mt-1 text-2xl font-bold text-[var(--ink)]">
              {passesPerSession !== null ? passesPerSession.toFixed(1) : '—'}
            </p>
          </div>
          <div className="ios-card p-3.5">
            <p className="text-xs font-medium text-[var(--ink-muted)]">
              Avg Pass Time
            </p>
            <p className="font-display mt-1 text-2xl font-bold text-[var(--ink)]">
              {formatDurationMinutes(
                hallPasses?.averageDurationMinutes ?? null,
              )}
            </p>
          </div>
        </div>
      </section>

      {/* Attendance Status Breakdown */}
      <section aria-labelledby="attendance-breakdown-heading">
        <h2 id="attendance-breakdown-heading" className="ios-section-label">
          Attendance Breakdown
        </h2>
        <div className="ios-card p-3.5 space-y-3">
          {attTotalForBar > 0 && attendance && (
            <div
              className="flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]"
              aria-hidden="true"
            >
              <div
                style={{
                  width: `${(attendance.presentCount / attTotalForBar) * 100}%`,
                }}
                className="bg-[var(--attendance)]"
              />
              <div
                style={{
                  width: `${(attendance.lateCount / attTotalForBar) * 100}%`,
                }}
                className="bg-[var(--hallpass)]"
              />
              <div
                style={{
                  width: `${(attendance.absentCount / attTotalForBar) * 100}%`,
                }}
                className="bg-[var(--alert)]"
              />
            </div>
          )}

          <div className="tabular grid grid-cols-4 gap-1.5 text-center text-xs">
            <div className="rounded-lg bg-[var(--attendance-soft)] px-1.5 py-2">
              <p className="text-base font-bold text-[var(--attendance-strong)]">
                {attendance?.presentCount ?? 0}
              </p>
              <p className="font-medium text-[var(--attendance-strong)]">
                Present
              </p>
            </div>
            <div className="rounded-lg bg-[var(--hallpass-soft)] px-1.5 py-2">
              <p className="text-base font-bold text-[var(--hallpass-ink)]">
                {attendance?.lateCount ?? 0}
              </p>
              <p className="font-medium text-[var(--hallpass-ink)]">Late</p>
            </div>
            <div className="rounded-lg bg-[var(--alert-soft)] px-1.5 py-2">
              <p className="text-base font-bold text-[var(--alert)]">
                {attendance?.absentCount ?? 0}
              </p>
              <p className="font-medium text-[var(--alert)]">Absent</p>
            </div>
            <div className="rounded-lg bg-[var(--excused-soft)] px-1.5 py-2">
              <p className="text-base font-bold text-[var(--excused)]">
                {attendance?.excusedCount ?? 0}
              </p>
              <p className="font-medium text-[var(--excused)]">Excused</p>
            </div>
          </div>

          <p className="text-[11px] text-[var(--ink-muted)]">
            Attendance Rate = (Present + Late) / (Present + Late + Absent). Late
            Rate = Late / (Present + Late). Excused shown separately
            {attendance && attendance.unmarkedCount > 0
              ? ` · ${attendance.unmarkedCount} Unmarked in Open Class Sessions excluded.`
              : '.'}
          </p>
        </div>
      </section>

      {/* Hall Pass Breakdown & Pass Reasons */}
      <section aria-labelledby="pass-reasons-heading">
        <h2 id="pass-reasons-heading" className="ios-section-label">
          Hall Passes &amp; Pass Reasons
        </h2>
        <div className="ios-card p-3.5 space-y-3.5">
          <div className="tabular grid grid-cols-4 gap-1.5 text-center text-xs">
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-low)] px-1.5 py-2">
              <p className="text-base font-bold text-[var(--ink)]">
                {hallPasses?.totalPasses ?? 0}
              </p>
              <p className="font-medium text-[var(--ink-muted)]">Total</p>
            </div>
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-low)] px-1.5 py-2">
              <p className="text-base font-bold text-[var(--ink)]">
                {formatDurationMinutes(
                  hallPasses?.averageDurationMinutes ?? null,
                )}
              </p>
              <p className="font-medium text-[var(--ink-muted)]">Avg</p>
            </div>
            <div
              className={
                (hallPasses?.overTimeCount ?? 0) > 0
                  ? 'rounded-lg bg-[var(--alert-soft)] px-1.5 py-2'
                  : 'rounded-lg border border-[var(--border)] bg-[var(--surface-low)] px-1.5 py-2'
              }
            >
              <p
                className={`text-base font-bold ${
                  (hallPasses?.overTimeCount ?? 0) > 0
                    ? 'text-[var(--alert)]'
                    : 'text-[var(--ink)]'
                }`}
              >
                {hallPasses?.overTimeCount ?? 0}
              </p>
              <p
                className={`font-medium ${
                  (hallPasses?.overTimeCount ?? 0) > 0
                    ? 'text-[var(--alert)]'
                    : 'text-[var(--ink-muted)]'
                }`}
              >
                Over Time
              </p>
            </div>
            <div
              className={
                (hallPasses?.unreturnedCount ?? 0) > 0
                  ? 'rounded-lg bg-[var(--hallpass-soft)] px-1.5 py-2'
                  : 'rounded-lg border border-[var(--border)] bg-[var(--surface-low)] px-1.5 py-2'
              }
            >
              <p
                className={`text-base font-bold ${
                  (hallPasses?.unreturnedCount ?? 0) > 0
                    ? 'text-[var(--hallpass-ink)]'
                    : 'text-[var(--ink)]'
                }`}
              >
                {hallPasses?.unreturnedCount ?? 0}
              </p>
              <p
                className={`font-medium ${
                  (hallPasses?.unreturnedCount ?? 0) > 0
                    ? 'text-[var(--hallpass-ink)]'
                    : 'text-[var(--ink-muted)]'
                }`}
              >
                Unreturned
              </p>
            </div>
          </div>

          <div className="space-y-2.5">
            {PASS_REASONS.map((reason) => {
              const count = hallPasses?.reasonBreakdown[reason] ?? 0;
              const total = hallPasses?.totalPasses ?? 0;
              const sharePct = computePassReasonPercent(count, total);
              return (
                <div key={reason} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[var(--ink)]">
                      {reason}
                    </span>
                    <span className="tabular font-semibold text-[var(--ink-muted)]">
                      {sharePct}% ({count})
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                    <div
                      style={{ width: `${sharePct}%` }}
                      className="h-full rounded-full bg-[var(--primary)]"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Report Exports */}
      <section aria-labelledby="analytics-reports-heading">
        <div className="mb-2 flex items-center justify-between px-1">
          <h2
            id="analytics-reports-heading"
            className="ios-section-label !mb-0 !px-0"
          >
            Reports
          </h2>
          <span className="text-[11px] font-medium text-[var(--ink-muted)]">
            Excel .xlsx · CSV
          </span>
        </div>

        <div className="space-y-2.5">
          {analytics && analytics.sessionHistory.length > 0 && (
            <div className="ios-list">
              <label className="flex items-center justify-between gap-2 px-3.5 py-2 text-xs font-medium text-[var(--ink-muted)]">
                <span className="shrink-0">Export scope</span>
                <select
                  aria-label="Report export scope"
                  value={effectiveExportSessionId ?? 'window'}
                  onChange={(e) => setExportScope(e.target.value)}
                  className="min-w-0 max-w-[68%] bg-transparent text-right text-xs font-semibold text-[var(--ink)]"
                >
                  <option value="window">Window: {bounds.label}</option>
                  {analytics.sessionHistory.map((item) => {
                    const start12h = formatTime12h(
                      parseLocalDateTime(
                        item.session.date,
                        item.session.scheduledStartTime,
                      ),
                    );
                    return (
                      <option key={item.session.id} value={item.session.id}>
                        Single Class Session:{' '}
                        {formatDateDisplay(item.session.date)} · {start12h}
                        {item.session.label ? ` (${item.session.label})` : ''}
                      </option>
                    );
                  })}
                </select>
              </label>
            </div>
          )}

          {/* 4 Report Export Rows */}
          <div className="ios-list">
            {EXPORT_REPORTS.map((report) => {
              const busy = exportingReport === report.id;
              const confirmed = exportFeedback.isConfirmed(report.id);
              const isXlsx = report.formatLabel === 'Excel .xlsx';
              return (
                <button
                  key={report.id}
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    void handleExportReport(report.id);
                  }}
                  className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left hover:bg-[var(--surface-low)] disabled:opacity-50"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-[15px] font-semibold text-[var(--ink)]">
                        {busy
                          ? `Exporting ${report.label}…`
                          : confirmed
                            ? 'Exported'
                            : report.label}
                      </p>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          isXlsx
                            ? 'bg-[var(--attendance-soft)] text-[var(--attendance-strong)]'
                            : 'bg-[var(--surface-subtle)] text-[var(--ink-muted)]'
                        }`}
                      >
                        {report.formatLabel}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--ink-muted)]">
                      {report.hint}
                    </p>
                  </div>
                  {confirmed && !busy ? (
                    <Check
                      className="h-4 w-4 shrink-0 text-[var(--attendance)]"
                      aria-hidden="true"
                    />
                  ) : (
                    <Download
                      className="h-4 w-4 shrink-0 text-[var(--ink)]"
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </div>

          {exportNotice && (
            <div
              role="status"
              className={`ios-reveal flex items-start justify-between gap-2 rounded-[10px] border px-3 py-2.5 text-xs ${
                exportNotice.tone === 'success'
                  ? 'border-[var(--attendance)]/35 bg-[var(--attendance-soft)] text-[var(--attendance-strong)]'
                  : 'border-[var(--alert)]/40 bg-[var(--alert-soft)] text-[var(--alert-ink)]'
              }`}
            >
              <div className="flex min-w-0 items-start gap-2 pt-0.5">
                {exportNotice.tone === 'success' ? (
                  <CheckCircle2
                    className="mt-0.5 h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                ) : (
                  <AlertCircle
                    className="mt-0.5 h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                )}
                <span className="break-all">{exportNotice.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setExportNotice(null)}
                aria-label="Dismiss export notice"
                className="inline-flex shrink-0 items-center justify-center rounded-lg px-2"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Class Session History List */}
      <section aria-labelledby="session-history-heading">
        <div className="mb-2 flex items-center justify-between px-1">
          <h2
            id="session-history-heading"
            className="ios-section-label !mb-0 !px-0"
          >
            Class Session History ({analytics?.sessionHistory.length ?? 0})
          </h2>
          <span className="text-[11px] font-medium text-[var(--ink-muted)]">
            Tap to inspect
          </span>
        </div>

        {!analytics || analytics.sessionHistory.length === 0 ? (
          <div className="ios-card p-4 text-center text-xs text-[var(--ink-muted)]">
            No Class Sessions recorded in this window.
          </div>
        ) : (
          <ul className="ios-list">
            {analytics.sessionHistory.map((item) => {
              const { session } = item;
              const start12h = formatTime12h(
                parseLocalDateTime(session.date, session.scheduledStartTime),
              );
              return (
                <li key={session.id}>
                  <button
                    type="button"
                    onClick={() => onOpenSessionRoster(session.id)}
                    className="flex w-full items-center justify-between gap-2.5 px-3.5 py-3 text-left hover:bg-[var(--surface-low)]"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="tabular text-sm font-semibold text-[var(--ink)]">
                          {formatDateDisplay(session.date)} · {start12h}
                        </span>
                        {session.label && (
                          <span className="text-xs font-medium text-[var(--ink-muted)]">
                            ({session.label})
                          </span>
                        )}
                        <span
                          className={
                            session.status === 'Open'
                              ? 'rounded-full border border-[var(--attendance)]/25 bg-[var(--attendance-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--attendance-strong)]'
                              : 'inline-flex items-center gap-1 rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)]'
                          }
                        >
                          {session.status === 'Closed' && (
                            <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                          )}
                          {session.status}
                        </span>
                      </div>
                      <p className="tabular text-xs text-[var(--ink-muted)]">
                        {formatRatePercent(item.attendanceRate)} · P:{' '}
                        {item.presentCount} · L: {item.lateCount} · A:{' '}
                        {item.absentCount} · E: {item.excusedCount}
                        {item.unmarkedCount > 0
                          ? ` · Unmarked: ${item.unmarkedCount}`
                          : ''}
                        {item.totalPasses > 0
                          ? ` · ${item.totalPasses} ${
                              item.totalPasses === 1 ? 'Pass' : 'Passes'
                            }`
                          : ''}
                        {item.overTimePasses > 0
                          ? ` (${item.overTimePasses} Over Time)`
                          : ''}
                      </p>
                    </div>
                    <ChevronRight
                      className="h-4 w-4 shrink-0 text-[var(--outline)]"
                      aria-hidden="true"
                    />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Per-Student Summary List */}
      <section aria-labelledby="student-summaries-heading">
        <div className="mb-2 flex items-center justify-between px-1">
          <h2
            id="student-summaries-heading"
            className="ios-section-label !mb-0 !px-0"
          >
            Student Summaries ({analytics?.studentSummaries.length ?? 0})
          </h2>
          <span className="text-[11px] font-medium text-[var(--ink-muted)]">
            Tap for records
          </span>
        </div>

        {!analytics || analytics.studentSummaries.length === 0 ? (
          <div className="ios-card p-4 text-center text-xs text-[var(--ink-muted)]">
            No Students in this Section for the selected window.
          </div>
        ) : (
          <ul className="ios-list">
            {analytics.studentSummaries.map((summary) => {
              const { student } = summary;
              return (
                <li key={student.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedStudentId(student.id)}
                    className="flex w-full items-center justify-between gap-2.5 px-3.5 py-3 text-left hover:bg-[var(--surface-low)]"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-semibold text-[var(--ink)]">
                          {student.lastName}, {student.firstName}
                        </span>
                        {!student.active && (
                          <span className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--ink-muted)]">
                            Inactive
                          </span>
                        )}
                        <span className="scan-code rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[var(--ink-muted)]">
                          {student.scanCode}
                        </span>
                      </div>
                      <p className="tabular text-xs text-[var(--ink-muted)]">
                        P: {summary.presentCount} · L: {summary.lateCount} · A:{' '}
                        {summary.absentCount} · E: {summary.excusedCount}
                        {summary.hallPassCount > 0
                          ? ` · ${summary.hallPassCount} ${
                              summary.hallPassCount === 1 ? 'Pass' : 'Passes'
                            }`
                          : ''}
                        {summary.overTimePassCount > 0
                          ? ` (${summary.overTimePassCount} Over Time)`
                          : ''}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span className="tabular text-sm font-bold text-[var(--attendance-strong)]">
                        {formatRatePercent(summary.attendanceRate)}
                      </span>
                      <ChevronRight
                        className="h-4 w-4 text-[var(--outline)]"
                        aria-hidden="true"
                      />
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Per-Student Drilldown Sheet */}
      <dialog
        ref={studentDialogRef}
        className="bottom-sheet"
        aria-labelledby={studentDialogTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onCancel={(e) => {
          e.preventDefault();
          setSelectedStudentId(null);
        }}
        onClose={() => {
          if (selectedStudentId !== null) setSelectedStudentId(null);
        }}
      >
        {renderedStudentSummary && (
          <div className="space-y-4">
            <div className="sheet-grabber" aria-hidden="true" />
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h1
                    id={studentDialogTitleId}
                    className="font-display text-lg font-bold text-[var(--ink)]"
                  >
                    {renderedStudentSummary.student.lastName},{' '}
                    {renderedStudentSummary.student.firstName}
                  </h1>
                  {!renderedStudentSummary.student.active && (
                    <span className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--ink-muted)]">
                      Inactive
                    </span>
                  )}
                </div>
                <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)]">
                  <span className="scan-code rounded bg-[var(--surface-subtle)] px-1.5 py-0.5">
                    {renderedStudentSummary.student.scanCode}
                  </span>
                  <span>{bounds.label}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedStudentId(null)}
                aria-label="Close Student details"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--ink-muted)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="tabular grid grid-cols-3 gap-2 text-center text-xs">
              <div className="rounded-[10px] border border-[var(--attendance)]/25 bg-[var(--attendance-soft)] px-2 py-2.5">
                <p className="text-base font-bold text-[var(--attendance-strong)]">
                  {formatRatePercent(renderedStudentSummary.attendanceRate)}
                </p>
                <p className="font-medium text-[var(--attendance-strong)]">
                  Attendance
                </p>
              </div>
              <div className="ios-card px-2 py-2.5">
                <p className="text-base font-bold text-[var(--ink)]">
                  {renderedStudentSummary.hallPassCount}
                </p>
                <p className="font-medium text-[var(--ink-muted)]">
                  Hall Passes
                </p>
              </div>
              <div className="ios-card px-2 py-2.5">
                <p
                  className={`text-base font-bold ${
                    renderedStudentSummary.overTimePassCount > 0
                      ? 'text-[var(--alert)]'
                      : 'text-[var(--ink)]'
                  }`}
                >
                  {renderedStudentSummary.overTimePassCount}
                </p>
                <p className="font-medium text-[var(--ink-muted)]">Over Time</p>
              </div>
            </div>

            <div className="sheet-list space-y-2">
              {renderedStudentSummary.records.length === 0 ? (
                <p className="ios-card p-3 text-center text-xs text-[var(--ink-muted)]">
                  No Attendance Records or Hall Passes in this window.
                </p>
              ) : (
                renderedStudentSummary.records.map((detail) => {
                  const start12h = formatTime12h(
                    parseLocalDateTime(
                      detail.session.date,
                      detail.session.scheduledStartTime,
                    ),
                  );
                  return (
                    <div
                      key={detail.session.id}
                      className="ios-card p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="tabular text-xs font-semibold text-[var(--ink)]">
                            {formatDateDisplay(detail.session.date)} ·{' '}
                            {start12h}
                            {detail.session.label
                              ? ` (${detail.session.label})`
                              : ''}
                          </p>
                          {detail.attendanceRecord && (
                            <p className="tabular text-[11px] text-[var(--ink-muted)]">
                              Recorded{' '}
                              {formatTime12h(
                                detail.attendanceRecord.recordedAt,
                                true,
                              )}{' '}
                              · {detail.attendanceRecord.entryMethod}
                              {detail.attendanceRecord.note
                                ? ` · ${detail.attendanceRecord.note}`
                                : ''}
                            </p>
                          )}
                        </div>
                        {detail.attendanceRecord ? (
                          <span
                            className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS_BADGE_CLASSES[detail.attendanceRecord.status]}`}
                          >
                            {detail.attendanceRecord.status}
                          </span>
                        ) : (
                          <span className="shrink-0 rounded-full border border-[var(--border-strong)] bg-[var(--surface-low)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)]">
                            Unmarked
                          </span>
                        )}
                      </div>

                      {detail.hallPasses.length > 0 && (
                        <ul className="space-y-1 border-t border-[var(--border)] pt-1.5">
                          {detail.hallPasses.map((hp) => (
                            <li
                              key={hp.hallPass.id}
                              className="tabular flex items-center justify-between gap-2 text-[11px] text-[var(--ink-muted)]"
                            >
                              <span>
                                <strong className="text-[var(--ink)]">
                                  {hp.hallPass.reason}
                                </strong>
                                {hp.hallPass.reasonNote
                                  ? ` (${hp.hallPass.reasonNote})`
                                  : ''}{' '}
                                · Out {formatTime12h(hp.hallPass.timeOut, true)}
                                {hp.hallPass.timeBack
                                  ? ` → ${formatTime12h(hp.hallPass.timeBack, true)}`
                                  : ` · ${hp.hallPass.status}`}
                              </span>
                              <span className="shrink-0 font-semibold">
                                {hp.durationMinutes !== null
                                  ? `${hp.durationMinutes.toFixed(1)}m`
                                  : hp.hallPass.status}
                                {hp.isOverTime ? ' · Over Time' : ''}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setSelectedStudentId(null);
                          onOpenSessionRoster(detail.session.id);
                        }}
                        className="ios-btn-secondary w-full text-xs"
                      >
                        Inspect / Edit in Session Roster
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}
