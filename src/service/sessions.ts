import { runAtomicWrite, type CheckRDatabase } from '../db/database.ts';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type AttendanceRecord,
  type AttendanceStatus,
  type ClassSession,
  type EntryMethod,
  type HallPass,
  type HallPassCloseResolution,
  type HallPassStatus,
  type PassReason,
  type Student,
} from '../db/types.ts';
import { parseLocalDateTime } from '../utils/time.ts';
import { compareStudentsByName } from './roster.ts';

export interface SessionRosterEntry {
  student: Student;
  attendanceRecord: AttendanceRecord | null;
}

export interface HallPassView {
  hallPass: HallPass;
  student: Student;
  elapsedMs: number;
  elapsedSeconds: number;
  isOverdue: boolean;
}

export interface UpdateHallPassInput {
  reason?: PassReason;
  reasonNote?: string;
  status?: HallPassStatus;
  timeOut?: Date | string;
  timeBack?: Date | string | null;
  entryMethod?: EntryMethod;
  returnEntryMethod?: EntryMethod | null;
  now?: Date | string;
}

export interface RecordManualAttendanceInput {
  classSessionId: string;
  studentId: string;
  status?: AttendanceStatus;
  note?: string;
  now?: Date | string;
}

export interface CloseClassSessionOptions {
  now?: Date | string;
  passResolutions?: Record<string, HallPassCloseResolution>;
}

export interface OpenClassSessionInput {
  sectionId: string;
  date: string;
  scheduledStartTime: string;
  label?: string;
  lateGracePeriodMinutes?: number;
  overdueThresholdMinutes?: number;
  now?: Date | string;
}

function toIsoTimestamp(now?: Date | string): string {
  if (now === undefined) return new Date().toISOString();
  const date = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid timestamp: ${String(now)}`);
  }
  return date.toISOString();
}

function normalizeOptionalLabel(value?: string): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function validateNonNegativeMinutes(value: number, fieldName: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${fieldName} must be 0 or greater.`);
  }
  return Math.floor(value);
}

export function classifyArrivalStatus(
  session: Pick<
    ClassSession,
    'date' | 'scheduledStartTime' | 'lateGracePeriodMinutes'
  >,
  recordedAtIso: string | Date,
): 'Present' | 'Late' {
  const scheduledStart = parseLocalDateTime(
    session.date,
    session.scheduledStartTime,
  );
  const cutoffMs =
    scheduledStart.getTime() + session.lateGracePeriodMinutes * 60_000;
  const recordedAt =
    recordedAtIso instanceof Date ? recordedAtIso : new Date(recordedAtIso);
  if (Number.isNaN(recordedAt.getTime())) {
    throw new Error(`Invalid recordedAt timestamp: ${String(recordedAtIso)}`);
  }
  return recordedAt.getTime() <= cutoffMs ? 'Present' : 'Late';
}

function toHallPassView(
  session: ClassSession,
  hallPass: HallPass,
  student: Student,
  nowMs: number,
): HallPassView {
  const thresholdMs = session.overdueThresholdMinutes * 60_000;
  const timeOutMs = new Date(hallPass.timeOut).getTime();

  let elapsedMs = 0;
  let isOverdue = false;

  if (hallPass.status === 'Active') {
    elapsedMs = Math.max(0, nowMs - timeOutMs);
    isOverdue = elapsedMs > thresholdMs;
  } else if (hallPass.status === 'Returned' && hallPass.timeBack) {
    elapsedMs = Math.max(0, new Date(hallPass.timeBack).getTime() - timeOutMs);
    isOverdue = elapsedMs > thresholdMs;
  }

  return {
    hallPass,
    student,
    elapsedMs,
    elapsedSeconds: Math.floor(elapsedMs / 1000),
    isOverdue,
  };
}

async function hydrateHallPassViews(
  db: CheckRDatabase,
  session: ClassSession,
  passes: HallPass[],
  now?: Date | string,
): Promise<HallPassView[]> {
  if (passes.length === 0) return [];
  const nowMs = new Date(toIsoTimestamp(now)).getTime();
  const studentIds = Array.from(new Set(passes.map((p) => p.studentId)));
  const students = await db.students.bulkGet(studentIds);
  const studentById = new Map<string, Student>();
  for (const s of students) {
    if (s) studentById.set(s.id, s);
  }

  return passes
    .map((hallPass) => {
      const student = studentById.get(hallPass.studentId);
      return student ? toHallPassView(session, hallPass, student, nowMs) : null;
    })
    .filter((entry): entry is HallPassView => entry !== null);
}

