function toDate(input: Date | string | number): Date {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid date value: ${String(input)}`);
  }
  return date;
}

export function toTimestampDate(input?: Date | string | number): Date {
  return input === undefined ? new Date() : toDate(input);
}

export function toNowMs(input?: Date | string | number): number {
  return toTimestampDate(input).getTime();
}

export function toIsoTimestamp(input?: Date | string | number): string {
  return toTimestampDate(input).toISOString();
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export const SHORT_MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/** Format a timestamp in local 12-hour standard time with AM/PM for in-app UI. */
export function formatTime12h(
  input: Date | string | number,
  includeSeconds = false,
): string {
  const date = toDate(input);
  const hours24 = date.getHours();
  const period = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 || 12;
  const minutes = pad2(date.getMinutes());
  if (!includeSeconds) {
    return `${hours12}:${minutes} ${period}`;
  }
  const seconds = pad2(date.getSeconds());
  return `${hours12}:${minutes}:${seconds} ${period}`;
}

/** Format a timestamp in local 24-hour HH:mm:ss for CSV exports. */
export function formatTime24h(input: Date | string | number): string {
  const date = toDate(input);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

/** Format a date as local YYYY-MM-DD. */
export function formatDateIso(input: Date | string | number = new Date()): string {
  const date = toDate(input);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function parseCalendarDateParts(
  dateIso: string,
): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso.trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) {
    return null;
  }
  const check = new Date(year, month - 1, day);
  if (
    check.getFullYear() !== year ||
    check.getMonth() !== month - 1 ||
    check.getDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

/**
 * Format a YYYY-MM-DD string as "Month D, YYYY" deterministically without UTC shift.
 * Falls back to the original string if the input is not a valid calendar YYYY-MM-DD date.
 */
export function formatDateDisplay(dateIso: string): string {
  const parts = parseCalendarDateParts(dateIso);
  if (!parts) return dateIso;
  return `${MONTH_NAMES[parts.month - 1]} ${parts.day}, ${parts.year}`;
}

/**
 * Format a YYYY-MM-DD string as "Mon D, YYYY" deterministically without UTC shift.
 * Falls back to the original string if the input is not a valid calendar YYYY-MM-DD date.
 */
export function formatShortDateDisplay(dateIso: string): string {
  const parts = parseCalendarDateParts(dateIso);
  if (!parts) return dateIso;
  return `${SHORT_MONTH_NAMES[parts.month - 1]} ${parts.day}, ${parts.year}`;
}

/** Parse a local YYYY-MM-DD date and HH:mm (or HH:mm:ss) time into a local Date. */
export function parseLocalDateTime(dateIso: string, timeHHmm: string): Date {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso.trim());
  const timeMatch = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(timeHHmm.trim());
  if (!dateMatch || !timeMatch) {
    throw new Error(`Invalid session date/time: ${dateIso} ${timeHHmm}`);
  }
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  const second = timeMatch[3] ? Number(timeMatch[3]) : 0;

  const parsed = new Date(year, month - 1, day, hour, minute, second, 0);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day ||
    parsed.getHours() !== hour ||
    parsed.getMinutes() !== minute ||
    parsed.getSeconds() !== second
  ) {
    throw new Error(`Invalid session date/time: ${dateIso} ${timeHHmm}`);
  }
  return parsed;
}

/** Return true when value is a valid local 24-hour HH:mm time string. */
export function isValidTimeHHmm(value: unknown): value is string {
  return (
    typeof value === 'string' && /^([01]\d|2[0-3]):([0-5]\d)$/.test(value)
  );
}

/** Validate and normalize an optional HH:mm time string; returns undefined when blank/nullish. */
export function normalizeOptionalTimeHHmm(
  value: string | null | undefined,
  label: string,
): string | undefined {
  if (value === undefined || value === null) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (!isValidTimeHHmm(trimmed)) {
    throw new Error(`${label} must be a valid HH:mm time.`);
  }
  return trimmed;
}

export type ScheduledEndTimeValidationResult =
  | { ok: true; scheduledEndTime?: string }
  | { ok: false; error: string };

/** Validate optional Scheduled End (HH:mm) against Scheduled Start and current time. */
export function validateScheduledEndTime(input: {
  date: string;
  scheduledStartTime: string;
  scheduledEndTime?: string | null;
  now?: Date | string | number;
}): ScheduledEndTimeValidationResult {
  const trimmedEnd = input.scheduledEndTime?.trim() ?? '';
  if (!trimmedEnd) {
    return { ok: true };
  }
  if (!isValidTimeHHmm(trimmedEnd)) {
    return {
      ok: false,
      error: 'Scheduled End must be a valid HH:mm time.',
    };
  }
  if (!input.date.trim() || !input.scheduledStartTime.trim()) {
    return { ok: true, scheduledEndTime: trimmedEnd };
  }

  let startDate: Date;
  let endDate: Date;
  try {
    startDate = parseLocalDateTime(input.date, input.scheduledStartTime);
    endDate = parseLocalDateTime(input.date, trimmedEnd);
  } catch {
    return { ok: true, scheduledEndTime: trimmedEnd };
  }

  if (endDate.getTime() <= startDate.getTime()) {
    return {
      ok: false,
      error: 'Scheduled End must be after Scheduled Start.',
    };
  }
  if (endDate.getTime() <= toNowMs(input.now)) {
    return {
      ok: false,
      error: 'Scheduled End must be in the future.',
    };
  }
  return { ok: true, scheduledEndTime: trimmedEnd };
}

/** Format an HH:mm time string in 12-hour standard time with AM/PM via formatTime12h. */
export function formatTimeHHmm12h(timeHHmm: string): string {
  return formatTime12h(parseLocalDateTime('2000-01-01', timeHHmm));
}

/** Format elapsed seconds as mm:ss (or h:mm:ss when >= 1 hour). */
export function formatElapsed(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;
  if (hours > 0) {
    return `${hours}:${pad2(minutes)}:${pad2(seconds)}`;
  }
  return `${pad2(minutes)}:${pad2(seconds)}`;
}
