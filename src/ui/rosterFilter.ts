import type { AttendanceStatus, Student } from '../db/types.ts';
import type { SessionRosterEntry } from '../service/sessions.ts';

export type RosterStatusFilter = 'All' | 'Unmarked' | AttendanceStatus;

export function matchesStudentQuery(
  student: Pick<Student, 'lastName' | 'firstName' | 'scanCode' | 'studentId'>,
  query: string,
): boolean {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) {
    return true;
  }

  const haystack = [
    `${student.lastName}, ${student.firstName}`,
    `${student.firstName} ${student.lastName}`,
    student.scanCode,
    student.studentId ?? '',
  ]
    .join(' ')
    .toLowerCase();

  return haystack.includes(normalizedQuery);
}

export function filterRosterEntries(
  entries: readonly SessionRosterEntry[],
  query: string,
  statusFilter: RosterStatusFilter,
): SessionRosterEntry[] {
  return entries.filter((entry) => {
    if (statusFilter !== 'All') {
      const currentStatus = entry.attendanceRecord?.status ?? 'Unmarked';
      if (currentStatus !== statusFilter) {
        return false;
      }
    }

    return matchesStudentQuery(entry.student, query);
  });
}
