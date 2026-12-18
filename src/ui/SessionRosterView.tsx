import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  Clock,
  Footprints,
  Lock,
  MessageSquarePlus,
  Pencil,
  Search,
  X,
} from 'lucide-react';
import type {
  AttendanceStatus,
  ClassSession,
  HallPassCloseResolution,
  Section,
} from '../db/types.ts';
import type { CheckRService, HallPassView } from '../service/index.ts';
import type { SessionRosterEntry } from '../service/sessions.ts';
import { getErrorMessage } from '../utils/errors.ts';
import { evaluateHallPassTiming } from '../utils/hallPass.ts';
import {
  formatDateDisplay,
  formatElapsed,
  formatTime12h,
  formatTimeHHmm12h,
} from '../utils/time.ts';
import type { AppToastFn } from './appFeedback.ts';
import { HallPassEditDialog } from './HallPassEditDialog.tsx';
import {
  ATTENDANCE_STATUSES,
  STATUS_ACTIVE_BUTTON_CLASSES,
  STATUS_BADGE_CLASSES,
} from './attendanceStatusStyles.ts';
import {
  filterRosterEntries,
  type RosterStatusFilter,
} from './rosterFilter.ts';
import {
  formatSessionScheduleRange,
  validateScheduledEndTimeInput,
} from './sessionSchedule.ts';
import { useModalDialog } from './useModalDialog.ts';
import { useTransientFeedback } from './useTransientFeedback.ts';

interface SessionRosterViewProps {
  service: CheckRService;
  activeSection: Section | null;
  classSessionId: string | null;
  onSelectSession: (classSessionId: string) => void;
  onOpenSections: () => void;
  onToast?: AppToastFn;
}

const FILTER_OPTIONS: readonly RosterStatusFilter[] = [
  'All',
  'Unmarked',
  'Present',
  'Late',
  'Absent',
  'Excused',
];