export function createSessionsService(db: CheckRDatabase) {
  return {
    classifyArrivalStatus,

    async getAppSettings(): Promise<AppSettings> {
      const stored = await db.settings.get('app');
      return stored ? { ...DEFAULT_APP_SETTINGS, ...stored } : DEFAULT_APP_SETTINGS;
    },

    async openClassSession(input: OpenClassSessionInput): Promise<ClassSession> {
      parseLocalDateTime(input.date, input.scheduledStartTime);
      const date = input.date.trim();
      const scheduledStartTime = input.scheduledStartTime.trim();
      const label = normalizeOptionalLabel(input.label);
      const openedAt = toIsoTimestamp(input.now);

      return runAtomicWrite(
        db,
        [db.sections, db.classSessions, db.settings],
        async () => {
          const section = await db.sections.get(input.sectionId);
          if (!section) {
            throw new Error('Section not found.');
          }

          const settings = (await db.settings.get('app')) ?? DEFAULT_APP_SETTINGS;
          const lateGracePeriodMinutes = validateNonNegativeMinutes(
            input.lateGracePeriodMinutes ?? settings.defaultLateGracePeriodMinutes,
            'Late Grace Period',
          );
          const overdueThresholdMinutes = validateNonNegativeMinutes(
            input.overdueThresholdMinutes ?? settings.defaultOverdueThresholdMinutes,
            'Overdue threshold',
          );

          const session: ClassSession = {
            id: crypto.randomUUID(),
            sectionId: input.sectionId,
            date,
            scheduledStartTime,
            ...(label !== undefined ? { label } : {}),
            lateGracePeriodMinutes,
            overdueThresholdMinutes,
            status: 'Open',
            openedAt,
          };

          await db.classSessions.add(session);
          return session;
        },
      );
    },

    async getClassSession(
      classSessionId: string,
    ): Promise<ClassSession | undefined> {
      return db.classSessions.get(classSessionId);
    },

    async listClassSessions(sectionId?: string): Promise<ClassSession[]> {
      const sessions = sectionId
        ? await db.classSessions.where('sectionId').equals(sectionId).toArray()
        : await db.classSessions.toArray();
      return sessions.sort((a, b) => {
        const dateCmp = b.date.localeCompare(a.date);
        if (dateCmp !== 0) return dateCmp;
        const startCmp = b.scheduledStartTime.localeCompare(
          a.scheduledStartTime,
        );
        if (startCmp !== 0) return startCmp;
        return b.openedAt.localeCompare(a.openedAt);
      });
    },

    async getSessionRoster(
      classSessionId: string,
    ): Promise<SessionRosterEntry[]> {
      const session = await db.classSessions.get(classSessionId);
      if (!session) {
        throw new Error('Class Session not found.');
      }

      const [sectionStudents, records] = await Promise.all([
        db.students.where('sectionId').equals(session.sectionId).toArray(),
        db.attendanceRecords
          .where('classSessionId')
          .equals(classSessionId)
          .toArray(),
      ]);

      const recordByStudentId = new Map<string, AttendanceRecord>(
        records.map((record) => [record.studentId, record]),
      );

      const studentsById = new Map<string, Student>();
      for (const student of sectionStudents) {
        if (student.active || recordByStudentId.has(student.id)) {
          studentsById.set(student.id, student);
        }
      }

      const missingStudentIds = records
        .map((record) => record.studentId)
        .filter((studentId) => !studentsById.has(studentId));
      if (missingStudentIds.length > 0) {
        const extraStudents = await db.students.bulkGet(missingStudentIds);
        for (const student of extraStudents) {
          if (student) {
            studentsById.set(student.id, student);
          }
        }
      }

      const entries: SessionRosterEntry[] = Array.from(
        studentsById.values(),
      ).map((student) => ({
        student,
        attendanceRecord: recordByStudentId.get(student.id) ?? null,
      }));

      return entries.sort((a, b) => {
        const aUnmarked = a.attendanceRecord === null;
        const bUnmarked = b.attendanceRecord === null;
        if (aUnmarked !== bUnmarked) {
          return aUnmarked ? -1 : 1;
        }
        return compareStudentsByName(a.student, b.student);
      });
    },

    async recordManualAttendance(
      input: RecordManualAttendanceInput,
    ): Promise<AttendanceRecord> {
      const timestampIso = toIsoTimestamp(input.now);

      return runAtomicWrite(
        db,
        [db.classSessions, db.students, db.attendanceRecords],
        async () => {
          const [session, student, existing] = await Promise.all([
            db.classSessions.get(input.classSessionId),
            db.students.get(input.studentId),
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
          if (student.sectionId !== session.sectionId && !existing) {
            throw new Error('Student belongs to a different Section.');
          }

          const resolvedStatus =
            input.status ?? classifyArrivalStatus(session, timestampIso);

          const nextNote =
            input.note !== undefined
              ? normalizeOptionalLabel(input.note)
              : existing?.note;

          if (existing) {
            const updated: AttendanceRecord = {
              ...existing,
              status: resolvedStatus,
              entryMethod: 'manual',
              updatedAt: timestampIso,
            };
            if (nextNote !== undefined) {
              updated.note = nextNote;
            } else {
              delete updated.note;
            }
            await db.attendanceRecords.put(updated);
            return updated;
          }

          const created: AttendanceRecord = {
            id: crypto.randomUUID(),
            classSessionId: input.classSessionId,
            studentId: input.studentId,
            status: resolvedStatus,
            recordedAt: timestampIso,
            entryMethod: 'manual',
            ...(nextNote !== undefined ? { note: nextNote } : {}),
            updatedAt: timestampIso,
          };
          await db.attendanceRecords.add(created);
          return created;
        },
      );
    },

    async getOpenHallPassesForClose(
      classSessionId: string,
      now?: Date | string,
    ): Promise<HallPassView[]> {
      return this.listActiveHallPasses(classSessionId, now);
    },

    async closeClassSession(
      classSessionId: string,
      nowOrOptions?: Date | string | CloseClassSessionOptions,
      passResolutionsArg?: Record<string, HallPassCloseResolution>,
    ): Promise<ClassSession> {
      const isDateOrString =
        nowOrOptions instanceof Date || typeof nowOrOptions === 'string';
      const nowInput = isDateOrString ? nowOrOptions : nowOrOptions?.now;
      const passResolutions =
        passResolutionsArg ??
        (isDateOrString ? undefined : nowOrOptions?.passResolutions);
      const closedAt = toIsoTimestamp(nowInput);

      return runAtomicWrite(
        db,
        [db.classSessions, db.students, db.attendanceRecords, db.hallPasses],
        async () => {
          const session = await db.classSessions.get(classSessionId);
          if (!session) {
            throw new Error('Class Session not found.');
          }
          if (session.status === 'Closed') {
            return session;
          }

          const [sectionStudents, existingRecords, activePasses] =
            await Promise.all([
              db.students.where('sectionId').equals(session.sectionId).toArray(),
              db.attendanceRecords
                .where('classSessionId')
                .equals(classSessionId)
                .toArray(),
              db.hallPasses
                .where('[classSessionId+status]')
                .equals([classSessionId, 'Active'])
                .toArray(),
            ]);

          const markedStudentIds = new Set(
            existingRecords.map((record) => record.studentId),
          );
          const absentRecords: AttendanceRecord[] = sectionStudents
            .filter(
              (student) => student.active && !markedStudentIds.has(student.id),
            )
            .map((student) => ({
              id: crypto.randomUUID(),
              classSessionId,
              studentId: student.id,
              status: 'Absent',
              recordedAt: closedAt,
              entryMethod: 'manual',
              updatedAt: closedAt,
            }));

          if (absentRecords.length > 0) {
            await db.attendanceRecords.bulkAdd(absentRecords);
          }

          if (activePasses.length > 0) {
            const resolvedPasses: HallPass[] = activePasses.map((pass) => {
              const choice = passResolutions?.[pass.id] ?? 'unreturned';
              if (choice === 'returnNow') {
                return {
                  ...pass,
                  status: 'Returned',
                  timeBack: closedAt,
                  returnEntryMethod: 'manual',
                  updatedAt: closedAt,
                };
              }
              const unreturned: HallPass = {
                ...pass,
                status: 'Unreturned',
                updatedAt: closedAt,
              };
              delete unreturned.timeBack;
              delete unreturned.returnEntryMethod;
              return unreturned;
            });
            await db.hallPasses.bulkPut(resolvedPasses);
          }

          const closedSession: ClassSession = {
            ...session,
            status: 'Closed',
            closedAt,
          };
          await db.classSessions.put(closedSession);
          return closedSession;
        },
      );
    },

    async updateHallPass(
      hallPassId: string,
      patch: UpdateHallPassInput,
    ): Promise<HallPass> {
      const updatedAt = toIsoTimestamp(patch.now);

      return runAtomicWrite(db, [db.hallPasses], async () => {
        const existing = await db.hallPasses.get(hallPassId);
        if (!existing) {
          throw new Error('Hall Pass not found.');
        }

        const nextTimeOut =
          patch.timeOut !== undefined
            ? toIsoTimestamp(patch.timeOut)
            : existing.timeOut;

        const hasExplicitTimeBack =
          patch.timeBack !== undefined &&
          patch.timeBack !== null &&
          patch.timeBack !== '';
        const clearedTimeBack =
          patch.timeBack === null || patch.timeBack === '';

        let nextTimeBack: string | undefined = clearedTimeBack
          ? undefined
          : hasExplicitTimeBack
            ? toIsoTimestamp(patch.timeBack as Date | string)
            : existing.timeBack;

        const nextStatus: HallPassStatus =
          patch.status ??
          (hasExplicitTimeBack && existing.status !== 'Returned'
            ? 'Returned'
            : existing.status);

        if (nextStatus === 'Active' && existing.status !== 'Active') {
          const activeConflict = await db.hallPasses
            .where('[classSessionId+status]')
            .equals([existing.classSessionId, 'Active'])
            .filter(
              (p) => p.studentId === existing.studentId && p.id !== hallPassId,
            )
            .first();
          if (activeConflict) {
            throw new Error('Student already has an Active Hall Pass.');
          }
        }

        const next: HallPass = {
          ...existing,
          reason: patch.reason ?? existing.reason,
          status: nextStatus,
          timeOut: nextTimeOut,
          entryMethod: patch.entryMethod ?? existing.entryMethod,
          updatedAt,
        };

        if (patch.reasonNote !== undefined) {
          const normalizedNote = normalizeOptionalLabel(patch.reasonNote);
          if (normalizedNote !== undefined) {
            next.reasonNote = normalizedNote;
          } else {
            delete next.reasonNote;
          }
        }

        if (nextStatus === 'Returned') {
          if (!nextTimeBack) {
            nextTimeBack = updatedAt;
          }
          if (
            new Date(nextTimeBack).getTime() < new Date(nextTimeOut).getTime()
          ) {
            throw new Error('Time Back cannot be earlier than Time Out.');
          }
          next.timeBack = nextTimeBack;
          if (patch.returnEntryMethod === null) {
            delete next.returnEntryMethod;
          } else {
            next.returnEntryMethod =
              patch.returnEntryMethod ?? existing.returnEntryMethod ?? 'manual';
          }
        } else {
          delete next.timeBack;
          delete next.returnEntryMethod;
        }

        await db.hallPasses.put(next);
        return next;
      });
    },

    async deleteHallPass(hallPassId: string): Promise<boolean> {
      return runAtomicWrite(db, [db.hallPasses], async () => {
        const existing = await db.hallPasses.get(hallPassId);
        if (!existing) return false;
        await db.hallPasses.delete(hallPassId);
        return true;
      });
    },

    async listActiveHallPasses(
      classSessionId: string,
      now?: Date | string,
    ): Promise<HallPassView[]> {
      const session = await db.classSessions.get(classSessionId);
      if (!session) {
        throw new Error('Class Session not found.');
      }
      const passes = await db.hallPasses
        .where('[classSessionId+status]')
        .equals([classSessionId, 'Active'])
        .toArray();
      const views = await hydrateHallPassViews(db, session, passes, now);
      return views.sort((a, b) =>
        a.hallPass.timeOut.localeCompare(b.hallPass.timeOut),
      );
    },

    async listSessionHallPasses(
      classSessionId: string,
      now?: Date | string,
    ): Promise<HallPassView[]> {
      const session = await db.classSessions.get(classSessionId);
      if (!session) {
        throw new Error('Class Session not found.');
      }
      const passes = await db.hallPasses
        .where('classSessionId')
        .equals(classSessionId)
        .toArray();
      const views = await hydrateHallPassViews(db, session, passes, now);
      return views.sort((a, b) => {
        const aActive = a.hallPass.status === 'Active';
        const bActive = b.hallPass.status === 'Active';
        if (aActive !== bActive) return aActive ? -1 : 1;
        if (aActive) {
          return a.hallPass.timeOut.localeCompare(b.hallPass.timeOut);
        }
        return b.hallPass.timeOut.localeCompare(a.hallPass.timeOut);
      });
    },
  };
}
