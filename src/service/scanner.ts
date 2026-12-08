import { runAtomicWrite, type CheckRDatabase } from '../db/database.ts';
import type { AttendanceRecord, Student } from '../db/types.ts';
import { SCAN_CODE_REGEX } from './scanCode.ts';
import { classifyArrivalStatus } from './sessions.ts';

export const SCAN_COOLDOWN_MS = 3_000;

export type ScanMode = 'attendance' | 'hallPass';

export interface HandleScanInput {
  rawPayload: string;
  classSessionId: string;
  mode: ScanMode;
  attendanceOverride?: 'Present' | 'Late' | null;
  now?: Date | string;
}

export type HandleScanResult =
  | {
      outcome: 'logged';
      mode: 'attendance';
      student: Student;
      record: AttendanceRecord;
      undoToken: string;
    }
  | {
      outcome: 'duplicate';
      mode: 'attendance';
      student: Student;
      existingRecord: AttendanceRecord;
      recordedAt: string;
    }
  | {
      outcome: 'wrongSection';
      student: Student;
      actualSectionName: string;
      recordedAt: string;
    }
  | {
      outcome: 'unrecognized';
      rawPayload: string;
      reason: 'invalidFormat' | 'unknownOrRetired' | 'inactiveStudent';
      recordedAt: string;
    }
  | {
      outcome: 'cooldown';
      cooldownType: 'student' | 'unrecognized';
      remainingMs: number;
      student?: Student;
    }
  | {
      outcome: 'unsupportedMode';
      mode: 'hallPass';
      student: Student;
      recordedAt: string;
    };

export interface UndoScanResult {
  reverted: boolean;
  classSessionId?: string;
  studentId?: string;
}

interface UndoEntry {
  kind: 'attendance';
  classSessionId: string;
  studentId: string;
  createdRecordId: string;
  previousRecord: AttendanceRecord | null;
}

function toTimestampDate(now?: Date | string): Date {
  if (now === undefined) return new Date();
  const date = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid timestamp: ${String(now)}`);
  }
  return date;
}

export function createScannerService(db: CheckRDatabase) {
  let lastUnrecognizedAtMs: number | null = null;
  const studentCooldowns = new Map<string, number>();
  const undoEntries = new Map<string, UndoEntry>();

  function checkUnrecognizedCooldown(nowMs: number): number | null {
    if (lastUnrecognizedAtMs === null) return null;
    const elapsed = nowMs - lastUnrecognizedAtMs;
    return elapsed < SCAN_COOLDOWN_MS ? SCAN_COOLDOWN_MS - elapsed : null;
  }

  return {
    async handleScan(input: HandleScanInput): Promise<HandleScanResult> {
      const nowDate = toTimestampDate(input.now);
      const nowMs = nowDate.getTime();
      const recordedAt = nowDate.toISOString();

      if (!SCAN_CODE_REGEX.test(input.rawPayload)) {
        const remainingMs = checkUnrecognizedCooldown(nowMs);
        if (remainingMs !== null) {
          return { outcome: 'cooldown', cooldownType: 'unrecognized', remainingMs };
        }
        lastUnrecognizedAtMs = nowMs;
        return {
          outcome: 'unrecognized',
          rawPayload: input.rawPayload,
          reason: 'invalidFormat',
          recordedAt,
        };
      }

      const [session, student] = await Promise.all([
        db.classSessions.get(input.classSessionId),
        db.students.where('scanCode').equals(input.rawPayload).first(),
      ]);

      if (!session) {
        throw new Error('Class Session not found.');
      }

      if (!student) {
        const remainingMs = checkUnrecognizedCooldown(nowMs);
        if (remainingMs !== null) {
          return { outcome: 'cooldown', cooldownType: 'unrecognized', remainingMs };
        }
        lastUnrecognizedAtMs = nowMs;
        return {
          outcome: 'unrecognized',
          rawPayload: input.rawPayload,
          reason: 'unknownOrRetired',
          recordedAt,
        };
      }

      if (!student.active) {
        const remainingMs = checkUnrecognizedCooldown(nowMs);
        if (remainingMs !== null) {
          return { outcome: 'cooldown', cooldownType: 'unrecognized', remainingMs };
        }
        lastUnrecognizedAtMs = nowMs;
        return {
          outcome: 'unrecognized',
          rawPayload: input.rawPayload,
          reason: 'inactiveStudent',
          recordedAt,
        };
      }

      const lastStudentScanMs = studentCooldowns.get(student.id);
      if (lastStudentScanMs !== undefined) {
        const elapsed = nowMs - lastStudentScanMs;
        if (elapsed < SCAN_COOLDOWN_MS) {
          return {
            outcome: 'cooldown',
            cooldownType: 'student',
            remainingMs: SCAN_COOLDOWN_MS - elapsed,
            student,
          };
        }
      }

      studentCooldowns.set(student.id, nowMs);

      if (student.sectionId !== session.sectionId) {
        const actualSection = await db.sections.get(student.sectionId);
        return {
          outcome: 'wrongSection',
          student,
          actualSectionName: actualSection?.name ?? 'another Section',
          recordedAt,
        };
      }

      if (input.mode === 'hallPass') {
        return {
          outcome: 'unsupportedMode',
          mode: 'hallPass',
          student,
          recordedAt,
        };
      }

      const status =
        input.attendanceOverride ?? classifyArrivalStatus(session, recordedAt);

      const result = await runAtomicWrite(
        db,
        [db.attendanceRecords],
        async (): Promise<HandleScanResult> => {
          const existing = await db.attendanceRecords
            .where('[classSessionId+studentId]')
            .equals([input.classSessionId, student.id])
            .first();

          if (existing) {
            return {
              outcome: 'duplicate',
              mode: 'attendance',
              student,
              existingRecord: existing,
              recordedAt,
            };
          }

          const record: AttendanceRecord = {
            id: crypto.randomUUID(),
            classSessionId: input.classSessionId,
            studentId: student.id,
            status,
            recordedAt,
            entryMethod: 'qr',
            updatedAt: recordedAt,
          };
          await db.attendanceRecords.add(record);

          const undoToken = crypto.randomUUID();
          undoEntries.set(undoToken, {
            kind: 'attendance',
            classSessionId: input.classSessionId,
            studentId: student.id,
            createdRecordId: record.id,
            previousRecord: null,
          });
          if (undoEntries.size > 50) {
            const oldestKey = undoEntries.keys().next().value;
            if (oldestKey) undoEntries.delete(oldestKey);
          }

          return {
            outcome: 'logged',
            mode: 'attendance',
            student,
            record,
            undoToken,
          };
        },
      );

      return result;
    },

    async undoScanAction(undoToken: string): Promise<UndoScanResult> {
      const entry = undoEntries.get(undoToken);
      if (!entry) {
        return { reverted: false };
      }
      undoEntries.delete(undoToken);
      studentCooldowns.delete(entry.studentId);

      await runAtomicWrite(db, [db.attendanceRecords], async () => {
        if (entry.previousRecord) {
          await db.attendanceRecords.put(entry.previousRecord);
        } else {
          await db.attendanceRecords.delete(entry.createdRecordId);
        }
      });

      return {
        reverted: true,
        classSessionId: entry.classSessionId,
        studentId: entry.studentId,
      };
    },
  };
}
