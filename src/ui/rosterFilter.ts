import type { AttendanceStatus } from '../db/types.ts';
import type { SessionRosterEntry } from '../service/sessions.ts';

export type RosterStatusFilter = 'All' | 'Unmarked' | AttendanceStatus;

export function filterRosterEntries(
  entries: readonly SessionRosterEntry[],
  query: string,
  statusFilter: RosterStatusFilter,
): SessionRosterEntry[] {
  const normalizedQuery = query.trim().toLowerCase();

  return entries.filter((entry) => {
    if (statusFilter !== 'All') {
      const currentStatus = entry.attendanceRecord?.status ?? 'Unmarked';
      if (currentStatus !== statusFilter) {
        return false;
      }
    }

    if (!normalizedQuery) {
      return true;
    }

    const { lastName, firstName, scanCode, studentId } = entry.student;
    const haystack = [
      `${lastName}, ${firstName}`,
      `${firstName} ${lastName}`,
      scanCode,
      studentId ?? '',
    ]
      .join(' ')
      .toLowerCase();

    return haystack.includes(normalizedQuery);
  });
}
