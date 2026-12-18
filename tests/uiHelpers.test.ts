import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClassSession, Section } from '../src/db/types.ts';
import type {
  AutoClosedSessionSummary,
  SessionRosterEntry,
} from '../src/service/sessions.ts';
import {
  computeLateRate,
  computePassReasonPercent,
  computePassesPerSession,
  syncCustomDateRange,
} from '../src/ui/analyticsMetrics.ts';
import { filterRosterEntries } from '../src/ui/rosterFilter.ts';
import {
  evaluateOpenSessionSchedulePrompt,
  formatAutoClosedToastMessage,
  formatSessionScheduleRange,
  getNextAutoCloseDelayMs,
  shouldShowSaveAsDefaultEndTime,
  validateScheduledEndTimeInput,
} from '../src/ui/sessionSchedule.ts';
import {
  createTransientFeedbackController,
  DEFAULT_FEEDBACK_DURATION_MS,
} from '../src/ui/useTransientFeedback.ts';

function makeEntry(
  id: string,
  lastName: string,
  firstName: string,
  scanCode: string,
  status: 'Present' | 'Late' | 'Absent' | 'Excused' | null,
): SessionRosterEntry {
  return {
    student: {
      id,
      sectionId: 'sec-1',
      lastName,
      firstName,
      scanCode,
      retiredScanCodes: [],
      active: true,
      createdAt: '2026-10-24T00:00:00.000Z',
      updatedAt: '2026-10-24T00:00:00.000Z',
    },
    attendanceRecord: status
      ? {
          id: `att-${id}`,
          classSessionId: 'ses-1',
          studentId: id,
          status,
          recordedAt: '2026-10-24T08:00:00.000Z',
          updatedAt: '2026-10-24T08:00:00.000Z',
          entryMethod: 'qr',
        }
      : null,
  };
}

describe('filterRosterEntries', () => {
  const entries: SessionRosterEntry[] = [
    makeEntry('s1', 'Santos', 'Maria Elena', 'CHK:4F8K', 'Present'),
    makeEntry('s2', 'Mendoza', 'Sofia', 'CHK:9M2P', 'Late'),
    makeEntry('s3', 'Dela Cruz', 'Mateo', 'CHK:7T2W', 'Excused'),
    makeEntry('s4', 'Reyes', 'Gabriel', 'CHK:5J6N', null),
  ];

  it('filters by Attendance Status including Unmarked and Excused', () => {
    expect(filterRosterEntries(entries, '', 'All')).toHaveLength(4);
    expect(
      filterRosterEntries(entries, '', 'Unmarked').map((e) => e.student.id),
    ).toEqual(['s4']);
    expect(
      filterRosterEntries(entries, '', 'Excused').map((e) => e.student.id),
    ).toEqual(['s3']);
    expect(
      filterRosterEntries(entries, '', 'Late').map((e) => e.student.id),
    ).toEqual(['s2']);
  });

  it('matches Student full name or Scan Code case-insensitively', () => {
    expect(
      filterRosterEntries(entries, 'maria elena', 'All').map(
        (e) => e.student.id,
      ),
    ).toEqual(['s1']);
    expect(
      filterRosterEntries(entries, 'chk:7t2w', 'All').map((e) => e.student.id),
    ).toEqual(['s3']);
    expect(
      filterRosterEntries(entries, 'santos', 'Late'),
    ).toHaveLength(0);
  });
});

