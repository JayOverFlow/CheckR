import type { AttendanceStatus } from '../db/types.ts';

export const ATTENDANCE_STATUSES: readonly AttendanceStatus[] = [
  'Present',
  'Late',
  'Absent',
  'Excused',
];

export const STATUS_BADGE_CLASSES: Record<AttendanceStatus, string> = {
  Present: 'bg-[var(--success-soft)] text-[var(--success)]',
  Late: 'bg-[var(--hallpass-soft)] text-[var(--hallpass-ink)]',
  Absent: 'bg-[var(--alert-soft)] text-[var(--alert)]',
  Excused: 'bg-[var(--surface-subtle)] text-[var(--ink)]',
};

export const STATUS_ACTIVE_BUTTON_CLASSES: Record<AttendanceStatus, string> = {
  Present: 'border-[var(--attendance)] bg-[var(--attendance)] text-white',
  Late: 'border-[var(--hallpass)] bg-[var(--hallpass)] text-white',
  Absent: 'border-[var(--alert)] bg-[var(--alert)] text-white',
  Excused: 'border-[#334155] bg-[#334155] text-white',
};
