import { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, Info } from 'lucide-react';
import {
  PASS_REASONS,
  type ClassSession,
  type PassReason,
  type Student,
} from '../db/types.ts';
import type { HallPassView, SessionRosterEntry } from '../service/index.ts';
import { classifyArrivalStatus } from '../service/sessions.ts';
import { formatTime12h } from '../utils/time.ts';
import { useModalDialog } from './useModalDialog.ts';

export interface PassReasonPromptData {
  student: Student;
  timeOut: string;
  activeRestroomCount: number;
  needsAutoAttendance: boolean;
  autoAttendanceStatus: 'Present' | 'Late' | null;
  entryMethod: 'qr' | 'manual';
}

export function buildManualPassReasonPrompt(
  student: Student,
  classSession: ClassSession,
  roster: SessionRosterEntry[],
  activePasses: HallPassView[],
): PassReasonPromptData {
  const nowIso = new Date().toISOString();
  const rosterEntry = roster.find((e) => e.student.id === student.id);
  const existing = rosterEntry?.attendanceRecord ?? null;
  const needsAutoAttendance = !existing || existing.status === 'Absent';
  const autoAttendanceStatus = needsAutoAttendance
    ? classifyArrivalStatus(classSession, nowIso)
    : null;
  const activeRestroomCount = activePasses.filter(
    (p) => p.hallPass.reason === 'Restroom',
  ).length;

  return {
    student,
    timeOut: nowIso,
    activeRestroomCount,
    needsAutoAttendance,
    autoAttendanceStatus,
    entryMethod: 'manual',
  };
}

interface PassReasonDialogProps {
  prompt: PassReasonPromptData | null;
  submitting?: boolean;
  errorMessage?: string | null;
  onSelectReason: (reason: PassReason, reasonNote?: string) => void;
  onCancel: () => void;
}

export function PassReasonDialog({
  prompt,
  submitting = false,
  errorMessage = null,
  onSelectReason,
  onCancel,
}: PassReasonDialogProps) {
  const [reasonNote, setReasonNote] = useState('');
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const open = prompt !== null;
  const lastPromptRef = useRef<PassReasonPromptData | null>(null);
  if (prompt !== null) {
    lastPromptRef.current = prompt;
  }
  const renderedPrompt = prompt ?? lastPromptRef.current;

  useEffect(() => {
    if (open) {
      setReasonNote('');
    }
  }, [open, prompt?.student.id, prompt?.timeOut]);

  useModalDialog(dialogRef, open, onCancel, true);

  return (
    <dialog
      ref={dialogRef}
      className="bottom-sheet"
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      onClose={() => {
        if (open) onCancel();
      }}
    >
      {renderedPrompt && (
        <div className="space-y-3">
          <div className="sheet-grabber" aria-hidden="true" />
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h1
                id={titleId}
                className="font-display text-lg font-bold text-[var(--ink)]"
              >
                Issue Hall Pass
              </h1>
              <p className="tabular truncate text-xs font-medium text-[var(--ink-muted)]">
                {renderedPrompt.student.lastName},{' '}
                {renderedPrompt.student.firstName} · Time Out{' '}
                {formatTime12h(renderedPrompt.timeOut, true)}
              </p>
            </div>
            <button
              type="button"
              disabled={submitting}
              onClick={onCancel}
              className="ios-btn-secondary shrink-0 px-3 text-xs"
            >
              Cancel
            </button>
          </div>

          {renderedPrompt.activeRestroomCount > 0 && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-[10px] border border-[var(--hallpass)]/35 bg-[var(--hallpass-soft)] px-3 py-2 text-xs text-[var(--hallpass-ink)]"
            >
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--hallpass)]"
                aria-hidden="true"
              />
              <span>
                {renderedPrompt.activeRestroomCount}{' '}
                {renderedPrompt.activeRestroomCount === 1
                  ? 'Student is'
                  : 'Students are'}{' '}
                already out for Restroom.
              </span>
            </div>
          )}

          {renderedPrompt.needsAutoAttendance &&
            renderedPrompt.autoAttendanceStatus && (
              <div
                role="status"
                className="flex items-start gap-2 rounded-[10px] border border-[var(--attendance)]/30 bg-[var(--attendance-soft)] px-3 py-2 text-xs text-[var(--attendance-strong)]"
              >
                <Info
                  className="mt-0.5 h-4 w-4 shrink-0 text-[var(--attendance)]"
                  aria-hidden="true"
                />
                <span>
                  Currently not marked Present/Late — issuing a Hall Pass will
                  automatically record Attendance Status as{' '}
                  <strong>{renderedPrompt.autoAttendanceStatus}</strong>.
                </span>
              </div>
            )}

          {errorMessage && (
            <div
              role="alert"
              className="ios-reveal rounded-[10px] border border-[var(--alert)] bg-[var(--alert-soft)] px-3 py-2 text-xs text-[#7F1D1D]"
            >
              {errorMessage}
            </div>
          )}

          <input
            type="text"
            aria-label="Optional Hall Pass note"
            value={reasonNote}
            onChange={(e) => setReasonNote(e.target.value)}
            placeholder="Optional note (e.g., 2nd floor, nurse)..."
            className="ios-input bg-[var(--surface)] text-sm"
          />

          <div className="reason-grid">
            {PASS_REASONS.map((reason) => {
              const isOther = reason === 'Other';
              return (
                <button
                  key={reason}
                  type="button"
                  disabled={submitting}
                  onClick={() => onSelectReason(reason, reasonNote)}
                  className={`reason-btn${isOther ? ' col-span-2' : ''}`}
                >
                  <span>{reason}</span>
                  {reason === 'Restroom' &&
                    renderedPrompt.activeRestroomCount > 0 && (
                      <span className="tabular rounded-full bg-[var(--hallpass-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--hallpass-ink)]">
                        {renderedPrompt.activeRestroomCount} out
                      </span>
                    )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </dialog>
  );
}
