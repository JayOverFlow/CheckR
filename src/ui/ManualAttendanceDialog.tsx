import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertCircle, Search, X } from 'lucide-react';
import type {
  AttendanceRecord,
  AttendanceStatus,
  ClassSession,
  HallPass,
  Student,
} from '../db/types.ts';
import type {
  CheckRService,
  HallPassView,
  ScanMode,
} from '../service/index.ts';
import { compareStudentsByName } from '../service/roster.ts';
import type { SessionRosterEntry } from '../service/sessions.ts';
import { evaluateHallPassTiming } from '../utils/hallPass.ts';
import { formatElapsed, formatTime12h } from '../utils/time.ts';
import type { AppToastFn } from './appFeedback.ts';
import {
  ATTENDANCE_STATUSES,
  STATUS_ACTIVE_BUTTON_CLASSES,
  STATUS_BADGE_CLASSES,
} from './attendanceStatusStyles.ts';
import { matchesStudentQuery } from './rosterFilter.ts';
import { useModalDialog } from './useModalDialog.ts';

interface ManualAttendanceDialogProps {
  open: boolean;
  onClose: () => void;
  service: CheckRService;
  classSession: ClassSession;
  roster: SessionRosterEntry[];
  mode?: ScanMode;
  onRecorded?: (student: Student, record: AttendanceRecord) => void;
  onStartHallPass?: (student: Student) => void;
  onHallPassReturned?: (
    student: Student,
    hallPass: HallPass,
    undoToken: string,
  ) => void;
  onToast?: AppToastFn;
}

