import type { AttendanceStatus } from '../db/types.ts';

export const ATTENDANCE_STATUSES: readonly AttendanceStatus[] = [
  'Present',
  'Late',
  'Absent',
  'Excused',
];

export const STATUS_BADGE_CLASSES: Record<AttendanceStatus, string> = {
  Present:
    'border border-[var(--attendance)]/25 bg-[var(--attendance-soft)] text-[var(--attendance-strong)]',
  Late: 'border border-[var(--hallpass)]/30 bg-[var(--hallpass-soft)] text-[var(--hallpass-ink)]',
  Absent:
    'border border-[var(--alert)]/30 bg-[var(--alert-soft)] text-[var(--alert)]',
  Excused:
    'border border-[var(--excused)]/25 bg-[var(--excused-soft)] text-[var(--excused)]',
};

export const STATUS_ACTIVE_BUTTON_CLASSES: Record<AttendanceStatus, string> = {
  Present:
    'border-[var(--attendance)] bg-[var(--attendance)] text-[var(--on-accent)]',
  Late: 'border-[var(--hallpass)] bg-[var(--hallpass)] text-[var(--on-accent)]',
  Absent: 'border-[var(--alert)] bg-[var(--alert)] text-[var(--on-accent)]',
  Excused:
    'border-[var(--excused)] bg-[var(--excused)] text-[var(--on-accent)]',
};
