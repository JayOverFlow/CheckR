import { describe, expect, it } from 'vitest';
import type { SessionRosterEntry } from '../src/service/sessions.ts';
import {
  computeLateRate,
  computePassReasonPercent,
  computePassesPerSession,
} from '../src/ui/analyticsMetrics.ts';
import { filterRosterEntries } from '../src/ui/rosterFilter.ts';

function makeEntry(
  id: string,
  lastName: string,
  firstName: string,
  scanCode: string,
  status: 'Present' | 'Late' | 'Absent' | 'Excused' | null,
  studentId?: string,
): SessionRosterEntry {
  return {
    student: {
      id,
      sectionId: 'sec-1',
      lastName,
      firstName,
      studentId,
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
    makeEntry('s1', 'Santos', 'Maria Elena', 'CHK:4F8K', 'Present', '1049275'),
    makeEntry('s2', 'Mendoza', 'Sofia', 'CHK:9M2P', 'Late', '1049304'),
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

  it('matches Student full name, Scan Code, or Student ID / LRN case-insensitively', () => {
    expect(
      filterRosterEntries(entries, 'maria elena', 'All').map(
        (e) => e.student.id,
      ),
    ).toEqual(['s1']);
    expect(
      filterRosterEntries(entries, 'chk:7t2w', 'All').map((e) => e.student.id),
    ).toEqual(['s3']);
    expect(
      filterRosterEntries(entries, '1049304', 'All').map((e) => e.student.id),
    ).toEqual(['s2']);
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
});
