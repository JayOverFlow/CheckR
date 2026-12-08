import type { HallPass } from '../db/types.ts';

export interface HallPassTiming {
  durationMs: number | null;
  elapsedMs: number;
  elapsedSeconds: number;
  durationMinutes: number | null;
  isOverdue: boolean;
}

export function evaluateHallPassTiming(
  hallPass: Pick<HallPass, 'status' | 'timeOut' | 'timeBack'>,
  overdueThresholdMinutes: number,
  nowMs: number = Date.now(),
): HallPassTiming {
  const thresholdMs = overdueThresholdMinutes * 60_000;
  const timeOutMs = new Date(hallPass.timeOut).getTime();

  let durationMs: number | null = null;
  if (hallPass.status === 'Active') {
    durationMs = Math.max(0, nowMs - timeOutMs);
  } else if (hallPass.status === 'Returned' && hallPass.timeBack) {
    durationMs = Math.max(0, new Date(hallPass.timeBack).getTime() - timeOutMs);
  }

  const elapsedMs = durationMs ?? 0;
  return {
    durationMs,
    elapsedMs,
    elapsedSeconds: Math.floor(elapsedMs / 1000),
    durationMinutes: durationMs !== null ? durationMs / 60_000 : null,
    isOverdue: durationMs !== null && durationMs > thresholdMs,
  };
}
