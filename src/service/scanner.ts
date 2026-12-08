import { runAtomicWrite, type CheckRDatabase } from '../db/database.ts';
import type {
  AttendanceRecord,
  EntryMethod,
  HallPass,
  PassReason,
  Student,
} from '../db/types.ts';
import { SCAN_CODE_REGEX } from './scanCode.ts';
import { classifyArrivalStatus } from './sessions.ts';

export const SCAN_COOLDOWN_MS = 3_000;
export const EARLY_RETURN_GUARD_SECONDS = 30;

export type ScanMode = 'attendance' | 'hallPass';

export interface HandleScanInput<M extends ScanMode = ScanMode> {
  rawPayload: string;
  classSessionId: string;
  mode: M;
  attendanceOverride?: 'Present' | 'Late' | null;
  now?: Date | string;
}

export type CommonScanResult =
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
    };

export type AttendanceScanResult =
  | CommonScanResult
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
    };

export type HallPassScanResult =
  | CommonScanResult
  | {
      outcome: 'promptPassReason';
      mode: 'hallPass';
      student: Student;
      timeOut: string;
      activeRestroomCount: number;
      needsAutoAttendance: boolean;
      autoAttendanceStatus: 'Present' | 'Late' | null;
    }
  | {
      outcome: 'promptEarlyReturn';
      mode: 'hallPass';
      student: Student;
      hallPass: HallPass;
      elapsedSeconds: number;
    }
  | {
      outcome: 'logged';
      mode: 'hallPass';
      kind: 'hallPassReturn';
      student: Student;
      hallPass: HallPass;
      undoToken: string;
    };

export type HandleScanResult<M extends ScanMode = ScanMode> =
  M extends 'attendance' ? AttendanceScanResult : HallPassScanResult;

export interface ConfirmHallPassDepartureInput {
  classSessionId: string;
  studentId: string;
  reason: PassReason;
  reasonNote?: string;
  timeOut?: Date | string;
  entryMethod: EntryMethod;
}

export interface ConfirmHallPassDepartureResult {
  hallPass: HallPass;
  student: Student;
  autoAttendanceRecord: AttendanceRecord | null;
  previousAttendanceRecord: AttendanceRecord | null;
  undoToken: string;
}

export interface ConfirmEarlyHallPassReturnInput {
  hallPassId: string;
  now?: Date | string;
}

export interface MarkHallPassReturnedInput {
  hallPassId: string;
  entryMethod?: EntryMethod;
  now?: Date | string;
}

export interface HallPassReturnResult {
  hallPass: HallPass;
  student: Student;
  undoToken: string;
}

export interface UndoScanResult {
  reverted: boolean;
  classSessionId?: string;
  studentId?: string;
}

type UndoEntry =
  | {
      kind: 'attendance';
      classSessionId: string;
      studentId: string;
      createdRecordId: string;
      previousRecord: AttendanceRecord | null;
    }
  | {
      kind: 'hallPassDeparture';
      classSessionId: string;
      studentId: string;
      createdHallPassId: string;
      autoCreatedAttendanceId: string | null;
      previousAttendanceRecord: AttendanceRecord | null;
    }
  | {
      kind: 'hallPassReturn';
      classSessionId: string;
      studentId: string;
      previousPass: HallPass;
    };

