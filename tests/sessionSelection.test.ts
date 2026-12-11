import { describe, expect, it } from 'vitest';
import type { ClassSession } from '../src/db/types.ts';
import { resolveActiveClassSession } from '../src/ui/sessionSelection.ts';

function makeSession(
  id: string,
  sectionId: string,
  status: 'Open' | 'Closed',
  openedAt = '2026-08-03T08:00:00.000Z',
): ClassSession {
  return {
    id,
    sectionId,
    date: '2026-08-03',
    scheduledStartTime: '08:00',
    lateGracePeriodMinutes: 5,
    passTimeLimitMinutes: 10,
    status,
    openedAt,
    closedAt: status === 'Closed' ? '2026-08-03T09:00:00.000Z' : undefined,
  };
}

describe('resolveActiveClassSession', () => {
  it('keeps a newly opened Class Session active when live query still holds stale Closed sessions, then clears pending once present', () => {
    const closed1 = makeSession('s1', 'sec-1', 'Closed');
    const createdOpen = makeSession(
      's2',
      'sec-1',
      'Open',
      '2026-08-03T10:00:00.000Z',
    );

    const staleStep = resolveActiveClassSession({
      activeSectionId: 'sec-1',
      sectionSessions: [closed1],
      activeClassSessionId: 's2',
      pendingSession: createdOpen,
    });

    expect(staleStep.activeClassSessionId).toBe('s2');
    expect(staleStep.activeClassSession).toEqual(createdOpen);
    expect(staleStep.pendingSession).toEqual(createdOpen);

    const liveUpdatedOpen = { ...createdOpen };
    const caughtUpStep = resolveActiveClassSession({
      activeSectionId: 'sec-1',
      sectionSessions: [liveUpdatedOpen, closed1],
      activeClassSessionId: 's2',
      pendingSession: staleStep.pendingSession,
    });

    expect(caughtUpStep.activeClassSessionId).toBe('s2');
    expect(caughtUpStep.activeClassSession).toBe(liveUpdatedOpen);
    expect(caughtUpStep.pendingSession).toBeNull();
  });

  it('keeps the first-ever Class Session active while an empty Section live query is still empty', () => {
    const firstSession = makeSession('s1', 'sec-1', 'Open');

    const pendingStep = resolveActiveClassSession({
      activeSectionId: 'sec-1',
      sectionSessions: [],
      activeClassSessionId: 's1',
      pendingSession: firstSession,
    });

    expect(pendingStep.activeClassSessionId).toBe('s1');
    expect(pendingStep.activeClassSession).toEqual(firstSession);
    expect(pendingStep.pendingSession).toEqual(firstSession);

    const liveSession = { ...firstSession };
    const settledStep = resolveActiveClassSession({
      activeSectionId: 'sec-1',
      sectionSessions: [liveSession],
      activeClassSessionId: 's1',
      pendingSession: pendingStep.pendingSession,
    });

    expect(settledStep.activeClassSessionId).toBe('s1');
    expect(settledStep.activeClassSession).toBe(liveSession);
    expect(settledStep.pendingSession).toBeNull();
  });

  it('prefers Open, then most recent Closed, then null when switching Sections and ignores stale previous-Section sessions', () => {
    const sec1Session = makeSession('s-sec1', 'sec-1', 'Open');
    const sec2ClosedNewest = makeSession(
      's-sec2-new',
      'sec-2',
      'Closed',
      '2026-08-03T11:00:00.000Z',
    );
    const sec2ClosedOlder = makeSession(
      's-sec2-old',
      'sec-2',
      'Closed',
      '2026-08-02T08:00:00.000Z',
    );
    const sec2Open = makeSession(
      's-sec2-open',
      'sec-2',
      'Open',
      '2026-08-03T09:00:00.000Z',
    );

    // While useLiveQuery still returns sec-1's sessions right after switching to sec-2,
    // ignore sec-1 sessions and clear any pending session from sec-1.
    const staleSwitch = resolveActiveClassSession({
      activeSectionId: 'sec-2',
      sectionSessions: [sec1Session],
      activeClassSessionId: 's-sec1',
      pendingSession: sec1Session,
    });
    expect(staleSwitch.activeClassSessionId).toBeNull();
    expect(staleSwitch.activeClassSession).toBeNull();
    expect(staleSwitch.pendingSession).toBeNull();

    // Picks Open session in sec-2 even if Closed session is newer
    const withOpen = resolveActiveClassSession({
      activeSectionId: 'sec-2',
      sectionSessions: [sec2ClosedNewest, sec2Open, sec2ClosedOlder],
      activeClassSessionId: 's-sec1',
      pendingSession: null,
    });
    expect(withOpen.activeClassSessionId).toBe('s-sec2-open');
    expect(withOpen.activeClassSession).toBe(sec2Open);
    expect(withOpen.pendingSession).toBeNull();

    // Picks most recent Closed session (first in sorted list) when none are Open
    const closedOnly = resolveActiveClassSession({
      activeSectionId: 'sec-3',
      sectionSessions: [
        makeSession('s-sec3-new', 'sec-3', 'Closed', '2026-08-03T11:00:00.000Z'),
        makeSession('s-sec3-old', 'sec-3', 'Closed', '2026-08-01T08:00:00.000Z'),
      ],
      activeClassSessionId: 's-sec2-open',
      pendingSession: null,
    });
    expect(closedOnly.activeClassSessionId).toBe('s-sec3-new');
    expect(closedOnly.activeClassSession?.id).toBe('s-sec3-new');

    // Empty Section resolves to null
    const emptySection = resolveActiveClassSession({
      activeSectionId: 'sec-4',
      sectionSessions: [],
      activeClassSessionId: 's-sec3-new',
      pendingSession: null,
    });
    expect(emptySection.activeClassSessionId).toBeNull();
    expect(emptySection.activeClassSession).toBeNull();
    expect(emptySection.pendingSession).toBeNull();
  });

  it('preserves an explicitly selected Closed session in the same Section, and resets when clearing all sessions/data', () => {
    const closed1 = makeSession('s1', 'sec-1', 'Closed');
    const open2 = makeSession('s2', 'sec-1', 'Open');

    const keepSelectedClosed = resolveActiveClassSession({
      activeSectionId: 'sec-1',
      sectionSessions: [open2, closed1],
      activeClassSessionId: 's1',
      pendingSession: null,
    });
    expect(keepSelectedClosed.activeClassSessionId).toBe('s1');
    expect(keepSelectedClosed.activeClassSession).toBe(closed1);

    // Clearing all app data (no active section) resets selection and pending state
    const clearedApp = resolveActiveClassSession({
      activeSectionId: null,
      sectionSessions: [],
      activeClassSessionId: 's1',
      pendingSession: open2,
    });
    expect(clearedApp).toEqual({
      activeClassSessionId: null,
      activeClassSession: null,
      pendingSession: null,
    });
  });

  it('clears pendingSession if activeClassSessionId has moved to another session', () => {
    const closed1 = makeSession('s1', 'sec-1', 'Closed');
    const pendingOpen = makeSession('s2', 'sec-1', 'Open');

    const result = resolveActiveClassSession({
      activeSectionId: 'sec-1',
      sectionSessions: [closed1],
      activeClassSessionId: 's1',
      pendingSession: pendingOpen,
    });

    expect(result.activeClassSessionId).toBe('s1');
    expect(result.activeClassSession).toBe(closed1);
    expect(result.pendingSession).toBeNull();
  });
});
