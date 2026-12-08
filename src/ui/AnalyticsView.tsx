import { useId, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FileSpreadsheet,
  Lock,
  Shield,
  Users,
  X,
} from 'lucide-react';
import { shareOrDownloadFile } from '../adapters/exportFile.ts';
import {
  DEFAULT_APP_SETTINGS,
  PASS_REASONS,
  type Section,
} from '../db/types.ts';
import {
  getPeriodBounds,
  stepMonth,
  stepWeek,
  type AnalyticsCsvReport,
  type AnalyticsPeriod,
  type CheckRService,
  type StudentAnalyticsSummary,
} from '../service/index.ts';
import {
  formatDateIso,
  formatTime12h,
  parseLocalDateTime,
} from '../utils/time.ts';
import { STATUS_BADGE_CLASSES } from './attendanceStatusStyles.ts';
import { useModalDialog } from './useModalDialog.ts';

interface AnalyticsViewProps {
  service: CheckRService;
  sections: Section[];
  activeSectionId: string | null;
  onSelectSection: (sectionId: string) => void;
  onOpenSessionRoster: (classSessionId: string) => void;
  onOpenSections: () => void;
}

type PeriodKind = 'week' | 'month' | 'all';

const CSV_REPORTS: Array<{
  id: AnalyticsCsvReport;
  label: string;
  hint: string;
}> = [
  { id: 'attendance_grid', label: 'Attendance Grid', hint: 'P / L / A / E matrix' },
  { id: 'attendance_log', label: 'Attendance Log', hint: 'Per-record timestamps' },
  { id: 'hall_pass_log', label: 'Hall Pass Log', hint: 'Out / back durations' },
  { id: 'session_summary', label: 'Session Summary', hint: 'Scan timing metrics' },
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
}: AnalyticsViewProps) {
  const [periodKind, setPeriodKind] = useState<PeriodKind>('week');
  const [weekRefDate, setWeekRefDate] = useState<string>(() =>
    formatDateIso(new Date()),
  );
  const [monthCursor, setMonthCursor] = useState<{ year: number; month: number }>(
    () => {
      const now = new Date();
      return { year: now.getFullYear(), month: now.getMonth() + 1 };
    },
  );
  const [anonymizeOverride, setAnonymizeOverride] = useState<boolean | null>(
    null,
  );
  const [exportScope, setExportScope] = useState<string>('window');
  const [exportingReport, setExportingReport] =
    useState<AnalyticsCsvReport | null>(null);
  const [exportNotice, setExportNotice] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(
    null,
  );

  const studentDialogRef = useRef<HTMLDialogElement | null>(null);
  const studentDialogTitleId = useId();
  useModalDialog(
    studentDialogRef,
    selectedStudentId !== null,
    () => setSelectedStudentId(null),
  );

  const settings = useLiveQuery(
    () => service.getSettings(),
    [service],
    DEFAULT_APP_SETTINGS,
  );
  const anonymize = anonymizeOverride ?? settings.anonymizeExportDefault;

  const activeSection =
    sections.find((s) => s.id === activeSectionId) ?? sections[0] ?? null;

  const activePeriod: AnalyticsPeriod = useMemo(() => {
    if (periodKind === 'week') {
      return { kind: 'week', referenceDate: weekRefDate };
    }
    if (periodKind === 'month') {
      return { kind: 'month', year: monthCursor.year, month: monthCursor.month };
    }
    return { kind: 'all' };
  }, [periodKind, weekRefDate, monthCursor]);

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

  const effectiveExportSessionId = useMemo(() => {
    if (exportScope === 'window' || !analytics) return null;
    return analytics.sessionHistory.some((s) => s.session.id === exportScope)
      ? exportScope
      : null;
  }, [exportScope, analytics]);

  if (!activeSection) {
    return (
      <div className="p-4">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3">
          <div className="flex items-center gap-2 text-[var(--attendance)]">
            <BarChart3 className="h-5 w-5" />
            <h2 className="text-base font-semibold text-[var(--ink)]">
              No Section selected
            </h2>
          </div>
          <p className="text-sm text-[var(--ink-muted)]">
            Create a Section and run a Class Session to inspect attendance trends, Hall Pass metrics, and CSV exports.
          </p>
          <button
            type="button"
            onClick={onOpenSections}
            className="rounded-xl bg-[var(--attendance)] px-4 text-sm font-semibold text-white hover:bg-[var(--attendance-strong)]"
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

  async function handleExportCsv(report: AnalyticsCsvReport) {
    if (!activeSection) return;
    setExportNotice(null);
    setExportingReport(report);
    try {
      const targetPeriod: AnalyticsPeriod = effectiveExportSessionId
        ? { kind: 'session', classSessionId: effectiveExportSessionId }
        : activePeriod;
      const result = await service.exportAnalyticsCsv({
        sectionId: activeSection.id,
        report,
        period: targetPeriod,
        anonymize,
      });
      const outcome = await shareOrDownloadFile(
        result.filename,
        result.csv,
        result.mimeType,
      );
      if (outcome === 'cancelled') {
        setExportNotice({
          tone: 'error',
          text: `Export cancelled (${result.filename}).`,
        });
      } else {
        setExportNotice({
          tone: 'success',
          text: `${outcome === 'shared' ? 'Shared' : 'Downloaded'} ${result.filename} (${result.rowCount} ${result.rowCount === 1 ? 'row' : 'rows'}).`,
        });
      }
    } catch (err) {
      setExportNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Could not export CSV.',
      });
    } finally {
      setExportingReport(null);
    }
  }

  const attendance = analytics?.attendance;
  const hallPasses = analytics?.hallPasses;
  const attTotalForBar = attendance
    ? attendance.presentCount + attendance.lateCount + attendance.absentCount
    : 0;
  const maxReasonCount = hallPasses
    ? Math.max(1, ...PASS_REASONS.map((r) => hallPasses.reasonBreakdown[r]))
    : 1;

  return (
    <div className="var-b-subview">
      {/* Sticky Filter Header */}
      <div className="var-b-subview-header space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-[var(--ink)]">
            Analytics &amp; Exports
          </h2>
          {sections.length > 1 ? (
            <select
              aria-label="Analytics Section"
              value={activeSection.id}
              onChange={(e) => {
                setExportScope('window');
                setSelectedStudentId(null);
                onSelectSection(e.target.value);
              }}
              className="max-w-[55%] rounded-lg border border-[var(--border)] bg-[var(--paper)] px-2.5 text-xs font-semibold text-[var(--ink)]"
            >
              {sections.map((sec) => (
                <option key={sec.id} value={sec.id}>
                  {sec.name}
                </option>
              ))}
            </select>
          ) : (
            <span className="truncate text-xs font-semibold text-[var(--attendance)]">
              {activeSection.name}
            </span>
          )}
        </div>

        {/* Reporting Window Tabs */}
        <div
          role="group"
          aria-label="Reporting window"
          className="grid grid-cols-3 gap-1.5 rounded-xl bg-[var(--surface-subtle)] p-1"
        >
          {(
            [
              { id: 'week', label: 'This Week' },
              { id: 'month', label: 'This Month' },
              { id: 'all', label: 'All Time' },
            ] as const
          ).map((item) => {
            const active = periodKind === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => handleSelectPeriodKind(item.id)}
                className={
                  active
                    ? 'rounded-lg bg-[var(--attendance)] px-2 text-xs font-semibold text-white'
                    : 'rounded-lg px-2 text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink)]'
                }
              >
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Period Stepping Bar */}
        {periodKind !== 'all' ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--paper)] px-1.5 py-1">
            <button
              type="button"
              onClick={() => handleStepPeriod(-1)}
              aria-label={
                periodKind === 'week' ? 'Previous week' : 'Previous month'
              }
              className="inline-flex items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface)]"
            >
              <ChevronLeft className="h-4 w-4" />
              Prev
            </button>
            <div className="text-center min-w-0">
              <p className="tabular truncate text-xs font-bold text-[var(--ink)]">
                {bounds.label}
              </p>
              {periodKind === 'week' && (
                <p className="text-[11px] text-[var(--ink-muted)]">
                  Mon–Fri school week
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => handleStepPeriod(1)}
              aria-label={periodKind === 'week' ? 'Next week' : 'Next month'}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface)]"
            >
              Next
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <p className="px-1 text-xs font-medium text-[var(--ink-muted)]">
            Showing all recorded Class Sessions for {activeSection.name}.
          </p>
        )}
      </div>

      {/* Scrollable Analytics Content */}
      <div className="scroll-pane space-y-4">
        {/* Attendance KPI Card */}
        <section
          aria-label="Attendance summary"
          className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3"
        >
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[var(--ink)]">
                Attendance Rate
              </h3>
              <p className="tabular text-xs text-[var(--ink-muted)]">
                {attendance
                  ? `${attendance.sessionsHeld} Class ${attendance.sessionsHeld === 1 ? 'Session' : 'Sessions'} held`
                  : 'Loading...'}
              </p>
            </div>
            <p className="tabular text-2xl font-bold tracking-tight text-[var(--attendance)]">
              {formatRatePercent(attendance?.attendanceRate ?? null)}
            </p>
          </div>

          {attTotalForBar > 0 && attendance && (
            <div
              className="flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]"
              aria-hidden="true"
            >
              <div
                style={{
                  width: `${(attendance.presentCount / attTotalForBar) * 100}%`,
                }}
                className="bg-[var(--success)]"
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
            <div className="rounded-xl bg-[var(--success-soft)] px-2 py-2">
              <p className="text-base font-bold text-[var(--success)]">
                {attendance?.presentCount ?? 0}
              </p>
              <p className="font-medium text-[var(--success)]">Present</p>
            </div>
            <div className="rounded-xl bg-[var(--hallpass-soft)] px-2 py-2">
              <p className="text-base font-bold text-[var(--hallpass-ink)]">
                {attendance?.lateCount ?? 0}
              </p>
              <p className="font-medium text-[var(--hallpass-ink)]">Late</p>
            </div>
            <div className="rounded-xl bg-[var(--alert-soft)] px-2 py-2">
              <p className="text-base font-bold text-[var(--alert)]">
                {attendance?.absentCount ?? 0}
              </p>
              <p className="font-medium text-[var(--alert)]">Absent</p>
            </div>
            <div className="rounded-xl bg-[var(--surface-subtle)] px-2 py-2">
              <p className="text-base font-bold text-[var(--ink)]">
                {attendance?.excusedCount ?? 0}
              </p>
              <p className="font-medium text-[var(--ink-muted)]">Excused</p>
            </div>
          </div>

          <p className="text-[11px] text-[var(--ink-muted)]">
            Rate = (Present + Late) / (Present + Late + Absent). Excused shown separately
            {attendance && attendance.unmarkedCount > 0
              ? ` · ${attendance.unmarkedCount} Unmarked in Open sessions excluded.`
              : '.'}
          </p>
        </section>

        {/* Hall Pass KPI & Reason Breakdown Card */}
        <section
          aria-label="Hall Pass summary"
          className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Clock className="h-4 w-4 text-[var(--hallpass)]" />
              <h3 className="text-sm font-semibold text-[var(--ink)]">
                Hall Passes
              </h3>
            </div>
            <span className="tabular text-xs font-medium text-[var(--ink-muted)]">
              Avg {formatDurationMinutes(hallPasses?.averageDurationMinutes ?? null)}
            </span>
          </div>

          <div className="tabular grid grid-cols-4 gap-1.5 text-center text-xs">
            <div className="rounded-xl border border-[var(--border)] bg-[var(--paper)] px-2 py-2">
              <p className="text-base font-bold text-[var(--ink)]">
                {hallPasses?.totalPasses ?? 0}
              </p>
              <p className="font-medium text-[var(--ink-muted)]">Total</p>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--paper)] px-2 py-2">
              <p className="text-base font-bold text-[var(--ink)]">
                {formatDurationMinutes(hallPasses?.averageDurationMinutes ?? null)}
              </p>
              <p className="font-medium text-[var(--ink-muted)]">Avg</p>
            </div>
            <div
              className={
                (hallPasses?.overdueCount ?? 0) > 0
                  ? 'rounded-xl bg-[var(--alert-soft)] px-2 py-2'
                  : 'rounded-xl border border-[var(--border)] bg-[var(--paper)] px-2 py-2'
              }
            >
              <p
                className={`text-base font-bold ${
                  (hallPasses?.overdueCount ?? 0) > 0
                    ? 'text-[var(--alert)]'
                    : 'text-[var(--ink)]'
                }`}
              >
                {hallPasses?.overdueCount ?? 0}
              </p>
              <p
                className={`font-medium ${
                  (hallPasses?.overdueCount ?? 0) > 0
                    ? 'text-[var(--alert)]'
                    : 'text-[var(--ink-muted)]'
                }`}
              >
                Overdue
              </p>
            </div>
            <div
              className={
                (hallPasses?.unreturnedCount ?? 0) > 0
                  ? 'rounded-xl bg-[var(--hallpass-soft)] px-2 py-2'
                  : 'rounded-xl border border-[var(--border)] bg-[var(--paper)] px-2 py-2'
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

          <div className="space-y-1.5 pt-1">
            <p className="text-xs font-semibold text-[var(--ink-muted)]">
              Pass Reason Breakdown
            </p>
            {PASS_REASONS.map((reason) => {
              const count = hallPasses?.reasonBreakdown[reason] ?? 0;
              const pct =
                (hallPasses?.totalPasses ?? 0) > 0
                  ? (count / maxReasonCount) * 100
                  : 0;
              return (
                <div key={reason} className="space-y-0.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[var(--ink)]">
                      {reason}
                    </span>
                    <span className="tabular font-semibold text-[var(--ink-muted)]">
                      {count}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                    <div
                      style={{ width: `${pct}%` }}
                      className="h-full rounded-full bg-[var(--hallpass)]"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Excel-Safe CSV Exports Card */}
        <section
          aria-label="CSV exports"
          className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2">
              <FileSpreadsheet className="mt-0.5 h-4 w-4 shrink-0 text-[var(--attendance)]" />
              <div>
                <h3 className="text-sm font-semibold text-[var(--ink)]">
                  Excel-Safe CSV Exports
                </h3>
                <p className="text-xs text-[var(--ink-muted)]">
                  UTF-8 BOM · YYYY-MM-DD · 24h HH:mm:ss
                </p>
              </div>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={anonymize}
            onClick={() => setAnonymizeOverride(!anonymize)}
            className="flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--paper)] px-3 py-2 text-left"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Shield className="h-4 w-4 shrink-0 text-[var(--attendance)]" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[var(--ink)]">
                  Anonymize export
                </p>
                <p className="text-[11px] text-[var(--ink-muted)]">
                  Use Scan Codes, omit Student ID / LRN, append _anon
                </p>
              </div>
            </div>
            <span
              aria-hidden="true"
              className={
                anonymize
                  ? 'inline-flex h-6 w-11 shrink-0 items-center justify-end rounded-full bg-[var(--attendance)] p-0.5'
                  : 'inline-flex h-6 w-11 shrink-0 items-center justify-start rounded-full bg-[var(--border-strong)] p-0.5'
              }
            >
              <span className="h-5 w-5 rounded-full bg-white shadow-xs" />
            </span>
          </button>

          {analytics && analytics.sessionHistory.length > 0 && (
            <label className="flex items-center gap-2 text-xs font-medium text-[var(--ink-muted)]">
              <span className="shrink-0">Export scope:</span>
              <select
                aria-label="CSV export scope"
                value={effectiveExportSessionId ?? 'window'}
                onChange={(e) => setExportScope(e.target.value)}
                className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--paper)] px-2.5 text-xs font-medium text-[var(--ink)]"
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
                      Single Session: {item.session.date} · {start12h}
                      {item.session.label ? ` (${item.session.label})` : ''}
                    </option>
                  );
                })}
              </select>
            </label>
          )}

          <div className="grid grid-cols-2 gap-2">
            {CSV_REPORTS.map((report) => {
              const busy = exportingReport === report.id;
              return (
                <button
                  key={report.id}
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    void handleExportCsv(report.id);
                  }}
                  className="flex flex-col items-start justify-center rounded-xl border border-[var(--border-strong)] bg-[var(--paper)] px-3 py-2 text-left hover:bg-[var(--surface-subtle)]"
                >
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
                    <Download className="h-3.5 w-3.5 text-[var(--attendance)]" />
                    {busy ? 'Exporting...' : report.label}
                  </span>
                  <span className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
                    {report.hint}
                  </span>
                </button>
              );
            })}
          </div>

          {exportNotice && (
            <div
              role="status"
              className={`flex items-start justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                exportNotice.tone === 'success'
                  ? 'border-[var(--success)]/35 bg-[var(--success-soft)] text-[var(--success)]'
                  : 'border-[var(--alert)]/40 bg-[var(--alert-soft)] text-[#7F1D1D]'
              }`}
            >
              <div className="flex items-start gap-2 pt-0.5 min-w-0">
                {exportNotice.tone === 'success' ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                ) : (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                )}
                <span className="break-all">{exportNotice.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setExportNotice(null)}
                aria-label="Dismiss export notice"
                className="inline-flex shrink-0 items-center justify-center rounded-lg px-2"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </section>

        {/* Class Session History List */}
        <section aria-label="Class Session history" className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-sm font-bold text-[var(--ink)]">
              Class Session History ({analytics?.sessionHistory.length ?? 0})
            </h3>
            <span className="text-xs text-[var(--ink-muted)]">
              Tap to inspect or edit
            </span>
          </div>

          {!analytics || analytics.sessionHistory.length === 0 ? (
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-center text-xs text-[var(--ink-muted)]">
              No Class Sessions recorded in this window.
            </div>
          ) : (
            <ul className="space-y-2">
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
                      className="flex w-full items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 text-left hover:bg-[var(--surface-subtle)]"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="tabular text-sm font-semibold text-[var(--ink)]">
                            {session.date} · {start12h}
                          </span>
                          {session.label && (
                            <span className="text-xs font-medium text-[var(--ink-muted)]">
                              ({session.label})
                            </span>
                          )}
                          <span
                            className={
                              session.status === 'Open'
                                ? 'rounded-full bg-[var(--success-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--success)]'
                                : 'inline-flex items-center gap-1 rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)]'
                            }
                          >
                            {session.status === 'Closed' && (
                              <Lock className="h-2.5 w-2.5" />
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
                            ? ` · ${item.totalPasses} ${item.totalPasses === 1 ? 'Pass' : 'Passes'}`
                            : ''}
                          {item.overduePasses > 0
                            ? ` (${item.overduePasses} Overdue)`
                            : ''}
                        </p>
                      </div>
                      <ChevronRight className="h-4 w-4 shrink-0 text-[var(--ink-muted)]" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Per-Student Summary List */}
        <section aria-label="Per-Student summary" className="space-y-2 pb-4">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-1.5">
              <Users className="h-4 w-4 text-[var(--attendance)]" />
              <h3 className="text-sm font-bold text-[var(--ink)]">
                Student Summaries ({analytics?.studentSummaries.length ?? 0})
              </h3>
            </div>
            <span className="text-xs text-[var(--ink-muted)]">
              Tap for records
            </span>
          </div>

          {!analytics || analytics.studentSummaries.length === 0 ? (
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-center text-xs text-[var(--ink-muted)]">
              No Students in this Section for the selected window.
            </div>
          ) : (
            <ul className="space-y-2">
              {analytics.studentSummaries.map((summary) => {
                const { student } = summary;
                return (
                  <li key={student.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedStudentId(student.id)}
                      className="flex w-full items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 text-left hover:bg-[var(--surface-subtle)]"
                    >
                      <div className="min-w-0 space-y-1">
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
                          P: {summary.presentCount} · L: {summary.lateCount} ·
                          A: {summary.absentCount} · E: {summary.excusedCount}
                          {summary.hallPassCount > 0
                            ? ` · ${summary.hallPassCount} ${summary.hallPassCount === 1 ? 'Pass' : 'Passes'}`
                            : ''}
                          {summary.overduePassCount > 0
                            ? ` (${summary.overduePassCount} Overdue)`
                            : ''}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="tabular text-sm font-bold text-[var(--attendance)]">
                          {formatRatePercent(summary.attendanceRate)}
                        </span>
                        <ChevronRight className="h-4 w-4 text-[var(--ink-muted)]" />
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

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
        {selectedStudentSummary && (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h2
                    id={studentDialogTitleId}
                    className="text-base font-bold text-[var(--ink)]"
                  >
                    {selectedStudentSummary.student.lastName},{' '}
                    {selectedStudentSummary.student.firstName}
                  </h2>
                  {!selectedStudentSummary.student.active && (
                    <span className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--ink-muted)]">
                      Inactive
                    </span>
                  )}
                </div>
                <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)]">
                  <span className="scan-code rounded bg-[var(--surface-subtle)] px-1.5 py-0.5">
                    {selectedStudentSummary.student.scanCode}
                  </span>
                  {selectedStudentSummary.student.studentId && (
                    <span>ID: {selectedStudentSummary.student.studentId}</span>
                  )}
                  <span>{bounds.label}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedStudentId(null)}
                aria-label="Close Student details"
                className="inline-flex shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--paper)] px-2.5 text-[var(--ink-muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="tabular grid grid-cols-3 gap-2 text-center text-xs">
              <div className="rounded-xl bg-[var(--attendance-soft)] px-2 py-2">
                <p className="text-base font-bold text-[var(--attendance)]">
                  {formatRatePercent(selectedStudentSummary.attendanceRate)}
                </p>
                <p className="font-medium text-[var(--attendance)]">
                  Attendance
                </p>
              </div>
              <div className="rounded-xl border border-[var(--border)] bg-[var(--paper)] px-2 py-2">
                <p className="text-base font-bold text-[var(--ink)]">
                  {selectedStudentSummary.hallPassCount}
                </p>
                <p className="font-medium text-[var(--ink-muted)]">
                  Hall Passes
                </p>
              </div>
              <div className="rounded-xl border border-[var(--border)] bg-[var(--paper)] px-2 py-2">
                <p className="text-base font-bold text-[var(--ink)]">
                  {selectedStudentSummary.overduePassCount}
                </p>
                <p className="font-medium text-[var(--ink-muted)]">Overdue</p>
              </div>
            </div>

            <div className="sheet-list space-y-2">
              {selectedStudentSummary.records.length === 0 ? (
                <p className="rounded-xl border border-[var(--border)] bg-[var(--paper)] p-3 text-center text-xs text-[var(--ink-muted)]">
                  No Attendance Records or Hall Passes in this window.
                </p>
              ) : (
                selectedStudentSummary.records.map((detail) => {
                  const start12h = formatTime12h(
                    parseLocalDateTime(
                      detail.session.date,
                      detail.session.scheduledStartTime,
                    ),
                  );
                  return (
                    <div
                      key={detail.session.id}
                      className="rounded-xl border border-[var(--border)] bg-[var(--paper)] p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="tabular text-xs font-semibold text-[var(--ink)]">
                            {detail.session.date} · {start12h}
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
                          <span className="shrink-0 rounded-full border border-[var(--border-strong)] bg-[var(--surface)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)]">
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
                                · Out {formatTime12h(hp.hallPass.timeOut)}
                                {hp.hallPass.timeBack
                                  ? ` → ${formatTime12h(hp.hallPass.timeBack)}`
                                  : ` · ${hp.hallPass.status}`}
                              </span>
                              <span className="shrink-0 font-semibold">
                                {hp.durationMinutes !== null
                                  ? `${hp.durationMinutes.toFixed(1)}m`
                                  : hp.hallPass.status}
                                {hp.isOverdue ? ' · Overdue' : ''}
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
                        className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--attendance)] hover:bg-[var(--attendance-soft)]"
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