describe('analyticsMetrics', () => {
  it('computes Late Rate as Late / (Present + Late) and null when zero attending', () => {
    expect(computeLateRate(0, 0)).toBeNull();
    expect(computeLateRate(9, 1)).toBeCloseTo(0.1, 6);
    expect(computeLateRate(0, 4)).toBe(1);
  });

  it('computes Passes / Session and null when zero Class Sessions', () => {
    expect(computePassesPerSession(5, 0)).toBeNull();
    expect(computePassesPerSession(12, 5)).toBeCloseTo(2.4, 6);
  });

  it('computes Pass Reason percentage safely when total is zero', () => {
    expect(computePassReasonPercent(0, 0)).toBe(0);
    expect(computePassReasonPercent(8, 13)).toBe(62);
    expect(computePassReasonPercent(3, 13)).toBe(23);
  });

  it('auto-syncs From and To dates when either moves past the other and ignores invalid/empty inputs', () => {
    const initial = { startDate: '2026-09-07', endDate: '2026-09-11' };

    // Normal startDate edit before endDate
    expect(syncCustomDateRange(initial, 'startDate', '2026-09-09')).toEqual({
      startDate: '2026-09-09',
      endDate: '2026-09-11',
    });

    // Moving startDate after endDate pulls endDate forward
    expect(syncCustomDateRange(initial, 'startDate', '2026-09-15')).toEqual({
      startDate: '2026-09-15',
      endDate: '2026-09-15',
    });

    // Moving endDate before startDate pulls startDate backward
    expect(syncCustomDateRange(initial, 'endDate', '2026-09-03')).toEqual({
      startDate: '2026-09-03',
      endDate: '2026-09-03',
    });

    // Empty or invalid calendar date leaves current state intact
    expect(syncCustomDateRange(initial, 'startDate', '')).toBe(initial);
    expect(syncCustomDateRange(initial, 'endDate', '2026-02-30')).toBe(initial);
  });
});

describe('createTransientFeedbackController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('marks a triggered key confirmed and clears it after the duration', () => {
    const snapshots: string[][] = [];
    const controller = createTransientFeedbackController((keys) => {
      snapshots.push([...keys]);
    });

    expect(controller.isConfirmed('save')).toBe(false);
    controller.trigger('save');
    expect(controller.isConfirmed('save')).toBe(true);

    vi.advanceTimersByTime(DEFAULT_FEEDBACK_DURATION_MS - 1);
    expect(controller.isConfirmed('save')).toBe(true);

    vi.advanceTimersByTime(1);
    expect(controller.isConfirmed('save')).toBe(false);
    expect(snapshots).toEqual([['save'], []]);
  });

  it('clears the prior timer on rapid repeat triggers of the same key', () => {
    const controller = createTransientFeedbackController(() => {});

    controller.trigger('save');
    vi.advanceTimersByTime(1000);
    expect(controller.isConfirmed('save')).toBe(true);

    controller.trigger('save');
    vi.advanceTimersByTime(500);
    // Original 1500ms mark has passed, but the second trigger extended it.
    expect(controller.isConfirmed('save')).toBe(true);

    vi.advanceTimersByTime(999);
    expect(controller.isConfirmed('save')).toBe(true);

    vi.advanceTimersByTime(1);
    expect(controller.isConfirmed('save')).toBe(false);
  });

  it('tracks multiple keys independently and clears one without affecting others', () => {
    const controller = createTransientFeedbackController(() => {});

    controller.trigger('row-a');
    vi.advanceTimersByTime(800);
    controller.trigger('row-b');

    expect(controller.isConfirmed('row-a')).toBe(true);
    expect(controller.isConfirmed('row-b')).toBe(true);

    controller.clear('row-a');
    expect(controller.isConfirmed('row-a')).toBe(false);
    expect(controller.isConfirmed('row-b')).toBe(true);

    // No-op when clearing an unconfirmed key.
    controller.clear('row-missing');
    expect(controller.isConfirmed('row-b')).toBe(true);

    vi.advanceTimersByTime(1499);
    expect(controller.isConfirmed('row-b')).toBe(true);
    vi.advanceTimersByTime(1);
    expect(controller.isConfirmed('row-b')).toBe(false);
  });

  it('clears all pending timers and stops notifications on dispose', () => {
    const onChange = vi.fn();
    const controller = createTransientFeedbackController(onChange);

    controller.trigger('a');
    controller.trigger('b');
    expect(onChange).toHaveBeenCalledTimes(2);

    controller.dispose();
    expect(controller.isConfirmed('a')).toBe(false);
    expect(controller.isConfirmed('b')).toBe(false);

    vi.advanceTimersByTime(DEFAULT_FEEDBACK_DURATION_MS * 2);
    expect(onChange).toHaveBeenCalledTimes(2);
  });
});

