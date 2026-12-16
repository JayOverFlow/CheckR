import { formatDateIso, parseLocalDateTime } from '../utils/time.ts';

export interface CustomDateRange {
  startDate: string;
  endDate: string;
}

/**
 * Update a Custom date range while keeping `startDate <= endDate` and ignoring
 * empty or invalid calendar inputs from native date pickers.
 */
export function syncCustomDateRange(
  current: CustomDateRange,
  field: keyof CustomDateRange,
  nextValue: string,
): CustomDateRange {
  let normalized: string;
  try {
    normalized = formatDateIso(parseLocalDateTime(nextValue, '00:00'));
  } catch {
    return current;
  }
  if (field === 'startDate') {
    return {
      startDate: normalized,
      endDate: normalized > current.endDate ? normalized : current.endDate,
    };
  }
  return {
    startDate: normalized < current.startDate ? normalized : current.startDate,
    endDate: normalized,
  };
}

export function computeLateRate(
  presentCount: number,
  lateCount: number,
): number | null {
  const attending = presentCount + lateCount;
  if (attending <= 0) {
    return null;
  }
  return lateCount / attending;
}

export function computePassesPerSession(
  totalPasses: number,
  sessionsHeld: number,
): number | null {
  if (sessionsHeld <= 0) {
    return null;
  }
  return totalPasses / sessionsHeld;
}

export function computePassReasonPercent(count: number, total: number): number {
  if (total <= 0) {
    return 0;
  }
  return Math.round((count / total) * 100);
}
