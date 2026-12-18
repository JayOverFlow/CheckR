import type { ClassSession, Section } from '../db/types.ts';
import type { AutoClosedSessionSummary } from '../service/sessions.ts';
import {
  formatDateIso,
  formatTime12h,
  formatTimeHHmm12h,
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

/**
 * Format a Class Session's scheduled time as "8:00 AM – 9:00 AM" when Scheduled End
 * is set, or "8:00 AM" when only Scheduled Start is present.
 */
export function formatSessionScheduleRange(
  session: Pick<ClassSession, 'date' | 'scheduledStartTime' | 'scheduledEndTime'>,
): string {
  const start12h = formatTime12h(
    parseLocalDateTime(session.date, session.scheduledStartTime),
  );
  if (session.scheduledEndTime && isValidTimeHHmm(session.scheduledEndTime)) {
    const end12h = formatTime12h(
      parseLocalDateTime(session.date, session.scheduledEndTime),
    );
    return `${start12h} – ${end12h}`;
  }
  return start12h;
}

/** Format a concise snackbar message for newly auto-closed Class Sessions. */
export function formatAutoClosedToastMessage(
  closed: readonly AutoClosedSessionSummary[],
): string {
  if (closed.length === 0) return '';
  if (closed.length === 1) {
    const item = closed[0];
    const end12h = formatTimeHHmm12h(item.scheduledEndTime);
    return item.label
      ? `Auto-closed ${item.sectionName} (${item.label}) at ${end12h}.`
      : `Auto-closed ${item.sectionName} Class Session at ${end12h}.`;
  }
  return `Auto-closed ${closed.length} Class Sessions at Scheduled End.`;
}

/**
 * Compute ms until the earliest Open Class Session with a scheduledEndTime becomes due,
 * capped at maxWaitMs so clock drift / device sleep recovers promptly, or null if none.
 */
export function getNextAutoCloseDelayMs(
  sessions: readonly Pick<ClassSession, 'status' | 'date' | 'scheduledEndTime'>[],
  nowMs: number,
  maxWaitMs = 30_000,
): number | null {
  let earliestEndMs: number | null = null;
  for (const session of sessions) {
    if (
      session.status !== 'Open' ||
      !session.scheduledEndTime ||
      !isValidTimeHHmm(session.scheduledEndTime)
    ) {
      continue;
    }
    try {
      const endMs = parseLocalDateTime(
        session.date,
        session.scheduledEndTime,
      ).getTime();
      if (earliestEndMs === null || endMs < earliestEndMs) {
        earliestEndMs = endMs;
      }
    } catch {
      // Ignore malformed session dates.
    }
  }
  if (earliestEndMs === null) return null;
  if (earliestEndMs <= nowMs) return 0;
  return Math.min(earliestEndMs - nowMs, maxWaitMs);
}
