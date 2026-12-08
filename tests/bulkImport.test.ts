import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createCheckRDatabase,
  type CheckRDatabase,
} from '../src/db/database.ts';
import { createCheckRService } from '../src/service/index.ts';
import { SCAN_CODE_REGEX } from '../src/service/scanCode.ts';

const dbsToClose: CheckRDatabase[] = [];

function makeTestService() {
  const db = createCheckRDatabase(`checkr-test-${crypto.randomUUID()}`);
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

describe('CheckR Bulk Import & Scan Code Regeneration', () => {
  it('parses Last, First, First Last, and CSV/TSV columns with optional Student ID while ignoring blank lines and headers', () => {
    const { service } = makeTestService();

    const rawText = [
      'Last Name,First Name,Student ID / LRN',
      '',
      '  Dela Cruz , Juan  ',
      'Maria Santos',
      'Juan Miguel Reyes',
      'Bautista\tAna\tLRN-2026-010',
      '"De Los Santos, Jr.",Marco,LRN-2026-011',
      '   ',
      'Cruz,Lia,  ',
    ].join('\n');

    const rows = service.parseBulkRosterInput(rawText, []);

    expect(rows).toHaveLength(6);
    expect(rows.map(({ lastName, firstName, studentId, isDuplicate, selected }) => ({
      lastName,
      firstName,
      studentId,
      isDuplicate,
      selected,
    }))).toEqual([
      {
        lastName: 'Dela Cruz',
        firstName: 'Juan',
        studentId: undefined,
        isDuplicate: false,
        selected: true,
      },
      {
        lastName: 'Santos',
        firstName: 'Maria',
        studentId: undefined,
        isDuplicate: false,
        selected: true,
      },
      {
        lastName: 'Reyes',
        firstName: 'Juan Miguel',
        studentId: undefined,
        isDuplicate: false,
        selected: true,
      },
      {
        lastName: 'Bautista',
        firstName: 'Ana',
        studentId: 'LRN-2026-010',
        isDuplicate: false,
        selected: true,
      },
      {
        lastName: 'De Los Santos, Jr.',
        firstName: 'Marco',
        studentId: 'LRN-2026-011',
        isDuplicate: false,
        selected: true,
      },
      {
        lastName: 'Cruz',
        firstName: 'Lia',
        studentId: undefined,
        isDuplicate: false,
        selected: true,
      },
    ]);
  });

  it('flags duplicate rows matching existing Section Students by normalized name or non-empty studentId and unchecks them by default', async () => {
    const { service } = makeTestService();
    const section = await service.createSection('Grade 10 - Rizal');
    await service.createStudent({
      sectionId: section.id,
      lastName: 'Dela Cruz',
      firstName: 'Juan',
      studentId: 'LRN-1001',
    });
    const inactive = await service.createStudent({
      sectionId: section.id,
      lastName: 'Santos',
      firstName: 'Maria',
    });
    await service.setStudentActive(inactive.id, false);

    const existing = await service.listSectionStudents(section.id);

    const rows = service.parseBulkRosterInput(
      [
        '  dela   cruz , JUAN  ', // matches existing name (case/spacing)
        'Different, Student, lrn-1001', // matches existing non-empty studentId
        'Maria Santos', // matches inactive Student in same Section
        'Reyes, Paolo', // fresh student (empty studentId must not collide with Maria's undefined studentId)
        'Paolo Reyes', // duplicate within same pasted batch
      ].join('\n'),
      existing,
    );

    expect(
      rows.map((r) => ({
        lastName: r.lastName,
        firstName: r.firstName,
        isDuplicate: r.isDuplicate,
        selected: r.selected,
      })),
    ).toEqual([
      { lastName: 'dela   cruz', firstName: 'JUAN', isDuplicate: true, selected: false },
      { lastName: 'Different', firstName: 'Student', isDuplicate: true, selected: false },
      { lastName: 'Santos', firstName: 'Maria', isDuplicate: true, selected: false },
      { lastName: 'Reyes', firstName: 'Paolo', isDuplicate: false, selected: true },
      { lastName: 'Reyes', firstName: 'Paolo', isDuplicate: true, selected: false },
    ]);
  });

  it('atomically bulk-creates checked Students with unique Scan Codes and rolls back on invalid input', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-02T07:30:00.000Z'));

    const { db, service } = makeTestService();
    const section = await service.createSection('Grade 10 - Rizal');
    const existing = await service.createStudent({
      sectionId: section.id,
      lastName: 'Alvarez',
      firstName: 'Ana',
    });

    const preview = service.parseBulkRosterInput(
      [
        'Ana Alvarez', // duplicate -> selected: false
        'Dela Cruz, Juan, LRN-001',
        'Santos, Maria',
      ].join('\n'),
      [existing],
    );

    // Edit compound name in preview before saving
    preview[1].lastName = 'Dela Cruz';

    const created = await service.bulkCreateStudents(section.id, preview);
    expect(created).toHaveLength(2);
    expect(created.map((s) => `${s.lastName}, ${s.firstName}`)).toEqual([
      'Dela Cruz, Juan',
      'Santos, Maria',
    ]);
    expect(created[0].studentId).toBe('LRN-001');
    expect(created[1].studentId).toBeUndefined();

    const allCodes = [existing.scanCode, ...created.map((s) => s.scanCode)];
    expect(new Set(allCodes).size).toBe(3);
    for (const code of allCodes) {
      expect(code).toMatch(SCAN_CODE_REGEX);
    }

    const roster = await service.listSectionStudents(section.id);
    expect(roster).toHaveLength(3);

    const settings = await db.settings.get('app');
    expect(settings?.lastDataMutationAt).toBe('2026-09-02T07:30:00.000Z');

    // Atomic validation failure: second row invalid -> zero new students added
    await expect(
      service.bulkCreateStudents(section.id, [
        { lastName: 'Bautista', firstName: 'Carlo', selected: true },
        { lastName: '   ', firstName: 'NoLastName', selected: true },
      ]),
    ).rejects.toThrow(/last name/i);

    expect(await service.listSectionStudents(section.id)).toHaveLength(3);

    await expect(
      service.bulkCreateStudents('missing-section', [
        { lastName: 'Bautista', firstName: 'Carlo' },
      ]),
    ).rejects.toThrow(/section/i);
  });

  it('regenerates a Student Scan Code by retiring the old code, avoiding all collisions, updating timestamps, and preserving history', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-03T08:00:00.000Z'));

    const { db, service } = makeTestService();
    const section = await service.createSection('Grade 10 - Rizal');

    const now = '2026-09-03T08:00:00.000Z';
    const targetId = crypto.randomUUID();
    await db.students.bulkAdd([
      {
        id: targetId,
        sectionId: section.id,
        lastName: 'Reyes',
        firstName: 'Paolo',
        scanCode: 'CHK:2222',
        retiredScanCodes: ['CHK:3333'],
        active: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: crypto.randomUUID(),
        sectionId: section.id,
        lastName: 'Cruz',
        firstName: 'Juan',
        scanCode: 'CHK:4444',
        retiredScanCodes: [],
        active: false,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const sessionId = crypto.randomUUID();
    const attendanceId = crypto.randomUUID();
    const passId = crypto.randomUUID();

    await db.classSessions.add({
      id: sessionId,
      sectionId: section.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
      lateGracePeriodMinutes: 5,
      overdueThresholdMinutes: 10,
      status: 'Closed',
      openedAt: '2026-09-01T07:55:00.000Z',
      closedAt: '2026-09-01T09:00:00.000Z',
    });

    await db.attendanceRecords.add({
      id: attendanceId,
      classSessionId: sessionId,
      studentId: targetId,
      status: 'Present',
      recordedAt: '2026-09-01T08:02:00.000Z',
      entryMethod: 'qr',
      updatedAt: '2026-09-01T08:02:00.000Z',
    });

    await db.hallPasses.add({
      id: passId,
      classSessionId: sessionId,
      studentId: targetId,
      reason: 'Restroom',
      timeOut: '2026-09-01T08:15:00.000Z',
      timeBack: '2026-09-01T08:20:00.000Z',
      status: 'Returned',
      entryMethod: 'qr',
      returnEntryMethod: 'qr',
      updatedAt: '2026-09-01T08:20:00.000Z',
    });

    // Force collision attempts: 2222 (current), 3333 (own retired), 4444 (inactive student), 5555 (free)
    const sequence = [0, 1, 2, 3];
    let idx = 0;
    vi.spyOn(crypto, 'getRandomValues').mockImplementation((arr) => {
      const view = arr as Uint32Array;
      const val = sequence[Math.min(idx++, sequence.length - 1)];
      view.fill(val);
      return arr;
    });

    vi.setSystemTime(new Date('2026-09-03T09:15:00.000Z'));
    const updated = await service.regenerateScanCode(targetId);

    expect(updated.scanCode).toBe('CHK:5555');
    expect(updated.retiredScanCodes).toEqual(['CHK:3333', 'CHK:2222']);
    expect(updated.updatedAt).toBe('2026-09-03T09:15:00.000Z');
    expect(idx).toBe(4);

    const settings = await db.settings.get('app');
    expect(settings?.lastDataMutationAt).toBe('2026-09-03T09:15:00.000Z');

    const attendance = await db.attendanceRecords.get(attendanceId);
    const pass = await db.hallPasses.get(passId);
    expect(attendance?.status).toBe('Present');
    expect(attendance?.studentId).toBe(targetId);
    expect(pass?.status).toBe('Returned');
    expect(pass?.studentId).toBe(targetId);

    await expect(service.regenerateScanCode('nonexistent-student')).rejects.toThrow(
      /student/i,
    );
  });
});
