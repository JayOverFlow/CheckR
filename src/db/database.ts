import Dexie, { type Table } from 'dexie';
import {
  DEFAULT_APP_SETTINGS,
  StorageWriteError,
  type AppSettings,
  type AttendanceRecord,
  type ClassSession,
  type HallPass,
  type Section,
  type Student,
} from './types.ts';

export const CHECKR_SCHEMA_VERSION = 2;

const CHECKR_STORES = {
  sections: 'id, name',
  students: 'id, sectionId, &scanCode, active, lastName',
  classSessions: 'id, sectionId, date, status, [sectionId+date]',
  attendanceRecords:
    'id, &[classSessionId+studentId], classSessionId, studentId',
  hallPasses: 'id, classSessionId, studentId, status, [classSessionId+status]',
  settings: 'id',
};

function resolveMigratedMinutes(primary: unknown, legacy: unknown): number {
  if (typeof primary === 'number' && Number.isFinite(primary) && primary >= 0) {
    return primary;
  }
  if (typeof legacy === 'number' && Number.isFinite(legacy) && legacy >= 0) {
    return legacy;
  }
  return DEFAULT_APP_SETTINGS.defaultPassTimeLimitMinutes;
}

export class CheckRDatabase extends Dexie {
  sections!: Table<Section, string>;
  students!: Table<Student, string>;
  classSessions!: Table<ClassSession, string>;
  attendanceRecords!: Table<AttendanceRecord, string>;
  hallPasses!: Table<HallPass, string>;
  settings!: Table<AppSettings, string>;

  constructor(name = 'checkr-db') {
    super(name);
    this.version(1).stores(CHECKR_STORES);
    this.version(CHECKR_SCHEMA_VERSION)
      .stores(CHECKR_STORES)
      .upgrade(async (tx) => {
        await tx
          .table('students')
          .toCollection()
          .modify((student: Record<string, unknown>) => {
            if ('studentId' in student) {
              delete student.studentId;
            }
          });

        await tx
          .table('classSessions')
          .toCollection()
          .modify((session: Record<string, unknown>) => {
            session.passTimeLimitMinutes = resolveMigratedMinutes(
              session.passTimeLimitMinutes,
              session.overdueThresholdMinutes,
            );
            if ('overdueThresholdMinutes' in session) {
              delete session.overdueThresholdMinutes;
            }
          });

        await tx
          .table('settings')
          .toCollection()
          .modify((settings: Record<string, unknown>) => {
            settings.defaultPassTimeLimitMinutes = resolveMigratedMinutes(
              settings.defaultPassTimeLimitMinutes,
              settings.defaultOverdueThresholdMinutes,
            );
            if ('defaultOverdueThresholdMinutes' in settings) {
              delete settings.defaultOverdueThresholdMinutes;
            }
            if ('anonymizeExportDefault' in settings) {
              delete settings.anonymizeExportDefault;
            }
          });
      });
  }
}

export function createCheckRDatabase(name = 'checkr-db'): CheckRDatabase {
  return new CheckRDatabase(name);
}

function getStorageErrorName(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const candidate = error as {
    name?: string;
    inner?: { name?: string };
    failures?: Array<{ name?: string }>;
  };
  return (
    candidate.inner?.name ??
    candidate.failures?.[0]?.name ??
    candidate.name
  );
}

function toStorageWriteError(error: unknown): StorageWriteError | null {
  if (error instanceof StorageWriteError) return error;

  const errorName = getStorageErrorName(error);
  if (errorName === 'QuotaExceededError') {
    return new StorageWriteError(
      'QUOTA_EXCEEDED',
      'Device storage is full. Export a JSON backup and free space before saving more records.',
      error,
    );
  }
  if (errorName === 'AbortError') {
    return new StorageWriteError(
      'ABORT',
      'Save was interrupted by device storage. Please try again.',
      error,
    );
  }
  if (errorName === 'ConstraintError') {
    return new StorageWriteError(
      'CONSTRAINT',
      'A duplicate record conflicted with an existing entry.',
      error,
    );
  }

  if (
    error instanceof Dexie.DexieError ||
    (typeof DOMException !== 'undefined' && error instanceof DOMException)
  ) {
    return new StorageWriteError(
      'UNKNOWN',
      error.message || 'Unable to save data to local device storage.',
      error,
    );
  }

  return null;
}

export async function runAtomicWrite<T>(
  db: CheckRDatabase,
  tables: Table[],
  fn: () => Promise<T>,
  options?: { touchMutation?: boolean },
): Promise<T> {
  const touchMutation = options?.touchMutation ?? true;
  const txTables = Array.from(
    new Set(touchMutation ? [...tables, db.settings] : tables),
  );

  try {
    return await db.transaction('rw', txTables, async () => {
      const result = await fn();
      if (touchMutation) {
        const existing = await db.settings.get('app');
        const nowIso = new Date().toISOString();
        await db.settings.put({
          ...(existing ?? DEFAULT_APP_SETTINGS),
          id: 'app',
          firstDataMutationAt: existing?.firstDataMutationAt ?? nowIso,
          lastDataMutationAt: nowIso,
        });
      }
      return result;
    });
  } catch (error) {
    const storageError = toStorageWriteError(error);
    if (storageError) {
      throw storageError;
    }
    throw error;
  }
}
