import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  BookOpen,
  Camera,
  Check,
  CheckCircle2,
  ChevronRight,
  Download,
  QrCode,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { unlockScanAudio } from '../adapters/audio.ts';
import { shareOrDownloadFile } from '../adapters/exportFile.ts';
import {
  getStorageStatus,
  requestPersistentStorage,
  type StorageStatus,
} from '../adapters/storage.ts';
import {
  DEFAULT_APP_SETTINGS,
  type PreferredCamera,
  type Section,
} from '../db/types.ts';
import type { BackupPreview } from '../service/backup.ts';
import type { CheckRService } from '../service/index.ts';
import { getErrorMessage } from '../utils/errors.ts';
import {
  formatDateDisplay,
  formatDateIso,
  formatTime12h,
} from '../utils/time.ts';
import { THEME_OPTIONS, type AppTheme } from './theme.ts';
import { useModalDialog, useRetainedValue } from './useModalDialog.ts';
import { useTransientFeedback } from './useTransientFeedback.ts';

interface SettingsViewProps {
  service: CheckRService;
  sections: Section[];
  activeSectionId: string | null;
  theme: AppTheme;
  onChangeTheme: (theme: AppTheme) => void;
  onOpenPrintableCards: () => void;
  onOpenUserManual: () => void;
  onToast?: (message: string) => void;
}

type WipeAction =
  | { kind: 'section'; section: Section }
  | { kind: 'all' };

function formatTimestamp12h(isoString: string): string {
  return `${formatDateDisplay(formatDateIso(isoString))} at ${formatTime12h(isoString, true)}`;
}

function formatMegabytes(bytes?: number): string | null {
  if (bytes === undefined || !Number.isFinite(bytes)) return null;
  const mb = bytes / (1024 * 1024);
  return `${mb < 1 ? mb.toFixed(2) : mb.toFixed(1)} MB`;
}

