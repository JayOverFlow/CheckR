import { useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardList,
  Clock,
  Lock,
  MessageSquarePlus,
  Pencil,
  ScanLine,
  Search,
  X,
} from 'lucide-react';
import { unlockScanAudio } from '../adapters/audio.ts';
import type {
  AttendanceStatus,
  ClassSession,
  HallPassCloseResolution,
  Section,
} from '../db/types.ts';
import type { CheckRService, HallPassView } from '../service/index.ts';
import type { SessionRosterEntry } from '../service/sessions.ts';
import {
  formatElapsed,
  formatTime12h,
  parseLocalDateTime,
} from '../utils/time.ts';
import { HallPassEditDialog } from './HallPassEditDialog.tsx';
import { ManualAttendanceDialog } from './ManualAttendanceDialog.tsx';
import {
  ATTENDANCE_STATUSES,
  STATUS_ACTIVE_BUTTON_CLASSES,
  STATUS_BADGE_CLASSES,
} from './attendanceStatusStyles.ts';
import { useModalDialog } from './useModalDialog.ts';

interface SessionRosterViewProps {
  service: CheckRService;
  activeSection: Section | null;
  classSessionId: string | null;
  onSelectSession: (classSessionId: string) => void;
  onOpenScanner: () => void;
  onOpenSections: () => void;
}

