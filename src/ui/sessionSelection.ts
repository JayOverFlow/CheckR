import type { ClassSession } from '../db/types.ts';

export interface ResolveClassSessionInput {
  activeSectionId: string | null;
  sectionSessions: readonly ClassSession[];
  activeClassSessionId: string | null;
  pendingSession: ClassSession | null;
}

export interface ResolveClassSessionResult {
  activeClassSessionId: string | null;
  activeClassSession: ClassSession | null;
  pendingSession: ClassSession | null;
}

/**
 * Resolves the active Class Session for the current Section without letting
 * stale live-query snapshots overwrite a newly created pending Class Session.
 */
export function resolveActiveClassSession({
  activeSectionId,
  sectionSessions,
  activeClassSessionId,
  pendingSession,
}: ResolveClassSessionInput): ResolveClassSessionResult {
  if (!activeSectionId) {
    return {
      activeClassSessionId: null,
      activeClassSession: null,
      pendingSession: null,
    };
  }

  const scopedSessions = sectionSessions.filter(
    (session) => session.sectionId === activeSectionId,
  );

  if (
    pendingSession &&
    pendingSession.sectionId === activeSectionId &&
    activeClassSessionId === pendingSession.id
  ) {
    const liveMatch = scopedSessions.find(
      (session) => session.id === pendingSession.id,
    );
    if (liveMatch) {
      return {
        activeClassSessionId: liveMatch.id,
        activeClassSession: liveMatch,
        pendingSession: null,
      };
    }
    return {
      activeClassSessionId: pendingSession.id,
      activeClassSession: pendingSession,
      pendingSession,
    };
  }

  if (scopedSessions.length === 0) {
    return {
      activeClassSessionId: null,
      activeClassSession: null,
      pendingSession: null,
    };
  }

  const current = activeClassSessionId
    ? scopedSessions.find((session) => session.id === activeClassSessionId)
    : undefined;
  if (current) {
    return {
      activeClassSessionId: current.id,
      activeClassSession: current,
      pendingSession: null,
    };
  }

  const openSession = scopedSessions.find(
    (session) => session.status === 'Open',
  );
  const chosen = openSession ?? scopedSessions[0];
  return {
    activeClassSessionId: chosen.id,
    activeClassSession: chosen,
    pendingSession: null,
  };
}