export function SettingsView({
  service,
  sections,
  activeSectionId,
  theme,
  onChangeTheme,
  onOpenPrintableCards,
  onOpenUserManual,
  onToast,
}: SettingsViewProps) {
  const settings = useLiveQuery(
    () => service.getSettings(),
    [service],
    DEFAULT_APP_SETTINGS,
  );

  const [graceInput, setGraceInput] = useState(
    String(DEFAULT_APP_SETTINGS.defaultLateGracePeriodMinutes),
  );
  const [timeLimitInput, setTimeLimitInput] = useState(
    String(DEFAULT_APP_SETTINGS.defaultPassTimeLimitMinutes),
  );
  const [storageStatus, setStorageStatus] = useState<StorageStatus | null>(
    null,
  );
  const [statusNotice, setStatusNotice] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  // Restore preview dialog state
  const [restorePreview, setRestorePreview] = useState<{
    rawJson: string;
    preview: BackupPreview;
  } | null>(null);
  const renderedRestorePreview = useRetainedValue(restorePreview);
  const [isWorking, setIsWorking] = useState(false);

  // Double-confirmed data wipe dialog state
  const [deleteTargetId, setDeleteTargetId] = useState<string>('');
  const [wipeModal, setWipeModal] = useState<{
    action: WipeAction;
    step: 1 | 2;
  } | null>(null);
  const renderedWipeModal = useRetainedValue(wipeModal);

  const restoreDialogRef = useRef<HTMLDialogElement | null>(null);
  const wipeDialogRef = useRef<HTMLDialogElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const restoreTitleId = useId();
  const wipeTitleId = useId();
  const feedback = useTransientFeedback();

  useEffect(() => {
    setGraceInput(String(settings.defaultLateGracePeriodMinutes));
    setTimeLimitInput(String(settings.defaultPassTimeLimitMinutes));
  }, [
    settings.defaultLateGracePeriodMinutes,
    settings.defaultPassTimeLimitMinutes,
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

  useModalDialog(
    restoreDialogRef,
    restorePreview !== null,
    () => setRestorePreview(null),
    true,
  );
  useModalDialog(
    wipeDialogRef,
    wipeModal !== null,
    () => setWipeModal(null),
    true,
  );

  async function handleSaveDefaults(e: FormEvent) {
    e.preventDefault();
    setStatusNotice(null);
    feedback.clear('save-defaults');
    const grace = Number(graceInput);
    const timeLimit = Number(timeLimitInput);
    if (
      !Number.isFinite(grace) ||
      grace < 0 ||
      !Number.isFinite(timeLimit) ||
      timeLimit < 0
    ) {
      setStatusNotice({
        tone: 'error',
        text: 'Late Grace Period and Time Limit must be 0 or more minutes.',
      });
      return;
    }

    try {
      await service.updateSettings({
        defaultLateGracePeriodMinutes: grace,
        defaultPassTimeLimitMinutes: timeLimit,
      });
      setStatusNotice({ tone: 'success', text: 'Default thresholds saved.' });
      feedback.trigger('save-defaults');
      onToast?.('Default thresholds saved.');
    } catch (error) {
      setStatusNotice({
        tone: 'error',
        text: getErrorMessage(error, 'Could not save settings.'),
      });
    }
  }

  async function handleToggleAudio() {
    setStatusNotice(null);
    const nextMuted = !settings.soundMuted;
    if (!nextMuted) {
      unlockScanAudio();
    }
    try {
      await service.updateSettings({ soundMuted: nextMuted });
      onToast?.(nextMuted ? 'Scan audio muted.' : 'Scan audio unmuted.');
    } catch (error) {
      setStatusNotice({
        tone: 'error',
        text: getErrorMessage(error, 'Could not update audio setting.'),
      });
    }
  }

  async function handleToggleCamera() {
    setStatusNotice(null);
    const nextCamera: PreferredCamera =
      settings.preferredCamera === 'environment' ? 'user' : 'environment';
    try {
      await service.updateSettings({ preferredCamera: nextCamera });
      onToast?.(
        `Preferred camera set to ${
          nextCamera === 'environment' ? 'Back' : 'Front'
        }.`,
      );
    } catch (error) {
      setStatusNotice({
        tone: 'error',
        text: getErrorMessage(error, 'Could not update preferred camera.'),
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
    if (granted) {
      onToast?.('Persistent storage enabled.');
    }
  }

  async function handleExportBackup(
    feedbackKey: 'export-backup' | 'export-backup-wipe' = 'export-backup',
  ): Promise<boolean> {
    setStatusNotice(null);
    feedback.clear(feedbackKey);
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
      if (outcome !== 'cancelled') {
        feedback.trigger(feedbackKey);
        onToast?.(
          outcome === 'shared'
            ? 'JSON backup shared.'
            : `Downloaded ${filename}.`,
        );
      }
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
      onToast?.(
        `Restored ${result.counts.sections} Section(s) and ${result.counts.students} Student(s).`,
      );
    } catch (error) {
      setRestorePreview(null);
      setStatusNotice({
        tone: 'error',
        text: getErrorMessage(
          error,
          'Restore failed. Existing data is unchanged.',
        ),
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
        onToast?.(`Deleted Section "${name}".`);
      } else {
        await service.clearAllAppData();
        setStatusNotice({
          tone: 'success',
          text: 'All CheckR data was cleared and settings reset.',
        });
        onToast?.('All CheckR data cleared.');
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
    <div className="space-y-5 p-4 pb-6">
      <h1 className="ios-title">Settings</h1>

      {statusNotice && (
        <div
          role={statusNotice.tone === 'error' ? 'alert' : 'status'}
          className={
            statusNotice.tone === 'error'
              ? 'ios-reveal flex items-start justify-between gap-3 rounded-[10px] border border-[var(--alert)] bg-[var(--alert-soft)] px-3.5 py-2.5 text-sm text-[var(--alert-ink)]'
              : 'ios-reveal flex items-start justify-between gap-3 rounded-[10px] border border-[var(--attendance)]/35 bg-[var(--attendance-soft)] px-3.5 py-2.5 text-sm text-[var(--attendance-strong)]'
          }
        >
          <div className="flex items-start gap-2 pt-0.5">
            {statusNotice.tone === 'error' ? (
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--alert)]"
                aria-hidden="true"
              />
            ) : (
              <CheckCircle2
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--attendance)]"
                aria-hidden="true"
              />
            )}
            <span>{statusNotice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            aria-label="Dismiss message"
            className="inline-flex items-center justify-center rounded-lg px-2 hover:bg-[var(--ink)]/10"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* 1. Class Session & Scanner Defaults */}
      <section aria-labelledby="session-defaults-heading">
        <h2 id="session-defaults-heading" className="ios-section-label">
          Class Session Defaults
        </h2>

        <form onSubmit={handleSaveDefaults} className="space-y-2.5">
          <div className="ios-list">
            <label className="flex items-center justify-between gap-3 px-3.5 py-2">
              <div className="min-w-0">
                <span className="block text-[15px] font-medium text-[var(--ink)]">
                  Late Grace Period
                </span>
                <span className="block text-xs text-[var(--ink-muted)]">
                  Minutes after start before Late
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <input
                  type="number"
                  min={0}
                  max={120}
                  step={1}
                  required
                  value={graceInput}
                  onChange={(e) => setGraceInput(e.target.value)}
                  className="tabular w-16 rounded-lg border border-[var(--border)] bg-[var(--surface-low)] px-2 text-right text-sm font-semibold text-[var(--ink)]"
                />
                <span className="text-xs font-medium text-[var(--ink-muted)]">
                  min
                </span>
              </div>
            </label>

            <label className="flex items-center justify-between gap-3 px-3.5 py-2">
              <div className="min-w-0">
                <span className="block text-[15px] font-medium text-[var(--ink)]">
                  Time Limit
                </span>
                <span className="block text-xs text-[var(--ink-muted)]">
                  Flag Active Hall Pass as Over Time
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <input
                  type="number"
                  min={0}
                  max={120}
                  step={1}
                  required
                  value={timeLimitInput}
                  onChange={(e) => setTimeLimitInput(e.target.value)}
                  className="tabular w-16 rounded-lg border border-[var(--border)] bg-[var(--surface-low)] px-2 text-right text-sm font-semibold text-[var(--ink)]"
                />
                <span className="text-xs font-medium text-[var(--ink-muted)]">
                  min
                </span>
              </div>
            </label>

            <div className="p-3">
              <button type="submit" className="ios-btn-primary w-full text-sm">
                {feedback.isConfirmed('save-defaults') ? (
                  <>
                    <Check className="h-4 w-4" aria-hidden="true" />
                    Saved
                  </>
                ) : (
                  'Save Defaults'
                )}
              </button>
            </div>
          </div>
        </form>

        <div className="ios-list mt-3">
          <button
            type="button"
            role="switch"
            aria-checked={!settings.soundMuted}
            onClick={handleToggleAudio}
            className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              {settings.soundMuted ? (
                <VolumeX
                  className="h-4 w-4 shrink-0 text-[var(--ink-muted)]"
                  aria-hidden="true"
                />
              ) : (
                <Volume2
                  className="h-4 w-4 shrink-0 text-[var(--attendance)]"
                  aria-hidden="true"
                />
              )}
              <p className="min-w-0 text-[15px] font-medium text-[var(--ink)]">
                Scan Audio Tone
              </p>
            </div>
            <span
              aria-hidden="true"
              className={
                !settings.soundMuted
                  ? 'inline-flex h-7 w-12 shrink-0 items-center justify-end rounded-full bg-[var(--primary)] p-0.5 transition-colors'
                  : 'inline-flex h-7 w-12 shrink-0 items-center justify-start rounded-full bg-[var(--border-strong)] p-0.5 transition-colors'
              }
            >
              <span
                className={`h-6 w-6 rounded-full shadow-xs ${
                  !settings.soundMuted ? 'bg-[var(--on-primary)]' : 'bg-white'
                }`}
              />
            </span>
          </button>

          <button
            type="button"
            onClick={handleToggleCamera}
            className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-[var(--surface-low)]"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <Camera
                className="h-4 w-4 shrink-0 text-[var(--ink)]"
                aria-hidden="true"
              />
              <p className="min-w-0 text-[15px] font-medium text-[var(--ink)]">
                Preferred Camera
              </p>
            </div>
            <span className="flex shrink-0 items-center gap-1 text-sm font-semibold text-[var(--ink-muted)]">
              {settings.preferredCamera === 'environment' ? 'Rear' : 'Front'}
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </span>
          </button>
        </div>
      </section>

      {/* 2. Tools & Guide */}
      <section aria-labelledby="tools-guide-heading">
        <h2 id="tools-guide-heading" className="ios-section-label">
          Tools &amp; Guide
        </h2>

        <div className="ios-list">
          <button
            type="button"
            onClick={onOpenPrintableCards}
            className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left hover:bg-[var(--surface-low)]"
          >
            <div className="flex min-w-0 items-center gap-3">
              <span
                aria-hidden="true"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-subtle)] text-[var(--ink)]"
              >
                <QrCode className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <p className="text-[15px] font-semibold text-[var(--ink)]">
                  Printable QR Cards
                </p>
              </div>
            </div>
            <ChevronRight
              className="h-4 w-4 shrink-0 text-[var(--outline)]"
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            onClick={onOpenUserManual}
            className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left hover:bg-[var(--surface-low)]"
          >
            <div className="flex min-w-0 items-center gap-3">
              <span
                aria-hidden="true"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--attendance-soft)] text-[var(--attendance-strong)]"
              >
                <BookOpen className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <p className="text-[15px] font-semibold text-[var(--ink)]">
                  Teacher User Manual
                </p>
              </div>
            </div>
            <ChevronRight
              className="h-4 w-4 shrink-0 text-[var(--outline)]"
              aria-hidden="true"
            />
          </button>
        </div>
      </section>

      {/* 3. Appearance */}
      <section aria-labelledby="appearance-heading">
        <h2 id="appearance-heading" className="ios-section-label">
          Appearance
        </h2>

        <div className="ios-list p-3">
          <div className="flex items-center justify-between gap-3">
            <span className="text-[15px] font-medium text-[var(--ink)]">
              Theme
            </span>
            <div
              role="group"
              aria-label="App theme"
              className="ios-segmented min-w-[164px]"
              style={{
                gridTemplateColumns: `repeat(${THEME_OPTIONS.length}, minmax(0, 1fr))`,
              }}
            >
              {THEME_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={theme === option.id}
                  onClick={() => onChangeTheme(option.id)}
                  className="ios-seg-btn"
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 4. Storage & JSON Backup */}
      <section aria-labelledby="storage-backup-heading">
        <h2 id="storage-backup-heading" className="ios-section-label">
          Storage &amp; Backup
        </h2>

        <div className="ios-list">
          <div className="px-3.5 py-3 space-y-2">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[15px] font-semibold text-[var(--ink)]">
                  On-Device Storage
                </p>
                <p className="text-xs text-[var(--ink-muted)]">
                  All records stay locally on this device only.
                </p>
              </div>
              {storageStatus && (
                <span
                  className={
                    storageStatus.persisted
                      ? 'inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--attendance)]/25 bg-[var(--attendance-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--attendance-strong)]'
                      : 'inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--hallpass)]/30 bg-[var(--hallpass-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--hallpass-ink)]'
                  }
                >
                  {storageStatus.persisted ? (
                    <>
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      Persistent
                    </>
                  ) : (
                    <>
                      <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                      Best-Effort
                    </>
                  )}
                </span>
              )}
            </div>

            <div className="tabular flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--ink-muted)]">
              <span>
                Last backup:{' '}
                <strong className="text-[var(--ink)]">
                  {settings.lastBackupAt
                    ? formatTimestamp12h(settings.lastBackupAt)
                    : 'Never'}
                </strong>
              </span>
              {usageLabel && (
                <span>
                  Used: <strong className="text-[var(--ink)]">{usageLabel}</strong>
                </span>
              )}
            </div>

            {storageStatus && !storageStatus.persisted && (
              <button
                type="button"
                onClick={handleRequestPersistence}
                className="ios-btn-secondary w-full text-xs"
              >
                Request Persistent Storage
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={isWorking}
            onClick={() => {
              void handleExportBackup('export-backup');
            }}
            className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left hover:bg-[var(--surface-low)] disabled:opacity-50"
          >
            <div className="flex items-center gap-3">
              <span
                aria-hidden="true"
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                  feedback.isConfirmed('export-backup')
                    ? 'bg-[var(--attendance)] text-[var(--on-accent)]'
                    : 'bg-[var(--primary)] text-[var(--on-primary)]'
                }`}
              >
                {feedback.isConfirmed('export-backup') ? (
                  <Check className="h-4 w-4" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
              </span>
              <div>
                <p className="text-[15px] font-semibold text-[var(--ink)]">
                  {feedback.isConfirmed('export-backup')
                    ? 'Exported'
                    : 'Export Full Backup (JSON)'}
                </p>
                <p className="text-xs text-[var(--ink-muted)]">
                  Save to Files, iCloud Drive, or laptop
                </p>
              </div>
            </div>
            <ChevronRight
              className="h-4 w-4 text-[var(--outline)]"
              aria-hidden="true"
            />
          </button>

          <div className="relative">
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
              className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left hover:bg-[var(--surface-low)] disabled:opacity-50"
            >
              <div className="flex items-center gap-3">
                <span
                  aria-hidden="true"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-subtle)] text-[var(--ink)]"
                >
                  <Upload className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-[15px] font-semibold text-[var(--ink)]">
                    Restore from JSON Backup
                  </p>
                  <p className="text-xs text-[var(--ink-muted)]">
                    Preview counts before replacing device data
                  </p>
                </div>
              </div>
              <ChevronRight
                className="h-4 w-4 text-[var(--outline)]"
                aria-hidden="true"
              />
            </button>
          </div>
        </div>
      </section>

      {/* 3. Delete Data */}
      <section aria-labelledby="delete-data-heading">
        <h2 id="delete-data-heading" className="ios-section-label">
          Delete Data
        </h2>

        <div className="ios-list">
          {sections.length > 0 && (
            <div className="p-3.5 space-y-2.5">
              <label className="block text-xs font-semibold text-[var(--ink)]">
                Delete a single Section (removes its Students, Class Sessions,
                and logs)
                <select
                  value={deleteTargetId}
                  onChange={(e) => setDeleteTargetId(e.target.value)}
                  className="ios-input mt-1.5 text-sm font-medium"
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
                      action: {
                        kind: 'section',
                        section: selectedDeleteSection,
                      },
                      step: 1,
                    });
                  }
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-[8px] border border-[var(--alert)]/45 bg-[var(--alert-soft)] px-3 text-sm font-semibold text-[var(--alert)] hover:bg-[var(--alert)] hover:text-[var(--on-accent)]"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                Delete Section
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setWipeModal({ action: { kind: 'all' }, step: 1 })}
            className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left text-[var(--alert)] hover:bg-[var(--alert-soft)]/50"
          >
            <div className="flex items-center gap-3">
              <span
                aria-hidden="true"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--alert-soft)] text-[var(--alert)]"
              >
                <Trash2 className="h-4 w-4" />
              </span>
              <div>
                <p className="text-[15px] font-semibold">Clear All App Data</p>
                <p className="text-xs text-[var(--ink-muted)]">
                  Permanently remove all Sections, Students, and Class Sessions
                </p>
              </div>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          </button>
        </div>
      </section>

      {/* Restore Confirmation Sheet */}
      <dialog
        ref={restoreDialogRef}
        className="bottom-sheet"
        aria-labelledby={restoreTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onCancel={(e) => {
          e.preventDefault();
          setRestorePreview(null);
        }}
        onClose={() => {
          if (restorePreview) setRestorePreview(null);
        }}
      >
        {renderedRestorePreview && (
          <div className="space-y-4">
            <div className="sheet-grabber" aria-hidden="true" />
            <div className="flex items-start justify-between gap-2">
              <div>
                <h1
                  id={restoreTitleId}
                  className="font-display text-lg font-bold text-[var(--ink)]"
                >
                  Replace All Data with Backup?
                </h1>
                <p className="text-xs text-[var(--ink-muted)]">
                  Backup created{' '}
                  {formatTimestamp12h(
                    renderedRestorePreview.preview.exportedAt,
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRestorePreview(null)}
                aria-label="Close restore confirmation"
                className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--ink-muted)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="tabular grid grid-cols-3 gap-2 text-center">
              <div className="ios-card p-2.5">
                <p className="text-lg font-bold text-[var(--ink)]">
                  {renderedRestorePreview.preview.counts.sections}
                </p>
                <p className="text-xs text-[var(--ink-muted)]">Sections</p>
              </div>
              <div className="ios-card p-2.5">
                <p className="text-lg font-bold text-[var(--ink)]">
                  {renderedRestorePreview.preview.counts.students}
                </p>
                <p className="text-xs text-[var(--ink-muted)]">Students</p>
              </div>
              <div className="ios-card p-2.5">
                <p className="text-lg font-bold text-[var(--ink)]">
                  {renderedRestorePreview.preview.counts.classSessions}
                </p>
                <p className="text-xs text-[var(--ink-muted)]">
                  Class Sessions
                </p>
              </div>
            </div>

            <p className="rounded-[10px] border border-[var(--hallpass)]/40 bg-[var(--hallpass-soft)] px-3.5 py-2.5 text-xs text-[var(--hallpass-ink)]">
              Restoring replaces all current Sections, Students, Class Sessions,
              Attendance Records, Hall Passes, and Settings on this device.
            </p>

            <div className="flex gap-2">
              <button
                type="button"
                autoFocus
                onClick={() => setRestorePreview(null)}
                className="ios-btn-secondary flex-1"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isWorking}
                onClick={handleConfirmRestore}
                className="ios-btn-primary flex-1"
              >
                Replace &amp; Restore
              </button>
            </div>
          </div>
        )}
      </dialog>

      {/* Double-Confirmation Wipe Sheet */}
      <dialog
        ref={wipeDialogRef}
        className="bottom-sheet"
        aria-labelledby={wipeTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onCancel={(e) => {
          e.preventDefault();
          setWipeModal(null);
        }}
        onClose={() => {
          if (wipeModal) setWipeModal(null);
        }}
      >
        {renderedWipeModal && (
          <div className="space-y-4">
            <div className="sheet-grabber" aria-hidden="true" />
            <div className="flex items-start justify-between gap-2">
              <div>
                <h1
                  id={wipeTitleId}
                  className="font-display text-lg font-bold text-[var(--ink)]"
                >
                  {renderedWipeModal.action.kind === 'section'
                    ? `Delete "${renderedWipeModal.action.section.name}"?`
                    : 'Clear All App Data?'}
                </h1>
                <p className="text-xs text-[var(--ink-muted)]">
                  {renderedWipeModal.step === 1
                    ? 'Step 1 of 2: Export a backup before removing data'
                    : 'Step 2 of 2: Final confirmation'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWipeModal(null)}
                aria-label="Cancel deletion"
                className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--ink-muted)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {renderedWipeModal.step === 1 ? (
              <>
                <div className="rounded-[10px] border border-[var(--hallpass)]/40 bg-[var(--hallpass-soft)] p-3.5 space-y-1.5 text-xs text-[var(--hallpass-ink)]">
                  <p className="font-semibold">
                    Export a JSON backup first.
                  </p>
                  <p>
                    {renderedWipeModal.action.kind === 'section'
                      ? `Deleting "${renderedWipeModal.action.section.name}" permanently removes all of its Students, Class Sessions, Attendance Records, and Hall Passes.`
                      : 'Clearing all data permanently removes every Section, Student, Class Session, Attendance Record, Hall Pass, and saved setting on this device.'}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={isWorking}
                  onClick={() => {
                    void handleExportBackup('export-backup-wipe');
                  }}
                  className="ios-btn-primary w-full text-sm"
                >
                  {feedback.isConfirmed('export-backup-wipe') ? (
                    <>
                      <Check className="h-4 w-4" aria-hidden="true" />
                      Exported
                    </>
                  ) : (
                    <>
                      <Download className="h-4 w-4" aria-hidden="true" />
                      Export JSON Backup First
                    </>
                  )}
                </button>

                <div className="flex gap-2">
                  <button
                    type="button"
                    autoFocus
                    onClick={() => setWipeModal(null)}
                    className="ios-btn-secondary flex-1"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setWipeModal((prev) =>
                        prev ? { ...prev, step: 2 } : prev,
                      )
                    }
                    className="flex-1 rounded-[8px] bg-[var(--alert)] px-4 text-sm font-semibold text-[var(--on-accent)] hover:bg-[var(--alert-ink)]"
                  >
                    Continue
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="rounded-[10px] border border-[var(--alert)] bg-[var(--alert-soft)] p-3.5 text-sm font-medium text-[var(--alert-ink)]">
                  {renderedWipeModal.action.kind === 'section'
                    ? `This will permanently delete Section "${renderedWipeModal.action.section.name}" and all related records. This cannot be undone.`
                    : 'This will permanently erase all CheckR data on this device. This cannot be undone.'}
                </p>

                <div className="flex gap-2">
                  <button
                    type="button"
                    autoFocus
                    onClick={() =>
                      setWipeModal((prev) =>
                        prev ? { ...prev, step: 1 } : prev,
                      )
                    }
                    className="ios-btn-secondary flex-1"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    disabled={isWorking}
                    onClick={handleExecuteWipe}
                    className="flex-1 rounded-[8px] bg-[var(--alert)] px-4 text-sm font-semibold text-[var(--on-accent)] hover:bg-[var(--alert-ink)] disabled:opacity-50"
                  >
                    {renderedWipeModal.action.kind === 'section'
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