export function SessionRosterView({
  service,
  activeSection,
  classSessionId,
  onSelectSession,
  onOpenScanner,
  onOpenSections,
}: SessionRosterViewProps) {
  const [manualOpen, setManualOpen] = useState(false);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const [openPassesForClose, setOpenPassesForClose] = useState<HallPassView[]>(
    [],
  );
  const [passResolutions, setPassResolutions] = useState<
    Record<string, HallPassCloseResolution>
  >({});
  const [closingSession, setClosingSession] = useState(false);
  const [editingPass, setEditingPass] = useState<HallPassView | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [editingNoteStudentId, setEditingNoteStudentId] = useState<
    string | null
  >(null);
  const [noteDraft, setNoteDraft] = useState('');

  const closeDialogRef = useRef<HTMLDialogElement | null>(null);
  const closeTitleId = useId();
  useModalDialog(
    closeDialogRef,
    confirmCloseOpen,
    () => setConfirmCloseOpen(false),
    false,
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

  const tallies = useMemo(() => {
    const counts = {
      total: roster.length,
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

  if (!activeSection) {
    return (
      <div className="p-4">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3">
          <h2 className="text-base font-semibold text-[var(--ink)]">
            No Section selected
          </h2>
          <p className="text-sm text-[var(--ink-muted)]">
            Create or select a Section first to open a Class Session.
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

  if (!activeSession) {
    return (
      <div className="p-4">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3">
          <div className="flex items-center gap-2 text-[var(--attendance)]">
            <ClipboardList className="h-5 w-5" />
            <h2 className="text-base font-semibold text-[var(--ink)]">
              No Class Session selected
            </h2>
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
            className="rounded-xl bg-[var(--attendance)] px-4 text-sm font-semibold text-white hover:bg-[var(--attendance-strong)]"
          >
            Open Class Session in Sections
          </button>
        </div>
      </div>
    );
  }

  const scheduledStartDisplay = formatTime12h(
    parseLocalDateTime(activeSession.date, activeSession.scheduledStartTime),
  );
  const openedDisplay = formatTime12h(activeSession.openedAt);
  const closedDisplay = activeSession.closedAt
    ? formatTime12h(activeSession.closedAt)
    : null;

  async function handleStatusTap(studentId: string, status: AttendanceStatus) {
    if (!activeSession) return;
    setErrorBanner(null);
    try {
      await service.recordManualAttendance({
        classSessionId: activeSession.id,
        studentId,
        status,
      });
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : 'Could not save Attendance Record.',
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
    setErrorBanner(null);
    try {
      await service.recordManualAttendance({
        classSessionId: activeSession.id,
        studentId,
        status: currentStatus,
        note: noteDraft,
      });
      setEditingNoteStudentId(null);
      setNoteDraft('');
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Could not update note.',
      );
    }
  }

  async function handleOpenCloseDialog() {
    if (!activeSession) return;
    setErrorBanner(null);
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
    setErrorBanner(null);
    setClosingSession(true);
    try {
      await service.closeClassSession(activeSession.id, { passResolutions });
      setConfirmCloseOpen(false);
      setOpenPassesForClose([]);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Could not close Class Session.',
      );
    } finally {
      setClosingSession(false);
    }
  }

  return (
    <div className="var-b-subview">
      {/* Sub-view Header */}
      <div className="var-b-subview-header space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-base font-bold text-[var(--ink)]">
                {activeSection.name}
                {activeSession.label ? ` · ${activeSession.label}` : ''}
              </h2>
              <span
                className={
                  activeSession.status === 'Open'
                    ? 'rounded-full bg-[var(--success-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--success)]'
                    : 'inline-flex items-center gap-1 rounded-full bg-[var(--surface-subtle)] px-2.5 py-0.5 text-xs font-semibold text-[var(--ink-muted)]'
                }
              >
                {activeSession.status === 'Closed' && (
                  <Lock className="h-3 w-3" />
                )}
                {activeSession.status}
              </span>
            </div>

            <p className="tabular mt-0.5 text-xs text-[var(--ink-muted)]">
              {activeSession.date} · Start {scheduledStartDisplay} ·{' '}
              {activeSession.lateGracePeriodMinutes}m grace · Opened{' '}
              {openedDisplay}
              {closedDisplay ? ` · Closed ${closedDisplay}` : ''}
            </p>
          </div>

          {activeSession.status === 'Open' && (
            <button
              type="button"
              onClick={() => {
                void handleOpenCloseDialog();
              }}
              className="shrink-0 rounded-xl border border-[var(--alert)] bg-[var(--alert-soft)] px-3 text-xs font-semibold text-[var(--alert)] hover:bg-[#FECACA]"
            >
              Close Session
            </button>
          )}
        </div>

        {sectionSessions.length > 1 && (
          <label className="flex items-center gap-2 text-xs font-medium text-[var(--ink-muted)]">
            <span className="shrink-0">Session:</span>
            <select
              aria-label="Switch Class Session"
              value={activeSession.id}
              onChange={(e) => onSelectSession(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--paper)] px-2.5 text-xs font-medium text-[var(--ink)]"
            >
              {sectionSessions.map((session) => {
                const start12h = formatTime12h(
                  parseLocalDateTime(session.date, session.scheduledStartTime),
                );
                return (
                  <option key={session.id} value={session.id}>
                    {session.date} · {start12h}
                    {session.label ? ` (${session.label})` : ''} —{' '}
                    {session.status}
                  </option>
                );
              })}
            </select>
          </label>
        )}

        <div className="tabular flex flex-wrap items-center gap-1.5 text-xs">
          <span className="rounded-lg bg-[var(--surface-subtle)] px-2 py-1 font-semibold text-[var(--ink)]">
            {tallies.marked}/{tallies.total} Marked
          </span>
          <span className="rounded-lg bg-[var(--success-soft)] px-2 py-1 font-medium text-[var(--success)]">
            {tallies.Present} Present
          </span>
          <span className="rounded-lg bg-[var(--hallpass-soft)] px-2 py-1 font-medium text-[var(--hallpass-ink)]">
            {tallies.Late} Late
          </span>
          <span className="rounded-lg bg-[var(--alert-soft)] px-2 py-1 font-medium text-[var(--alert)]">
            {tallies.Absent} Absent
          </span>
          <span className="rounded-lg bg-[var(--paper)] px-2 py-1 font-medium text-[var(--ink)]">
            {tallies.Excused} Excused
          </span>
          {activeSession.status === 'Open' && (
            <span className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1 font-medium text-[var(--ink-muted)]">
              {tallies.Unmarked} Unmarked
            </span>
          )}
        </div>

        {activeSession.status === 'Closed' && (
          <p className="flex items-center gap-1.5 rounded-xl bg-[var(--paper)] px-3 py-2 text-xs text-[var(--ink-muted)]">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--attendance)]" />
            Class Session is Closed. Attendance Records and Hall Passes remain
            editable below.
          </p>
        )}

        {errorBanner && (
          <div
            role="alert"
            className="flex items-start justify-between gap-2 rounded-xl border border-[var(--alert)] bg-[var(--alert-soft)] px-3 py-2 text-xs text-[#7F1D1D]"
          >
            <div className="flex items-start gap-2 pt-0.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--alert)]" />
              <span>{errorBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              aria-label="Dismiss error"
              className="inline-flex items-center justify-center rounded-lg px-2 text-[#7F1D1D]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      {/* Scrollable Roster */}
      <div className="scroll-pane space-y-2.5">
        {roster.length === 0 ? (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 text-center space-y-2">
            <p className="text-sm font-medium text-[var(--ink)]">
              No active Students in this Section.
            </p>
            <p className="text-xs text-[var(--ink-muted)]">
              Add active Students in Sections to track attendance.
            </p>
          </div>
        ) : (
          <ul className="space-y-2">
            {roster.map(({ student, attendanceRecord }) => {
              const isEditingNote = editingNoteStudentId === student.id;
              return (
                <li
                  key={student.id}
                  className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="truncate text-sm font-semibold text-[var(--ink)]">
                          {student.lastName}, {student.firstName}
                        </p>
                        {!student.active && (
                          <span className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--ink-muted)]">
                            Inactive
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                        <span className="scan-code rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[var(--ink-muted)]">
                          {student.scanCode}
                        </span>
                        {attendanceRecord && (
                          <span className="tabular text-xs text-[var(--ink-muted)]">
                            {formatTime12h(attendanceRecord.recordedAt, true)}
                            {attendanceRecord.updatedAt !==
                            attendanceRecord.recordedAt
                              ? ` · edited ${formatTime12h(attendanceRecord.updatedAt)}`
                              : ''}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {attendanceRecord ? (
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_BADGE_CLASSES[attendanceRecord.status]}`}
                        >
                          {attendanceRecord.status}
                        </span>
                      ) : (
                        <span className="rounded-full border border-[var(--border-strong)] bg-[var(--paper)] px-2.5 py-0.5 text-xs font-semibold text-[var(--ink-muted)]">
                          Unmarked
                        </span>
                      )}
                    </div>
                  </div>

                  {attendanceRecord?.note && !isEditingNote && (
                    <p className="rounded-lg bg-[var(--paper)] px-2.5 py-1.5 text-xs text-[var(--ink-muted)]">
                      Note: {attendanceRecord.note}
                    </p>
                  )}

                  {isEditingNote && attendanceRecord && (
                    <form
                      onSubmit={(e) =>
                        handleSaveNote(e, student.id, attendanceRecord.status)
                      }
                      className="flex items-center gap-1.5"
                    >
                      <input
                        type="text"
                        autoFocus
                        aria-label={`Attendance note for ${student.lastName}, ${student.firstName}`}
                        value={noteDraft}
                        onChange={(e) => setNoteDraft(e.target.value)}
                        placeholder="Add or clear note..."
                        className="min-w-0 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--paper)] px-2.5 text-xs text-[var(--ink)]"
                      />
                      <button
                        type="submit"
                        className="rounded-lg bg-[var(--attendance)] px-3 text-xs font-semibold text-white"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingNoteStudentId(null);
                          setNoteDraft('');
                        }}
                        className="rounded-lg border border-[var(--border)] bg-[var(--paper)] px-2.5 text-xs font-medium text-[var(--ink-muted)]"
                      >
                        Cancel
                      </button>
                    </form>
                  )}

                  <div className="flex items-center gap-1.5">
                    <div className="grid flex-1 grid-cols-4 gap-1.5">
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
                                ? `rounded-xl border px-1 text-xs font-semibold ${STATUS_ACTIVE_BUTTON_CLASSES[status]}`
                                : 'rounded-xl border border-[var(--border-strong)] bg-[var(--paper)] px-1 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)]'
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
                        aria-label={`${attendanceRecord.note ? 'Edit' : 'Add'} note for ${student.lastName}, ${student.firstName}`}
                        onClick={() => {
                          setEditingNoteStudentId(student.id);
                          setNoteDraft(attendanceRecord.note ?? '');
                        }}
                        className="inline-flex shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--paper)] px-2.5 text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)]"
                      >
                        <MessageSquarePlus className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {sessionPasses.length > 0 && (
          <section className="space-y-2 pt-2">
            <div className="flex items-center gap-1.5 px-1">
              <Clock className="h-3.5 w-3.5 text-[var(--hallpass)]" />
              <h3 className="text-xs font-bold uppercase tracking-wide text-[var(--ink-muted)]">
                Hall Passes ({sessionPasses.length})
              </h3>
            </div>
            <ul className="space-y-2">
              {sessionPasses.map((entry) => {
                const { hallPass, student, elapsedSeconds, isOverdue } = entry;
                return (
                  <li
                    key={hallPass.id}
                    className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3"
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
                                ? 'rounded-full bg-[var(--success-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--success)]'
                                : 'rounded-full bg-[var(--alert-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--alert)]'
                          }
                        >
                          {hallPass.status}
                        </span>
                        {isOverdue && (
                          <span className="rounded-full bg-[var(--alert)] px-2 py-0.5 text-[11px] font-bold text-white">
                            Overdue
                          </span>
                        )}
                      </div>
                      <p className="tabular mt-0.5 text-xs text-[var(--ink-muted)]">
                        {hallPass.reason}
                        {hallPass.reasonNote ? ` · ${hallPass.reasonNote}` : ''}{' '}
                        · Out {formatTime12h(hallPass.timeOut)}
                        {hallPass.timeBack
                          ? ` → ${formatTime12h(hallPass.timeBack)} (${formatElapsed(elapsedSeconds)})`
                          : hallPass.status === 'Unreturned'
                            ? ' · Unreturned'
                            : ` · ${formatElapsed(elapsedSeconds)}`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditingPass(entry)}
                      aria-label={`Edit Hall Pass for ${student.lastName}, ${student.firstName}`}
                      className="inline-flex shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--paper)] px-3 text-xs font-medium text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)]"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>

      {/* Sticky Bottom Thumb Action Bar */}
      <div className="var-b-sticky-foot">
        {activeSession.status === 'Open' && (
          <button
            type="button"
            onClick={() => {
              unlockScanAudio();
              onOpenScanner();
            }}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--attendance)] px-4 text-sm font-semibold text-white hover:bg-[var(--attendance-strong)]"
          >
            <ScanLine className="h-4 w-4" />
            Scan Attendance
          </button>
        )}
        <button
          type="button"
          onClick={() => setManualOpen(true)}
          className={`inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--paper)] px-4 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)]${activeSession.status === 'Closed' ? ' flex-1' : ''}`}
        >
          <Search className="h-4 w-4" />
          Manual
        </button>
      </div>

      <ManualAttendanceDialog
        open={manualOpen}
        onClose={() => setManualOpen(false)}
        service={service}
        classSession={activeSession}
        roster={roster}
      />

      <HallPassEditDialog
        passView={editingPass}
        sessionDate={activeSession.date}
        service={service}
        onClose={() => setEditingPass(null)}
      />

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
        <div className="space-y-4">
          <div className="space-y-1.5">
            <h1
              id={closeTitleId}
              className="text-base font-bold text-[var(--ink)]"
            >
              Close Class Session?
            </h1>
            <p className="text-sm text-[var(--ink-muted)]">
              {tallies.Unmarked > 0 ? (
                <>
                  <span className="tabular font-semibold text-[var(--ink)]">
                    {tallies.Unmarked} Unmarked
                  </span>{' '}
                  active{' '}
                  {tallies.Unmarked === 1 ? 'Student' : 'Students'} will be
                  marked <strong className="text-[var(--alert)]">Absent</strong>{' '}
                  with the exact close timestamp. You can still edit Attendance
                  Records and Hall Passes afterward.
                </>
              ) : (
                'All active Students already have Attendance Records. You can still edit Attendance Records and Hall Passes after closing.'
              )}
            </p>
          </div>

          {openPassesForClose.length > 0 && (
            <div className="space-y-2 rounded-xl border border-[var(--hallpass)]/40 bg-[var(--hallpass-soft)]/50 p-3">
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
                      className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2.5 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-[var(--ink)]">
                          {entry.student.lastName}, {entry.student.firstName}
                        </span>
                        <span className="tabular text-[var(--ink-muted)]">
                          {entry.hallPass.reason} · Out{' '}
                          {formatTime12h(entry.hallPass.timeOut)}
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
                              ? 'rounded-lg border border-[var(--attendance)] bg-[var(--attendance)] px-2 text-xs font-semibold text-white'
                              : 'rounded-lg border border-[var(--border-strong)] bg-[var(--paper)] px-2 text-xs font-medium text-[var(--ink)]'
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
                              ? 'rounded-lg border border-[var(--hallpass)] bg-[var(--hallpass)] px-2 text-xs font-semibold text-white'
                              : 'rounded-lg border border-[var(--border-strong)] bg-[var(--paper)] px-2 text-xs font-medium text-[var(--ink)]'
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
              className="flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--paper)] px-4 text-sm font-semibold text-[var(--ink)]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={closingSession}
              onClick={handleConfirmClose}
              className="flex-1 rounded-xl bg-[var(--alert)] px-4 text-sm font-semibold text-white hover:bg-[#A61B1B]"
            >
              {closingSession ? 'Closing...' : 'Close Session'}
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
}
