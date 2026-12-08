import { useId, useMemo, useRef, useState } from 'react';
import { AlertCircle, Search, X } from 'lucide-react';
import type {
  AttendanceRecord,
  AttendanceStatus,
  ClassSession,
  Student,
} from '../db/types.ts';
import type { CheckRService } from '../service/index.ts';
import type { SessionRosterEntry } from '../service/sessions.ts';
import { formatTime12h } from '../utils/time.ts';
import {
  ATTENDANCE_STATUSES,
  STATUS_ACTIVE_BUTTON_CLASSES,
  STATUS_BADGE_CLASSES,
} from './attendanceStatusStyles.ts';
import { useModalDialog } from './useModalDialog.ts';

interface ManualAttendanceDialogProps {
  open: boolean;
  onClose: () => void;
  service: CheckRService;
  classSession: ClassSession;
  roster: SessionRosterEntry[];
  onRecorded?: (student: Student, record: AttendanceRecord) => void;
}

export function ManualAttendanceDialog({
  open,
  onClose,
  service,
  classSession,
  roster,
  onRecorded,
}: ManualAttendanceDialogProps) {
  const [query, setQuery] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savingStudentId, setSavingStudentId] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();

  function handleClose() {
    setErrorMessage(null);
    setQuery('');
    setNoteInput('');
    onClose();
  }

  useModalDialog(dialogRef, open, handleClose, true);

  const sortedAndFiltered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const sorted = [...roster].sort((a, b) => {
      const aUnmarked = a.attendanceRecord === null;
      const bUnmarked = b.attendanceRecord === null;
      if (aUnmarked !== bUnmarked) return aUnmarked ? -1 : 1;
      const lastCmp = a.student.lastName.localeCompare(
        b.student.lastName,
        undefined,
        { sensitivity: 'base' },
      );
      if (lastCmp !== 0) return lastCmp;
      return a.student.firstName.localeCompare(b.student.firstName, undefined, {
        sensitivity: 'base',
      });
    });

    if (!q) return sorted;
    return sorted.filter(({ student }) => {
      const fullName = `${student.lastName}, ${student.firstName}`.toLowerCase();
      const reverseName =
        `${student.firstName} ${student.lastName}`.toLowerCase();
      return (
        fullName.includes(q) ||
        reverseName.includes(q) ||
        student.scanCode.toLowerCase().includes(q) ||
        (student.studentId?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [roster, query]);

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
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 id={titleId} className="text-base font-bold text-[var(--ink)]">
              Manual Attendance
            </h1>
            <p className="text-xs text-[var(--ink-muted)]">
              Unmarked Students appear first · 1-tap to record
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close Manual Attendance"
            className="inline-flex items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--paper)] px-3 text-[var(--ink-muted)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-[var(--alert)] bg-[var(--alert-soft)] px-3 py-2 text-xs text-[#7F1D1D]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--alert)]" />
            <span>{errorMessage}</span>
          </div>
        )}

        <div className="space-y-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]" />
            <input
              type="search"
              autoFocus={open}
              aria-label="Search Student by name or Scan Code"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, Scan Code, or ID..."
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--paper)] py-2 pr-3 pl-9 text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
            />
          </div>
          <input
            type="text"
            aria-label="Optional note for next mark"
            value={noteInput}
            onChange={(e) => setNoteInput(e.target.value)}
            placeholder="Optional note (applies to next tap)..."
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--paper)] px-3 py-2 text-xs text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
          />
        </div>

        <ul className="sheet-list divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--paper)]">
          {sortedAndFiltered.length === 0 ? (
            <li className="p-4 text-center text-sm text-[var(--ink-muted)]">
              No matching Students in this Class Session.
            </li>
          ) : (
            sortedAndFiltered.map(({ student, attendanceRecord }) => {
              const isSaving = savingStudentId === student.id;
              return (
                <li key={student.id} className="space-y-2 bg-[var(--surface)] p-3">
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
                        {formatTime12h(attendanceRecord.recordedAt)}
                      </span>
                    ) : (
                      <span className="shrink-0 rounded-full border border-[var(--border-strong)] bg-[var(--paper)] px-2.5 py-0.5 text-xs font-semibold text-[var(--ink-muted)]">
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
                              ? `rounded-lg border px-1.5 text-xs font-semibold ${STATUS_ACTIVE_BUTTON_CLASSES[status]}`
                              : 'rounded-lg border border-[var(--border-strong)] bg-[var(--paper)] px-1.5 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)]'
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