function makeSection(defaultEndTime?: string): Section {
  return {
    id: 'sec-1',
    name: 'Grade 10 - Rizal',
    ...(defaultEndTime !== undefined ? { defaultEndTime } : {}),
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
  };
}

function makeSession(
  overrides: Partial<ClassSession> & Pick<ClassSession, 'id' | 'date' | 'status'>,
): ClassSession {
  return {
    sectionId: 'sec-1',
    scheduledStartTime: '08:00',
    lateGracePeriodMinutes: 5,
    passTimeLimitMinutes: 10,
    openedAt: `${overrides.date}T08:00:00.000Z`,
    ...overrides,
  };
}

describe('sessionSchedule helpers', () => {
  it('evaluateOpenSessionSchedulePrompt skips confirmation when Section has no defaultEndTime or neither trigger holds', () => {
    const nowBefore = new Date(2026, 8, 10, 8, 30, 0);

    expect(
      evaluateOpenSessionSchedulePrompt(makeSection(), [], nowBefore),
    ).toEqual({
      shouldPrompt: false,
      timePassed: false,
      closedToday: false,
      defaultEndTime: null,
    });

    // Before defaultEndTime (09:30), with only a yesterday Closed session and a today Open session
    const sessions: ClassSession[] = [
      makeSession({ id: 'yest', date: '2026-09-09', status: 'Closed' }),
      makeSession({ id: 'open-today', date: '2026-09-10', status: 'Open' }),
      makeSession({
        id: 'other-sec-closed',
        sectionId: 'sec-2',
        date: '2026-09-10',
        status: 'Closed',
      }),
    ];
    expect(
      evaluateOpenSessionSchedulePrompt(makeSection('09:30'), sessions, nowBefore),
    ).toEqual({
      shouldPrompt: false,
      timePassed: false,
      closedToday: false,
      defaultEndTime: '09:30',
    });
  });

  it('evaluateOpenSessionSchedulePrompt prompts when today defaultEndTime has passed or a session already closed today', () => {
    // Exact defaultEndTime boundary (now === todayDefaultEnd)
    expect(
      evaluateOpenSessionSchedulePrompt(
        makeSection('09:30'),
        [],
        new Date(2026, 8, 10, 9, 30, 0),
      ),
    ).toEqual({
      shouldPrompt: true,
      timePassed: true,
      closedToday: false,
      defaultEndTime: '09:30',
    });

    // Before defaultEndTime, but a Class Session for this Section already closed today
    expect(
      evaluateOpenSessionSchedulePrompt(
        makeSection('09:30'),
        [makeSession({ id: 'closed-today', date: '2026-09-10', status: 'Closed' })],
        new Date(2026, 8, 10, 9, 0, 0),
      ),
    ).toEqual({
      shouldPrompt: true,
      timePassed: false,
      closedToday: true,
      defaultEndTime: '09:30',
    });
  });

  it('validateScheduledEndTimeInput validates non-empty end time against start time and now', () => {
    const now = new Date(2026, 8, 10, 8, 15, 0);

    // Blank is optional / valid
    expect(validateScheduledEndTimeInput('2026-09-10', '08:00', '', now)).toBeNull();
    expect(
      validateScheduledEndTimeInput('2026-09-10', '08:00', '   ', now),
    ).toBeNull();

    // <= Scheduled Start
    expect(
      validateScheduledEndTimeInput('2026-09-10', '08:30', '08:30', now),
    ).toMatch(/after/i);
    expect(
      validateScheduledEndTimeInput('2026-09-10', '08:30', '08:20', now),
    ).toMatch(/after/i);

    // <= now (today or past date)
    expect(
      validateScheduledEndTimeInput('2026-09-10', '08:00', '08:15', now),
    ).toMatch(/future/i);
    expect(
      validateScheduledEndTimeInput('2026-09-09', '08:00', '09:30', now),
    ).toMatch(/future/i);

    // Valid (> start and > now)
    expect(
      validateScheduledEndTimeInput('2026-09-10', '08:00', '09:30', now),
    ).toBeNull();
    expect(
      validateScheduledEndTimeInput('2026-09-11', '07:30', '08:00', now),
    ).toBeNull();
  });

  it('shouldShowSaveAsDefaultEndTime appears only when Scheduled End is set and differs from Section default', () => {
    expect(shouldShowSaveAsDefaultEndTime('', undefined)).toBe(false);
    expect(shouldShowSaveAsDefaultEndTime('', '09:30')).toBe(false);
    expect(shouldShowSaveAsDefaultEndTime('09:30', '09:30')).toBe(false);
    expect(shouldShowSaveAsDefaultEndTime('09:30', undefined)).toBe(true);
    expect(shouldShowSaveAsDefaultEndTime('10:00', '09:30')).toBe(true);
  });

  it('formatSessionScheduleRange displays start – end when scheduledEndTime is set and start alone otherwise', () => {
    expect(
      formatSessionScheduleRange({
        date: '2026-09-10',
        scheduledStartTime: '08:00',
        scheduledEndTime: '09:00',
      }),
    ).toBe('8:00 AM – 9:00 AM');

    expect(
      formatSessionScheduleRange({
        date: '2026-09-10',
        scheduledStartTime: '13:15',
      }),
    ).toBe('1:15 PM');
  });

  it('formatAutoClosedToastMessage summarizes one or multiple auto-closed Class Sessions concisely', () => {
    expect(formatAutoClosedToastMessage([])).toBe('');

    const baseSession = makeSession({
      id: 's1',
      date: '2026-09-10',
      status: 'Closed',
      scheduledEndTime: '09:00',
      autoClosed: true,
    });
    const singleWithLabel: AutoClosedSessionSummary = {
      classSession: baseSession,
      sectionId: 'sec-1',
      sectionName: 'Grade 10 - Rizal',
      label: 'Period 1',
      scheduledEndTime: '09:00',
      absentMarkedCount: 2,
      unreturnedPassCount: 1,
    };
    expect(formatAutoClosedToastMessage([singleWithLabel])).toBe(
      'Auto-closed Grade 10 - Rizal (Period 1) at 9:00 AM.',
    );

    const singleNoLabel: AutoClosedSessionSummary = {
      ...singleWithLabel,
      label: undefined,
    };
    expect(formatAutoClosedToastMessage([singleNoLabel])).toBe(
      'Auto-closed Grade 10 - Rizal Class Session at 9:00 AM.',
    );

    expect(
      formatAutoClosedToastMessage([singleWithLabel, singleNoLabel]),
    ).toBe('Auto-closed 2 Class Sessions at Scheduled End.');
  });

  it('getNextAutoCloseDelayMs computes next due wait time across Open sessions with scheduledEndTime', () => {
    const nowMs = new Date(2026, 8, 10, 8, 59, 45).getTime();

    expect(
      getNextAutoCloseDelayMs(
        [
          makeSession({ id: 'open-no-end', date: '2026-09-10', status: 'Open' }),
          makeSession({
            id: 'closed-with-end',
            date: '2026-09-10',
            status: 'Closed',
            scheduledEndTime: '09:00',
          }),
        ],
        nowMs,
      ),
    ).toBeNull();

    // Exact 15s remaining -> 15_000ms
    expect(
      getNextAutoCloseDelayMs(
        [
          makeSession({
            id: 'open-due-soon',
            date: '2026-09-10',
            status: 'Open',
            scheduledEndTime: '09:00',
          }),
          makeSession({
            id: 'open-later',
            date: '2026-09-10',
            status: 'Open',
            scheduledEndTime: '11:00',
          }),
        ],
        nowMs,
      ),
    ).toBe(15_000);

    // Far future capped at maxWaitMs (30_000ms)
    expect(
      getNextAutoCloseDelayMs(
        [
          makeSession({
            id: 'open-later',
            date: '2026-09-10',
            status: 'Open',
            scheduledEndTime: '11:00',
          }),
        ],
        nowMs,
      ),
    ).toBe(30_000);

    // Already due -> 0ms
    expect(
      getNextAutoCloseDelayMs(
        [
          makeSession({
            id: 'open-past',
            date: '2026-09-10',
            status: 'Open',
            scheduledEndTime: '08:30',
          }),
        ],
        nowMs,
      ),
    ).toBe(0);
  });
});
