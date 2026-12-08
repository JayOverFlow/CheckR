import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createCheckRDatabase,
  type CheckRDatabase,
} from '../src/db/database.ts';
import { createCheckRService } from '../src/service/index.ts';

const dbsToClose: CheckRDatabase[] = [];

function makeTestService() {
  const db = createCheckRDatabase(
    `checkr-hallpass-test-${crypto.randomUUID()}`,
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

describe('CheckR Hall Pass Service', () => {
  it('prompts for Pass Reason without writing on Hall Pass scan, then logs departure and auto-attendance for Unmarked/Absent Students', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { service } = makeTestService();
    const section = await service.createSection('Grade 10 - Rizal');

    const unmarked = await service.createStudent({
      sectionId: section.id,
      lastName: 'Reyes',
      firstName: 'Ana',
    });
    const absent = await service.createStudent({
      sectionId: section.id,
      lastName: 'Cruz',
      firstName: 'Ben',
    });
    const present = await service.createStudent({
      sectionId: section.id,
      lastName: 'Santos',
      firstName: 'Cara',
    });

    vi.setSystemTime(new Date(2026, 8, 1, 7, 55, 0));
    const session = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
      lateGracePeriodMinutes: 5,
      overdueThresholdMinutes: 10,
    });

    // Mark Ben Absent and Cara Present before Hall Pass scans
    const presentAt = new Date(2026, 8, 1, 8, 2, 0);
    vi.setSystemTime(presentAt);
    await service.recordManualAttendance({
      classSessionId: session.id,
      studentId: present.id,
      status: 'Present',
    });
    await service.recordManualAttendance({
      classSessionId: session.id,
      studentId: absent.id,
      status: 'Absent',
    });

    // Unmarked Ana scans in Hall Pass mode at 08:04 -> promptPassReason (auto Present), zero DB writes yet
    const anaOutAt = new Date(2026, 8, 1, 8, 4, 0);
    vi.setSystemTime(anaOutAt);
    const promptAna = await service.handleScan({
      rawPayload: unmarked.scanCode,
      classSessionId: session.id,
      mode: 'hallPass',
    });
    expect(promptAna).toMatchObject({
      outcome: 'promptPassReason',
      mode: 'hallPass',
      student: { id: unmarked.id },
      timeOut: anaOutAt.toISOString(),
      activeRestroomCount: 0,
      needsAutoAttendance: true,
      autoAttendanceStatus: 'Present',
    });

    expect(await service.listActiveHallPasses(session.id)).toHaveLength(0);
    const rosterBeforeConfirm = await service.getSessionRoster(session.id);
    expect(
      rosterBeforeConfirm.find((r) => r.student.id === unmarked.id)
        ?.attendanceRecord,
    ).toBeNull();

    // Confirm Ana's departure -> creates Active Hall Pass + Present AttendanceRecord
    const depAna = await service.confirmHallPassDeparture({
      classSessionId: session.id,
      studentId: unmarked.id,
      reason: 'Clinic',
      reasonNote: 'Headache',
      timeOut: anaOutAt,
      entryMethod: 'qr',
    });
    expect(depAna.hallPass.status).toBe('Active');
    expect(depAna.hallPass.reason).toBe('Clinic');
    expect(depAna.hallPass.reasonNote).toBe('Headache');
    expect(depAna.hallPass.timeOut).toBe(anaOutAt.toISOString());
    expect(depAna.hallPass.timeBack).toBeUndefined();
    expect(depAna.hallPass.entryMethod).toBe('qr');
    expect(depAna.autoAttendanceRecord?.status).toBe('Present');
    expect(depAna.autoAttendanceRecord?.entryMethod).toBe('qr');
    expect(depAna.undoToken).toBeTruthy();

    // Absent Ben scans at 08:08 (past grace) -> auto Late
    const benOutAt = new Date(2026, 8, 1, 8, 8, 0);
    vi.setSystemTime(benOutAt);
    const promptBen = await service.handleScan({
      rawPayload: absent.scanCode,
      classSessionId: session.id,
      mode: 'hallPass',
    });
    expect(promptBen).toMatchObject({
      outcome: 'promptPassReason',
      needsAutoAttendance: true,
      autoAttendanceStatus: 'Late',
    });

    const depBen = await service.confirmHallPassDeparture({
      classSessionId: session.id,
      studentId: absent.id,
      reason: 'Errand',
      timeOut: benOutAt,
      entryMethod: 'qr',
    });
    expect(depBen.autoAttendanceRecord?.status).toBe('Late');
    expect(depBen.previousAttendanceRecord?.status).toBe('Absent');

    // Already Present Cara scans at 08:10 -> needsAutoAttendance is false, Present preserved
    const caraOutAt = new Date(2026, 8, 1, 8, 10, 0);
    vi.setSystemTime(caraOutAt);
    const promptCara = await service.handleScan({
      rawPayload: present.scanCode,
      classSessionId: session.id,
      mode: 'hallPass',
    });
    expect(promptCara).toMatchObject({
      outcome: 'promptPassReason',
      needsAutoAttendance: false,
      autoAttendanceStatus: null,
    });
    const depCara = await service.confirmHallPassDeparture({
      classSessionId: session.id,
      studentId: present.id,
      reason: 'Office/Guidance',
      timeOut: caraOutAt,
      entryMethod: 'qr',
    });
    expect(depCara.autoAttendanceRecord).toBeNull();
    const rosterAfter = await service.getSessionRoster(session.id);
    const caraEntry = rosterAfter.find((r) => r.student.id === present.id);
    expect(caraEntry?.attendanceRecord?.status).toBe('Present');
    expect(caraEntry?.attendanceRecord?.recordedAt).toBe(
      presentAt.toISOString(),
    );
  });

  it('enforces max 1 Active Hall Pass per Student, tracks activeRestroomCount soft notice, and allows unlimited sequential passes', async () => {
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

    vi.setSystemTime(new Date(2026, 8, 1, 8, 0, 0));
    const session = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
    });

    // Ana goes out for Restroom
    const t1 = new Date(2026, 8, 1, 8, 5, 0);
    vi.setSystemTime(t1);
    await service.confirmHallPassDeparture({
      classSessionId: session.id,
      studentId: ana.id,
      reason: 'Restroom',
      timeOut: t1,
      entryMethod: 'qr',
    });

    // Concurrency guard: Ana cannot start a second Active Hall Pass simultaneously
    await expect(
      service.confirmHallPassDeparture({
        classSessionId: session.id,
        studentId: ana.id,
        reason: 'Errand',
        timeOut: new Date(2026, 8, 1, 8, 6, 0),
        entryMethod: 'manual',
      }),
    ).rejects.toThrow(/Active Hall Pass/i);

    // Ben scans -> soft notice shows activeRestroomCount: 1, still allowed (never hard-blocked)
    const t2 = new Date(2026, 8, 1, 8, 6, 30);
    vi.setSystemTime(t2);
    const promptBen = await service.handleScan({
      rawPayload: ben.scanCode,
      classSessionId: session.id,
      mode: 'hallPass',
    });
    expect(promptBen).toMatchObject({
      outcome: 'promptPassReason',
      activeRestroomCount: 1,
    });
    const benPass1 = await service.confirmHallPassDeparture({
      classSessionId: session.id,
      studentId: ben.id,
      reason: 'Restroom',
      timeOut: t2,
      entryMethod: 'qr',
    });

    // Return Ana, then Ana can take a second sequential pass in the same Class Session
    const t3 = new Date(2026, 8, 1, 8, 10, 0);
    vi.setSystemTime(t3);
    const anaReturn = await service.handleScan({
      rawPayload: ana.scanCode,
      classSessionId: session.id,
      mode: 'hallPass',
    });
    expect(anaReturn.outcome).toBe('logged');

    const t4 = new Date(2026, 8, 1, 8, 20, 0);
    vi.setSystemTime(t4);
    const promptAna2 = await service.handleScan({
      rawPayload: ana.scanCode,
      classSessionId: session.id,
      mode: 'hallPass',
    });
    expect(promptAna2).toMatchObject({
      outcome: 'promptPassReason',
      activeRestroomCount: 1, // Ben is still out for Restroom
    });
    const anaPass2 = await service.confirmHallPassDeparture({
      classSessionId: session.id,
      studentId: ana.id,
      reason: 'Clinic',
      timeOut: t4,
      entryMethod: 'qr',
    });

    const allPasses = await service.listSessionHallPasses(session.id);
    expect(allPasses).toHaveLength(3);
    expect(allPasses.map((p) => p.hallPass.id)).toContain(benPass1.hallPass.id);
    expect(allPasses.map((p) => p.hallPass.id)).toContain(anaPass2.hallPass.id);
  });

  it('guards early returns (< 30s) with promptEarlyReturn and logs immediate return at >= 30s', async () => {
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

    vi.setSystemTime(new Date(2026, 8, 1, 8, 0, 0));
    const session = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
    });

    // Ana leaves at 08:05:00
    const anaOut = new Date(2026, 8, 1, 8, 5, 0);
    vi.setSystemTime(anaOut);
    const depAna = await service.confirmHallPassDeparture({
      classSessionId: session.id,
      studentId: ana.id,
      reason: 'Restroom',
      timeOut: anaOut,
      entryMethod: 'qr',
    });

    // Scan Ana at 08:05:12 (12s elapsed < 30s) -> promptEarlyReturn, pass stays Active
    const earlyAt = new Date(2026, 8, 1, 8, 5, 12);
    vi.setSystemTime(earlyAt);
    const earlyResult = await service.handleScan({
      rawPayload: ana.scanCode,
      classSessionId: session.id,
      mode: 'hallPass',
    });
    expect(earlyResult).toMatchObject({
      outcome: 'promptEarlyReturn',
      mode: 'hallPass',
      student: { id: ana.id },
      hallPass: { id: depAna.hallPass.id, status: 'Active' },
      elapsedSeconds: 12,
    });
    expect(await service.listActiveHallPasses(session.id)).toHaveLength(1);

    // Confirm early return -> Returned with exact timeBack
    const confirmedAt = new Date(2026, 8, 1, 8, 5, 15);
    vi.setSystemTime(confirmedAt);
    const confirmed = await service.confirmEarlyHallPassReturn({
      hallPassId: depAna.hallPass.id,
    });
    expect(confirmed.hallPass.status).toBe('Returned');
    expect(confirmed.hallPass.timeBack).toBe(confirmedAt.toISOString());
    expect(confirmed.hallPass.returnEntryMethod).toBe('qr');
    expect(confirmed.undoToken).toBeTruthy();

    // Ben leaves at 08:06:00 and scans at 08:06:30 (exactly 30s) -> immediate Returned
    const benOut = new Date(2026, 8, 1, 8, 6, 0);
    vi.setSystemTime(benOut);
    await service.confirmHallPassDeparture({
      classSessionId: session.id,
      studentId: ben.id,
      reason: 'Errand',
      timeOut: benOut,
      entryMethod: 'qr',
    });

    const benBack = new Date(2026, 8, 1, 8, 6, 30);
    vi.setSystemTime(benBack);
    const immediateReturn = await service.handleScan({
      rawPayload: ben.scanCode,
      classSessionId: session.id,
      mode: 'hallPass',
    });
    expect(immediateReturn).toMatchObject({
      outcome: 'logged',
      mode: 'hallPass',
      kind: 'hallPassReturn',
      student: { id: ben.id },
      hallPass: {
        status: 'Returned',
        timeBack: benBack.toISOString(),
        returnEntryMethod: 'qr',
      },
    });

    // Manual 1-tap return also works
    const tManual = new Date(2026, 8, 1, 8, 10, 0);
    vi.setSystemTime(tManual);
    const anaSecond = await service.confirmHallPassDeparture({
      classSessionId: session.id,
      studentId: ana.id,
      reason: 'Other',
      reasonNote: 'Locker',
      timeOut: tManual,
      entryMethod: 'manual',
    });
    const tManualBack = new Date(2026, 8, 1, 8, 12, 0);
    vi.setSystemTime(tManualBack);
    const manualRet = await service.markHallPassReturned({
      hallPassId: anaSecond.hallPass.id,
    });
    expect(manualRet.hallPass.status).toBe('Returned');
    expect(manualRet.hallPass.returnEntryMethod).toBe('manual');
    expect(manualRet.hallPass.timeBack).toBe(tManualBack.toISOString());
  });

  it('reverts Hall Pass departures (including auto-created or prior Absent attendance) and Hall Pass returns via undoScanAction', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { service } = makeTestService();
    const section = await service.createSection('Grade 10 - Rizal');
    const unmarked = await service.createStudent({
      sectionId: section.id,
      lastName: 'Reyes',
      firstName: 'Ana',
    });
    const absent = await service.createStudent({
      sectionId: section.id,
      lastName: 'Cruz',
      firstName: 'Ben',
    });

    vi.setSystemTime(new Date(2026, 8, 1, 8, 0, 0));
    const session = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
    });

    const absentMarkedAt = new Date(2026, 8, 1, 8, 1, 0);
    vi.setSystemTime(absentMarkedAt);
    await service.recordManualAttendance({
      classSessionId: session.id,
      studentId: absent.id,
      status: 'Absent',
      note: 'Morning check',
    });

    // 1. Undo departure of Unmarked student -> deletes Hall Pass and removes auto-created AttendanceRecord
    const t1 = new Date(2026, 8, 1, 8, 2, 0);
    vi.setSystemTime(t1);
    const dep1 = await service.confirmHallPassDeparture({
      classSessionId: session.id,
      studentId: unmarked.id,
      reason: 'Restroom',
      timeOut: t1,
      entryMethod: 'qr',
    });
    expect(await service.listActiveHallPasses(session.id)).toHaveLength(1);
    expect((await service.getSessionRoster(session.id)).find((e) => e.student.id === unmarked.id)?.attendanceRecord?.status).toBe('Present');

    const undo1 = await service.undoScanAction(dep1.undoToken);
    expect(undo1).toEqual({
      reverted: true,
      classSessionId: session.id,
      studentId: unmarked.id,
    });
    expect(await service.listSessionHallPasses(session.id)).toHaveLength(0);
    expect((await service.getSessionRoster(session.id)).find((e) => e.student.id === unmarked.id)?.attendanceRecord).toBeNull();

    // 2. Undo departure of previously Absent student -> deletes Hall Pass and restores exact prior Absent record
    const t2 = new Date(2026, 8, 1, 8, 3, 0);
    vi.setSystemTime(t2);
    const dep2 = await service.confirmHallPassDeparture({
      classSessionId: session.id,
      studentId: absent.id,
      reason: 'Clinic',
      timeOut: t2,
      entryMethod: 'qr',
    });
    expect((await service.getSessionRoster(session.id)).find((e) => e.student.id === absent.id)?.attendanceRecord?.status).toBe('Present');

    await service.undoScanAction(dep2.undoToken);
    expect(await service.listSessionHallPasses(session.id)).toHaveLength(0);
    const restoredAbsent = (await service.getSessionRoster(session.id)).find(
      (e) => e.student.id === absent.id,
    )?.attendanceRecord;
    expect(restoredAbsent?.status).toBe('Absent');
    expect(restoredAbsent?.note).toBe('Morning check');
    expect(restoredAbsent?.recordedAt).toBe(absentMarkedAt.toISOString());

    // 3. Undo Hall Pass return -> reverts Returned -> Active with empty timeBack and returnEntryMethod
    const t3 = new Date(2026, 8, 1, 8, 10, 0);
    vi.setSystemTime(t3);
    await service.confirmHallPassDeparture({
      classSessionId: session.id,
      studentId: unmarked.id,
      reason: 'Errand',
      timeOut: t3,
      entryMethod: 'qr',
    });

    const tReturn = new Date(2026, 8, 1, 8, 12, 0);
    vi.setSystemTime(tReturn);
    const ret = await service.handleScan({
      rawPayload: unmarked.scanCode,
      classSessionId: session.id,
      mode: 'hallPass',
    });
    expect(ret.outcome).toBe('logged');
    if (ret.outcome !== 'logged') return;

    await service.undoScanAction(ret.undoToken);
    const activeAfterUndo = await service.listActiveHallPasses(session.id);
    expect(activeAfterUndo).toHaveLength(1);
    expect(activeAfterUndo[0].hallPass.status).toBe('Active');
    expect(activeAfterUndo[0].hallPass.timeBack).toBeUndefined();
    expect(activeAfterUndo[0].hallPass.returnEntryMethod).toBeUndefined();
  });

  it('evaluates derived Overdue threshold (> overdueThresholdMinutes) for both Active and Returned Hall Passes', async () => {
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

    vi.setSystemTime(new Date(2026, 8, 1, 8, 0, 0));
    const session = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
      overdueThresholdMinutes: 10,
    });

    const outAt = new Date(2026, 8, 1, 8, 5, 0);
    await service.confirmHallPassDeparture({
      classSessionId: session.id,
      studentId: ana.id,
      reason: 'Restroom',
      timeOut: outAt,
      entryMethod: 'qr',
    });
    await service.confirmHallPassDeparture({
      classSessionId: session.id,
      studentId: ben.id,
      reason: 'Clinic',
      timeOut: outAt,
      entryMethod: 'qr',
    });

    // At exactly 10m 00s (08:15:00.000) -> NOT Overdue
    const exactBoundary = new Date(2026, 8, 1, 8, 15, 0, 0);
    const atBoundary = await service.listActiveHallPasses(
      session.id,
      exactBoundary,
    );
    expect(atBoundary).toHaveLength(2);
    expect(atBoundary[0].elapsedSeconds).toBe(600);
    expect(atBoundary[0].isOverdue).toBe(false);

    // At 10m 00.001s -> Overdue!
    const pastBoundary = new Date(2026, 8, 1, 8, 15, 0, 1);
    const pastList = await service.listActiveHallPasses(
      session.id,
      pastBoundary,
    );
    expect(pastList[0].isOverdue).toBe(true);

    // Ben returns within threshold (8m); Ana returns past threshold (11m) -> Returned preserves derived isOverdue
    await service.markHallPassReturned({
      hallPassId: ben.id ? pastList.find((p) => p.student.id === ben.id)!.hallPass.id : '',
      now: new Date(2026, 8, 1, 8, 13, 0),
    });
    await service.markHallPassReturned({
      hallPassId: pastList.find((p) => p.student.id === ana.id)!.hallPass.id,
      now: new Date(2026, 8, 1, 8, 16, 0),
    });

    const all = await service.listSessionHallPasses(session.id);
    const anaView = all.find((p) => p.student.id === ana.id)!;
    const benView = all.find((p) => p.student.id === ben.id)!;
    expect(anaView.elapsedSeconds).toBe(660);
    expect(anaView.isOverdue).toBe(true);
    expect(benView.elapsedSeconds).toBe(480);
    expect(benView.isOverdue).toBe(false);
  });

  it('resolves open Hall Passes on Class Session close per pass (returnNow vs unreturned without fabricating timestamps)', async () => {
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

    vi.setSystemTime(new Date(2026, 8, 1, 8, 0, 0));
    const session = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
    });

    const p1 = await service.confirmHallPassDeparture({
      classSessionId: session.id,
      studentId: ana.id,
      reason: 'Restroom',
      timeOut: new Date(2026, 8, 1, 8, 45, 0),
      entryMethod: 'qr',
    });
    const p2 = await service.confirmHallPassDeparture({
      classSessionId: session.id,
      studentId: ben.id,
      reason: 'Clinic',
      timeOut: new Date(2026, 8, 1, 8, 50, 0),
      entryMethod: 'manual',
    });

    const openForClose = await service.listActiveHallPasses(session.id);
    expect(openForClose.map((p) => p.hallPass.id)).toEqual([
      p1.hallPass.id,
      p2.hallPass.id,
    ]);

    const closeAt = new Date(2026, 8, 1, 9, 0, 0);
    vi.setSystemTime(closeAt);
    const closed = await service.closeClassSession(session.id, {
      now: closeAt,
      passResolutions: {
        [p1.hallPass.id]: 'returnNow',
        [p2.hallPass.id]: 'unreturned',
      },
    });
    expect(closed.status).toBe('Closed');
    expect(closed.closedAt).toBe(closeAt.toISOString());

    expect(await service.listActiveHallPasses(session.id)).toHaveLength(0);
    const sessionPasses = await service.listSessionHallPasses(session.id);
    const anaPass = sessionPasses.find((p) => p.hallPass.id === p1.hallPass.id)!;
    const benPass = sessionPasses.find((p) => p.hallPass.id === p2.hallPass.id)!;

    expect(anaPass.hallPass.status).toBe('Returned');
    expect(anaPass.hallPass.timeBack).toBe(closeAt.toISOString());
    expect(benPass.hallPass.status).toBe('Unreturned');
    expect(benPass.hallPass.timeBack).toBeUndefined();
    expect(benPass.hallPass.returnEntryMethod).toBeUndefined();
  });

  it('supports post-close Hall Pass edits (including filling forgotten Time Back) and deletions on Closed Class Sessions', async () => {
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

    vi.setSystemTime(new Date(2026, 8, 1, 8, 0, 0));
    const session = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
      overdueThresholdMinutes: 10,
    });

    const p1 = await service.confirmHallPassDeparture({
      classSessionId: session.id,
      studentId: ana.id,
      reason: 'Other',
      reasonNote: 'Library',
      timeOut: new Date(2026, 8, 1, 8, 30, 0),
      entryMethod: 'qr',
    });
    const p2 = await service.confirmHallPassDeparture({
      classSessionId: session.id,
      studentId: ben.id,
      reason: 'Errand',
      timeOut: new Date(2026, 8, 1, 8, 40, 0),
      entryMethod: 'manual',
    });

    const closeAt = new Date(2026, 8, 1, 9, 0, 0);
    await service.closeClassSession(session.id, {
      now: closeAt,
      passResolutions: {
        [p1.hallPass.id]: 'unreturned',
        [p2.hallPass.id]: 'unreturned',
      },
    });

    // Post-close edit: fill forgotten timeBack on p1 -> transitions Unreturned -> Returned
    const postEditAt = new Date(2026, 8, 1, 14, 0, 0);
    vi.setSystemTime(postEditAt);
    const forgottenReturnTime = new Date(2026, 8, 1, 8, 42, 0).toISOString();
    const edited = await service.updateHallPass(p1.hallPass.id, {
      reason: 'Office/Guidance',
      reasonNote: 'Counselor check-in',
      timeBack: forgottenReturnTime,
    });
    expect(edited.status).toBe('Returned');
    expect(edited.reason).toBe('Office/Guidance');
    expect(edited.reasonNote).toBe('Counselor check-in');
    expect(edited.timeBack).toBe(forgottenReturnTime);
    expect(edited.returnEntryMethod).toBe('manual');
    expect(edited.updatedAt).toBe(postEditAt.toISOString());

    // Reject timeBack earlier than timeOut
    await expect(
      service.updateHallPass(p1.hallPass.id, {
        timeBack: new Date(2026, 8, 1, 8, 25, 0).toISOString(),
      }),
    ).rejects.toThrow(/time back/i);

    // Post-close delete of p2
    await service.deleteHallPass(p2.hallPass.id);
    const remaining = await service.listSessionHallPasses(session.id);
    expect(remaining.map((p) => p.hallPass.id)).toEqual([p1.hallPass.id]);
    expect(remaining[0].elapsedSeconds).toBe(720); // 12 min
    expect(remaining[0].isOverdue).toBe(true);
  });
});
