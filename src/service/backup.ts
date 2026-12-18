import { runAtomicWrite, type CheckRDatabase } from '../db/database.ts';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type BackupEnvelope,
  type PreferredCamera,
} from '../db/types.ts';
import {
  formatDateIso,
  isValidTimeHHmm,
  toNowMs,
  toTimestampDate,
} from '../utils/time.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const BACKUP_REMINDER_DAYS = 7;

export interface BackupReminderStatus {
  shouldRemind: boolean;
  daysSinceBackup: number | null;
}

export interface BackupExportResult {
  envelope: BackupEnvelope;
  json: string;
  filename: string;
}

export interface BackupPreview {
  envelope: BackupEnvelope;
  exportedAt: string;
  counts: {
    sections: number;
    students: number;
    classSessions: number;
    attendanceRecords: number;
    hallPasses: number;
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === 'string';
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isOptionalBoolean(value: unknown): boolean {
  return value === undefined || typeof value === 'boolean';
}

function isOptionalTimeHHmm(value: unknown): boolean {
  return value === undefined || isValidTimeHHmm(value);
}

function isValidSection(item: unknown): boolean {
  return (
    isPlainObject(item) &&
    isNonEmptyString(item.id) &&
    isNonEmptyString(item.name) &&
    isOptionalTimeHHmm(item.defaultEndTime) &&
    isNonEmptyString(item.createdAt) &&
    isNonEmptyString(item.updatedAt)
  );
}

function isValidStudent(item: unknown): boolean {
  return (
    isPlainObject(item) &&
    isNonEmptyString(item.id) &&
    isNonEmptyString(item.sectionId) &&
    isNonEmptyString(item.lastName) &&
    isNonEmptyString(item.firstName) &&
    isNonEmptyString(item.scanCode) &&
    isStringArray(item.retiredScanCodes) &&
    typeof item.active === 'boolean' &&
    isNonEmptyString(item.createdAt) &&
    isNonEmptyString(item.updatedAt)
  );
}

function isValidClassSession(item: unknown): boolean {
  return (
    isPlainObject(item) &&
    isNonEmptyString(item.id) &&
    isNonEmptyString(item.sectionId) &&
    isNonEmptyString(item.date) &&
    isNonEmptyString(item.scheduledStartTime) &&
    isOptionalTimeHHmm(item.scheduledEndTime) &&
    isOptionalString(item.label) &&
    isNonNegativeNumber(item.lateGracePeriodMinutes) &&
    isNonNegativeNumber(item.passTimeLimitMinutes) &&
    (item.status === 'Open' || item.status === 'Closed') &&
    isNonEmptyString(item.openedAt) &&
    isOptionalString(item.closedAt) &&
    isOptionalBoolean(item.autoClosed)
  );
}

function isValidAttendanceRecord(item: unknown): boolean {
  return (
    isPlainObject(item) &&
    isNonEmptyString(item.id) &&
    isNonEmptyString(item.classSessionId) &&
    isNonEmptyString(item.studentId) &&
    (item.status === 'Present' ||
      item.status === 'Late' ||
      item.status === 'Absent' ||
      item.status === 'Excused') &&
    isNonEmptyString(item.recordedAt) &&
    (item.entryMethod === 'qr' || item.entryMethod === 'manual') &&
    isOptionalString(item.note) &&
    isNonEmptyString(item.updatedAt)
  );
}

function isValidHallPass(item: unknown): boolean {
  return (
    isPlainObject(item) &&
    isNonEmptyString(item.id) &&
    isNonEmptyString(item.classSessionId) &&
    isNonEmptyString(item.studentId) &&
    (item.reason === 'Restroom' ||
      item.reason === 'Clinic' ||
      item.reason === 'Errand' ||
      item.reason === 'Office/Guidance' ||
      item.reason === 'Other') &&
    isOptionalString(item.reasonNote) &&
    isNonEmptyString(item.timeOut) &&
    isOptionalString(item.timeBack) &&
    (item.status === 'Active' ||
      item.status === 'Returned' ||
      item.status === 'Unreturned') &&
    (item.entryMethod === 'qr' || item.entryMethod === 'manual') &&
    (item.returnEntryMethod === undefined ||
      item.returnEntryMethod === 'qr' ||
      item.returnEntryMethod === 'manual') &&
    isNonEmptyString(item.updatedAt)
  );
}

function isValidAppSettings(item: unknown): boolean {
  return (
    isPlainObject(item) &&
    item.id === 'app' &&
    isNonNegativeNumber(item.defaultLateGracePeriodMinutes) &&
    isNonNegativeNumber(item.defaultPassTimeLimitMinutes) &&
    typeof item.soundMuted === 'boolean' &&
    (item.preferredCamera === 'environment' || item.preferredCamera === 'user') &&
    isOptionalString(item.lastBackupAt) &&
    isOptionalString(item.firstDataMutationAt) &&
    isOptionalString(item.lastDataMutationAt) &&
    isOptionalString(item.lastBackupReminderDismissedAt)
  );
}

function assertValidTable(
  data: Record<string, unknown>,
  key: string,
  validator: (item: unknown) => boolean,
): void {
  const table = data[key];
  if (!Array.isArray(table)) {
    throw new Error(`Invalid backup data: "${key}" must be an array.`);
  }
  for (let i = 0; i < table.length; i += 1) {
    if (!validator(table[i])) {
      throw new Error(`Invalid backup record in "${key}" at index ${i}.`);
    }
  }
}

export function validateAndPreviewBackup(rawJson: string): BackupPreview {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Backup file is not valid JSON.');
  }

  if (!isPlainObject(parsed)) {
    throw new Error('Invalid backup file: expected a JSON object.');
  }
  if (parsed.app !== 'CheckR') {
    throw new Error('Invalid backup file: expected app "CheckR".');
  }
  if (parsed.schemaVersion !== 2) {
    throw new Error(
      `Unsupported backup schemaVersion: ${String(parsed.schemaVersion)}. Expected 2.`,
    );
  }
  if (
    !isNonEmptyString(parsed.exportedAt) ||
    Number.isNaN(Date.parse(parsed.exportedAt))
  ) {
    throw new Error('Invalid backup file: missing valid exportedAt timestamp.');
  }
  if (!isPlainObject(parsed.data)) {
    throw new Error('Invalid backup file: missing data payload.');
  }

  assertValidTable(parsed.data, 'sections', isValidSection);
  assertValidTable(parsed.data, 'students', isValidStudent);
  assertValidTable(parsed.data, 'classSessions', isValidClassSession);
  assertValidTable(parsed.data, 'attendanceRecords', isValidAttendanceRecord);
  assertValidTable(parsed.data, 'hallPasses', isValidHallPass);
  assertValidTable(parsed.data, 'settings', isValidAppSettings);

  const envelope = parsed as unknown as BackupEnvelope;
  return {
    envelope,
    exportedAt: envelope.exportedAt,
    counts: {
      sections: envelope.data.sections.length,
      students: envelope.data.students.length,
      classSessions: envelope.data.classSessions.length,
      attendanceRecords: envelope.data.attendanceRecords.length,
      hallPasses: envelope.data.hallPasses.length,
    },
  };
}

export interface SettingsPatch {
  defaultLateGracePeriodMinutes?: number;
  defaultPassTimeLimitMinutes?: number;
  soundMuted?: boolean;
  preferredCamera?: PreferredCamera;
}

function validateMinutes(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${label} must be 0 or more minutes.`);
  }
  return Math.round(value);
}

export function createBackupService(db: CheckRDatabase) {
  async function getSettings(): Promise<AppSettings> {
    const existing = await db.settings.get('app');
    return existing ? { ...DEFAULT_APP_SETTINGS, ...existing } : { ...DEFAULT_APP_SETTINGS };
  }

  return {
    getSettings,

    async getBackupReminderStatus(now?: Date | string): Promise<BackupReminderStatus> {
      const settings = await getSettings();
      const nowMs = toNowMs(now);

      const backupMs = settings.lastBackupAt ? Date.parse(settings.lastBackupAt) : null;
      const daysSinceBackup =
        backupMs !== null && !Number.isNaN(backupMs)
          ? Math.max(0, Math.floor((nowMs - backupMs) / DAY_MS))
          : null;

      if (!settings.lastDataMutationAt) {
        return { shouldRemind: false, daysSinceBackup };
      }

      const mutationMs = Date.parse(settings.lastDataMutationAt);
      if (Number.isNaN(mutationMs)) {
        return { shouldRemind: false, daysSinceBackup };
      }

      if (backupMs !== null && !Number.isNaN(backupMs) && mutationMs <= backupMs) {
        return { shouldRemind: false, daysSinceBackup };
      }

      const firstMutationMs = settings.firstDataMutationAt
        ? Date.parse(settings.firstDataMutationAt)
        : NaN;
      const fallbackMutationMs = Number.isNaN(firstMutationMs)
        ? mutationMs
        : firstMutationMs;
      const referenceMs =
        backupMs !== null && !Number.isNaN(backupMs)
          ? backupMs
          : fallbackMutationMs;
      if (nowMs - referenceMs < BACKUP_REMINDER_DAYS * DAY_MS) {
        return { shouldRemind: false, daysSinceBackup };
      }

      if (settings.lastBackupReminderDismissedAt) {
        const dismissedMs = Date.parse(settings.lastBackupReminderDismissedAt);
        if (!Number.isNaN(dismissedMs) && nowMs - dismissedMs < DAY_MS) {
          return { shouldRemind: false, daysSinceBackup };
        }
      }

      return { shouldRemind: true, daysSinceBackup };
    },

    async dismissBackupReminder(now?: Date | string): Promise<AppSettings> {
      const dismissedAt = new Date(toNowMs(now)).toISOString();
      return runAtomicWrite(
        db,
        [db.settings],
        async () => {
          const existing = await getSettings();
          const next: AppSettings = {
            ...existing,
            id: 'app',
            lastBackupReminderDismissedAt: dismissedAt,
          };
          await db.settings.put(next);
          return next;
        },
        { touchMutation: false },
      );
    },

    async updateSettings(patch: SettingsPatch): Promise<AppSettings> {
      const validatedGrace =
        patch.defaultLateGracePeriodMinutes !== undefined
          ? validateMinutes(patch.defaultLateGracePeriodMinutes, 'Late Grace Period')
          : undefined;
      const validatedTimeLimit =
        patch.defaultPassTimeLimitMinutes !== undefined
          ? validateMinutes(patch.defaultPassTimeLimitMinutes, 'Time limit')
          : undefined;

      return runAtomicWrite(
        db,
        [db.settings],
        async () => {
          const existing = await getSettings();
          const next: AppSettings = {
            ...existing,
            id: 'app',
            defaultLateGracePeriodMinutes:
              validatedGrace ?? existing.defaultLateGracePeriodMinutes,
            defaultPassTimeLimitMinutes:
              validatedTimeLimit ?? existing.defaultPassTimeLimitMinutes,
            soundMuted: patch.soundMuted ?? existing.soundMuted,
            preferredCamera: patch.preferredCamera ?? existing.preferredCamera,
          };
          await db.settings.put(next);
          return next;
        },
        { touchMutation: false },
      );
    },

    async exportJsonBackup(now?: Date | string): Promise<BackupExportResult> {
      const nowDate = toTimestampDate(now);
      const exportedAt = nowDate.toISOString();

      const envelope = await runAtomicWrite(
        db,
        [
          db.sections,
          db.students,
          db.classSessions,
          db.attendanceRecords,
          db.hallPasses,
          db.settings,
        ],
        async (): Promise<BackupEnvelope> => {
          const existing = await getSettings();
          const updatedSettings: AppSettings = {
            ...existing,
            id: 'app',
            lastBackupAt: exportedAt,
            lastBackupReminderDismissedAt: undefined,
          };
          await db.settings.put(updatedSettings);

          const [
            sections,
            students,
            classSessions,
            attendanceRecords,
            hallPasses,
            settings,
          ] = await Promise.all([
            db.sections.toArray(),
            db.students.toArray(),
            db.classSessions.toArray(),
            db.attendanceRecords.toArray(),
            db.hallPasses.toArray(),
            db.settings.toArray(),
          ]);

          return {
            app: 'CheckR',
            schemaVersion: 2,
            exportedAt,
            data: {
              sections,
              students,
              classSessions,
              attendanceRecords,
              hallPasses,
              settings,
            },
          };
        },
        { touchMutation: false },
      );

      return {
        envelope,
        json: JSON.stringify(envelope, null, 2),
        filename: `checkr-backup-${formatDateIso(nowDate)}.json`,
      };
    },

    validateAndPreviewBackup,

    async restoreJsonBackup(rawJson: string): Promise<BackupPreview> {
      const preview = validateAndPreviewBackup(rawJson);
      const {
        sections,
        students,
        classSessions,
        attendanceRecords,
        hallPasses,
        settings,
      } = preview.envelope.data;

      await runAtomicWrite(
        db,
        [
          db.sections,
          db.students,
          db.classSessions,
          db.attendanceRecords,
          db.hallPasses,
          db.settings,
        ],
        async () => {
          await Promise.all([
            db.sections.clear(),
            db.students.clear(),
            db.classSessions.clear(),
            db.attendanceRecords.clear(),
            db.hallPasses.clear(),
            db.settings.clear(),
          ]);

          if (sections.length > 0) await db.sections.bulkAdd(sections);
          if (students.length > 0) await db.students.bulkAdd(students);
          if (classSessions.length > 0) await db.classSessions.bulkAdd(classSessions);
          if (attendanceRecords.length > 0) {
            await db.attendanceRecords.bulkAdd(attendanceRecords);
          }
          if (hallPasses.length > 0) await db.hallPasses.bulkAdd(hallPasses);
          if (settings.length > 0) {
            await db.settings.bulkAdd(settings);
          } else {
            await db.settings.put({ ...DEFAULT_APP_SETTINGS });
          }
        },
        { touchMutation: false },
      );

      return preview;
    },

    async deleteSection(sectionId: string): Promise<void> {
      await runAtomicWrite(
        db,
        [
          db.sections,
          db.students,
          db.classSessions,
          db.attendanceRecords,
          db.hallPasses,
        ],
        async () => {
          const section = await db.sections.get(sectionId);
          if (!section) {
            throw new Error('Section not found.');
          }

          const [students, sessions] = await Promise.all([
            db.students.where('sectionId').equals(sectionId).toArray(),
            db.classSessions.where('sectionId').equals(sectionId).toArray(),
          ]);

          const studentIds = students.map((s) => s.id);
          const sessionIds = sessions.map((s) => s.id);

          if (sessionIds.length > 0) {
            await db.attendanceRecords.where('classSessionId').anyOf(sessionIds).delete();
            await db.hallPasses.where('classSessionId').anyOf(sessionIds).delete();
            await db.classSessions.bulkDelete(sessionIds);
          }

          if (studentIds.length > 0) {
            await db.attendanceRecords.where('studentId').anyOf(studentIds).delete();
            await db.hallPasses.where('studentId').anyOf(studentIds).delete();
            await db.students.bulkDelete(studentIds);
          }

          await db.sections.delete(sectionId);
        },
      );
    },

    async clearAllAppData(): Promise<void> {
      await runAtomicWrite(
        db,
        [
          db.sections,
          db.students,
          db.classSessions,
          db.attendanceRecords,
          db.hallPasses,
          db.settings,
        ],
        async () => {
          await Promise.all([
            db.sections.clear(),
            db.students.clear(),
            db.classSessions.clear(),
            db.attendanceRecords.clear(),
            db.hallPasses.clear(),
            db.settings.clear(),
          ]);
          await db.settings.put({ ...DEFAULT_APP_SETTINGS });
        },
        { touchMutation: false },
      );
    },
  };
}
