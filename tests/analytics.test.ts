import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createCheckRDatabase,
  type CheckRDatabase,
} from '../src/db/database.ts';
import {
  createCheckRService,
  getPeriodBounds,
  stepMonth,
  stepWeek,
} from '../src/service/index.ts';

const dbsToClose: CheckRDatabase[] = [];

function makeTestService() {
  const db = createCheckRDatabase(
    `checkr-analytics-test-${crypto.randomUUID()}`,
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

describe('CheckR Analytics Service', () => {
  it('computes Monday–Friday school week bounds, Month bounds, custom bounds, and stepping without UTC drift', () => {
    // Wednesday 2026-09-09 -> Monday 2026-09-07 .. Friday 2026-09-11
    const wedBounds = getPeriodBounds({
      kind: 'week',
      referenceDate: '2026-09-09',
    });
    expect(wedBounds).toMatchObject({
      kind: 'week',
      startDate: '2026-09-07',
      endDate: '2026-09-11',
      slug: '2026-09-07_to_2026-09-11',
    });

    // Sunday 2026-09-13 still maps to Mon 2026-09-07 .. Fri 2026-09-11
    const sunBounds = getPeriodBounds({
      kind: 'week',
      referenceDate: '2026-09-13',
    });
    expect(sunBounds.startDate).toBe('2026-09-07');
    expect(sunBounds.endDate).toBe('2026-09-11');

    // Stepping week backward/forward across month boundary
    const prevRef = stepWeek('2026-09-01', -1);
    expect(getPeriodBounds({ kind: 'week', referenceDate: prevRef })).toMatchObject({
      startDate: '2026-08-24',
      endDate: '2026-08-28',
    });
    const nextRef = stepWeek('2026-09-29', 1);
    expect(getPeriodBounds({ kind: 'week', referenceDate: nextRef })).toMatchObject({
      startDate: '2026-10-05',
      endDate: '2026-10-09',
    });

    // Month bounds including leap-year February and year rollover
    expect(
      getPeriodBounds({ kind: 'month', year: 2024, month: 2 }),
    ).toMatchObject({
      kind: 'month',
      startDate: '2024-02-01',
      endDate: '2024-02-29',
      slug: '2024-02',
    });
    expect(stepMonth(2026, 1, -1)).toEqual({ year: 2025, month: 12 });
    expect(stepMonth(2026, 12, 1)).toEqual({ year: 2027, month: 1 });

    // All-time bounds
    expect(getPeriodBounds({ kind: 'all' })).toMatchObject({
      kind: 'all',
      startDate: null,
      endDate: null,
      slug: 'all-time',
    });

    // Custom bounds: single day, multi-day, multi-month, cross-year, inverted, invalid
    expect(
      getPeriodBounds({
        kind: 'custom',
        startDate: '2026-09-09',
        endDate: '2026-09-09',
      }),
    ).toEqual({
      kind: 'custom',
      startDate: '2026-09-09',
      endDate: '2026-09-09',
      slug: '2026-09-09',
      label: 'Sep 9, 2026',
    });

    expect(
      getPeriodBounds({
        kind: 'custom',
        startDate: '2026-09-07',
        endDate: '2026-09-09',
      }),
    ).toEqual({
      kind: 'custom',
      startDate: '2026-09-07',
      endDate: '2026-09-09',
      slug: '2026-09-07_to_2026-09-09',
      label: 'Sep 7 – Sep 9, 2026',
    });

    expect(
      getPeriodBounds({
        kind: 'custom',
        startDate: '2026-12-28',
        endDate: '2027-01-05',
      }),
    ).toEqual({
      kind: 'custom',
      startDate: '2026-12-28',
      endDate: '2027-01-05',
      slug: '2026-12-28_to_2027-01-05',
      label: 'Dec 28, 2026 – Jan 5, 2027',
    });

    expect(
      getPeriodBounds({
        kind: 'custom',
        startDate: '2026-11-15',
        endDate: '2026-09-01',
      }),
    ).toEqual({
      kind: 'custom',
      startDate: '2026-09-01',
      endDate: '2026-11-15',
      slug: '2026-09-01_to_2026-11-15',
      label: 'Sep 1 – Nov 15, 2026',
    });

    expect(() =>
      getPeriodBounds({
        kind: 'custom',
        startDate: '2026-02-30',
        endDate: '2026-03-01',
      }),
    ).toThrow();
  });

  it('computes attendance KPIs and rate excluding Unmarked and Excused across Week, Month, and All Time', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { service } = makeTestService();

    const sectionA = await service.createSection('Grade 10 - Rizal');
    const sectionB = await service.createSection('Grade 10 - Bonifacio');

    const ana = await service.createStudent({
      sectionId: sectionA.id,
      lastName: 'Reyes',
      firstName: 'Ana',
    });
    const ben = await service.createStudent({
      sectionId: sectionA.id,
      lastName: 'Cruz',
      firstName: 'Ben',
    });
    const cara = await service.createStudent({
      sectionId: sectionA.id,
      lastName: 'Santos',
      firstName: 'Cara',
    });
    await service.createStudent({
      sectionId: sectionA.id,
      lastName: 'Lim',
      firstName: 'Dave',
    });
    const otherSectionStudent = await service.createStudent({
      sectionId: sectionB.id,
      lastName: 'Tan',
      firstName: 'Eli',
    });

    // Week 1: Mon 2026-09-07 (Closed session)
    vi.setSystemTime(new Date(2026, 8, 7, 7, 55, 0));
    const monSession = await service.openClassSession({
      sectionId: sectionA.id,
      date: '2026-09-07',
      scheduledStartTime: '08:00',
      label: 'Mon',
    });
    await service.recordManualAttendance({
      classSessionId: monSession.id,
      studentId: ana.id,
      status: 'Present',
      now: new Date(2026, 8, 7, 8, 1, 0),
    });
    await service.recordManualAttendance({
      classSessionId: monSession.id,
      studentId: ben.id,
      status: 'Late',
      now: new Date(2026, 8, 7, 8, 8, 0),
    });
    await service.recordManualAttendance({
      classSessionId: monSession.id,
      studentId: cara.id,
      status: 'Excused',
      now: new Date(2026, 8, 7, 8, 10, 0),
    });
    // Dave unmarked -> becomes Absent at close
    await service.closeClassSession(monSession.id, {
      now: new Date(2026, 8, 7, 8, 50, 0),
    });

    // Week 1: Tue 2026-09-08 (Open session -> 2 unmarked excluded from rate)
    const tueSession = await service.openClassSession({
      sectionId: sectionA.id,
      date: '2026-09-08',
      scheduledStartTime: '08:00',
      label: 'Tue',
      now: new Date(2026, 8, 8, 7, 55, 0),
    });
    await service.recordManualAttendance({
      classSessionId: tueSession.id,
      studentId: ana.id,
      status: 'Present',
      now: new Date(2026, 8, 8, 8, 0, 0),
    });
    await service.recordManualAttendance({
      classSessionId: tueSession.id,
      studentId: ben.id,
      status: 'Excused',
      now: new Date(2026, 8, 8, 8, 2, 0),
    });

    // Saturday 2026-09-12 -> outside Mon-Fri week, inside Sept month
    const satSession = await service.openClassSession({
      sectionId: sectionA.id,
      date: '2026-09-12',
      scheduledStartTime: '09:00',
      label: 'Saturday Make-up',
      now: new Date(2026, 8, 12, 8, 55, 0),
    });
    await service.recordManualAttendance({
      classSessionId: satSession.id,
      studentId: ana.id,
      status: 'Present',
      now: new Date(2026, 8, 12, 9, 0, 0),
    });

    // Prior month 2026-08-31 session + Section B session (should not leak)
    const augSession = await service.openClassSession({
      sectionId: sectionA.id,
      date: '2026-08-31',
      scheduledStartTime: '08:00',
      now: new Date(2026, 7, 31, 8, 0, 0),
    });
    await service.closeClassSession(augSession.id, {
      now: new Date(2026, 7, 31, 8, 30, 0),
    });

    const otherSession = await service.openClassSession({
      sectionId: sectionB.id,
      date: '2026-09-07',
      scheduledStartTime: '08:00',
      now: new Date(2026, 8, 7, 8, 0, 0),
    });
    await service.recordManualAttendance({
      classSessionId: otherSession.id,
      studentId: otherSectionStudent.id,
      status: 'Present',
      now: new Date(2026, 8, 7, 8, 0, 0),
    });

    // Week query: Mon + Tue only -> Present=2, Late=1, Absent=1, Excused=2, Unmarked=2
    // Rate = (2 + 1) / (2 + 1 + 1) = 3/4 = 0.75
    const weekAnalytics = await service.getSectionAnalytics({
      sectionId: sectionA.id,
      period: { kind: 'week', referenceDate: '2026-09-09' },
    });
    expect(weekAnalytics.attendance).toEqual({
      sessionsHeld: 2,
      presentCount: 2,
      lateCount: 1,
      absentCount: 1,
      excusedCount: 2,
      unmarkedCount: 2,
      attendanceRate: 0.75,
    });

    // Month query: Mon + Tue + Sat -> Present=3, Late=1, Absent=1, Excused=2, Unmarked=5
    const monthAnalytics = await service.getSectionAnalytics({
      sectionId: sectionA.id,
      period: { kind: 'month', year: 2026, month: 9 },
    });
    expect(monthAnalytics.attendance).toEqual({
      sessionsHeld: 3,
      presentCount: 3,
      lateCount: 1,
      absentCount: 1,
      excusedCount: 2,
      unmarkedCount: 5,
      attendanceRate: 0.8,
    });

    // All-time query: includes Aug (4 Absent from close) -> Present=3, Late=1, Absent=5 -> 4/9
    const allAnalytics = await service.getSectionAnalytics({
      sectionId: sectionA.id,
      period: { kind: 'all' },
    });
    expect(allAnalytics.attendance.sessionsHeld).toBe(4);
    expect(allAnalytics.attendance.absentCount).toBe(5);
    expect(allAnalytics.attendance.attendanceRate).toBeCloseTo(4 / 9, 6);

    // Future empty week -> null attendanceRate
    const emptyWeek = await service.getSectionAnalytics({
      sectionId: sectionA.id,
      period: { kind: 'week', referenceDate: '2026-10-05' },
    });
    expect(emptyWeek.attendance).toEqual({
      sessionsHeld: 0,
      presentCount: 0,
      lateCount: 0,
      absentCount: 0,
      excusedCount: 0,
      unmarkedCount: 0,
      attendanceRate: null,
    });
  });

  it('computes Hall Pass KPIs and retains Inactive Students only when they have records in the period', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { service } = makeTestService();

    const section = await service.createSection('Grade 10 - Rizal');
    const activeStudent = await service.createStudent({
      sectionId: section.id,
      lastName: 'Reyes',
      firstName: 'Ana',
    });
    const inactiveWithRecords = await service.createStudent({
      sectionId: section.id,
      lastName: 'Cruz',
      firstName: 'Ben',
    });
    const inactiveWithoutRecords = await service.createStudent({
      sectionId: section.id,
      lastName: 'Mendoza',
      firstName: 'Zoe',
    });
    await service.setStudentActive(inactiveWithoutRecords.id, false);

    // Week 1 session (Mon 2026-09-07, passTimeLimit = 10 min)
    const session = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-07',
      scheduledStartTime: '08:00',
      passTimeLimitMinutes: 10,
      now: new Date(2026, 8, 7, 7, 55, 0),
    });

    // Pass 1: Ana Restroom, 4 min (Returned, not Over Time)
    await service.confirmHallPassDeparture({
      classSessionId: session.id,
      studentId: activeStudent.id,
      reason: 'Restroom',
      timeOut: new Date(2026, 8, 7, 8, 5, 0),
      entryMethod: 'qr',
    });
    await service.handleScan({
      rawPayload: activeStudent.scanCode,
      classSessionId: session.id,
      mode: 'hallPass',
      now: new Date(2026, 8, 7, 8, 9, 0),
    });

    // Pass 2: Ben Clinic, 14 min (Returned, Over Time > 10m)
    const benPass = await service.confirmHallPassDeparture({
      classSessionId: session.id,
      studentId: inactiveWithRecords.id,
      reason: 'Clinic',
      timeOut: new Date(2026, 8, 7, 8, 10, 0),
      entryMethod: 'manual',
    });
    await service.markHallPassReturned({
      hallPassId: benPass.hallPass.id,
      now: new Date(2026, 8, 7, 8, 24, 0),
      entryMethod: 'manual',
    });

    // Pass 3: Ana Errand, still Active -> check at 08:40 (15m elapsed -> Over Time)
    await service.confirmHallPassDeparture({
      classSessionId: session.id,
      studentId: activeStudent.id,
      reason: 'Errand',
      timeOut: new Date(2026, 8, 7, 8, 25, 0),
      entryMethod: 'qr',
    });

    // Deactivate Ben AFTER recording in Week 1
    await service.setStudentActive(inactiveWithRecords.id, false);

    // Check analytics while session is still Open at 08:40
    const openAnalytics = await service.getSectionAnalytics({
      sectionId: section.id,
      period: { kind: 'week', referenceDate: '2026-09-07' },
      now: new Date(2026, 8, 7, 8, 40, 0),
    });

    expect(openAnalytics.hallPasses).toEqual({
      totalPasses: 3,
      returnedCount: 2,
      activeCount: 1,
      unreturnedCount: 0,
      overTimeCount: 2,
      averageDurationMinutes: 9,
      reasonBreakdown: {
        Restroom: 1,
        Clinic: 1,
        Errand: 1,
        'Office/Guidance': 0,
        Other: 0,
      },
    });

    // Retained students: Ben (inactive with records) + Ana (active), NOT Zoe (inactive with 0 records)
    expect(openAnalytics.studentSummaries.map((s) => s.student.id)).toEqual([
      inactiveWithRecords.id,
      activeStudent.id,
    ]);
    expect(openAnalytics.studentSummaries[0].student.active).toBe(false);

    // Close session leaving Ana's Errand pass Unreturned
    await service.closeClassSession(session.id, {
      now: new Date(2026, 8, 7, 8, 50, 0),
    });
    const closedAnalytics = await service.getSectionAnalytics({
      sectionId: section.id,
      period: { kind: 'week', referenceDate: '2026-09-07' },
    });
    expect(closedAnalytics.hallPasses.unreturnedCount).toBe(1);
    expect(closedAnalytics.hallPasses.overTimeCount).toBe(1);
    expect(closedAnalytics.hallPasses.averageDurationMinutes).toBe(9);

    // Next week (no records for Ben): inactive Ben is NOT retained in a window where he has 0 records
    const nextWeekAnalytics = await service.getSectionAnalytics({
      sectionId: section.id,
      period: { kind: 'week', referenceDate: '2026-09-14' },
    });
    expect(nextWeekAnalytics.studentSummaries.map((s) => s.student.id)).toEqual([
      activeStudent.id,
    ]);
  });

  it('filters KPIs, Student Summaries, Class Session History, inactive Student retention, and exports across custom bounds', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { service } = makeTestService();

    const section = await service.createSection('Grade 10 - Luna');
    const ana = await service.createStudent({
      sectionId: section.id,
      lastName: 'Alba',
      firstName: 'Ana',
    });
    const ben = await service.createStudent({
      sectionId: section.id,
      lastName: 'Bautista',
      firstName: 'Ben',
    });
    const inactiveWithAugOnly = await service.createStudent({
      sectionId: section.id,
      lastName: 'Castro',
      firstName: 'Cora',
    });
    await service.setStudentActive(inactiveWithAugOnly.id, false);

    // 2026-08-31 (Aug): inactive student has a record here only
    const sAug = await service.openClassSession({
      sectionId: section.id,
      date: '2026-08-31',
      scheduledStartTime: '08:00',
      label: 'Aug Close',
      now: new Date(2026, 7, 31, 7, 55, 0),
    });
    await service.recordManualAttendance({
      classSessionId: sAug.id,
      studentId: ana.id,
      status: 'Present',
      now: new Date(2026, 7, 31, 8, 0, 0),
    });
    await service.recordManualAttendance({
      classSessionId: sAug.id,
      studentId: inactiveWithAugOnly.id,
      status: 'Present',
      now: new Date(2026, 7, 31, 8, 1, 0),
    });
    await service.closeClassSession(sAug.id, {
      now: new Date(2026, 7, 31, 8, 45, 0),
    });

    // 2026-09-07 (Day 1 of 3-day range)
    const sSep7 = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-07',
      scheduledStartTime: '08:00',
      label: 'Day 1',
      now: new Date(2026, 8, 7, 7, 55, 0),
    });
    await service.recordManualAttendance({
      classSessionId: sSep7.id,
      studentId: ana.id,
      status: 'Present',
      now: new Date(2026, 8, 7, 8, 0, 0),
    });
    await service.closeClassSession(sSep7.id, {
      now: new Date(2026, 8, 7, 8, 45, 0),
    });

    // 2026-09-08 (Single day & Day 2 of 3-day range)
    const sSep8 = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-08',
      scheduledStartTime: '08:00',
      label: 'Day 2',
      now: new Date(2026, 8, 8, 7, 55, 0),
    });
    await service.recordManualAttendance({
      classSessionId: sSep8.id,
      studentId: ana.id,
      status: 'Late',
      now: new Date(2026, 8, 8, 8, 10, 0),
    });
    await service.recordManualAttendance({
      classSessionId: sSep8.id,
      studentId: ben.id,
      status: 'Present',
      now: new Date(2026, 8, 8, 8, 0, 0),
    });
    await service.closeClassSession(sSep8.id, {
      now: new Date(2026, 8, 8, 8, 45, 0),
    });

    // 2026-09-09 (Day 3 of 3-day range)
    const sSep9 = await service.openClassSession({
      sectionId: section.id,
      date: '2026-09-09',
      scheduledStartTime: '08:00',
      label: 'Day 3',
      now: new Date(2026, 8, 9, 7, 55, 0),
    });
    await service.recordManualAttendance({
      classSessionId: sSep9.id,
      studentId: ana.id,
      status: 'Present',
      now: new Date(2026, 8, 9, 8, 0, 0),
    });
    await service.closeClassSession(sSep9.id, {
      now: new Date(2026, 8, 9, 8, 45, 0),
    });

    // 2026-10-02 (Multi-month upper boundary)
    const sOct2 = await service.openClassSession({
      sectionId: section.id,
      date: '2026-10-02',
      scheduledStartTime: '08:00',
      label: 'Oct 2',
      now: new Date(2026, 9, 2, 7, 55, 0),
    });
    await service.recordManualAttendance({
      classSessionId: sOct2.id,
      studentId: ana.id,
      status: 'Present',
      now: new Date(2026, 9, 2, 8, 0, 0),
    });
    await service.recordManualAttendance({
      classSessionId: sOct2.id,
      studentId: ben.id,
      status: 'Present',
      now: new Date(2026, 9, 2, 8, 0, 0),
    });
    await service.closeClassSession(sOct2.id, {
      now: new Date(2026, 9, 2, 8, 45, 0),
    });

    // 1. Single-day custom range: excludes inactive student with Aug-only record
    const singleDay = await service.getSectionAnalytics({
      sectionId: section.id,
      period: { kind: 'custom', startDate: '2026-09-08', endDate: '2026-09-08' },
    });
    expect(singleDay.bounds).toEqual({
      kind: 'custom',
      startDate: '2026-09-08',
      endDate: '2026-09-08',
      slug: '2026-09-08',
      label: 'Sep 8, 2026',
    });
    expect(singleDay.attendance).toMatchObject({
      sessionsHeld: 1,
      presentCount: 1,
      lateCount: 1,
      absentCount: 0,
      attendanceRate: 1,
    });
    expect(singleDay.studentSummaries.map((s) => s.student.id)).toEqual([
      ana.id,
      ben.id,
    ]);
    expect(singleDay.sessionHistory.map((s) => s.session.id)).toEqual([
      sSep8.id,
    ]);

    // 2. 3-day custom range vs inverted bounds: identical results & normalized slug
    const threeDay = await service.getSectionAnalytics({
      sectionId: section.id,
      period: { kind: 'custom', startDate: '2026-09-07', endDate: '2026-09-09' },
    });
    const invertedThreeDay = await service.getSectionAnalytics({
      sectionId: section.id,
      period: { kind: 'custom', startDate: '2026-09-09', endDate: '2026-09-07' },
    });
    expect(threeDay.attendance).toMatchObject({
      sessionsHeld: 3,
      presentCount: 3,
      lateCount: 1,
      absentCount: 2,
      attendanceRate: 4 / 6,
    });
    expect(threeDay.sessionHistory.map((s) => s.session.date)).toEqual([
      '2026-09-09',
      '2026-09-08',
      '2026-09-07',
    ]);
    expect(invertedThreeDay.bounds).toEqual(threeDay.bounds);
    expect(invertedThreeDay.attendance).toEqual(threeDay.attendance);
    expect(invertedThreeDay.sessionHistory.map((s) => s.session.id)).toEqual(
      threeDay.sessionHistory.map((s) => s.session.id),
    );

    const windowExport = await service.exportAnalyticsReport({
      sectionId: section.id,
      report: 'attendance_grid',
      period: { kind: 'custom', startDate: '2026-09-09', endDate: '2026-09-07' },
    });
    expect(windowExport.filename).toBe(
      'checkr_grade-10-luna_attendance_grid_2026-09-07_to_2026-09-09.xlsx',
    );
    expect(windowExport.rowCount).toBe(2); // Ana + Ben (inactive Cora excluded)

    // 3. Multi-month custom range includes Aug 31 .. Oct 2 and retains inactive Cora
    const multiMonth = await service.getSectionAnalytics({
      sectionId: section.id,
      period: { kind: 'custom', startDate: '2026-08-31', endDate: '2026-10-02' },
    });
    expect(multiMonth.bounds.label).toBe('Aug 31 – Oct 2, 2026');
    expect(multiMonth.attendance.sessionsHeld).toBe(5);
    expect(multiMonth.studentSummaries.map((s) => s.student.id)).toEqual([
      ana.id,
      ben.id,
      inactiveWithAugOnly.id,
    ]);

    // 4. Empty custom range
    const emptyRange = await service.getSectionAnalytics({
      sectionId: section.id,
      period: { kind: 'custom', startDate: '2026-12-01', endDate: '2026-12-05' },
    });
    expect(emptyRange.attendance).toEqual({
      sessionsHeld: 0,
      presentCount: 0,
      lateCount: 0,
      absentCount: 0,
      excusedCount: 0,
      unmarkedCount: 0,
      attendanceRate: null,
    });
    expect(emptyRange.sessionHistory).toEqual([]);

    // 5. Single Class Session export remains scoped to the chosen session
    const singleSessionExport = await service.exportAnalyticsReport({
      sectionId: section.id,
      report: 'session_summary',
      period: { kind: 'session', classSessionId: sSep8.id },
    });
    expect(singleSessionExport.filename).toBe(
      'checkr_grade-10-luna_session_summary_session-2026-09-08-day-2.xlsx',
    );
    expect(singleSessionExport.rowCount).toBe(1);
  });
});