export function SessionRosterView({
  service,
  activeSection,
  classSessionId,
  onSelectSession,
  onOpenSections,
  onToast,
}: SessionRosterViewProps) {
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const [openPassesForClose, setOpenPassesForClose] = useState<HallPassView[]>(
    [],
  );
  const [passResolutions, setPassResolutions] = useState<
    Record<string, HallPassCloseResolution>
  >({});
  const [closingSession, setClosingSession] = useState(false);
  const [editScheduleOpen, setEditScheduleOpen] = useState(false);
  const [editScheduledEndTime, setEditScheduledEndTime] = useState('');
  const [editScheduleError, setEditScheduleError] = useState<string | null>(
    null,
  );
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [editingPass, setEditingPass] = useState<HallPassView | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<RosterStatusFilter>('All');
  const [expandedStudentId, setExpandedStudentId] = useState<string | null>(
    null,
  );
  const [editingNoteStudentId, setEditingNoteStudentId] = useState<
    string | null
  >(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [nowTick, setNowTick] = useState(() => Date.now());
  const noteFeedback = useTransientFeedback();

  const closeDialogRef = useRef<HTMLDialogElement | null>(null);
  const closeTitleId = useId();
  const editScheduleDialogRef = useRef<HTMLDialogElement | null>(null);
  const editScheduleTitleId = useId();
  useModalDialog(
    closeDialogRef,
    confirmCloseOpen,
    () => setConfirmCloseOpen(false),
    false,
  );
  useModalDialog(
    editScheduleDialogRef,
    editScheduleOpen,
    () => setEditScheduleOpen(false),
    true,
  );

  const sectionSessions = useLiveQuery(
    () =>
      activeSection
        ? service.listClassSessions(activeSection.id)
        : Promise.resolve([] as ClassSession[]),
    [service, activeSection?.id],
    [] as ClassSession[],
  );

  const activeSession = useLiveQuery(
    () =>
      classSessionId
        ? service.getClassSession(classSessionId)
        : Promise.resolve(undefined),
    [service, classSessionId],
    undefined as ClassSession | undefined,
  );

  const roster = useLiveQuery(
    () =>
      classSessionId
        ? service.getSessionRoster(classSessionId)
        : Promise.resolve([] as SessionRosterEntry[]),
    [service, classSessionId],
    [] as SessionRosterEntry[],
  );

  const sessionPasses = useLiveQuery(
    () =>
      classSessionId
        ? service.listSessionHallPasses(classSessionId)
        : Promise.resolve([] as HallPassView[]),
    [service, classSessionId],
    [] as HallPassView[],
  );

  // Reset stale Unmarked filter and open session dialogs when a Class Session closes (including auto-close).
  useEffect(() => {
    if (activeSession?.status === 'Closed') {
      setConfirmCloseOpen(false);
      setEditScheduleOpen(false);
      if (statusFilter === 'Unmarked') {
        setStatusFilter('All');
      }
    }
  }, [activeSession?.status, statusFilter]);

  const hasActivePass = useMemo(
    () => sessionPasses.some((entry) => entry.hallPass.status === 'Active'),
    [sessionPasses],
  );

  useEffect(() => {
    if (!hasActivePass) return;
    setNowTick(Date.now());
    const id = window.setInterval(() => setNowTick(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, [hasActivePass]);

  const passTimeLimitMinutes = activeSession?.passTimeLimitMinutes ?? 10;

  const activePassByStudentId = useMemo(() => {
    const map = new Map<string, HallPassView>();
    for (const entry of sessionPasses) {
      if (entry.hallPass.status === 'Active') {
        const timing = evaluateHallPassTiming(
          entry.hallPass,
          passTimeLimitMinutes,
          nowTick,
        );
        map.set(entry.student.id, {
          ...entry,
          elapsedMs: timing.elapsedMs,
          elapsedSeconds: timing.elapsedSeconds,
          isOverTime: timing.isOverTime,
        });
      }
    }
    return map;
  }, [sessionPasses, passTimeLimitMinutes, nowTick]);

  const tallies = useMemo(() => {
    const counts = {
      All: roster.length,
      marked: 0,
      Unmarked: 0,
      Present: 0,
      Late: 0,
      Absent: 0,
      Excused: 0,
    };
    for (const entry of roster) {
      if (!entry.attendanceRecord) {
        counts.Unmarked += 1;
      } else {
        counts.marked += 1;
        counts[entry.attendanceRecord.status] += 1;
      }
    }
    return counts;
  }, [roster]);

  const filteredRoster = useMemo(
    () => filterRosterEntries(roster, searchQuery, statusFilter),
    [roster, searchQuery, statusFilter],
  );

  if (!activeSection) {
    return (
      <div className="p-4">
        <div className="ios-card p-5 space-y-3">
          <h1 className="font-display text-lg font-bold text-[var(--ink)]">
            No Section selected
          </h1>
          <p className="text-sm text-[var(--ink-muted)]">
            Create or select a Section first to open a Class Session.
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

  if (!activeSession) {
    return (
      <div className="p-4">
        <div className="ios-card p-5 space-y-3">
          <div className="flex items-center gap-2 text-[var(--ink)]">
            <ClipboardList className="h-5 w-5" aria-hidden="true" />
            <h1 className="font-display text-lg font-bold">
              No Class Session selected
            </h1>
          </div>
          <p className="text-sm text-[var(--ink-muted)]">
            Open a new Class Session for{' '}
            <span className="font-semibold text-[var(--ink)]">
              {activeSection.name}
            </span>{' '}
            or resume an existing one from Sections.
          </p>
          <button
            type="button"
            onClick={onOpenSections}
            className="ios-btn-primary"
          >
            Open Class Session in Sections
          </button>
        </div>
      </div>
    );
  }

  const scheduleDisplay = formatSessionScheduleRange(activeSession);
  const openedDisplay = formatTime12h(activeSession.openedAt, true);
  const closedDisplay = activeSession.closedAt
    ? formatTime12h(activeSession.closedAt, true)
    : null;
  const scheduleInlineError =
    editScheduleOpen && activeSession.status === 'Open'
      ? validateScheduledEndTimeInput(
          activeSession.date,
          activeSession.scheduledStartTime,
          editScheduledEndTime,
        )
      : null;

  function handleOpenEditSchedule() {
    if (!activeSession || activeSession.status !== 'Open') return;
    setEditScheduledEndTime(activeSession.scheduledEndTime ?? '');
    setEditScheduleError(null);
    setEditScheduleOpen(true);
  }

  async function handleSaveSchedule(e: FormEvent) {
    e.preventDefault();
    if (!activeSession || savingSchedule) return;
    const inlineError = validateScheduledEndTimeInput(
      activeSession.date,
      activeSession.scheduledStartTime,
      editScheduledEndTime,
    );
    if (inlineError) {
      setEditScheduleError(inlineError);
      return;
    }

    setSavingSchedule(true);
    setEditScheduleError(null);
    try {
      const updated = await service.updateClassSessionScheduledEndTime(
        activeSession.id,
        editScheduledEndTime.trim() === '' ? null : editScheduledEndTime,
      );
      setEditScheduleOpen(false);
      onToast?.(
        updated.scheduledEndTime
          ? `Scheduled End set to ${formatTimeHHmm12h(updated.scheduledEndTime)}.`
          : 'Scheduled End cleared.',
      );
    } catch (err) {
      const message = getErrorMessage(err, 'Could not update Scheduled End.');
      setEditScheduleError(message);
      onToast?.(message, 'error');
    } finally {
      setSavingSchedule(false);
    }
  }

  async function handleStatusTap(studentId: string, status: AttendanceStatus) {
    if (!activeSession) return;
    try {
      await service.recordManualAttendance({
        classSessionId: activeSession.id,
        studentId,
        status,
      });
      const student = roster.find((r) => r.student.id === studentId)?.student;
      onToast?.(
        student
          ? `Marked ${student.lastName}, ${student.firstName} ${status}.`
          : `Marked ${status}.`,
      );
    } catch (err) {
      onToast?.(
        err instanceof Error
          ? err.message
          : 'Could not save Attendance Record.',
        'error',
      );
    }
  }

  async function handleSaveNote(
    e: FormEvent,
    studentId: string,
    currentStatus: AttendanceStatus,
  ) {
    e.preventDefault();
    if (!activeSession) return;
    noteFeedback.clear(studentId);
    try {
      await service.recordManualAttendance({
        classSessionId: activeSession.id,
        studentId,
        status: currentStatus,
        note: noteDraft,
      });
      setEditingNoteStudentId(null);
      setNoteDraft('');
      noteFeedback.trigger(studentId);
      const student = roster.find((r) => r.student.id === studentId)?.student;
      onToast?.(
        student
          ? `Saved note for ${student.lastName}, ${student.firstName}.`
          : 'Saved attendance note.',
      );
    } catch (err) {
      onToast?.(
        err instanceof Error ? err.message : 'Could not update note.',
        'error',
      );
    }
  }

  async function handleOpenCloseDialog() {
    if (!activeSession) return;
    const openPasses = await service.listActiveHallPasses(activeSession.id);
    const initialResolutions: Record<string, HallPassCloseResolution> = {};
    for (const entry of openPasses) {
      initialResolutions[entry.hallPass.id] = 'unreturned';
    }
    setOpenPassesForClose(openPasses);
    setPassResolutions(initialResolutions);
    setConfirmCloseOpen(true);
  }

  async function handleConfirmClose() {
    if (!activeSession) return;
    setClosingSession(true);
    try {
      await service.closeClassSession(activeSession.id, { passResolutions });
      setConfirmCloseOpen(false);
      setOpenPassesForClose([]);
      onToast?.('Class Session closed.');
    } catch (err) {
      onToast?.(
        err instanceof Error ? err.message : 'Could not close Class Session.',
        'error',
      );
    } finally {
      setClosingSession(false);
    }
  }

  return (
    <div className="space-y-4 p-4 pb-6">
      {/* Large iOS Title & Session Meta */}
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="ios-title">Roster</h1>
              <span
                className={
                  activeSession.status === 'Open'
                    ? 'rounded-full border border-[var(--attendance)]/25 bg-[var(--attendance-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--attendance-strong)]'
                    : 'inline-flex items-center gap-1 rounded-full bg-[var(--surface-subtle)] px-2.5 py-0.5 text-xs font-semibold text-[var(--ink-muted)]'
                }
              >
                {activeSession.status === 'Closed' && (
                  <Lock className="h-3 w-3" aria-hidden="true" />
                )}
                {activeSession.status}
              </span>
              {activeSession.status === 'Closed' && activeSession.autoClosed && (
                <span className="rounded-full border border-[var(--border-strong)] bg-[var(--surface-low)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-muted)]">
                  Auto-closed
                </span>
              )}
            </div>
            <p className="tabular mt-0.5 text-xs text-[var(--ink-muted)]">
              {activeSession.label ? `${activeSession.label} · ` : ''}
              {formatDateDisplay(activeSession.date)} ·{' '}
              {activeSession.scheduledEndTime
                ? scheduleDisplay
                : `Start ${scheduleDisplay}`}{' '}
              · {activeSession.lateGracePeriodMinutes}m grace
            </p>
            <p className="tabular text-[11px] text-[var(--outline)]">
              Opened {openedDisplay}
              {closedDisplay ? ` · Closed ${closedDisplay}` : ''}
            </p>
            {activeSession.status === 'Open' && (
              <div className="mt-2">
                <button
                  type="button"
                  onClick={handleOpenEditSchedule}
                  className="ios-btn-secondary px-3 text-xs"
                >
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {activeSession.scheduledEndTime
                      ? `Scheduled End ${formatTimeHHmm12h(activeSession.scheduledEndTime)}`
                      : 'Set Scheduled End'}
                  </span>
                  <Pencil
                    className="h-3 w-3 text-[var(--ink-muted)]"
                    aria-hidden="true"
                  />
                </button>
              </div>
            )}
          </div>

          {activeSession.status === 'Open' && (
            <button
              type="button"
              onClick={() => {
                void handleOpenCloseDialog();
              }}
              className="shrink-0 rounded-[8px] border border-[var(--alert)]/40 bg-[var(--alert-soft)] px-3 text-xs font-semibold text-[var(--alert)] hover:bg-[var(--alert)] hover:text-[var(--on-accent)]"
            >
              Close Session
            </button>
          )}
        </div>

        {/* Session Switcher */}
        {sectionSessions.length > 1 && (
          <label className="ios-card flex items-center gap-2 px-3 py-1 text-xs font-medium text-[var(--ink-muted)]">
            <span className="shrink-0">Class Session</span>
            <select
              aria-label="Switch Class Session"
              value={activeSession.id}
              onChange={(e) => onSelectSession(e.target.value)}
              className="min-w-0 flex-1 bg-transparent text-right text-xs font-semibold text-[var(--ink)]"
            >
              {sectionSessions.map((session) => {
                const scheduleRange = formatSessionScheduleRange(session);
                return (
                  <option key={session.id} value={session.id}>
                    {formatDateDisplay(session.date)} · {scheduleRange}
                    {session.label ? ` (${session.label})` : ''} —{' '}
                    {session.status}
                  </option>
                );
              })}
            </select>
          </label>
        )}

        {/* Summary Strip */}
        <div
          className={`tabular ios-card grid divide-x divide-[var(--border)] overflow-hidden text-center ${
            activeSession.status === 'Open' ? 'grid-cols-5' : 'grid-cols-4'
          }`}
        >
          <div className="px-1.5 py-2.5">
            <p className="text-base font-bold text-[var(--attendance-strong)]">
              {tallies.Present}
            </p>
            <p className="text-[11px] font-medium text-[var(--ink-muted)]">
              Present
            </p>
          </div>
          <div className="px-1.5 py-2.5">
            <p className="text-base font-bold text-[var(--hallpass-ink)]">
              {tallies.Late}
            </p>
            <p className="text-[11px] font-medium text-[var(--ink-muted)]">
              Late
            </p>
          </div>
          <div className="px-1.5 py-2.5">
            <p className="text-base font-bold text-[var(--alert)]">
              {tallies.Absent}
            </p>
            <p className="text-[11px] font-medium text-[var(--ink-muted)]">
              Absent
            </p>
          </div>
          <div className="px-1.5 py-2.5">
            <p className="text-base font-bold text-[var(--excused)]">
              {tallies.Excused}
            </p>
            <p className="text-[11px] font-medium text-[var(--ink-muted)]">
              Excused
            </p>
          </div>
          {activeSession.status === 'Open' && (
            <div className="px-1.5 py-2.5">
              <p className="text-base font-bold text-[var(--ink)]">
                {tallies.Unmarked}
              </p>
              <p className="text-[11px] font-medium text-[var(--ink-muted)]">
                Unmarked
              </p>
            </div>
          )}
        </div>

        {activeSession.status === 'Closed' && (
          <p className="ios-card flex items-center gap-2 px-3.5 py-2.5 text-xs text-[var(--ink-muted)]">
            <CheckCircle2
              className="h-4 w-4 shrink-0 text-[var(--attendance)]"
              aria-hidden="true"
            />
            Class Session is Closed. Attendance Records and Hall Passes remain
            editable below.
          </p>
        )}

        {/* Search & Status Filter Pills */}
        {roster.length > 0 && (
          <div className="space-y-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--outline)]"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search Student or Scan Code"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search Student or Scan Code"
                className="ios-input bg-[var(--surface)] pl-9 pr-9 text-sm"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute top-1/2 right-1 -translate-y-1/2 inline-flex h-11 w-11 items-center justify-center text-[var(--ink-muted)]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>

            <div
              role="group"
              aria-label="Filter by Attendance Status"
              className="flex gap-1.5 overflow-x-auto pb-0.5"
            >
              {FILTER_OPTIONS.filter(
                (opt) =>
                  opt !== 'Unmarked' || activeSession.status === 'Open',
              ).map((filter) => {
                const selected = statusFilter === filter;
                const count = tallies[filter];
                return (
                  <button
                    key={filter}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setStatusFilter(filter)}
                    className={`tabular shrink-0 rounded-full px-3.5 text-xs font-semibold transition-colors ${
                      selected
                        ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                        : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--ink-muted)] hover:text-[var(--ink)]'
                    }`}
                  >
                    {filter} ({count})
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Student Roster Inset List */}
      {roster.length === 0 ? (
        <div className="ios-card p-5 text-center space-y-2">
          <p className="text-sm font-semibold text-[var(--ink)]">
            No active Students in this Section.
          </p>
          <p className="text-xs text-[var(--ink-muted)]">
            Add active Students in Sections to track attendance.
          </p>
        </div>
      ) : filteredRoster.length === 0 ? (
        <div className="ios-card p-5 text-center space-y-2">
          <p className="text-sm font-semibold text-[var(--ink)]">
            No matching Students
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setStatusFilter('All');
            }}
            className="ios-btn-secondary text-xs"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <ul className="ios-list">
          {filteredRoster.map(({ student, attendanceRecord }) => {
            const isExpanded = expandedStudentId === student.id;
            const isEditingNote = editingNoteStudentId === student.id;
            const activePass = activePassByStudentId.get(student.id);
            const currentLabel = attendanceRecord?.status ?? 'Unmarked';

            return (
              <li key={student.id} className="bg-[var(--surface)]">
                <div className="flex items-center justify-between gap-2.5 px-3.5 py-2.5">
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() =>
                      setExpandedStudentId((prev) =>
                        prev === student.id ? null : student.id,
                      )
                    }
                    className="flex min-w-0 flex-1 items-center justify-between gap-2.5 text-left"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-[15px] font-semibold text-[var(--ink)]">
                          {student.lastName}, {student.firstName}
                        </span>
                        {!student.active && (
                          <span className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--ink-muted)]">
                            Inactive
                          </span>
                        )}
                      </div>

                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--ink-muted)]">
                        <span className="scan-code text-[var(--ink-muted)]">
                          {student.scanCode}
                        </span>
                        {attendanceRecord && (
                          <span className="tabular">
                            {formatTime12h(attendanceRecord.recordedAt, true)}
                            {attendanceRecord.updatedAt !==
                            attendanceRecord.recordedAt
                              ? ` · edited ${formatTime12h(attendanceRecord.updatedAt, true)}`
                              : ''}
                          </span>
                        )}
                      </div>

                      {(activePass || attendanceRecord?.note) && (
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          {activePass && (
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                activePass.isOverTime
                                  ? 'bg-[var(--alert-soft)] text-[var(--alert)]'
                                  : 'bg-[var(--hallpass-soft)] text-[var(--hallpass-ink)]'
                              }`}
                            >
                              <Footprints
                                className="h-3 w-3"
                                aria-hidden="true"
                              />
                              On {activePass.hallPass.reason} Hall Pass
                              {activePass.isOverTime ? ' · Over Time' : ''}
                            </span>
                          )}
                          {attendanceRecord?.note && (
                            <span className="truncate text-xs text-[var(--ink-muted)]">
                              Note: {attendanceRecord.note}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${
                        attendanceRecord
                          ? STATUS_BADGE_CLASSES[attendanceRecord.status]
                          : 'border border-[var(--border-strong)] bg-[var(--surface-low)] text-[var(--ink-muted)]'
                      }`}
                    >
                      {currentLabel}
                      <ChevronDown
                        className={`h-3.5 w-3.5 transition-transform ${
                          isExpanded ? 'rotate-180' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </span>
                  </button>
                </div>

                {/* Inline Quick-Edit Tray */}
                {isExpanded && (
                  <div className="ios-reveal border-t border-[var(--border)] bg-[var(--surface-low)] px-3.5 py-3 space-y-2.5">
                    <div className="grid grid-cols-4 gap-1.5">
                      {ATTENDANCE_STATUSES.map((status) => {
                        const selected = attendanceRecord?.status === status;
                        return (
                          <button
                            key={status}
                            type="button"
                            aria-pressed={selected}
                            aria-label={`Mark ${student.lastName}, ${student.firstName} ${status}`}
                            onClick={() => handleStatusTap(student.id, status)}
                            className={
                              selected
                                ? `rounded-[8px] border px-1 text-xs font-semibold ${STATUS_ACTIVE_BUTTON_CLASSES[status]}`
                                : 'rounded-[8px] border border-[var(--border)] bg-[var(--surface)] px-1 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)]'
                            }
                          >
                            {status}
                          </button>
                        );
                      })}
                    </div>

                    {attendanceRecord && !isEditingNote && (
                      <button
                        type="button"
                        onClick={() => {
                          noteFeedback.clear(student.id);
                          setEditingNoteStudentId(student.id);
                          setNoteDraft(attendanceRecord.note ?? '');
                        }}
                        className="ios-btn-secondary w-full text-xs"
                      >
                        {noteFeedback.isConfirmed(student.id) ? (
                          <>
                            <Check
                              className="h-3.5 w-3.5 text-[var(--attendance)]"
                              aria-hidden="true"
                            />
                            Saved
                          </>
                        ) : (
                          <>
                            <MessageSquarePlus
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            {attendanceRecord.note
                              ? 'Edit Attendance Note'
                              : 'Add Attendance Note'}
                          </>
                        )}
                      </button>
                    )}

                    {isEditingNote && attendanceRecord && (
                      <form
                        onSubmit={(e) =>
                          handleSaveNote(e, student.id, attendanceRecord.status)
                        }
                        className="ios-reveal flex items-center gap-1.5"
                      >
                        <input
                          type="text"
                          autoFocus
                          aria-label={`Attendance note for ${student.lastName}, ${student.firstName}`}
                          value={noteDraft}
                          onChange={(e) => setNoteDraft(e.target.value)}
                          placeholder="Add or clear note..."
                          className="ios-input min-w-0 flex-1 bg-[var(--surface)] text-xs"
                        />
                        <button
                          type="submit"
                          className="ios-btn-primary shrink-0 px-3 text-xs"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingNoteStudentId(null);
                            setNoteDraft('');
                          }}
                          className="ios-btn-secondary shrink-0 px-2.5 text-xs"
                        >
                          Cancel
                        </button>
                      </form>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* Session Hall Passes List */}
      {sessionPasses.length > 0 && (
        <section aria-labelledby="roster-passes-heading" className="pt-1">
          <div className="mb-2 flex items-center gap-1.5 px-1">
            <Clock
              className="h-3.5 w-3.5 text-[var(--hallpass)]"
              aria-hidden="true"
            />
            <h2
              id="roster-passes-heading"
              className="ios-section-label !mb-0 !px-0"
            >
              Hall Passes ({sessionPasses.length})
            </h2>
          </div>
          <ul className="ios-list">
            {sessionPasses.map((entry) => {
              const { hallPass, student, elapsedSeconds, isOverTime } = entry;
              return (
                <li
                  key={hallPass.id}
                  className="flex items-center justify-between gap-2 px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="truncate text-sm font-semibold text-[var(--ink)]">
                        {student.lastName}, {student.firstName}
                      </p>
                      <span
                        className={
                          hallPass.status === 'Active'
                            ? 'rounded-full bg-[var(--hallpass-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--hallpass-ink)]'
                            : hallPass.status === 'Returned'
                              ? 'rounded-full bg-[var(--attendance-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--attendance-strong)]'
                              : 'rounded-full bg-[var(--alert-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--alert)]'
                        }
                      >
                        {hallPass.status}
                      </span>
                      {isOverTime && (
                        <span className="rounded-full bg-[var(--alert)] px-2 py-0.5 text-[11px] font-bold text-[var(--on-accent)]">
                          Over Time
                        </span>
                      )}
                    </div>
                    <p className="tabular mt-0.5 text-xs text-[var(--ink-muted)]">
                      {hallPass.reason}
                      {hallPass.reasonNote ? ` · ${hallPass.reasonNote}` : ''} ·
                      Out {formatTime12h(hallPass.timeOut, true)}
                      {hallPass.timeBack
                        ? ` → ${formatTime12h(hallPass.timeBack, true)} (${formatElapsed(elapsedSeconds)})`
                        : hallPass.status === 'Unreturned'
                          ? ' · Unreturned'
                          : ` · ${formatElapsed(elapsedSeconds)}`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingPass(entry)}
                    aria-label={`Edit Hall Pass for ${student.lastName}, ${student.firstName}`}
                    className="ios-btn-secondary shrink-0 px-3 text-xs"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <HallPassEditDialog
        passView={editingPass}
        sessionDate={activeSession.date}
        service={service}
        onClose={() => setEditingPass(null)}
        onToast={onToast}
      />

      {/* Edit Scheduled End Dialog */}
      <dialog
        ref={editScheduleDialogRef}
        className="bottom-sheet"
        aria-labelledby={editScheduleTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onCancel={(e) => {
          e.preventDefault();
          setEditScheduleOpen(false);
        }}
        onClose={() => {
          if (editScheduleOpen) setEditScheduleOpen(false);
        }}
      >
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h1
                id={editScheduleTitleId}
                className="font-display text-lg font-bold text-[var(--ink)]"
              >
                Scheduled End
              </h1>
              <p className="tabular text-xs text-[var(--ink-muted)]">
                {activeSession.label ? `${activeSession.label} · ` : ''}
                {formatDateDisplay(activeSession.date)} · Start{' '}
                {formatTimeHHmm12h(activeSession.scheduledStartTime)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setEditScheduleOpen(false)}
              aria-label="Cancel Scheduled End edit"
              className="ios-btn-secondary px-3 text-xs"
            >
              Cancel
            </button>
          </div>

          {(editScheduleError || scheduleInlineError) && (
            <div
              role="alert"
              className="ios-reveal flex items-start gap-2 rounded-[10px] border border-[var(--alert)] bg-[var(--alert-soft)] px-3 py-2 text-xs text-[var(--alert-ink)]"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--alert)]"
                aria-hidden="true"
              />
              <span>{editScheduleError ?? scheduleInlineError}</span>
            </div>
          )}

          <form onSubmit={handleSaveSchedule} className="space-y-4">
            <div className="ios-card p-3.5 space-y-2">
              <label
                htmlFor="roster-scheduled-end-input"
                className="ios-section-label !mb-0 !px-0 block"
              >
                Scheduled End (Optional)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="roster-scheduled-end-input"
                  type="time"
                  value={editScheduledEndTime}
                  onChange={(e) => {
                    setEditScheduledEndTime(e.target.value);
                    setEditScheduleError(null);
                  }}
                  className="ios-input tabular min-w-0 flex-1"
                />
                {editScheduledEndTime !== '' && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditScheduledEndTime('');
                      setEditScheduleError(null);
                    }}
                    aria-label="Clear Scheduled End"
                    className="ios-btn-secondary shrink-0 px-3 text-xs"
                  >
                    Clear
                  </button>
                )}
              </div>
              <p className="text-xs text-[var(--ink-muted)]">
                CheckR closes the Class Session automatically at Scheduled End,
                or leave blank to close manually.
              </p>
            </div>

            <button
              type="submit"
              disabled={savingSchedule || Boolean(scheduleInlineError)}
              className="ios-btn-primary w-full"
            >
              {savingSchedule ? 'Saving…' : 'Save'}
            </button>
          </form>
        </div>
      </dialog>

      {/* Close Session Confirmation Dialog */}
      <dialog
        ref={closeDialogRef}
        className="bottom-sheet"
        aria-labelledby={closeTitleId}
        {...({ closedby: 'closerequest' } as Record<string, string>)}
        onCancel={(e) => {
          e.preventDefault();
          setConfirmCloseOpen(false);
        }}
        onClose={() => {
          if (confirmCloseOpen) setConfirmCloseOpen(false);
        }}
      >
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="space-y-4">
          <div className="space-y-1.5">
            <h1
              id={closeTitleId}
              className="font-display text-lg font-bold text-[var(--ink)]"
            >
              Close Class Session?
            </h1>
            <p className="text-sm text-[var(--ink-muted)]">
              {tallies.Unmarked > 0 ? (
                <>
                  <span className="tabular font-semibold text-[var(--ink)]">
                    {tallies.Unmarked} Unmarked
                  </span>{' '}
                  active {tallies.Unmarked === 1 ? 'Student' : 'Students'} will
                  be marked <strong className="text-[var(--alert)]">Absent</strong>{' '}
                  with the exact close timestamp. You can still edit Attendance
                  Records and Hall Passes afterward.
                </>
              ) : (
                'All active Students already have Attendance Records. You can still edit Attendance Records and Hall Passes after closing.'
              )}
            </p>
          </div>

          {openPassesForClose.length > 0 && (
            <div className="space-y-2 rounded-[10px] border border-[var(--hallpass)]/40 bg-[var(--hallpass-soft)]/60 p-3">
              <p className="text-xs font-bold text-[var(--hallpass-ink)]">
                {openPassesForClose.length} Active Hall{' '}
                {openPassesForClose.length === 1 ? 'Pass' : 'Passes'} still open
              </p>
              <ul className="space-y-2">
                {openPassesForClose.map((entry) => {
                  const choice =
                    passResolutions[entry.hallPass.id] ?? 'unreturned';
                  return (
                    <li
                      key={entry.hallPass.id}
                      className="ios-card p-2.5 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-[var(--ink)]">
                          {entry.student.lastName}, {entry.student.firstName}
                        </span>
                        <span className="tabular text-[var(--ink-muted)]">
                          {entry.hallPass.reason} · Out{' '}
                          {formatTime12h(entry.hallPass.timeOut, true)}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          aria-pressed={choice === 'returnNow'}
                          onClick={() =>
                            setPassResolutions((prev) => ({
                              ...prev,
                              [entry.hallPass.id]: 'returnNow',
                            }))
                          }
                          className={
                            choice === 'returnNow'
                              ? 'rounded-[8px] border border-[var(--attendance)] bg-[var(--attendance)] px-2 text-xs font-semibold text-[var(--on-accent)]'
                              : 'ios-btn-secondary px-2 text-xs'
                          }
                        >
                          Mark Returned Now
                        </button>
                        <button
                          type="button"
                          aria-pressed={choice === 'unreturned'}
                          onClick={() =>
                            setPassResolutions((prev) => ({
                              ...prev,
                              [entry.hallPass.id]: 'unreturned',
                            }))
                          }
                          className={
                            choice === 'unreturned'
                              ? 'rounded-[8px] border border-[var(--hallpass)] bg-[var(--hallpass)] px-2 text-xs font-semibold text-[var(--on-accent)]'
                              : 'ios-btn-secondary px-2 text-xs'
                          }
                        >
                          Leave Unreturned
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              autoFocus={confirmCloseOpen}
              onClick={() => setConfirmCloseOpen(false)}
              className="ios-btn-secondary flex-1"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={closingSession}
              onClick={handleConfirmClose}
              className="flex-1 rounded-[8px] bg-[var(--alert)] px-4 text-sm font-semibold text-[var(--on-accent)] hover:bg-[var(--alert-ink)] disabled:opacity-50"
            >
              {closingSession ? 'Closing…' : 'Close Session'}
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
}
