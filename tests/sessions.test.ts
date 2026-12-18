import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createCheckRDatabase,
  type CheckRDatabase,
} from '../src/db/database.ts';
import { DEFAULT_APP_SETTINGS } from '../src/db/types.ts';
import { createCheckRService } from '../src/service/index.ts';

const dbsToClose: CheckRDatabase[] = [];

function makeTestService() {
  const db = createCheckRDatabase(
    `checkr-sessions-test-${crypto.randomUUID()}`,
  );
  dbsToClose.push(db);
  return { db, service: createCheckRService(db) };
}

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  while (dbsToClose.length > 0) {
    const db = dbsToClose.pop()!;
    await db.delete();
  }
});

describe('CheckR Class Session & Manual Attendance Service', () => {
  it('opens a Class Session with settings defaults, silent openedAt, and lists/gets sessions', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const openedInstant = new Date(2026, 8, 1, 7, 55, 12);
    vi.setSystemTime(openedInstant);

    const { db, service } = makeTestService();
    const section = await service.createSection('Grade 10 - Rizal');

    // Default settings when no settings row exists yet
    const s1 = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
      label: '  Period 1  ',
    });

    expect(s1.sectionId).toBe(section.id);
    expect(s1.date).toBe('2026-09-01');
    expect(s1.scheduledStartTime).toBe('08:00');
    expect(s1.label).toBe('Period 1');
    expect(s1.lateGracePeriodMinutes).toBe(
      DEFAULT_APP_SETTINGS.defaultLateGracePeriodMinutes,
    );
    expect(s1.passTimeLimitMinutes).toBe(
      DEFAULT_APP_SETTINGS.defaultPassTimeLimitMinutes,
    );
    expect(s1.status).toBe('Open');
    expect(s1.openedAt).toBe(openedInstant.toISOString());
    expect(s1.closedAt).toBeUndefined();

    // Custom settings prefill when present in db.settings
    await db.settings.put({
      ...DEFAULT_APP_SETTINGS,
      defaultLateGracePeriodMinutes: 8,
      defaultPassTimeLimitMinutes: 15,
    });

    const laterInstant = new Date(2026, 8, 2, 13, 1, 0);
    vi.setSystemTime(laterInstant);

    const s2 = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-02',
      scheduledStartTime: '13:05',
      label: '   ',
    });

    expect(s2.lateGracePeriodMinutes).toBe(8);
    expect(s2.passTimeLimitMinutes).toBe(15);
    expect(s2.label).toBeUndefined();
    expect(s2.openedAt).toBe(laterInstant.toISOString());

    // Explicit overrides win over settings
    const s3 = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-03',
      scheduledStartTime: '09:00',
      lateGracePeriodMinutes: 2,
      passTimeLimitMinutes: 12,
    });
    expect(s3.lateGracePeriodMinutes).toBe(2);
    expect(s3.passTimeLimitMinutes).toBe(12);

    const fetched = await service.getClassSession(s1.id);
    expect(fetched).toEqual(s1);

    const listed = await service.listClassSessions(section.id);
    expect(listed.map((s) => s.id)).toEqual([s3.id, s2.id, s1.id]);

    await expect(
      service.openClassSession({
        sectionId: 'missing-section',
        date: '2026-09-01',
        scheduledStartTime: '08:00',
      }),
    ).rejects.toThrow(/section/i);
  });

  it('validates optional scheduledEndTime as HH:mm strictly after scheduledStartTime and in the future', async () => {
    const { service } = makeTestService();
    const section = await service.createSection('Grade 10 - Rizal', '09:30');
    const now = new Date(2026, 8, 1, 8, 15, 0);

    // Valid scheduledEndTime (> start and > now) is stored
    const valid = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
      scheduledEndTime: '09:30',
      now,
    });
    expect(valid.scheduledEndTime).toBe('09:30');

    // Blank / omitted scheduledEndTime omits the property cleanly
    const blank = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
      scheduledEndTime: '   ',
      now,
    });
    expect('scheduledEndTime' in blank).toBe(false);

    // Invalid HH:mm rejected
    await expect(
      service.openClassSession({
        sectionId: section.id,
        date: '2026-09-01',
        scheduledStartTime: '08:00',
        scheduledEndTime: '9:30',
        now,
      }),
    ).rejects.toThrow(/HH:mm/i);

    await expect(
      service.openClassSession({
        sectionId: section.id,
        date: '2026-09-01',
        scheduledStartTime: '08:00',
        scheduledEndTime: '24:00',
        now,
      }),
    ).rejects.toThrow(/HH:mm/i);

    // Equal to or earlier than scheduledStartTime rejected
    await expect(
      service.openClassSession({
        sectionId: section.id,
        date: '2026-09-01',
        scheduledStartTime: '08:30',
        scheduledEndTime: '08:30',
        now,
      }),
    ).rejects.toThrow(/after/i);

    await expect(
      service.openClassSession({
        sectionId: section.id,
        date: '2026-09-01',
        scheduledStartTime: '08:30',
        scheduledEndTime: '08:20',
        now,
      }),
    ).rejects.toThrow(/after/i);

    // Equal to or earlier than now rejected (even if > start)
    await expect(
      service.openClassSession({
        sectionId: section.id,
        date: '2026-09-01',
        scheduledStartTime: '08:00',
        scheduledEndTime: '08:15',
        now,
      }),
    ).rejects.toThrow(/future/i);

    await expect(
      service.openClassSession({
        sectionId: section.id,
        date: '2026-09-01',
        scheduledStartTime: '08:00',
        scheduledEndTime: '08:10',
        now,
      }),
    ).rejects.toThrow(/future/i);

    // Future date succeeds when end > start
    const futureSession = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-02',
      scheduledStartTime: '07:30',
      scheduledEndTime: '08:30',
      now,
    });
    expect(futureSession.scheduledEndTime).toBe('08:30');
  });

  it('classifies arrival status against scheduledStartTime + Late Grace Period boundary', async () => {
    const { service } = makeTestService();
    const section = await service.createSection('Grade 10 - Rizal');

    const session = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
      lateGracePeriodMinutes: 5,
    });

    // Before start -> Present
    expect(
      service.classifyArrivalStatus(
        session,
        new Date(2026, 8, 1, 7, 58, 0).toISOString(),
      ),
    ).toBe('Present');

    // Exact cutoff (08:05:00.000 local) -> Present
    expect(
      service.classifyArrivalStatus(
        session,
        new Date(2026, 8, 1, 8, 5, 0, 0).toISOString(),
      ),
    ).toBe('Present');

    // 1ms past cutoff -> Late
    expect(
      service.classifyArrivalStatus(
        session,
        new Date(2026, 8, 1, 8, 5, 0, 1).toISOString(),
      ),
    ).toBe('Late');

    // 0-minute grace period
    const zeroGraceSession = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-01',
      scheduledStartTime: '13:30',
      lateGracePeriodMinutes: 0,
    });
    expect(
      service.classifyArrivalStatus(
        zeroGraceSession,
        new Date(2026, 8, 1, 13, 30, 0, 0).toISOString(),
      ),
    ).toBe('Present');
    expect(
      service.classifyArrivalStatus(
        zeroGraceSession,
        new Date(2026, 8, 1, 13, 30, 1, 0).toISOString(),
      ),
    ).toBe('Late');
  });

  it('returns active Section Students as Unmarked in getSessionRoster while excluding inactive Students', async () => {
    const { service } = makeTestService();
    const section = await service.createSection('Grade 10 - Rizal');
    const otherSection = await service.createSection('Grade 10 - Bonifacio');

    const zeta = await service.createStudent({
      sectionId: section.id,
      lastName: 'Zulueta',
      firstName: 'Marco',
    });
    const alpha = await service.createStudent({
      sectionId: section.id,
      lastName: 'Alvarez',
      firstName: 'Ana',
    });
    const inactive = await service.createStudent({
      sectionId: section.id,
      lastName: 'Bautista',
      firstName: 'Carlo',
    });
    await service.setStudentActive(inactive.id, false);
    await service.createStudent({
      sectionId: otherSection.id,
      lastName: 'Cruz',
      firstName: 'Bea',
    });

    const session = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
    });

    const roster = await service.getSessionRoster(session.id);
    expect(roster.map((entry) => entry.student.id)).toEqual([
      alpha.id,
      zeta.id,
    ]);
    expect(roster.every((entry) => entry.attendanceRecord === null)).toBe(true);

    await expect(service.getSessionRoster('missing-session')).rejects.toThrow(
      /session/i,
    );
  });

  it('records and overrides manual attendance, auto-classifies when status omitted, and sorts Unmarked first', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });

    const { service } = makeTestService();
    const section = await service.createSection('Grade 10 - Rizal');
    const otherSection = await service.createSection('Grade 10 - Bonifacio');

    const s1 = await service.createStudent({
      sectionId: section.id,
      lastName: 'Alvarez',
      firstName: 'Ana',
    });
    const s2 = await service.createStudent({
      sectionId: section.id,
      lastName: 'Bautista',
      firstName: 'Carlo',
    });
    const s3 = await service.createStudent({
      sectionId: section.id,
      lastName: 'Cruz',
      firstName: 'Elena',
    });
    const outsider = await service.createStudent({
      sectionId: otherSection.id,
      lastName: 'Diaz',
      firstName: 'Leo',
    });

    const session = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
      lateGracePeriodMinutes: 5,
    });

    // Mark s1 without explicit status at 08:03 -> auto Present
    const onTime = new Date(2026, 8, 1, 8, 3, 0);
    vi.setSystemTime(onTime);
    const rec1 = await service.recordManualAttendance({
      classSessionId: session.id,
      studentId: s1.id,
      note: '  Front row  ',
    });
    expect(rec1.status).toBe('Present');
    expect(rec1.entryMethod).toBe('manual');
    expect(rec1.recordedAt).toBe(onTime.toISOString());
    expect(rec1.note).toBe('Front row');

    // Mark s2 without explicit status at 08:06 -> auto Late
    const lateTime = new Date(2026, 8, 1, 8, 6, 0);
    vi.setSystemTime(lateTime);
    const rec2 = await service.recordManualAttendance({
      classSessionId: session.id,
      studentId: s2.id,
    });
    expect(rec2.status).toBe('Late');
    expect(rec2.entryMethod).toBe('manual');
    expect(rec2.recordedAt).toBe(lateTime.toISOString());

    // Roster puts Unmarked s3 first, then marked s1, s2 alphabetically
    const roster = await service.getSessionRoster(session.id);
    expect(roster.map((e) => e.student.id)).toEqual([s3.id, s1.id, s2.id]);
    expect(roster[0].attendanceRecord).toBeNull();

    // Override s1 status to Excused without touching note -> preserves note, updates updatedAt
    const editTime = new Date(2026, 8, 1, 8, 10, 0);
    vi.setSystemTime(editTime);
    const updated1 = await service.recordManualAttendance({
      classSessionId: session.id,
      studentId: s1.id,
      status: 'Excused',
    });
    expect(updated1.id).toBe(rec1.id);
    expect(updated1.status).toBe('Excused');
    expect(updated1.note).toBe('Front row');
    expect(updated1.recordedAt).toBe(onTime.toISOString());
    expect(updated1.updatedAt).toBe(editTime.toISOString());

    // Clear note with empty string
    const cleared1 = await service.recordManualAttendance({
      classSessionId: session.id,
      studentId: s1.id,
      status: 'Present',
      note: '   ',
    });
    expect(cleared1.note).toBeUndefined();

    // Reject wrong-section Student with no existing record
    await expect(
      service.recordManualAttendance({
        classSessionId: session.id,
        studentId: outsider.id,
        status: 'Present',
      }),
    ).rejects.toThrow(/section/i);
  });

  it('closes a Class Session atomically, converting remaining Unmarked active Students to Absent stamped with closedAt', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });

    const { service } = makeTestService();
    const section = await service.createSection('Grade 10 - Rizal');

    const presentStudent = await service.createStudent({
      sectionId: section.id,
      lastName: 'Alvarez',
      firstName: 'Ana',
    });
    const unmarkedOne = await service.createStudent({
      sectionId: section.id,
      lastName: 'Bautista',
      firstName: 'Carlo',
    });
    const unmarkedTwo = await service.createStudent({
      sectionId: section.id,
      lastName: 'Cruz',
      firstName: 'Elena',
    });
    const inactiveStudent = await service.createStudent({
      sectionId: section.id,
      lastName: 'Diaz',
      firstName: 'Leo',
    });
    await service.setStudentActive(inactiveStudent.id, false);

    vi.setSystemTime(new Date(2026, 8, 1, 7, 55, 0));
    const session = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
    });

    const markTime = new Date(2026, 8, 1, 8, 2, 0);
    vi.setSystemTime(markTime);
    await service.recordManualAttendance({
      classSessionId: session.id,
      studentId: presentStudent.id,
      status: 'Present',
    });

    const closeTime = new Date(2026, 8, 1, 9, 0, 15);
    vi.setSystemTime(closeTime);
    const closed = await service.closeClassSession(session.id);

    expect(closed.status).toBe('Closed');
    expect(closed.closedAt).toBe(closeTime.toISOString());

    const roster = await service.getSessionRoster(session.id);
    expect(roster).toHaveLength(3); // inactiveStudent excluded
    expect(roster.map((e) => e.student.id)).toEqual([
      presentStudent.id,
      unmarkedOne.id,
      unmarkedTwo.id,
    ]);

    expect(roster[0].attendanceRecord?.status).toBe('Present');
    expect(roster[0].attendanceRecord?.recordedAt).toBe(markTime.toISOString());

    for (const entry of [roster[1], roster[2]]) {
      expect(entry.attendanceRecord?.status).toBe('Absent');
      expect(entry.attendanceRecord?.recordedAt).toBe(closeTime.toISOString());
      expect(entry.attendanceRecord?.updatedAt).toBe(closeTime.toISOString());
      expect(entry.attendanceRecord?.entryMethod).toBe('manual');
    }

    // Re-closing an already-closed session is idempotent and preserves closedAt
    vi.setSystemTime(new Date(2026, 8, 1, 9, 30, 0));
    const reclosed = await service.closeClassSession(session.id);
    expect(reclosed.closedAt).toBe(closeTime.toISOString());
  });

  it('allows post-close Attendance Record edits (status and note) even after Student deactivation or transfer', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });

    const { service } = makeTestService();
    const sectionA = await service.createSection('Grade 10 - Rizal');
    const sectionB = await service.createSection('Grade 10 - Bonifacio');

    const student = await service.createStudent({
      sectionId: sectionA.id,
      lastName: 'Reyes',
      firstName: 'Paolo',
    });

    vi.setSystemTime(new Date(2026, 8, 1, 7, 55, 0));
    const session = await service.openClassSession({
      sectionId: sectionA.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
    });

    const closeTime = new Date(2026, 8, 1, 9, 0, 0);
    vi.setSystemTime(closeTime);
    await service.closeClassSession(session.id);

    // Later deactivate and transfer the Student to Section B
    await service.setStudentActive(student.id, false);
    await service.transferStudent(student.id, sectionB.id);

    // Closed session roster still includes the Student with their historical Absent record
    const rosterBefore = await service.getSessionRoster(session.id);
    expect(rosterBefore.map((e) => e.student.id)).toEqual([student.id]);
    expect(rosterBefore[0].attendanceRecord?.status).toBe('Absent');

    // Post-close edit: Excused with note
    const postEditTime = new Date(2026, 8, 1, 14, 15, 0);
    vi.setSystemTime(postEditTime);
    const edited = await service.recordManualAttendance({
      classSessionId: session.id,
      studentId: student.id,
      status: 'Excused',
      note: 'Submitted medical certificate',
    });

    expect(edited.status).toBe('Excused');
    expect(edited.note).toBe('Submitted medical certificate');
    expect(edited.entryMethod).toBe('manual');
    expect(edited.recordedAt).toBe(closeTime.toISOString());
    expect(edited.updatedAt).toBe(postEditTime.toISOString());
  });
});