function toTimestampDate(now?: Date | string): Date {
  if (now === undefined) return new Date();
  const date = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid timestamp: ${String(now)}`);
  }
  return date;
}

function normalizeOptionalNote(value?: string): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export function createScannerService(db: CheckRDatabase) {
  let lastUnrecognizedAtMs: number | null = null;
  const studentCooldowns = new Map<string, number>();
  const undoEntries = new Map<string, UndoEntry>();

  function recordUndoEntry(entry: UndoEntry): string {
    const undoToken = crypto.randomUUID();
    undoEntries.set(undoToken, entry);
    if (undoEntries.size > 50) {
      const oldestKey = undoEntries.keys().next().value;
      if (oldestKey) undoEntries.delete(oldestKey);
    }
    return undoToken;
  }

  function checkUnrecognizedCooldown(nowMs: number): number | null {
    if (lastUnrecognizedAtMs === null) return null;
    const elapsed = nowMs - lastUnrecognizedAtMs;
    return elapsed < SCAN_COOLDOWN_MS ? SCAN_COOLDOWN_MS - elapsed : null;
  }

  async function completeHallPassReturn(
    hallPassId: string,
    returnEntryMethod: EntryMethod,
    timeBackIso: string,
    knownStudent?: Student,
  ): Promise<HallPassReturnResult> {
    return runAtomicWrite(db, [db.hallPasses, db.students], async () => {
      const currentPass = await db.hallPasses.get(hallPassId);
      if (!currentPass) {
        throw new Error('Hall Pass not found.');
      }
      if (currentPass.status !== 'Active') {
        throw new Error('Hall Pass is no longer Active.');
      }
      const student =
        knownStudent ?? (await db.students.get(currentPass.studentId));
      if (!student) {
        throw new Error('Student not found.');
      }
      const updatedPass: HallPass = {
        ...currentPass,
        status: 'Returned',
        timeBack: timeBackIso,
        returnEntryMethod,
        updatedAt: timeBackIso,
      };
      await db.hallPasses.put(updatedPass);
      const undoToken = recordUndoEntry({
        kind: 'hallPassReturn',
        classSessionId: currentPass.classSessionId,
        studentId: currentPass.studentId,
        previousPass: currentPass,
      });
      return { hallPass: updatedPass, student, undoToken };
    });
  }

  return {
    async handleScan<M extends ScanMode = ScanMode>(
      input: HandleScanInput<M>,
    ): Promise<HandleScanResult<M>> {
      const nowDate = toTimestampDate(input.now);
      const nowMs = nowDate.getTime();
      const recordedAt = nowDate.toISOString();

      if (!SCAN_CODE_REGEX.test(input.rawPayload)) {
        const remainingMs = checkUnrecognizedCooldown(nowMs);
        if (remainingMs !== null) {
          return {
            outcome: 'cooldown',
            cooldownType: 'unrecognized',
            remainingMs,
          } as HandleScanResult<M>;
        }
        lastUnrecognizedAtMs = nowMs;
        return {
          outcome: 'unrecognized',
          rawPayload: input.rawPayload,
          reason: 'invalidFormat',
          recordedAt,
        } as HandleScanResult<M>;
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
          return {
            outcome: 'cooldown',
            cooldownType: 'unrecognized',
            remainingMs,
          } as HandleScanResult<M>;
        }
        lastUnrecognizedAtMs = nowMs;
        return {
          outcome: 'unrecognized',
          rawPayload: input.rawPayload,
          reason: 'unknownOrRetired',
          recordedAt,
        } as HandleScanResult<M>;
      }

      if (!student.active) {
        const remainingMs = checkUnrecognizedCooldown(nowMs);
        if (remainingMs !== null) {
          return {
            outcome: 'cooldown',
            cooldownType: 'unrecognized',
            remainingMs,
          } as HandleScanResult<M>;
        }
        lastUnrecognizedAtMs = nowMs;
        return {
          outcome: 'unrecognized',
          rawPayload: input.rawPayload,
          reason: 'inactiveStudent',
          recordedAt,
        } as HandleScanResult<M>;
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
          } as HandleScanResult<M>;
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
        } as HandleScanResult<M>;
      }

      if (input.mode === 'hallPass') {
        const [activePasses, existingAttendance] = await Promise.all([
          db.hallPasses
            .where('[classSessionId+status]')
            .equals([input.classSessionId, 'Active'])
            .toArray(),
          db.attendanceRecords
            .where('[classSessionId+studentId]')
            .equals([input.classSessionId, student.id])
            .first(),
        ]);

        const activePass = activePasses.find((p) => p.studentId === student.id);
        if (!activePass) {
          const activeRestroomCount = activePasses.filter(
            (p) => p.reason === 'Restroom',
          ).length;
          const needsAutoAttendance =
            !existingAttendance || existingAttendance.status === 'Absent';
          const autoAttendanceStatus = needsAutoAttendance
            ? classifyArrivalStatus(session, recordedAt)
            : null;
          return {
            outcome: 'promptPassReason',
            mode: 'hallPass',
            student,
            timeOut: recordedAt,
            activeRestroomCount,
            needsAutoAttendance,
            autoAttendanceStatus,
          } as HandleScanResult<M>;
        }

        const elapsedMs = Math.max(
          0,
          nowMs - new Date(activePass.timeOut).getTime(),
        );
        const elapsedSeconds = Math.floor(elapsedMs / 1000);
        if (elapsedSeconds < EARLY_RETURN_GUARD_SECONDS) {
          return {
            outcome: 'promptEarlyReturn',
            mode: 'hallPass',
            student,
            hallPass: activePass,
            elapsedSeconds,
          } as HandleScanResult<M>;
        }

        const { hallPass: updatedPass, undoToken } =
          await completeHallPassReturn(
            activePass.id,
            'qr',
            recordedAt,
            student,
          );
        return {
          outcome: 'logged',
          mode: 'hallPass',
          kind: 'hallPassReturn',
          student,
          hallPass: updatedPass,
          undoToken,
        } as HandleScanResult<M>;
      }

      const status =
        input.attendanceOverride ?? classifyArrivalStatus(session, recordedAt);

      const result = await runAtomicWrite(
        db,
        [db.attendanceRecords],
        async (): Promise<AttendanceScanResult> => {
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

          const undoToken = recordUndoEntry({
            kind: 'attendance',
            classSessionId: input.classSessionId,
            studentId: student.id,
            createdRecordId: record.id,
            previousRecord: null,
          });

          return {
            outcome: 'logged',
            mode: 'attendance',
            student,
            record,
            undoToken,
          };
        },
      );

      return result as HandleScanResult<M>;
    },

    async confirmHallPassDeparture(
      input: ConfirmHallPassDepartureInput,
    ): Promise<ConfirmHallPassDepartureResult> {
      const timeOutIso = toTimestampDate(input.timeOut).toISOString();
      const reasonNote = normalizeOptionalNote(input.reasonNote);

      return runAtomicWrite(
        db,
        [db.classSessions, db.students, db.hallPasses, db.attendanceRecords],
        async () => {
          const [session, student, activePasses, existingAttendance] =
            await Promise.all([
              db.classSessions.get(input.classSessionId),
              db.students.get(input.studentId),
              db.hallPasses
                .where('[classSessionId+status]')
                .equals([input.classSessionId, 'Active'])
                .toArray(),
              db.attendanceRecords
                .where('[classSessionId+studentId]')
                .equals([input.classSessionId, input.studentId])
                .first(),
            ]);

          if (!session) {
            throw new Error('Class Session not found.');
          }
          if (!student) {
            throw new Error('Student not found.');
          }
          if (student.sectionId !== session.sectionId) {
            throw new Error('Student belongs to a different Section.');
          }
          if (activePasses.some((p) => p.studentId === input.studentId)) {
            throw new Error('Student already has an Active Hall Pass.');
          }

          const hallPass: HallPass = {
            id: crypto.randomUUID(),
            classSessionId: input.classSessionId,
            studentId: input.studentId,
            reason: input.reason,
            ...(reasonNote !== undefined ? { reasonNote } : {}),
            timeOut: timeOutIso,
            status: 'Active',
            entryMethod: input.entryMethod,
            updatedAt: timeOutIso,
          };
          await db.hallPasses.add(hallPass);

          let autoAttendanceRecord: AttendanceRecord | null = null;
          let previousAttendanceRecord: AttendanceRecord | null = null;
          let autoCreatedAttendanceId: string | null = null;

          if (!existingAttendance) {
            const created: AttendanceRecord = {
              id: crypto.randomUUID(),
              classSessionId: input.classSessionId,
              studentId: input.studentId,
              status: classifyArrivalStatus(session, timeOutIso),
              recordedAt: timeOutIso,
              entryMethod: input.entryMethod,
              updatedAt: timeOutIso,
            };
            await db.attendanceRecords.add(created);
            autoAttendanceRecord = created;
            autoCreatedAttendanceId = created.id;
          } else if (existingAttendance.status === 'Absent') {
            previousAttendanceRecord = existingAttendance;
            const updated: AttendanceRecord = {
              ...existingAttendance,
              status: classifyArrivalStatus(session, timeOutIso),
              recordedAt: timeOutIso,
              entryMethod: input.entryMethod,
              updatedAt: timeOutIso,
            };
            await db.attendanceRecords.put(updated);
            autoAttendanceRecord = updated;
          }

          const undoToken = recordUndoEntry({
            kind: 'hallPassDeparture',
            classSessionId: input.classSessionId,
            studentId: input.studentId,
            createdHallPassId: hallPass.id,
            autoCreatedAttendanceId,
            previousAttendanceRecord,
          });

          return {
            hallPass,
            student,
            autoAttendanceRecord,
            previousAttendanceRecord,
            undoToken,
          };
        },
      );
    },

    async confirmEarlyHallPassReturn(
      input: ConfirmEarlyHallPassReturnInput,
    ): Promise<HallPassReturnResult> {
      const timeBackIso = toTimestampDate(input.now).toISOString();
      return completeHallPassReturn(input.hallPassId, 'qr', timeBackIso);
    },

    async markHallPassReturned(
      input: MarkHallPassReturnedInput,
    ): Promise<HallPassReturnResult> {
      const timeBackIso = toTimestampDate(input.now).toISOString();
      return completeHallPassReturn(
        input.hallPassId,
        input.entryMethod ?? 'manual',
        timeBackIso,
      );
    },

    async undoScanAction(undoToken: string): Promise<UndoScanResult> {
      const entry = undoEntries.get(undoToken);
      if (!entry) {
        return { reverted: false };
      }
      undoEntries.delete(undoToken);
      studentCooldowns.delete(entry.studentId);

      await runAtomicWrite(
        db,
        [db.attendanceRecords, db.hallPasses],
        async () => {
          if (entry.kind === 'attendance') {
            if (entry.previousRecord) {
              await db.attendanceRecords.put(entry.previousRecord);
            } else {
              await db.attendanceRecords.delete(entry.createdRecordId);
            }
            return;
          }

          if (entry.kind === 'hallPassDeparture') {
            await db.hallPasses.delete(entry.createdHallPassId);
            if (entry.previousAttendanceRecord) {
              await db.attendanceRecords.put(entry.previousAttendanceRecord);
            } else if (entry.autoCreatedAttendanceId) {
              await db.attendanceRecords.delete(entry.autoCreatedAttendanceId);
            }
            return;
          }

          await db.hallPasses.put(entry.previousPass);
        },
      );

      return {
        reverted: true,
        classSessionId: entry.classSessionId,
        studentId: entry.studentId,
      };
    },
  };
}