export function ManualAttendanceDialog({
  open,
  onClose,
  service,
  classSession,
  roster,
  mode = 'attendance',
  onRecorded,
  onStartHallPass,
  onHallPassReturned,
  onToast,
}: ManualAttendanceDialogProps) {
  const [query, setQuery] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savingStudentId, setSavingStudentId] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();

  function handleClose() {
    setErrorMessage(null);
    setQuery('');
    setNoteInput('');
    onClose();
  }

  useModalDialog(dialogRef, open, handleClose, true);

  const isHallPassMode = mode === 'hallPass';

  const activePasses = useLiveQuery(
    () =>
      open && isHallPassMode
        ? service.listActiveHallPasses(classSession.id)
        : Promise.resolve([] as HallPassView[]),
    [open, isHallPassMode, service, classSession.id],
    [] as HallPassView[],
  );

  useEffect(() => {
    if (!open || !isHallPassMode || activePasses.length === 0) return;
    setNowTick(Date.now());
    const id = window.setInterval(() => setNowTick(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, [open, isHallPassMode, activePasses.length]);

  const activePassByStudentId = useMemo(() => {
    const map = new Map<string, HallPassView>();
    for (const view of activePasses) {
      map.set(view.student.id, view);
    }
    return map;
  }, [activePasses]);

  const sortedAndFiltered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const sorted = [...roster].sort((a, b) => {
      if (isHallPassMode) {
        const aPass = activePassByStudentId.get(a.student.id);
        const bPass = activePassByStudentId.get(b.student.id);
        if (Boolean(aPass) !== Boolean(bPass)) return aPass ? -1 : 1;
        if (aPass && bPass) {
          return aPass.hallPass.timeOut.localeCompare(bPass.hallPass.timeOut);
        }
      } else {
        const aUnmarked = a.attendanceRecord === null;
        const bUnmarked = b.attendanceRecord === null;
        if (aUnmarked !== bUnmarked) return aUnmarked ? -1 : 1;
      }

      return compareStudentsByName(a.student, b.student);
    });

    if (!q) return sorted;
    return sorted.filter(({ student }) => matchesStudentQuery(student, q));
  }, [roster, query, isHallPassMode, activePassByStudentId]);

  async function handleMark(student: Student, status: AttendanceStatus) {
    setErrorMessage(null);
    setSavingStudentId(student.id);
    try {
      const trimmedNote = noteInput.trim();
      const record = await service.recordManualAttendance({
        classSessionId: classSession.id,
        studentId: student.id,
        status,
        ...(trimmedNote ? { note: trimmedNote } : {}),
      });
      if (trimmedNote) {
        setNoteInput('');
      }
      onRecorded?.(student, record);
      onToast?.(`Marked ${student.lastName}, ${student.firstName} ${record.status}.`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Could not save Attendance Record.',
      );
    } finally {
      setSavingStudentId(null);
    }
  }

  async function handleManualReturn(view: HallPassView) {
    setErrorMessage(null);
    setSavingStudentId(view.student.id);
    try {
      const result = await service.markHallPassReturned({
        hallPassId: view.hallPass.id,
        entryMethod: 'manual',
      });
      if (onHallPassReturned) {
        onHallPassReturned(result.student, result.hallPass, result.undoToken);
      } else {
        onToast?.(
          `Returned Hall Pass for ${result.student.lastName}, ${result.student.firstName}.`,
        );
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not return Hall Pass.',
      );
    } finally {
      setSavingStudentId(null);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="bottom-sheet"
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      onCancel={(e) => {
        e.preventDefault();
        handleClose();
      }}
      onClose={() => {
        if (open) handleClose();
      }}
    >
      <div className="sheet-grabber" aria-hidden="true" />
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h1
              id={titleId}
              className="font-display text-lg font-bold text-[var(--ink)]"
            >
              {isHallPassMode ? 'Manual Hall Pass' : 'Manual Attendance'}
            </h1>
            <p className="text-xs text-[var(--ink-muted)]">
              {isHallPassMode
                ? 'Active Hall Pass holders appear first · Return or issue a Hall Pass'
                : 'Unmarked Students appear first · 1-tap to record'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label={
              isHallPassMode
                ? 'Close Manual Hall Pass'
                : 'Close Manual Attendance'
            }
            className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--ink-muted)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="ios-reveal flex items-start gap-2 rounded-[10px] border border-[var(--alert)] bg-[var(--alert-soft)] px-3 py-2 text-xs text-[var(--alert-ink)]"
          >
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--alert)]"
              aria-hidden="true"
            />
            <span>{errorMessage}</span>
          </div>
        )}

        <div className="space-y-2">
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--outline)]"
              aria-hidden="true"
            />
            <input
              type="search"
              autoFocus={open}
              aria-label="Search Student by name or Scan Code"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name or Scan Code..."
              className="ios-input bg-[var(--surface)] pl-9 text-sm"
            />
          </div>
          {!isHallPassMode && (
            <input
              type="text"
              aria-label="Optional Attendance Record note"
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder="Optional note (applies to next tap)..."
              className="ios-input bg-[var(--surface)] text-xs"
            />
          )}
        </div>

        <ul className="sheet-list ios-list">
          {sortedAndFiltered.length === 0 ? (
            <li className="p-4 text-center text-sm text-[var(--ink-muted)]">
              No matching Students in this Class Session.
            </li>
          ) : (
            sortedAndFiltered.map(({ student, attendanceRecord }) => {
              const isSaving = savingStudentId === student.id;
              const activePass = isHallPassMode
                ? activePassByStudentId.get(student.id)
                : undefined;

              if (isHallPassMode) {
                const timing = activePass
                  ? evaluateHallPassTiming(
                      activePass.hallPass,
                      classSession.passTimeLimitMinutes,
                      nowTick,
                    )
                  : null;
                const isOverTime = timing?.isOverTime ?? false;

                return (
                  <li
                    key={student.id}
                    className={`flex items-center justify-between gap-2 p-3 ${
                      isOverTime
                        ? 'bg-[var(--alert-soft)]/50'
                        : 'bg-[var(--surface)]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="truncate text-sm font-semibold text-[var(--ink)]">
                          {student.lastName}, {student.firstName}
                        </p>
                        {isOverTime && (
                          <span className="rounded-full bg-[var(--alert)] px-2 py-0.5 text-[11px] font-bold text-[var(--on-accent)]">
                            Over Time
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-[var(--ink-muted)]">
                        <span className="scan-code rounded bg-[var(--surface-subtle)] px-1.5 py-0.5">
                          {student.scanCode}
                        </span>
                        {activePass && timing ? (
                          <span className="tabular font-semibold text-[var(--hallpass-ink)]">
                            {activePass.hallPass.reason} ·{' '}
                            {formatElapsed(timing.elapsedSeconds)}
                          </span>
                        ) : attendanceRecord ? (
                          <span>{attendanceRecord.status}</span>
                        ) : (
                          <span>Unmarked</span>
                        )}
                      </div>
                    </div>

                    {activePass ? (
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => handleManualReturn(activePass)}
                        className="shrink-0 rounded-[8px] bg-[var(--attendance)] px-3.5 text-xs font-semibold text-[var(--on-accent)] hover:bg-[var(--attendance-strong)]"
                      >
                        Mark Returned
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => {
                          handleClose();
                          onStartHallPass?.(student);
                        }}
                        className="shrink-0 rounded-[8px] bg-[var(--hallpass)] px-3.5 text-xs font-semibold text-[var(--on-accent)] hover:bg-[var(--hallpass-ink)]"
                      >
                        Issue Hall Pass
                      </button>
                    )}
                  </li>
                );
              }

              return (
                <li
                  key={student.id}
                  className="space-y-2 bg-[var(--surface)] p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[var(--ink)]">
                        {student.lastName}, {student.firstName}
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                        <span className="scan-code rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[var(--ink-muted)]">
                          {student.scanCode}
                        </span>
                        {attendanceRecord?.note && (
                          <span className="truncate text-xs text-[var(--ink-muted)]">
                            · {attendanceRecord.note}
                          </span>
                        )}
                      </div>
                    </div>

                    {attendanceRecord ? (
                      <span
                        className={`tabular shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_BADGE_CLASSES[attendanceRecord.status]}`}
                      >
                        {attendanceRecord.status} ·{' '}
                        {formatTime12h(attendanceRecord.recordedAt, true)}
                      </span>
                    ) : (
                      <span className="shrink-0 rounded-full border border-[var(--border-strong)] bg-[var(--surface-low)] px-2.5 py-0.5 text-xs font-semibold text-[var(--ink-muted)]">
                        Unmarked
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-4 gap-1.5">
                    {ATTENDANCE_STATUSES.map((status) => {
                      const active = attendanceRecord?.status === status;
                      return (
                        <button
                          key={status}
                          type="button"
                          disabled={isSaving}
                          aria-pressed={active}
                          onClick={() => handleMark(student, status)}
                          className={
                            active
                              ? `rounded-[8px] border px-1.5 text-xs font-semibold ${STATUS_ACTIVE_BUTTON_CLASSES[status]}`
                              : 'rounded-[8px] border border-[var(--border)] bg-[var(--surface-low)] px-1.5 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)]'
                          }
                        >
                          {status}
                        </button>
                      );
                    })}
                  </div>
                </li>
              );
            })
          )}
        </ul>
      </div>
    </dialog>
  );
}
