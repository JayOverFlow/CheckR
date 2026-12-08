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
import { useModalDialog } from './useModalDialog.ts';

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
}

export function HallPassEditDialog({
  passView,
  sessionDate,
  service,
  onClose,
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

  useEffect(() => {
    if (!passView) return;
    setReason(passView.hallPass.reason);
    setReasonNote(passView.hallPass.reasonNote ?? '');
    setStatus(passView.hallPass.status);
    setTimeOutStr(formatTime24h(passView.hallPass.timeOut));
    setTimeBackStr(
      passView.hallPass.timeBack
        ? formatTime24h(passView.hallPass.timeBack)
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
      {passView && (
        <form onSubmit={handleSave} className="space-y-3.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h1 id={titleId} className="text-base font-bold text-[var(--ink)]">
                Edit Hall Pass
              </h1>
              <p className="tabular truncate text-xs text-[var(--ink-muted)]">
                {passView.student.lastName}, {passView.student.firstName} · Out{' '}
                {formatTime12h(passView.hallPass.timeOut, true)}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Edit Hall Pass"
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
            <label className="block space-y-1 text-xs font-semibold text-[var(--ink)]">
              <span>Pass Reason</span>
              <select
                value={reason}
                onChange={(e) => setReason(e.target.value as PassReason)}
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--paper)] px-3 text-sm font-medium text-[var(--ink)]"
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
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--paper)] px-3 text-sm font-normal text-[var(--ink)]"
              />
            </label>

            <div className="space-y-1">
              <span className="block text-xs font-semibold text-[var(--ink)]">
                Hall Pass Status
              </span>
              <div className="grid grid-cols-3 gap-1.5">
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
                          setTimeBackStr(formatTime24h(new Date()));
                        } else if (option !== 'Returned') {
                          setTimeBackStr('');
                        }
                      }}
                      className={
                        selected
                          ? 'rounded-xl border border-[var(--hallpass)] bg-[var(--hallpass)] px-2 text-xs font-semibold text-white'
                          : 'rounded-xl border border-[var(--border-strong)] bg-[var(--paper)] px-2 text-xs font-medium text-[var(--ink)]'
                      }
                    >
                      {option}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1 text-xs font-semibold text-[var(--ink)]">
                <span>Time Out</span>
                <input
                  type="time"
                  step="1"
                  required
                  value={timeOutStr}
                  onChange={(e) => setTimeOutStr(e.target.value)}
                  className="tabular w-full rounded-xl border border-[var(--border-strong)] bg-[var(--paper)] px-2.5 text-sm font-medium text-[var(--ink)]"
                />
              </label>

              <label className="block space-y-1 text-xs font-semibold text-[var(--ink)]">
                <span>Time Back</span>
                <input
                  type="time"
                  step="1"
                  value={timeBackStr}
                  onChange={(e) => {
                    setTimeBackStr(e.target.value);
                    if (e.target.value && status !== 'Returned') {
                      setStatus('Returned');
                    }
                  }}
                  className="tabular w-full rounded-xl border border-[var(--border-strong)] bg-[var(--paper)] px-2.5 text-sm font-medium text-[var(--ink)]"
                />
              </label>
            </div>
          </div>

          <div className="flex items-center gap-2 pt-1">
            {!confirmDelete ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--alert)]/40 bg-[var(--alert-soft)] px-3 text-xs font-semibold text-[var(--alert)]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </button>
            ) : (
              <button
                type="button"
                disabled={saving}
                onClick={handleDelete}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--alert)] px-3 text-xs font-semibold text-white"
              >
                Confirm Delete
              </button>
            )}

            <button
              type="submit"
              disabled={saving}
              className="flex-1 rounded-xl bg-[var(--attendance)] px-4 text-sm font-semibold text-white hover:bg-[var(--attendance-strong)]"
            >
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}
