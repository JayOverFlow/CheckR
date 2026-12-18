import type { ClassSession, Section } from '../db/types.ts';
import {
  formatDateIso,
  isValidTimeHHmm,
  parseLocalDateTime,
} from '../utils/time.ts';

export interface OpenSessionSchedulePrompt {
  shouldPrompt: boolean;
  timePassed: boolean;
  closedToday: boolean;
  defaultEndTime: string | null;
}

/**
 * Evaluate whether opening a new Class Session on a Section with a Default End Time
 * should first prompt for confirmation because today's Default End Time has passed
 * or a Class Session for that Section already closed today.
 */
export function evaluateOpenSessionSchedulePrompt(
  section: Pick<Section, 'id' | 'defaultEndTime'>,
  classSessions: readonly Pick<ClassSession, 'sectionId' | 'date' | 'status'>[],
  now: Date = new Date(),
): OpenSessionSchedulePrompt {
  const defaultEndTime = section.defaultEndTime;
  if (!defaultEndTime || !isValidTimeHHmm(defaultEndTime)) {
    return {
      shouldPrompt: false,
      timePassed: false,
      closedToday: false,
      defaultEndTime: null,
    };
  }

  const todayIso = formatDateIso(now);
  const todayDefaultEnd = parseLocalDateTime(todayIso, defaultEndTime);
  const timePassed = now.getTime() >= todayDefaultEnd.getTime();
  const closedToday = classSessions.some(
    (session) =>
      session.sectionId === section.id &&
      session.date === todayIso &&
      session.status === 'Closed',
  );

  return {
    shouldPrompt: timePassed || closedToday,
    timePassed,
    closedToday,
    defaultEndTime,
  };
}

/**
 * Validate an optional Scheduled End Time input in the Start Class Session form.
 * Returns null when blank or valid, or an inline error string when invalid.
 */
export function validateScheduledEndTimeInput(
  date: string,
  scheduledStartTime: string,
  scheduledEndTime: string,
  now: Date = new Date(),
): string | null {
  const trimmedEnd = scheduledEndTime.trim();
  if (!trimmedEnd) return null;
  if (!isValidTimeHHmm(trimmedEnd)) {
    return 'Scheduled End must be a valid HH:mm time.';
  }
  if (!date.trim() || !scheduledStartTime.trim()) return null;

  let startDate: Date;
  let endDate: Date;
  try {
    startDate = parseLocalDateTime(date, scheduledStartTime);
    endDate = parseLocalDateTime(date, trimmedEnd);
  } catch {
    return null;
  }

  if (endDate.getTime() <= startDate.getTime()) {
    return 'Scheduled End must be after Scheduled Start.';
  }
  if (endDate.getTime() <= now.getTime()) {
    return 'Scheduled End must be in the future.';
  }
  return null;
}

/**
 * Return true when "Save as default end time" should appear in Start Class Session:
 * Scheduled End is non-empty valid HH:mm and differs from the Section's saved defaultEndTime.
 */
export function shouldShowSaveAsDefaultEndTime(
  scheduledEndTime: string,
  sectionDefaultEndTime?: string,
): boolean {
  const trimmed = scheduledEndTime.trim();
  if (!trimmed || !isValidTimeHHmm(trimmed)) return false;
  return trimmed !== (sectionDefaultEndTime ?? '');
}
