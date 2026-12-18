import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createCheckRDatabase,
  runAtomicWrite,
  type CheckRDatabase,
} from '../src/db/database.ts';
import { StorageWriteError } from '../src/db/types.ts';
import { createCheckRService } from '../src/service/index.ts';
import { SCAN_CODE_ALPHABET, SCAN_CODE_REGEX } from '../src/service/scanCode.ts';

const dbsToClose: CheckRDatabase[] = [];

function makeTestService() {
  const db = createCheckRDatabase(
    `checkr-test-${crypto.randomUUID()}`,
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

describe('CheckR Roster Service', () => {
  it('creates, lists, gets, and renames Sections while tracking lastDataMutationAt', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-01T08:00:00.000Z'));

    const { db, service } = makeTestService();

    const s1 = await service.createSection('  Grade 10 - Rizal  ');
    const s2 = await service.createSection('Grade 10 - Bonifacio');

    expect(s1.name).toBe('Grade 10 - Rizal');
    expect(s1.createdAt).toBe('2026-09-01T08:00:00.000Z');

    const listed = await service.listSections();
    expect(listed.map((s) => s.name)).toEqual([
      'Grade 10 - Bonifacio',
      'Grade 10 - Rizal',
    ]);

    vi.setSystemTime(new Date('2026-09-01T08:05:00.000Z'));
    const renamed = await service.renameSection(s1.id, 'Grade 10 - Mabini');
    expect(renamed.name).toBe('Grade 10 - Mabini');
    expect(renamed.updatedAt).toBe('2026-09-01T08:05:00.000Z');

    const fetched = await service.getSection(s1.id);
    expect(fetched?.name).toBe('Grade 10 - Mabini');

    const settings = await db.settings.get('app');
    expect(settings?.lastDataMutationAt).toBe('2026-09-01T08:05:00.000Z');

    await expect(service.createSection('   ')).rejects.toThrow();
    await expect(service.renameSection(s2.id, '')).rejects.toThrow();
  });

  it('creates, updates, and clears Section defaultEndTime without modifying existing Open or Closed Class Sessions', async () => {
    const { service } = makeTestService();

    // Unset defaultEndTime omits the property cleanly
    const plain = await service.createSection('Grade 10 - Luna');
    expect('defaultEndTime' in plain).toBe(false);

    // Whitespace defaultEndTime also omits the property
    const blankEnd = await service.createSection('Grade 10 - Mabini', '   ');
    expect('defaultEndTime' in blankEnd).toBe(false);

    // Valid HH:mm defaultEndTime is stored
    const withEnd = await service.createSection('Grade 10 - Rizal', '09:30');
    expect(withEnd.defaultEndTime).toBe('09:30');

    // Invalid defaultEndTime is rejected on create
    await expect(
      service.createSection('Bad Time', '9:30'),
    ).rejects.toThrow(/HH:mm/i);
    await expect(
      service.createSection('Bad Hour', '24:00'),
    ).rejects.toThrow(/HH:mm/i);

    // Open and Closed Class Sessions exist for this Section
    const openSession = await service.openClassSession({
      sectionId: withEnd.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
    });
    const closedSession = await service.openClassSession({
      sectionId: withEnd.id,
      date: '2026-09-02',
      scheduledStartTime: '08:00',
    });
    await service.closeClassSession(closedSession.id);
    const closedBefore = await service.getClassSession(closedSession.id);

    // renameSection preserves defaultEndTime
    const renamed = await service.renameSection(
      withEnd.id,
      'Grade 10 - Rizal AM',
    );
    expect(renamed.name).toBe('Grade 10 - Rizal AM');
    expect(renamed.defaultEndTime).toBe('09:30');

    // updateSection updates both name and defaultEndTime
    const updated = await service.updateSection(withEnd.id, {
      name: 'Grade 10 - Rizal Updated',
      defaultEndTime: '10:15',
    });
    expect(updated.name).toBe('Grade 10 - Rizal Updated');
    expect(updated.defaultEndTime).toBe('10:15');

    // updateSection rejects invalid defaultEndTime
    await expect(
      service.updateSection(withEnd.id, { defaultEndTime: '25:10' }),
    ).rejects.toThrow(/HH:mm/i);

    // updateSection clears defaultEndTime when empty string or null
    const clearedEmpty = await service.updateSection(withEnd.id, {
      defaultEndTime: '',
    });
    expect(clearedEmpty.defaultEndTime).toBeUndefined();
    expect('defaultEndTime' in clearedEmpty).toBe(false);

    await service.updateSection(withEnd.id, { defaultEndTime: '11:00' });
    const clearedNull = await service.updateSection(withEnd.id, {
      defaultEndTime: null,
    });
    expect(clearedNull.defaultEndTime).toBeUndefined();
    expect('defaultEndTime' in clearedNull).toBe(false);

    // Existing Open and Closed Class Sessions were untouched
    expect(await service.getClassSession(openSession.id)).toEqual(openSession);
    expect(await service.getClassSession(closedSession.id)).toEqual(
      closedBefore,
    );
  });

  it('creates Students with unique CHK:<4-char> Scan Codes and lists Section roster sorted by lastName then firstName', async () => {
    const { service } = makeTestService();
    const section = await service.createSection('Grade 10 - Rizal');

    const zeta = await service.createStudent({
      sectionId: section.id,
      lastName: '  Zulueta ',
      firstName: ' Marco ',
    });
    const alphaB = await service.createStudent({
      sectionId: section.id,
      lastName: 'Alvarez',
      firstName: 'Bea',
    });
    const alphaA = await service.createStudent({
      sectionId: section.id,
      lastName: 'Alvarez',
      firstName: 'Ana',
    });

    expect('studentId' in zeta).toBe(false);
    expect('studentId' in alphaA).toBe(false);
    expect(zeta.active).toBe(true);
    expect(zeta.retiredScanCodes).toEqual([]);

    for (const student of [zeta, alphaA, alphaB]) {
      expect(student.scanCode).toMatch(SCAN_CODE_REGEX);
      expect(student.scanCode).not.toMatch(/[0O1IL]/);
    }
    expect(new Set([zeta.scanCode, alphaA.scanCode, alphaB.scanCode]).size).toBe(3);

    const roster = await service.listSectionStudents(section.id);
    expect(roster.map((s) => `${s.lastName}, ${s.firstName}`)).toEqual([
      'Alvarez, Ana',
      'Alvarez, Bea',
      'Zulueta, Marco',
    ]);

    const fetched = await service.getStudent(alphaB.id);
    expect(fetched?.scanCode).toBe(alphaB.scanCode);

    await expect(
      service.createStudent({
        sectionId: 'missing-section',
        lastName: 'Cruz',
        firstName: 'Juan',
      }),
    ).rejects.toThrow(/section/i);
  });

  it('avoids collisions across active, inactive, and retired Scan Codes and rejects ambiguous characters', async () => {
    expect(SCAN_CODE_ALPHABET).toBe('23456789ABCDEFGHJKMNPQRSTUVWXYZ');
    for (const invalid of ['CHK:0234', 'CHK:O234', 'CHK:1234', 'CHK:I234', 'CHK:L234', 'BAD:2345', 'CHK:234']) {
      expect(SCAN_CODE_REGEX.test(invalid)).toBe(false);
    }

    const { db, service } = makeTestService();
    const section = await service.createSection('Grade 10 - Rizal');

    // Seed active, inactive, and retired codes in DB
    const now = new Date().toISOString();
    await db.students.bulkAdd([
      {
        id: crypto.randomUUID(),
        sectionId: section.id,
        lastName: 'Active',
        firstName: 'One',
        scanCode: 'CHK:2222',
        retiredScanCodes: ['CHK:3333'],
        active: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: crypto.randomUUID(),
        sectionId: section.id,
        lastName: 'Inactive',
        firstName: 'Two',
        scanCode: 'CHK:4444',
        retiredScanCodes: [],
        active: false,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const sequence = [0, 2, 1, 3]; // -> 2222 (active), 4444 (inactive), 3333 (retired), 5555 (free)
    let callIdx = 0;
    vi.spyOn(crypto, 'getRandomValues').mockImplementation((arr) => {
      const view = arr as Uint32Array;
      const val = sequence[Math.min(callIdx++, sequence.length - 1)];
      view.fill(val);
      return arr;
    });

    const created = await service.createStudent({
      sectionId: section.id,
      lastName: 'Fresh',
      firstName: 'Three',
    });

    expect(created.scanCode).toBe('CHK:5555');
    expect(callIdx).toBe(4);
  });

  it('updates Student details and toggles Active / Inactive status without changing Scan Code', async () => {
    const { service } = makeTestService();
    const section = await service.createSection('Grade 10 - Rizal');
    const student = await service.createStudent({
      sectionId: section.id,
      lastName: 'Santos',
      firstName: 'Lia',
    });

    const edited = await service.updateStudent(student.id, {
      lastName: 'De Los Santos',
      firstName: 'Lia Marie',
    });
    expect(edited.lastName).toBe('De Los Santos');
    expect(edited.firstName).toBe('Lia Marie');
    expect('studentId' in edited).toBe(false);
    expect(edited.scanCode).toBe(student.scanCode);

    const deactivated = await service.setStudentActive(student.id, false);
    expect(deactivated.active).toBe(false);

    const activeOnly = await service.listSectionStudents(section.id, {
      includeInactive: false,
    });
    expect(activeOnly).toHaveLength(0);

    const allStudents = await service.listSectionStudents(section.id);
    expect(allStudents).toHaveLength(1);
    expect(allStudents[0].active).toBe(false);

    const reactivated = await service.setStudentActive(student.id, true);
    expect(reactivated.active).toBe(true);
    expect(
      await service.listSectionStudents(section.id, { includeInactive: false }),
    ).toHaveLength(1);

    await expect(
      service.updateStudent(student.id, { lastName: '   ' }),
    ).rejects.toThrow();
  });

  it('transfers a Student to another Section without modifying historical Attendance Records or Hall Passes', async () => {
    const { db, service } = makeTestService();
    const sectionA = await service.createSection('Grade 10 - Rizal');
    const sectionB = await service.createSection('Grade 10 - Bonifacio');

    const student = await service.createStudent({
      sectionId: sectionA.id,
      lastName: 'Reyes',
      firstName: 'Paolo',
    });

    const sessionId = crypto.randomUUID();
    const attendanceId = crypto.randomUUID();
    const passId = crypto.randomUUID();

    await db.classSessions.add({
      id: sessionId,
      sectionId: sectionA.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
      lateGracePeriodMinutes: 5,
      passTimeLimitMinutes: 10,
      status: 'Closed',
      openedAt: '2026-09-01T07:55:00.000Z',
      closedAt: '2026-09-01T09:00:00.000Z',
    });

    await db.attendanceRecords.add({
      id: attendanceId,
      classSessionId: sessionId,
      studentId: student.id,
      status: 'Present',
      recordedAt: '2026-09-01T08:02:00.000Z',
      entryMethod: 'qr',
      updatedAt: '2026-09-01T08:02:00.000Z',
    });

    await db.hallPasses.add({
      id: passId,
      classSessionId: sessionId,
      studentId: student.id,
      reason: 'Restroom',
      timeOut: '2026-09-01T08:20:00.000Z',
      timeBack: '2026-09-01T08:24:00.000Z',
      status: 'Returned',
      entryMethod: 'qr',
      returnEntryMethod: 'qr',
      updatedAt: '2026-09-01T08:24:00.000Z',
    });

    const transferred = await service.transferStudent(student.id, sectionB.id);
    expect(transferred.sectionId).toBe(sectionB.id);
    expect(transferred.scanCode).toBe(student.scanCode);

    expect(await service.listSectionStudents(sectionA.id)).toHaveLength(0);
    expect((await service.listSectionStudents(sectionB.id)).map((s) => s.id)).toEqual([
      student.id,
    ]);

    const historicalAttendance = await db.attendanceRecords.get(attendanceId);
    const historicalPass = await db.hallPasses.get(passId);
    expect(historicalAttendance?.classSessionId).toBe(sessionId);
    expect(historicalAttendance?.status).toBe('Present');
    expect(historicalPass?.classSessionId).toBe(sessionId);
    expect(historicalPass?.status).toBe('Returned');

    await expect(
      service.transferStudent(student.id, 'nonexistent-section'),
    ).rejects.toThrow(/section/i);
  });

  it('surfaces StorageWriteError on ConstraintError, QuotaExceededError, and AbortError and rolls back atomically', async () => {
    const { db, service } = makeTestService();
    const section = await service.createSection('Grade 10 - Rizal');
    const existing = await service.createStudent({
      sectionId: section.id,
      lastName: 'Cruz',
      firstName: 'Juan',
    });

    // Duplicate scanCode violates &scanCode unique constraint -> CONSTRAINT + rollback
    await expect(
      runAtomicWrite(db, [db.sections, db.students], async () => {
        await db.sections.add({
          id: 'should-rollback-1',
          name: 'Rolled Back Section',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        await db.students.add({
          ...existing,
          id: crypto.randomUUID(),
        });
      }),
    ).rejects.toMatchObject({
      name: 'StorageWriteError',
      code: 'CONSTRAINT',
    });

    expect(await db.sections.get('should-rollback-1')).toBeUndefined();

    // QuotaExceededError -> QUOTA_EXCEEDED + rollback
    await expect(
      runAtomicWrite(db, [db.sections], async () => {
        await db.sections.add({
          id: 'should-rollback-2',
          name: 'Quota Failed',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      }),
    ).rejects.toMatchObject({
      name: 'StorageWriteError',
      code: 'QUOTA_EXCEEDED',
    });

    expect(await db.sections.get('should-rollback-2')).toBeUndefined();

    // AbortError -> ABORT + StorageWriteError instance
    let caught: unknown;
    try {
      await runAtomicWrite(db, [db.sections], async () => {
        throw new DOMException('Aborted', 'AbortError');
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(StorageWriteError);
    expect((caught as StorageWriteError).code).toBe('ABORT');
  });
});
