import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createCheckRDatabase,
  type CheckRDatabase,
} from '../src/db/database.ts';
import { createCheckRService } from '../src/service/index.ts';

const dbsToClose: CheckRDatabase[] = [];

function makeTestService() {
  const db = createCheckRDatabase(
    `checkr-scanner-test-${crypto.randomUUID()}`,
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

describe('CheckR Scanner Service', () => {
  it('rejects non-matching QR payloads and unknown or retired Scan Codes as unrecognized', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 8, 1, 8, 0, 0));

    const { service } = makeTestService();
    const section = await service.createSection('Grade 10 - Rizal');
    const student = await service.createStudent({
      sectionId: section.id,
      lastName: 'Reyes',
      firstName: 'Ana',
    });
    const oldCode = student.scanCode;
    await service.regenerateScanCode(student.id);

    const session = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
    });

    // Invalid format (missing CHK: prefix / ambiguous chars 0, 1, I, L, O)
    const badFormat = await service.handleScan({
      rawPayload: 'https://example.com',
      classSessionId: session.id,
      mode: 'attendance',
      now: new Date(2026, 8, 1, 8, 0, 0),
    });
    expect(badFormat).toMatchObject({
      outcome: 'unrecognized',
      reason: 'invalidFormat',
    });

    // Ambiguous alphabet character 'O' or '1' should fail SCAN_CODE_REGEX after cooldown
    const ambiguous = await service.handleScan({
      rawPayload: 'CHK:AB1O',
      classSessionId: session.id,
      mode: 'attendance',
      now: new Date(2026, 8, 1, 8, 0, 4),
    });
    expect(ambiguous).toMatchObject({
      outcome: 'unrecognized',
      reason: 'invalidFormat',
    });

    // Retired Scan Code must be rejected
    const retiredResult = await service.handleScan({
      rawPayload: oldCode,
      classSessionId: session.id,
      mode: 'attendance',
      now: new Date(2026, 8, 1, 8, 0, 8),
    });
    expect(retiredResult).toMatchObject({
      outcome: 'unrecognized',
      reason: 'unknownOrRetired',
    });

    // Well-formed but unassigned Scan Code must be rejected
    const unknownCode = oldCode === 'CHK:2222' ? 'CHK:3333' : 'CHK:2222';
    const unknownResult = await service.handleScan({
      rawPayload: unknownCode,
      classSessionId: session.id,
      mode: 'attendance',
      now: new Date(2026, 8, 1, 8, 0, 12),
    });
    expect(unknownResult).toMatchObject({
      outcome: 'unrecognized',
      reason: 'unknownOrRetired',
    });
  });

  it('logs Attendance with Present/Late classification and supports manual override', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { service } = makeTestService();
    const section = await service.createSection('Grade 10 - Rizal');
    const ana = await service.createStudent({
      sectionId: section.id,
      lastName: 'Reyes',
      firstName: 'Ana',
    });
    const ben = await service.createStudent({
      sectionId: section.id,
      lastName: 'Cruz',
      firstName: 'Ben',
    });
    const cara = await service.createStudent({
      sectionId: section.id,
      lastName: 'Santos',
      firstName: 'Cara',
    });

    const session = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
      lateGracePeriodMinutes: 5,
    });

    // At 08:05:00 -> Present
    const onTimeInstant = new Date(2026, 8, 1, 8, 5, 0);
    vi.setSystemTime(onTimeInstant);
    const r1 = await service.handleScan({
      rawPayload: ana.scanCode,
      classSessionId: session.id,
      mode: 'attendance',
    });
    expect(r1.outcome).toBe('logged');
    if (r1.outcome === 'logged') {
      expect(r1.record.status).toBe('Present');
      expect(r1.record.entryMethod).toBe('qr');
      expect(r1.record.recordedAt).toBe(onTimeInstant.toISOString());
      expect(r1.undoToken).toBeTruthy();
    }

    // At 08:05:01 -> Late
    const lateInstant = new Date(2026, 8, 1, 8, 5, 1);
    vi.setSystemTime(lateInstant);
    const r2 = await service.handleScan({
      rawPayload: ben.scanCode,
      classSessionId: session.id,
      mode: 'attendance',
    });
    expect(r2.outcome).toBe('logged');
    if (r2.outcome === 'logged') {
      expect(r2.record.status).toBe('Late');
      expect(r2.record.entryMethod).toBe('qr');
      expect(r2.record.recordedAt).toBe(lateInstant.toISOString());
    }

    // At 08:10:00 with attendanceOverride: 'Present' -> Present
    const overrideInstant = new Date(2026, 8, 1, 8, 10, 0);
    vi.setSystemTime(overrideInstant);
    const r3 = await service.handleScan({
      rawPayload: cara.scanCode,
      classSessionId: session.id,
      mode: 'attendance',
      attendanceOverride: 'Present',
    });
    expect(r3.outcome).toBe('logged');
    if (r3.outcome === 'logged') {
      expect(r3.record.status).toBe('Present');
    }
  });

  it('treats duplicate Attendance scans as a safe no-op and never downgrades Present to Late', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { service } = makeTestService();
    const section = await service.createSection('Grade 10 - Rizal');
    const ana = await service.createStudent({
      sectionId: section.id,
      lastName: 'Reyes',
      firstName: 'Ana',
    });

    const session = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
      lateGracePeriodMinutes: 5,
    });

    const firstInstant = new Date(2026, 8, 1, 8, 1, 0);
    vi.setSystemTime(firstInstant);
    const first = await service.handleScan({
      rawPayload: ana.scanCode,
      classSessionId: session.id,
      mode: 'attendance',
    });
    expect(first.outcome).toBe('logged');

    // Scan again 10 minutes later (past grace period, with Late override too) -> duplicate, remains Present
    vi.setSystemTime(new Date(2026, 8, 1, 8, 11, 0));
    const dup = await service.handleScan({
      rawPayload: ana.scanCode,
      classSessionId: session.id,
      mode: 'attendance',
      attendanceOverride: 'Late',
    });
    expect(dup.outcome).toBe('duplicate');
    if (dup.outcome === 'duplicate') {
      expect(dup.existingRecord.status).toBe('Present');
      expect(dup.existingRecord.recordedAt).toBe(firstInstant.toISOString());
    }

    const roster = await service.getSessionRoster(session.id);
    expect(roster).toHaveLength(1);
    expect(roster[0].attendanceRecord?.status).toBe('Present');
    expect(roster[0].attendanceRecord?.recordedAt).toBe(
      firstInstant.toISOString(),
    );
  });

  it('rejects wrong-Section scans naming the Student actual Section without logging attendance', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 8, 1, 8, 0, 0));

    const { service } = makeTestService();
    const rizal = await service.createSection('Grade 10 - Rizal');
    const bonifacio = await service.createSection('Grade 10 - Bonifacio');
    const guest = await service.createStudent({
      sectionId: bonifacio.id,
      lastName: 'Luna',
      firstName: 'Juan',
    });

    const session = await service.openClassSession({
      sectionId: rizal.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
    });

    const res = await service.handleScan({
      rawPayload: guest.scanCode,
      classSessionId: session.id,
      mode: 'attendance',
    });
    expect(res).toMatchObject({
      outcome: 'wrongSection',
      actualSectionName: 'Grade 10 - Bonifacio',
      student: { id: guest.id },
    });

    const roster = await service.getSessionRoster(session.id);
    expect(roster).toHaveLength(0);
  });

  it('enforces 3-second per-Student and unrecognized-QR cooldowns while allowing other Students immediately', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { service } = makeTestService();
    const section = await service.createSection('Grade 10 - Rizal');
    const ana = await service.createStudent({
      sectionId: section.id,
      lastName: 'Reyes',
      firstName: 'Ana',
    });
    const ben = await service.createStudent({
      sectionId: section.id,
      lastName: 'Cruz',
      firstName: 'Ben',
    });

    const session = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
    });

    // t=0: Ana scans -> logged
    vi.setSystemTime(new Date(2026, 8, 1, 8, 0, 0, 0));
    const rAna1 = await service.handleScan({
      rawPayload: ana.scanCode,
      classSessionId: session.id,
      mode: 'attendance',
    });
    expect(rAna1.outcome).toBe('logged');

    // t=1.5s: Ana scans again -> cooldown
    vi.setSystemTime(new Date(2026, 8, 1, 8, 0, 1, 500));
    const rAnaCooldown = await service.handleScan({
      rawPayload: ana.scanCode,
      classSessionId: session.id,
      mode: 'attendance',
    });
    expect(rAnaCooldown).toMatchObject({
      outcome: 'cooldown',
      cooldownType: 'student',
      student: { id: ana.id },
    });

    // t=1.6s: Ben scans immediately -> NOT blocked by Ana's cooldown!
    vi.setSystemTime(new Date(2026, 8, 1, 8, 0, 1, 600));
    const rBen = await service.handleScan({
      rawPayload: ben.scanCode,
      classSessionId: session.id,
      mode: 'attendance',
    });
    expect(rBen.outcome).toBe('logged');

    // t=3.0s: Ana's 3-second cooldown has elapsed -> duplicate notice
    vi.setSystemTime(new Date(2026, 8, 1, 8, 0, 3, 0));
    const rAnaAfterCooldown = await service.handleScan({
      rawPayload: ana.scanCode,
      classSessionId: session.id,
      mode: 'attendance',
    });
    expect(rAnaAfterCooldown.outcome).toBe('duplicate');

    // Unrecognized QR cooldown: t=5.0s unrecognized, t=6.5s cooldown, t=8.0s unrecognized again
    vi.setSystemTime(new Date(2026, 8, 1, 8, 0, 5, 0));
    const bad1 = await service.handleScan({
      rawPayload: 'BAD-QR',
      classSessionId: session.id,
      mode: 'attendance',
    });
    expect(bad1.outcome).toBe('unrecognized');

    vi.setSystemTime(new Date(2026, 8, 1, 8, 0, 6, 500));
    const badCooldown = await service.handleScan({
      rawPayload: 'BAD-QR',
      classSessionId: session.id,
      mode: 'attendance',
    });
    expect(badCooldown).toMatchObject({
      outcome: 'cooldown',
      cooldownType: 'unrecognized',
    });

    vi.setSystemTime(new Date(2026, 8, 1, 8, 0, 8, 0));
    const bad2 = await service.handleScan({
      rawPayload: 'BAD-QR',
      classSessionId: session.id,
      mode: 'attendance',
    });
    expect(bad2.outcome).toBe('unrecognized');
  });

  it('reverts a logged Attendance scan via undoScanAction', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 8, 1, 8, 0, 0));

    const { service } = makeTestService();
    const section = await service.createSection('Grade 10 - Rizal');
    const ana = await service.createStudent({
      sectionId: section.id,
      lastName: 'Reyes',
      firstName: 'Ana',
    });
    const session = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
    });

    const scanResult = await service.handleScan({
      rawPayload: ana.scanCode,
      classSessionId: session.id,
      mode: 'attendance',
    });
    expect(scanResult.outcome).toBe('logged');
    if (scanResult.outcome !== 'logged') return;

    const rosterBeforeUndo = await service.getSessionRoster(session.id);
    expect(rosterBeforeUndo[0].attendanceRecord?.status).toBe('Present');

    const undoResult = await service.undoScanAction(scanResult.undoToken);
    expect(undoResult).toEqual({
      reverted: true,
      classSessionId: session.id,
      studentId: ana.id,
    });

    const rosterAfterUndo = await service.getSessionRoster(session.id);
    expect(rosterAfterUndo[0].attendanceRecord).toBeNull();

    // Second undo with the same token is a safe no-op
    const secondUndo = await service.undoScanAction(scanResult.undoToken);
    expect(secondUndo).toEqual({ reverted: false });
  });

  it('rejects handleScan against a Closed Class Session without recording anything', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 8, 1, 8, 0, 0));

    const { service } = makeTestService();
    const section = await service.createSection('Grade 10 - Rizal');
    const ana = await service.createStudent({
      sectionId: section.id,
      lastName: 'Reyes',
      firstName: 'Ana',
    });
    const session = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
    });

    await service.closeClassSession(session.id, {
      now: new Date(2026, 8, 1, 9, 0, 0),
    });

    await expect(
      service.handleScan({
        rawPayload: ana.scanCode,
        classSessionId: session.id,
        mode: 'attendance',
        now: new Date(2026, 8, 1, 9, 5, 0),
      }),
    ).rejects.toThrow(/closed/i);

    await expect(
      service.handleScan({
        rawPayload: ana.scanCode,
        classSessionId: session.id,
        mode: 'hallPass',
        now: new Date(2026, 8, 1, 9, 6, 0),
      }),
    ).rejects.toThrow(/closed/i);

    expect(await service.listSessionHallPasses(session.id)).toHaveLength(0);
  });
});
