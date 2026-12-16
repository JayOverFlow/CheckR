import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionRosterEntry } from '../src/service/sessions.ts';
import {
  computeLateRate,
  computePassReasonPercent,
  computePassesPerSession,
  syncCustomDateRange,
} from '../src/ui/analyticsMetrics.ts';
import { filterRosterEntries } from '../src/ui/rosterFilter.ts';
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
