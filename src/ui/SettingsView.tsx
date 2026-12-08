import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  HardDrive,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { shareOrDownloadFile } from '../adapters/exportFile.ts';
import {
  getStorageStatus,
  requestPersistentStorage,
  type StorageStatus,
} from '../adapters/storage.ts';
import { DEFAULT_APP_SETTINGS, type Section } from '../db/types.ts';
import type { BackupPreview } from '../service/backup.ts';
import type { CheckRService } from '../service/index.ts';
import { formatDateIso, formatTime12h } from '../utils/time.ts';

interface SettingsViewProps {
  service: CheckRService;
  sections: Section[];
  activeSectionId: string | null;
}

type WipeAction =
  | { kind: 'section'; section: Section }
  | { kind: 'all' };

function formatTimestamp12h(isoString: string): string {
  return `${formatDateIso(isoString)} at ${formatTime12h(isoString, false)}`;
}

function formatMegabytes(bytes?: number): string | null {
  if (bytes === undefined || !Number.isFinite(bytes)) return null;
  const mb = bytes / (1024 * 1024);
  return `${mb < 1 ? mb.toFixed(2) : mb.toFixed(1)} MB`;
}

function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

export function SettingsView({
  service,
  sections,
  activeSectionId,
}: SettingsViewProps) {
  const settings = useLiveQuery(
    () => service.getSettings(),
    [service],
    DEFAULT_APP_SETTINGS,
  );

  const [graceInput, setGraceInput] = useState(
    String(DEFAULT_APP_SETTINGS.defaultLateGracePeriodMinutes),
  );
  const [overdueInput, setOverdueInput] = useState(
    String(DEFAULT_APP_SETTINGS.defaultOverdueThresholdMinutes),
  );
  const [storageStatus, setStorageStatus] = useState<StorageStatus | null>(null);
  const [statusNotice, setStatusNotice] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  // Restore preview dialog state
  const [restorePreview, setRestorePreview] = useState<{
    rawJson: string;
    preview: BackupPreview;
  } | null>(null);
  const [isWorking, setIsWorking] = useState(false);

  // Double-confirmed data wipe dialog state
  const [deleteTargetId, setDeleteTargetId] = useState<string>('');
  const [wipeModal, setWipeModal] = useState<{
    action: WipeAction;
    step: 1 | 2;
  } | null>(null);

  const restoreDialogRef = useRef<HTMLDialogElement | null>(null);
  const wipeDialogRef = useRef<HTMLDialogElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setGraceInput(String(settings.defaultLateGracePeriodMinutes));
    setOverdueInput(String(settings.defaultOverdueThresholdMinutes));
  }, [
    settings.defaultLateGracePeriodMinutes,
    settings.defaultOverdueThresholdMinutes,
  ]);

  useEffect(() => {
    if (sections.length === 0) {
      setDeleteTargetId('');
      return;
    }
    if (!deleteTargetId || !sections.some((s) => s.id === deleteTargetId)) {
      const preferred =
        activeSectionId && sections.some((s) => s.id === activeSectionId)
          ? activeSectionId
          : sections[0].id;
      setDeleteTargetId(preferred);
    }
  }, [sections, activeSectionId, deleteTargetId]);

  useEffect(() => {
    let cancelled = false;
    getStorageStatus().then((status) => {
      if (!cancelled) setStorageStatus(status);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const dialog = restoreDialogRef.current;
    if (!dialog) return;
    if (restorePreview && !dialog.open) dialog.showModal();
    else if (!restorePreview && dialog.open) dialog.close();
  }, [restorePreview]);

  useEffect(() => {
    const dialog = wipeDialogRef.current;
    if (!dialog) return;
    if (wipeModal && !dialog.open) dialog.showModal();
    else if (!wipeModal && dialog.open) dialog.close();
  }, [wipeModal]);

  async function handleSaveDefaults(e: FormEvent) {
    e.preventDefault();
    setStatusNotice(null);
    const grace = Number(graceInput);
    const overdue = Number(overdueInput);
    if (!Number.isFinite(grace) || grace < 0 || !Number.isFinite(overdue) || overdue < 0) {
      setStatusNotice({
        tone: 'error',
        text: 'Grace period and overdue threshold must be 0 or more minutes.',
      });
      return;
    }

    try {
      await service.updateSettings({
        defaultLateGracePeriodMinutes: grace,
        defaultOverdueThresholdMinutes: overdue,
      });
      setStatusNotice({ tone: 'success', text: 'Default thresholds saved.' });
    } catch (error) {
      setStatusNotice({
        tone: 'error',
        text: getErrorMessage(error, 'Could not save settings.'),
      });
    }
  }

  async function handleToggleAnonymize() {
    setStatusNotice(null);
    try {
      await service.updateSettings({
        anonymizeExportDefault: !settings.anonymizeExportDefault,
      });
    } catch (error) {
      setStatusNotice({
        tone: 'error',
        text: getErrorMessage(error, 'Could not update export preference.'),
      });
    }
  }

  async function handleRequestPersistence() {
    setStatusNotice(null);
    const granted = await requestPersistentStorage();
    const updated = await getStorageStatus();
    setStorageStatus(updated);
    setStatusNotice({
      tone: granted ? 'success' : 'error',
      text: granted
        ? 'Persistent storage enabled.'
        : 'Browser kept storage as best-effort. Keep using CheckR from your Home Screen and export weekly JSON backups.',
    });
  }

  async function handleExportBackup(): Promise<boolean> {
    setStatusNotice(null);
    setIsWorking(true);
    try {
      const { json, filename } = await service.exportJsonBackup();
      const outcome = await shareOrDownloadFile(
        filename,
        json,
        'application/json',
      );
      setStatusNotice({
        tone: 'success',
        text:
          outcome === 'shared'
            ? 'JSON backup shared.'
            : outcome === 'cancelled'
              ? 'Backup saved to device history; share sheet closed.'
              : `Downloaded ${filename}.`,
      });
      return true;
    } catch (error) {
      setStatusNotice({
        tone: 'error',
        text: getErrorMessage(error, 'Could not export JSON backup.'),
      });
      return false;
    } finally {
      setIsWorking(false);
    }
  }

  async function handleFileSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setStatusNotice(null);
    try {
      const rawJson = await file.text();
      const preview = service.validateAndPreviewBackup(rawJson);
      setRestorePreview({ rawJson, preview });
    } catch (error) {
      setStatusNotice({
        tone: 'error',
        text: getErrorMessage(
          error,
          'Selected file is not a valid CheckR JSON backup.',
        ),
      });
    }
  }

  async function handleConfirmRestore() {
    if (!restorePreview) return;
    setIsWorking(true);
    setStatusNotice(null);
    try {
      const result = await service.restoreJsonBackup(restorePreview.rawJson);
      setRestorePreview(null);
      setStatusNotice({
        tone: 'success',
        text: `Restored ${result.counts.sections} Section(s), ${result.counts.students} Student(s), and ${result.counts.classSessions} Class Session(s).`,
      });
    } catch (error) {
      setRestorePreview(null);
      setStatusNotice({
        tone: 'error',
        text: getErrorMessage(error, 'Restore failed. Existing data is unchanged.'),
      });
    } finally {
      setIsWorking(false);
    }
  }

  async function handleExecuteWipe() {
    if (!wipeModal) return;
    setIsWorking(true);
    setStatusNotice(null);
    try {
      if (wipeModal.action.kind === 'section') {
        const name = wipeModal.action.section.name;
        await service.deleteSection(wipeModal.action.section.id);
        setStatusNotice({
          tone: 'success',
          text: `Deleted Section "${name}" and all of its records.`,
        });
      } else {
        await service.clearAllAppData();
        setStatusNotice({
          tone: 'success',
          text: 'All CheckR data was cleared and settings reset.',
        });
      }
      setWipeModal(null);
    } catch (error) {
      setWipeModal(null);
      setStatusNotice({
        tone: 'error',
        text: getErrorMessage(error, 'Delete failed.'),
      });
    } finally {
      setIsWorking(false);
    }
  }

  const selectedDeleteSection =
    sections.find((s) => s.id === deleteTargetId) ?? null;
  const usageLabel = formatMegabytes(storageStatus?.estimate?.usage);

  return (
    <div className="space-y-4 p-4 pb-8">
      {statusNotice && (
        <div
          role={statusNotice.tone === 'error' ? 'alert' : 'status'}
          className={
            statusNotice.tone === 'error'
              ? 'flex items-start justify-between gap-3 rounded-xl border border-[var(--alert)] bg-[var(--alert-soft)] px-3.5 py-2.5 text-sm text-[#7F1D1D]'
              : 'flex items-start justify-between gap-3 rounded-xl border border-[var(--success)] bg-[var(--success-soft)] px-3.5 py-2.5 text-sm text-[#14532D]'
          }
        >
          <div className="flex items-start gap-2 pt-0.5">
            {statusNotice.tone === 'error' ? (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--alert)]" />
            ) : (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--success)]" />
            )}
            <span>{statusNotice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            aria-label="Dismiss message"
            className="inline-flex items-center justify-center rounded-lg px-2 hover:bg-black/5"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* 1. Class Session & Export Defaults */}
      <section
        aria-label="Class Session defaults"
        className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3.5"
      >
        <div>
          <h2 className="text-base font-semibold text-[var(--ink)]">
            Class Session Defaults
          </h2>
          <p className="text-xs text-[var(--ink-muted)]">
            Applied automatically when you open a new Class Session or export CSVs.
          </p>
        </div>

        <form onSubmit={handleSaveDefaults} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs font-medium text-[var(--ink)]">
              Late Grace Period (min)
              <input
                type="number"
                min={0}
                max={120}
                step={1}
                required
                value={graceInput}
                onChange={(e) => setGraceInput(e.target.value)}
                className="tabular mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--paper)] px-3 text-base text-[var(--ink)]"
              />
            </label>
            <label className="text-xs font-medium text-[var(--ink)]">
              Overdue threshold (min)
              <input
                type="number"
                min={0}
                max={120}
                step={1}
                required
                value={overdueInput}
                onChange={(e) => setOverdueInput(e.target.value)}
                className="tabular mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--paper)] px-3 text-base text-[var(--ink)]"
              />
            </label>
          </div>
          <button
            type="submit"
            className="w-full rounded-xl bg-[var(--attendance)] px-4 text-sm font-semibold text-white hover:bg-[var(--attendance-strong)]"
          >
            Save Defaults
          </button>
        </form>

        <div className="border-t border-[var(--border)] pt-3">
          <button
            type="button"
            role="switch"
            aria-checked={settings.anonymizeExportDefault}
            onClick={handleToggleAnonymize}
            className="flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--paper)] px-3.5 py-2.5 text-left"
          >
            <div>
              <p className="text-sm font-medium text-[var(--ink)]">
                Anonymize export by default
              </p>
              <p className="text-xs text-[var(--ink-muted)]">
                Replace Student names with Scan Codes and omit Student ID / LRN in CSV exports.
              </p>
            </div>
            <span
              aria-hidden="true"
              className={
                settings.anonymizeExportDefault
                  ? 'inline-flex h-6 w-11 shrink-0 items-center rounded-full bg-[var(--attendance)] p-0.5 justify-end'
                  : 'inline-flex h-6 w-11 shrink-0 items-center rounded-full bg-[var(--border-strong)] p-0.5 justify-start'
              }
            >
              <span className="h-5 w-5 rounded-full bg-white shadow-xs" />
            </span>
          </button>
        </div>
      </section>

      {/* 2. Local Storage Persistence */}
      <section
        aria-label="Local storage status"
        className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <HardDrive className="mt-0.5 h-5 w-5 shrink-0 text-[var(--ink-muted)]" />
            <div>
              <h2 className="text-base font-semibold text-[var(--ink)]">
                On-Device Storage
              </h2>
              <p className="text-xs text-[var(--ink-muted)]">
                All Student records stay locally on this device only.
              </p>
            </div>
          </div>

          {storageStatus && (
            <span
              className={
                storageStatus.persisted
                  ? 'inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--success-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--success)]'
                  : 'inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--hallpass-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--hallpass-ink)]'
              }
            >
              {storageStatus.persisted ? (
                <>
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Persistent
                </>
              ) : (
                <>
                  <ShieldAlert className="h-3.5 w-3.5" />
                  Best-Effort
                </>
              )}
            </span>
          )}
        </div>

        <div className="rounded-xl border border-[var(--border)] bg-[var(--paper)] px-3.5 py-2.5 text-xs text-[var(--ink-muted)] space-y-1">
          <p>
            Last backup:{' '}
            <span className="font-semibold text-[var(--ink)]">
              {settings.lastBackupAt
                ? formatTimestamp12h(settings.lastBackupAt)
                : 'Never'}
            </span>
          </p>
          {usageLabel && (
            <p className="tabular">
              Storage used: <span className="font-medium text-[var(--ink)]">{usageLabel}</span>
            </p>
          )}
        </div>

        {storageStatus && !storageStatus.persisted && (
          <button
            type="button"
            onClick={handleRequestPersistence}
            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--paper)] px-4 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
          >
            Request Persistent Storage
          </button>
        )}
      </section>

      {/* 3. JSON Backup & Restore */}
      <section
        aria-label="JSON backup and restore"
        className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3"
      >
        <div>
          <h2 className="text-base font-semibold text-[var(--ink)]">
            JSON Backup & Restore
          </h2>
          <p className="text-xs text-[var(--ink-muted)]">
            Save a full copy to Files, iCloud Drive, or your laptop, or restore a CheckR backup file.
          </p>
        </div>

        <div className="space-y-2.5">
          <button
            type="button"
            disabled={isWorking}
            onClick={handleExportBackup}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--attendance)] px-4 text-sm font-semibold text-white hover:bg-[var(--attendance-strong)] disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            Export JSON Backup
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleFileSelected}
            className="sr-only"
            aria-label="Choose JSON backup file"
          />
          <button
            type="button"
            disabled={isWorking}
            onClick={() => fileInputRef.current?.click()}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--paper)] px-4 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)] disabled:opacity-50"
          >
            <Upload className="h-4 w-4" />
            Restore from JSON Backup
          </button>
        </div>
      </section>

      {/* 4. Data Wipe */}
      <section
        aria-label="Data wipe"
        className="rounded-2xl border border-[var(--alert)]/40 bg-[var(--surface)] p-4 space-y-3.5"
      >
        <div className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[var(--alert)]" />
          <div>
            <h2 className="text-base font-semibold text-[var(--ink)]">
              Delete Data
            </h2>
            <p className="text-xs text-[var(--ink-muted)]">
              Permanent removal. Export a JSON backup first before deleting records.
            </p>
          </div>
        </div>

        {sections.length > 0 && (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--paper)] p-3 space-y-2">
            <label className="block text-xs font-medium text-[var(--ink)]">
              Delete a single Section (removes its Students, Class Sessions, and Logs)
              <select
                value={deleteTargetId}
                onChange={(e) => setDeleteTargetId(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 text-sm text-[var(--ink)]"
              >
                {sections.map((section) => (
                  <option key={section.id} value={section.id}>
                    {section.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={!selectedDeleteSection}
              onClick={() => {
                if (selectedDeleteSection) {
                  setWipeModal({
                    action: { kind: 'section', section: selectedDeleteSection },
                    step: 1,
                  });
                }
              }}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--alert)]/50 bg-[var(--alert-soft)] px-3 text-sm font-semibold text-[#7F1D1D] hover:bg-[var(--alert)] hover:text-white"
            >
              <Trash2 className="h-4 w-4" />
              Delete Section
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={() => setWipeModal({ action: { kind: 'all' }, step: 1 })}
          className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--alert)] bg-[var(--surface)] px-4 text-sm font-semibold text-[var(--alert)] hover:bg-[var(--alert-soft)]"
        >
          <Trash2 className="h-4 w-4" />
          Clear All App Data
        </button>
      </section>

      {/* Restore Confirmation Sheet */}
      <dialog
        ref={restoreDialogRef}
        className="bottom-sheet"
        aria-label="Confirm JSON restore"
        onCancel={(e) => {
          e.preventDefault();
          setRestorePreview(null);
        }}
        onClick={(e) => {
          if (e.target === restoreDialogRef.current) {
            setRestorePreview(null);
          }
        }}
      >
        {restorePreview && (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-[var(--ink)]">
                  Replace All Data with Backup?
                </h3>
                <p className="text-xs text-[var(--ink-muted)]">
                  Backup created {formatTimestamp12h(restorePreview.preview.exportedAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRestorePreview(null)}
                aria-label="Close restore confirmation"
                className="inline-flex items-center justify-center rounded-xl border border-[var(--border)] px-3 text-[var(--ink-muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl border border-[var(--border)] bg-[var(--paper)] p-2.5">
                <p className="tabular text-lg font-bold text-[var(--ink)]">
                  {restorePreview.preview.counts.sections}
                </p>
                <p className="text-xs text-[var(--ink-muted)]">Sections</p>
              </div>
              <div className="rounded-xl border border-[var(--border)] bg-[var(--paper)] p-2.5">
                <p className="tabular text-lg font-bold text-[var(--ink)]">
                  {restorePreview.preview.counts.students}
                </p>
                <p className="text-xs text-[var(--ink-muted)]">Students</p>
              </div>
              <div className="rounded-xl border border-[var(--border)] bg-[var(--paper)] p-2.5">
                <p className="tabular text-lg font-bold text-[var(--ink)]">
                  {restorePreview.preview.counts.classSessions}
                </p>
                <p className="text-xs text-[var(--ink-muted)]">Class Sessions</p>
              </div>
            </div>

            <p className="rounded-xl border border-[var(--hallpass)]/40 bg-[var(--hallpass-soft)] px-3.5 py-2.5 text-xs text-[var(--hallpass-ink)]">
              Restoring replaces all current Sections, Students, Class Sessions, Attendance Records, Hall Passes, and Settings on this device.
            </p>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setRestorePreview(null)}
                className="flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-4 text-sm font-medium text-[var(--ink)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isWorking}
                onClick={handleConfirmRestore}
                className="flex-1 rounded-xl bg-[var(--attendance)] px-4 text-sm font-semibold text-white hover:bg-[var(--attendance-strong)] disabled:opacity-50"
              >
                Replace & Restore
              </button>
            </div>
          </div>
        )}
      </dialog>

      {/* Double-Confirmation Wipe Sheet */}
      <dialog
        ref={wipeDialogRef}
        className="bottom-sheet"
        aria-label="Confirm data deletion"
        onCancel={(e) => {
          e.preventDefault();
          setWipeModal(null);
        }}
        onClick={(e) => {
          if (e.target === wipeDialogRef.current) {
            setWipeModal(null);
          }
        }}
      >
        {wipeModal && (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-[var(--ink)]">
                  {wipeModal.action.kind === 'section'
                    ? `Delete "${wipeModal.action.section.name}"?`
                    : 'Clear All App Data?'}
                </h3>
                <p className="text-xs text-[var(--ink-muted)]">
                  {wipeModal.step === 1
                    ? 'Step 1 of 2: Export a backup before removing data'
                    : 'Step 2 of 2: Final confirmation'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWipeModal(null)}
                aria-label="Cancel deletion"
                className="inline-flex items-center justify-center rounded-xl border border-[var(--border)] px-3 text-[var(--ink-muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {wipeModal.step === 1 ? (
              <>
                <div className="rounded-xl border border-[var(--hallpass)]/40 bg-[var(--hallpass-soft)] p-3.5 space-y-2 text-xs text-[var(--hallpass-ink)]">
                  <p className="font-semibold">
                    Export a JSON backup first.
                  </p>
                  <p>
                    {wipeModal.action.kind === 'section'
                      ? `Deleting "${wipeModal.action.section.name}" permanently removes all of its Students, Class Sessions, Attendance Records, and Hall Passes.`
                      : 'Clearing all data permanently removes every Section, Student, Class Session, Attendance Record, Hall Pass, and saved setting on this device.'}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={isWorking}
                  onClick={() => {
                    void handleExportBackup();
                  }}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--attendance)] bg-[var(--attendance-soft)] px-4 text-sm font-semibold text-[var(--attendance)]"
                >
                  <Download className="h-4 w-4" />
                  Export JSON Backup First
                </button>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setWipeModal(null)}
                    className="flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-4 text-sm font-medium text-[var(--ink)]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => setWipeModal({ ...wipeModal, step: 2 })}
                    className="flex-1 rounded-xl bg-[var(--alert)] px-4 text-sm font-semibold text-white"
                  >
                    Continue
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="rounded-xl border border-[var(--alert)] bg-[var(--alert-soft)] p-3.5 text-sm font-medium text-[#7F1D1D]">
                  {wipeModal.action.kind === 'section'
                    ? `This will permanently delete Section "${wipeModal.action.section.name}" and all related records. This cannot be undone.`
                    : 'This will permanently erase all CheckR data on this device. This cannot be undone.'}
                </p>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setWipeModal({ ...wipeModal, step: 1 })}
                    className="flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-4 text-sm font-medium text-[var(--ink)]"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    disabled={isWorking}
                    onClick={handleExecuteWipe}
                    className="flex-1 rounded-xl bg-[var(--alert)] px-4 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    {wipeModal.action.kind === 'section'
                      ? 'Confirm Delete Section'
                      : 'Confirm Clear All'}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </dialog>
    </div>
  );
}
