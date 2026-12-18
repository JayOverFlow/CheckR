import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { AlertCircle, Trash2, X } from 'lucide-react';
import {
  PASS_REASONS,
  type HallPassStatus,
  type PassReason,
} from '../db/types.ts';
import type { CheckRService, HallPassView } from '../service/index.ts';
import {
  formatDateIso,
  formatTime12h,
  formatTime24h,
  parseLocalDateTime,
} from '../utils/time.ts';
import type { AppToastFn } from './appFeedback.ts';
import { useModalDialog, useRetainedValue } from './useModalDialog.ts';

const HALL_PASS_STATUSES: readonly HallPassStatus[] = [
  'Active',
  'Returned',
  'Unreturned',
];

interface HallPassEditDialogProps {
  passView: HallPassView | null;
  sessionDate: string;
  service: CheckRService;
  onClose: () => void;
  onToast?: AppToastFn;
}

export function HallPassEditDialog({
  passView,
  sessionDate,
  service,
  onClose,
  onToast,
}: HallPassEditDialogProps) {
  const [reason, setReason] = useState<PassReason>('Restroom');
  const [reasonNote, setReasonNote] = useState('');
  const [status, setStatus] = useState<HallPassStatus>('Active');
  const [timeOutStr, setTimeOutStr] = useState('');
  const [timeBackStr, setTimeBackStr] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const open = passView !== null;
  const renderedPassView = useRetainedValue(passView);

  useEffect(() => {
    if (!passView) return;
    setReason(passView.hallPass.reason);
    setReasonNote(passView.hallPass.reasonNote ?? '');
    setStatus(passView.hallPass.status);
    setTimeOutStr(formatTime24h(passView.hallPass.timeOut).slice(0, 5));
    setTimeBackStr(
      passView.hallPass.timeBack
        ? formatTime24h(passView.hallPass.timeBack).slice(0, 5)
        : '',
    );
    setConfirmDelete(false);
    setErrorMessage(null);
  }, [passView]);

  useModalDialog(dialogRef, open, onClose, true);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!passView) return;
    setErrorMessage(null);
    setSaving(true);
    try {
      const baseDate = formatDateIso(passView.hallPass.timeOut) || sessionDate;
      const nextTimeOut = parseLocalDateTime(baseDate, timeOutStr);
      const trimmedBack = timeBackStr.trim();
      const nextTimeBack = trimmedBack
        ? parseLocalDateTime(baseDate, trimmedBack)
        : null;

      await service.updateHallPass(passView.hallPass.id, {
        reason,
        reasonNote,
        status: trimmedBack && status !== 'Returned' ? 'Returned' : status,
        timeOut: nextTimeOut,
        timeBack: status === 'Returned' || trimmedBack ? nextTimeBack : null,
      });
      onToast?.(
        `Updated Hall Pass for ${passView.student.lastName}, ${passView.student.firstName}.`,
      );
      onClose();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not update Hall Pass.',
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!passView) return;
    setErrorMessage(null);
    setSaving(true);
    try {
      await service.deleteHallPass(passView.hallPass.id);
      onToast?.(
        `Deleted Hall Pass for ${passView.student.lastName}, ${passView.student.firstName}.`,
      );
      onClose();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not delete Hall Pass.',
      );
    } finally {
      setSaving(false);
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
        onClose();
      }}
      onClose={() => {
        if (open) onClose();
      }}
    >
      {renderedPassView && (
        <form onSubmit={handleSave} className="space-y-4">
          <div className="sheet-grabber" aria-hidden="true" />
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h1
                id={titleId}
                className="font-display text-lg font-bold text-[var(--ink)]"
              >
                Edit Hall Pass
              </h1>
              <p className="tabular truncate text-xs text-[var(--ink-muted)]">
                {renderedPassView.student.lastName},{' '}
                {renderedPassView.student.firstName} · Out{' '}
                {formatTime12h(renderedPassView.hallPass.timeOut, true)}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Edit Hall Pass"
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

          <div className="ios-card p-3.5 space-y-3">
            <label className="block space-y-1 text-xs font-semibold text-[var(--ink)]">
              <span>Pass Reason</span>
              <select
                value={reason}
                onChange={(e) => setReason(e.target.value as PassReason)}
                className="ios-input text-sm font-medium"
              >
                {PASS_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1 text-xs font-semibold text-[var(--ink)]">
              <span>Note</span>
              <input
                type="text"
                value={reasonNote}
                onChange={(e) => setReasonNote(e.target.value)}
                placeholder="Optional note..."
                className="ios-input text-sm font-normal"
              />
            </label>

            <div className="space-y-1">
              <span className="block text-xs font-semibold text-[var(--ink)]">
                Hall Pass Status
              </span>
              <div className="ios-segmented grid-cols-3">
                {HALL_PASS_STATUSES.map((option) => {
                  const selected = status === option;
                  return (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => {
                        setStatus(option);
                        if (option === 'Returned' && !timeBackStr) {
                          setTimeBackStr(formatTime24h(new Date()).slice(0, 5));
                        } else if (option !== 'Returned') {
                          setTimeBackStr('');
                        }
                      }}
                      className="ios-seg-btn text-xs"
                    >
                      {option}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-2.5">
              <label className="block min-w-0 space-y-1 text-xs font-semibold text-[var(--ink)]">
                <span>Time Out</span>
                <input
                  type="time"
                  required
                  value={timeOutStr}
                  onChange={(e) => setTimeOutStr(e.target.value)}
                  className="ios-input tabular min-w-0 max-w-full px-2.5 text-sm font-medium"
                />
              </label>

              <label className="block min-w-0 space-y-1 text-xs font-semibold text-[var(--ink)]">
                <span>Time Back</span>
                <input
                  type="time"
                  value={timeBackStr}
                  onChange={(e) => {
                    setTimeBackStr(e.target.value);
                    if (e.target.value && status !== 'Returned') {
                      setStatus('Returned');
                    }
                  }}
                  className="ios-input tabular min-w-0 max-w-full px-2.5 text-sm font-medium"
                />
              </label>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {!confirmDelete ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--alert)]/40 bg-[var(--alert-soft)] px-3 text-xs font-semibold text-[var(--alert)]"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Delete
              </button>
            ) : (
              <button
                type="button"
                disabled={saving}
                onClick={handleDelete}
                className="inline-flex items-center gap-1.5 rounded-[8px] bg-[var(--alert)] px-3 text-xs font-semibold text-[var(--on-accent)]"
              >
                Confirm Delete
              </button>
            )}

            <button
              type="submit"
              disabled={saving}
              className="ios-btn-primary flex-1 text-sm"
            >
              {saving ? 'Saving…' : 'Save Changes'}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}
