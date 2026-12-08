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
