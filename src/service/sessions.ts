import { runAtomicWrite, type CheckRDatabase } from '../db/database.ts';
import {
  DEFAULT_APP_SETTINGS,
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
import { evaluateHallPassTiming } from '../utils/hallPass.ts';
import { normalizeOptionalText } from '../utils/text.ts';
import {
  isValidTimeHHmm,
  normalizeOptionalTimeHHmm,
  parseLocalDateTime,
  toIsoTimestamp,
  toNowMs,
} from '../utils/time.ts';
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
  isOverTime: boolean;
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

export interface AutoClosedSessionSummary {
  classSession: ClassSession;
  sectionId: string;
  sectionName: string;
  label?: string;
  scheduledEndTime: string;
  absentMarkedCount: number;
  unreturnedPassCount: number;
}

export interface OpenClassSessionInput {
  sectionId: string;
  date: string;
  scheduledStartTime: string;
  scheduledEndTime?: string;
  label?: string;
  lateGracePeriodMinutes?: number;
  passTimeLimitMinutes?: number;
  now?: Date | string;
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
  const timing = evaluateHallPassTiming(
    hallPass,
    session.passTimeLimitMinutes,
    nowMs,
  );

  return {
    hallPass,
    student,
    elapsedMs: timing.elapsedMs,
    elapsedSeconds: timing.elapsedSeconds,
    isOverTime: timing.isOverTime,
  };
}

async function hydrateHallPassViews(
  db: CheckRDatabase,
  session: ClassSession,
  passes: HallPass[],
  now?: Date | string,
): Promise<HallPassView[]> {
  if (passes.length === 0) return [];
  const nowMs = toNowMs(now);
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

async function closeSessionInTx(
  db: CheckRDatabase,
  session: ClassSession,
  closedAt: string,
  options?: {
    passResolutions?: Record<string, HallPassCloseResolution>;
    autoClosed?: boolean;
  },
): Promise<{
  classSession: ClassSession;
  absentMarkedCount: number;
  unreturnedPassCount: number;
}> {
  if (session.status === 'Closed') {
    return {
      classSession: session,
      absentMarkedCount: 0,
      unreturnedPassCount: 0,
    };
  }

  const classSessionId = session.id;
  const passResolutions = options?.passResolutions;
  const [sectionStudents, existingRecords, activePasses] = await Promise.all([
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
    .filter((student) => student.active && !markedStudentIds.has(student.id))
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

  let unreturnedPassCount = 0;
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
      unreturnedPassCount += 1;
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
    ...(options?.autoClosed ? { autoClosed: true } : {}),
  };
  await db.classSessions.put(closedSession);

  return {
    classSession: closedSession,
    absentMarkedCount: absentRecords.length,
    unreturnedPassCount,
  };
}

function getDueScheduledEnd(session: ClassSession, nowMs: number): Date | null {
  if (
    session.status !== 'Open' ||
    !session.scheduledEndTime ||
    !isValidTimeHHmm(session.scheduledEndTime)
  ) {
    return null;
  }
  try {
    const endDate = parseLocalDateTime(session.date, session.scheduledEndTime);
    return endDate.getTime() <= nowMs ? endDate : null;
  } catch {
    return null;
  }
}

function validateOptionalScheduledEndTime(
  date: string,
  scheduledStart: Date,
  rawScheduledEndTime: string | null | undefined,
  nowMs: number,
): string | undefined {
  const scheduledEndTime = normalizeOptionalTimeHHmm(
    rawScheduledEndTime,
    'Scheduled End Time',
  );
  if (scheduledEndTime === undefined) return undefined;

  const scheduledEnd = parseLocalDateTime(date, scheduledEndTime);
  if (scheduledEnd.getTime() <= scheduledStart.getTime()) {
    throw new Error(
      'Scheduled End Time must be after Scheduled Start Time.',
    );
  }
  if (scheduledEnd.getTime() <= nowMs) {
    throw new Error('Scheduled End Time must be in the future.');
  }
  return scheduledEndTime;
}

export function createSessionsService(db: CheckRDatabase) {
  return {
    classifyArrivalStatus,

    async openClassSession(input: OpenClassSessionInput): Promise<ClassSession> {
      const scheduledStart = parseLocalDateTime(
        input.date,
        input.scheduledStartTime,
      );
      const date = input.date.trim();
      const scheduledStartTime = input.scheduledStartTime.trim();
      const nowMs = toNowMs(input.now);
      const scheduledEndTime = validateOptionalScheduledEndTime(
        date,
        scheduledStart,
        input.scheduledEndTime,
        nowMs,
      );
      const label = normalizeOptionalText(input.label);
      const openedAt = new Date(nowMs).toISOString();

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
          const passTimeLimitMinutes = validateNonNegativeMinutes(
            input.passTimeLimitMinutes ?? settings.defaultPassTimeLimitMinutes,
            'Time limit',
          );

          const session: ClassSession = {
            id: crypto.randomUUID(),
            sectionId: input.sectionId,
            date,
            scheduledStartTime,
            ...(scheduledEndTime !== undefined ? { scheduledEndTime } : {}),
            ...(label !== undefined ? { label } : {}),
            lateGracePeriodMinutes,
            passTimeLimitMinutes,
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

    async updateClassSessionScheduledEndTime(
      classSessionId: string,
      scheduledEndTime?: string | null,
      now?: Date | string,
    ): Promise<ClassSession> {
      const normalized = normalizeOptionalTimeHHmm(
        scheduledEndTime,
        'Scheduled End Time',
      );
      const nowMs = toNowMs(now);

      return runAtomicWrite(db, [db.classSessions], async () => {
        const session = await db.classSessions.get(classSessionId);
        if (!session) {
          throw new Error('Class Session not found.');
        }
        if (session.status !== 'Open') {
          throw new Error(
            'Only Open Class Sessions can update Scheduled End Time.',
          );
        }

        const validatedEndTime = validateOptionalScheduledEndTime(
          session.date,
          parseLocalDateTime(session.date, session.scheduledStartTime),
          normalized,
          nowMs,
        );

        const updated: ClassSession = { ...session };
        if (validatedEndTime !== undefined) {
          updated.scheduledEndTime = validatedEndTime;
        } else {
          delete updated.scheduledEndTime;
        }
        await db.classSessions.put(updated);
        return updated;
      });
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
              ? normalizeOptionalText(input.note)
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

    async closeClassSession(
      classSessionId: string,
      options?: CloseClassSessionOptions,
    ): Promise<ClassSession> {
      const closedAt = toIsoTimestamp(options?.now);
      const passResolutions = options?.passResolutions;

      return runAtomicWrite(
        db,
        [db.classSessions, db.students, db.attendanceRecords, db.hallPasses],
        async () => {
          const session = await db.classSessions.get(classSessionId);
          if (!session) {
            throw new Error('Class Session not found.');
          }
          const result = await closeSessionInTx(db, session, closedAt, {
            passResolutions,
          });
          return result.classSession;
        },
      );
    },

    async autoCloseDueSessions(
      now?: Date | string,
    ): Promise<AutoClosedSessionSummary[]> {
      const nowMs = toNowMs(now);
      const openSessions = await db.classSessions
        .where('status')
        .equals('Open')
        .toArray();
      if (!openSessions.some((session) => getDueScheduledEnd(session, nowMs) !== null)) {
        return [];
      }

      return runAtomicWrite(
        db,
        [
          db.sections,
          db.classSessions,
          db.students,
          db.attendanceRecords,
          db.hallPasses,
        ],
        async () => {
          const currentOpen = await db.classSessions
            .where('status')
            .equals('Open')
            .toArray();
          const due = currentOpen
            .map((session) => {
              const endDate = getDueScheduledEnd(session, nowMs);
              return endDate ? { session, endDate } : null;
            })
            .filter(
              (entry): entry is { session: ClassSession; endDate: Date } =>
                entry !== null,
            )
            .sort(
              (a, b) =>
                a.endDate.getTime() - b.endDate.getTime() ||
                a.session.openedAt.localeCompare(b.session.openedAt),
            );

          if (due.length === 0) return [];

          const sectionIds = Array.from(
            new Set(due.map((entry) => entry.session.sectionId)),
          );
          const sections = await db.sections.bulkGet(sectionIds);
          const sectionNameById = new Map<string, string>();
          for (const section of sections) {
            if (section) {
              sectionNameById.set(section.id, section.name);
            }
          }

          const summaries: AutoClosedSessionSummary[] = [];
          for (const { session, endDate } of due) {
            const closedAt = endDate.toISOString();
            const result = await closeSessionInTx(db, session, closedAt, {
              autoClosed: true,
            });
            summaries.push({
              classSession: result.classSession,
              sectionId: session.sectionId,
              sectionName: sectionNameById.get(session.sectionId) ?? 'Section',
              ...(session.label ? { label: session.label } : {}),
              scheduledEndTime: session.scheduledEndTime!,
              absentMarkedCount: result.absentMarkedCount,
              unreturnedPassCount: result.unreturnedPassCount,
            });
          }
          return summaries;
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
          const normalizedNote = normalizeOptionalText(patch.reasonNote);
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
