import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  ClipboardList,
  Clock,
  Lock,
  Pencil,
  Plus,
  ScanLine,
  X,
} from 'lucide-react';
import { unlockScanAudio } from '../adapters/audio.ts';
import type {
  ClassSession,
  PassReason,
  Section,
  Student,
} from '../db/types.ts';
import type {
  CheckRService,
  HallPassView,
  SessionRosterEntry,
} from '../service/index.ts';
import { evaluateHallPassTiming } from '../utils/hallPass.ts';
import {
  formatDateDisplay,
  formatElapsed,
  formatTime12h,
  parseLocalDateTime,
} from '../utils/time.ts';
import { HallPassEditDialog } from './HallPassEditDialog.tsx';
import { ManualAttendanceDialog } from './ManualAttendanceDialog.tsx';
import {
  buildManualPassReasonPrompt,
  PassReasonDialog,
  type PassReasonPromptData,
} from './PassReasonDialog.tsx';

interface ActivePassesViewProps {
  service: CheckRService;
  activeSection: Section | null;
  classSessionId: string | null;
  onSelectSession: (classSessionId: string) => void;
  onOpenScanner: () => void;
  onOpenRoster: () => void;
  onOpenSections: () => void;
}

type PassesSegment = 'active' | 'log';

export function ActivePassesView({
  service,
  activeSection,
  classSessionId,
  onSelectSession,
  onOpenScanner,
  onOpenRoster,
  onOpenSections,
}: ActivePassesViewProps) {
  const [segment, setSegment] = useState<PassesSegment>('active');
  const [manualOpen, setManualOpen] = useState(false);
  const [passPrompt, setPassPrompt] = useState<PassReasonPromptData | null>(
    null,
  );
  const [passPromptError, setPassPromptError] = useState<string | null>(null);
  const [submittingPass, setSubmittingPass] = useState(false);
  const [editingPass, setEditingPass] = useState<HallPassView | null>(null);
  const [returningId, setReturningId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const sectionSessions = useLiveQuery(
    () =>
      activeSection
        ? service.listClassSessions(activeSection.id)
        : Promise.resolve([] as ClassSession[]),
    [service, activeSection?.id],
    [] as ClassSession[],
  );

  const activeSession = useLiveQuery(
    () =>
      classSessionId
        ? service.getClassSession(classSessionId)
        : Promise.resolve(undefined),
    [service, classSessionId],
    undefined as ClassSession | undefined,
  );

  const roster = useLiveQuery(
    () =>
      classSessionId
        ? service.getSessionRoster(classSessionId)
        : Promise.resolve([] as SessionRosterEntry[]),
    [service, classSessionId],
    [] as SessionRosterEntry[],
  );

  const sessionPasses = useLiveQuery(
    () =>
      classSessionId
        ? service.listSessionHallPasses(classSessionId)
        : Promise.resolve([] as HallPassView[]),
    [service, classSessionId],
    [] as HallPassView[],
  );

  // Default to Log on Closed Class Sessions and Active on Open Class Sessions.
  useEffect(() => {
    if (!activeSession) return;
    setSegment(activeSession.status === 'Closed' ? 'log' : 'active');
  }, [activeSession?.id, activeSession?.status]);

  const activePasses = useMemo(
    () => sessionPasses.filter((p) => p.hallPass.status === 'Active'),
    [sessionPasses],
  );
  const completedPasses = useMemo(
    () => sessionPasses.filter((p) => p.hallPass.status !== 'Active'),
    [sessionPasses],
  );

  // Live 1-second timer while any Active Hall Pass exists.
  useEffect(() => {
    if (activePasses.length === 0) return;
    setNowTick(Date.now());
    const id = window.setInterval(() => setNowTick(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, [activePasses.length]);

  const unmarkedCount = useMemo(
    () => roster.filter((entry) => entry.attendanceRecord === null).length,
    [roster],
  );

  const passTimeLimitMinutes = activeSession?.passTimeLimitMinutes ?? 10;

  const liveActivePasses = useMemo(() => {
    return activePasses.map((entry) => {
      const timing = evaluateHallPassTiming(
        entry.hallPass,
        passTimeLimitMinutes,
        nowTick,
      );
      return {
        ...entry,
        elapsedMs: timing.elapsedMs,
        elapsedSeconds: timing.elapsedSeconds,
        isOverTime: timing.isOverTime,
      };
    });
  }, [activePasses, nowTick, passTimeLimitMinutes]);

  const overTimeCount = useMemo(
    () => liveActivePasses.filter((p) => p.isOverTime).length,
    [liveActivePasses],
  );

  if (!activeSection) {
    return (
      <div className="p-4">
        <div className="ios-card p-5 space-y-3">
          <h1 className="font-display text-lg font-bold text-[var(--ink)]">
            No Section selected
          </h1>
          <p className="text-sm text-[var(--ink-muted)]">
            Create or select a Section first to monitor Hall Passes.
          </p>
          <button
            type="button"
            onClick={onOpenSections}
            className="ios-btn-primary"
          >
            Go to Sections
          </button>
        </div>
      </div>
    );
  }

  if (!activeSession) {
    return (
      <div className="p-4">
        <div className="ios-card p-5 space-y-3">
          <div className="flex items-center gap-2 text-[var(--hallpass)]">
            <Clock className="h-5 w-5" aria-hidden="true" />
            <h1 className="font-display text-lg font-bold text-[var(--ink)]">
              No Class Session selected
            </h1>
          </div>
          <p className="text-sm text-[var(--ink-muted)]">
            Open a Class Session for{' '}
            <span className="font-semibold text-[var(--ink)]">
              {activeSection.name}
            </span>{' '}
            in Sections to track Hall Passes.
          </p>
          <button
            type="button"
            onClick={onOpenSections}
            className="ios-btn-primary"
          >
            Open Class Session in Sections
          </button>
        </div>
      </div>
    );
  }

  async function handleReturnPass(hallPassId: string) {
    setErrorBanner(null);
    setReturningId(hallPassId);
    try {
      await service.markHallPassReturned({
        hallPassId,
        entryMethod: 'manual',
      });
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Could not return Hall Pass.',
      );
    } finally {
      setReturningId(null);
    }
  }

  function handleStartManualPass(student: Student) {
    if (!activeSession) return;
    setPassPromptError(null);
    setPassPrompt(
      buildManualPassReasonPrompt(student, activeSession, roster, activePasses),
    );
  }

  async function handleConfirmPassReason(
    reason: PassReason,
    reasonNote?: string,
  ) {
    if (!activeSession || !passPrompt) return;
    setPassPromptError(null);
    setSubmittingPass(true);
    try {
      await service.confirmHallPassDeparture({
        classSessionId: activeSession.id,
        studentId: passPrompt.student.id,
        reason,
        reasonNote,
        timeOut: passPrompt.timeOut,
        entryMethod: passPrompt.entryMethod,
      });
      setPassPrompt(null);
      setSegment('active');
    } catch (err) {
      setPassPromptError(
        err instanceof Error ? err.message : 'Could not start Hall Pass.',
      );
    } finally {
      setSubmittingPass(false);
    }
  }

  return (
    <div className="space-y-4 p-4 pb-6">
      {/* Large iOS Title & Header Actions */}
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="ios-title">Passes</h1>
              <span
                className={
                  activeSession.status === 'Open'
                    ? 'rounded-full border border-[var(--attendance)]/25 bg-[var(--attendance-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--attendance-strong)]'
                    : 'inline-flex items-center gap-1 rounded-full bg-[var(--surface-subtle)] px-2.5 py-0.5 text-xs font-semibold text-[var(--ink-muted)]'
                }
              >
                {activeSession.status === 'Closed' && (
                  <Lock className="h-3 w-3" aria-hidden="true" />
                )}
                {activeSession.status}
              </span>
            </div>
            <p className="tabular mt-0.5 text-xs text-[var(--ink-muted)]">
              {activeSession.label ? `${activeSession.label} · ` : ''}
              {formatDateDisplay(activeSession.date)} · Time Limit &gt;{' '}
              {activeSession.passTimeLimitMinutes}m
            </p>
          </div>

          {activeSession.status === 'Open' ? (
            <button
              type="button"
              onClick={() => setManualOpen(true)}
              className="ios-btn-primary shrink-0 px-3 text-xs"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Issue Hall Pass
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenRoster}
              className="ios-btn-secondary shrink-0 px-3 text-xs"
            >
              <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
              Roster
            </button>
          )}
        </div>

        {/* Session Switcher */}
        {sectionSessions.length > 1 && (
          <label className="ios-card flex items-center gap-2 px-3 py-1 text-xs font-medium text-[var(--ink-muted)]">
            <span className="shrink-0">Class Session</span>
            <select
              aria-label="Switch Class Session"
              value={activeSession.id}
              onChange={(e) => onSelectSession(e.target.value)}
              className="min-w-0 flex-1 bg-transparent text-right text-xs font-semibold text-[var(--ink)]"
            >
              {sectionSessions.map((session) => {
                const start12h = formatTime12h(
                  parseLocalDateTime(session.date, session.scheduledStartTime),
                );
                return (
                  <option key={session.id} value={session.id}>
                    {formatDateDisplay(session.date)} · {start12h}
                    {session.label ? ` (${session.label})` : ''} —{' '}
                    {session.status}
                  </option>
                );
              })}
            </select>
          </label>
        )}

        {/* Active vs Log Segmented Control */}
        <div
          role="group"
          aria-label="Hall Pass view"
          className="ios-segmented grid-cols-2"
        >
          <button
            type="button"
            aria-pressed={segment === 'active'}
            onClick={() => setSegment('active')}
            className="ios-seg-btn tabular"
          >
            Active ({liveActivePasses.length})
          </button>
          <button
            type="button"
            aria-pressed={segment === 'log'}
            onClick={() => setSegment('log')}
            className="ios-seg-btn tabular"
          >
            Log ({completedPasses.length})
          </button>
        </div>

        {/* Quick Scanner & Roster Actions */}
        {activeSession.status === 'Open' && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                unlockScanAudio();
                onOpenScanner();
              }}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-[8px] bg-[var(--hallpass)] px-4 text-sm font-semibold text-white hover:bg-[var(--hallpass-ink)]"
            >
              <ScanLine className="h-4 w-4" aria-hidden="true" />
              Scan Hall Pass
            </button>
            <button
              type="button"
              onClick={onOpenRoster}
              className="ios-btn-secondary shrink-0 px-3 text-xs tabular"
            >
              <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
              Roster ({unmarkedCount})
            </button>
          </div>
        )}

        {/* Over Time Alert Strip */}
        {overTimeCount > 0 && (
          <div
            role="status"
            className="ios-reveal flex items-center justify-between gap-2 rounded-[10px] border border-[var(--alert)]/40 bg-[var(--alert-soft)] px-3.5 py-2 text-xs font-semibold text-[var(--alert)]"
          >
            <span className="tabular">
              {overTimeCount} Over Time Hall{' '}
              {overTimeCount === 1 ? 'Pass' : 'Passes'} (&gt;{' '}
              {activeSession.passTimeLimitMinutes}m)
            </span>
            {segment !== 'active' && (
              <button
                type="button"
                onClick={() => setSegment('active')}
                className="rounded-md bg-[var(--alert)] px-2.5 text-xs font-semibold text-white"
              >
                View Active
              </button>
            )}
          </div>
        )}

        {errorBanner && (
          <div
            role="alert"
            className="ios-reveal flex items-start justify-between gap-2 rounded-[10px] border border-[var(--alert)] bg-[var(--alert-soft)] px-3 py-2 text-xs text-[#7F1D1D]"
          >
            <div className="flex items-start gap-2 pt-0.5">
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--alert)]"
                aria-hidden="true"
              />
              <span>{errorBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              aria-label="Dismiss error"
              className="inline-flex items-center justify-center rounded-lg px-2 text-[#7F1D1D]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      {/* Active Segment */}
      {segment === 'active' && (
        <>
          {liveActivePasses.length === 0 ? (
            <div className="ios-card p-6 text-center space-y-2">
              <p className="text-sm font-semibold text-[var(--ink)]">
                No Students currently out of the room
              </p>
              <p className="text-xs text-[var(--ink-muted)]">
                {activeSession.status === 'Open'
                  ? 'Scan a Student card in Hall Pass mode or tap Issue Hall Pass above.'
                  : 'This Class Session is Closed. Switch to Log to review past Hall Passes.'}
              </p>
            </div>
          ) : (
            <ul className="space-y-2.5">
              {liveActivePasses.map((entry) => {
                const { hallPass, student, elapsedSeconds, isOverTime } = entry;
                const isReturning = returningId === hallPass.id;
                return (
                  <li
                    key={hallPass.id}
                    className={`rounded-[10px] p-3.5 space-y-3 bg-[var(--surface)] ${
                      isOverTime
                        ? 'border-2 border-[var(--alert)]'
                        : 'border border-[var(--border)]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="truncate text-[15px] font-semibold text-[var(--ink)]">
                            {student.lastName}, {student.firstName}
                          </p>
                          {isOverTime && (
                            <span className="rounded-full bg-[var(--alert)] px-2 py-0.5 text-[11px] font-bold text-white">
                              Over Time
                            </span>
                          )}
                        </div>
                        <p className="tabular mt-0.5 text-xs text-[var(--ink-muted)]">
                          <span className="font-semibold text-[var(--hallpass-ink)]">
                            {hallPass.reason}
                          </span>
                          {hallPass.reasonNote
                            ? ` · ${hallPass.reasonNote}`
                            : ''}{' '}
                          · Out {formatTime12h(hallPass.timeOut, true)}
                        </p>
                      </div>

                      <div className="shrink-0 text-right">
                        <p
                          className={`scan-code text-base font-bold leading-tight ${
                            isOverTime
                              ? 'text-[var(--alert)]'
                              : 'text-[var(--ink)]'
                          }`}
                        >
                          {formatElapsed(elapsedSeconds)}
                        </p>
                        <p className="text-[11px] font-medium text-[var(--ink-muted)]">
                          elapsed
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isReturning}
                        onClick={() => handleReturnPass(hallPass.id)}
                        className="flex-1 rounded-[8px] bg-[var(--attendance)] px-3 text-sm font-semibold text-white hover:bg-[var(--attendance-strong)] disabled:opacity-50"
                      >
                        {isReturning ? 'Marking Returned…' : 'Mark Returned'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingPass(entry)}
                        aria-label={`Edit Hall Pass for ${student.lastName}, ${student.firstName}`}
                        className="ios-btn-secondary shrink-0 px-3"
                      >
                        <Pencil className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      {/* Log Segment (Returned + Unreturned) */}
      {segment === 'log' && (
        <>
          {completedPasses.length === 0 ? (
            <div className="ios-card p-6 text-center space-y-1.5">
              <p className="text-sm font-semibold text-[var(--ink)]">
                No completed Hall Passes yet
              </p>
              <p className="text-xs text-[var(--ink-muted)]">
                Returned and Unreturned Hall Passes for this Class Session will
                appear here.
              </p>
            </div>
          ) : (
            <ul className="ios-list">
              {completedPasses.map((entry) => {
                const { hallPass, student, elapsedSeconds, isOverTime } = entry;
                return (
                  <li
                    key={hallPass.id}
                    className="flex items-center justify-between gap-2.5 px-3.5 py-3"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="truncate text-[15px] font-semibold text-[var(--ink)]">
                          {student.lastName}, {student.firstName}
                        </p>
                        <span
                          className={
                            hallPass.status === 'Returned'
                              ? 'rounded-full border border-[var(--attendance)]/25 bg-[var(--attendance-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--attendance-strong)]'
                              : 'rounded-full border border-[var(--alert)]/30 bg-[var(--alert-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--alert)]'
                          }
                        >
                          {hallPass.status}
                        </span>
                        {isOverTime && (
                          <span className="rounded-full bg-[var(--alert)] px-2 py-0.5 text-[11px] font-bold text-white">
                            Over Time
                          </span>
                        )}
                      </div>
                      <p className="tabular mt-0.5 text-xs text-[var(--ink-muted)]">
                        {hallPass.reason}
                        {hallPass.reasonNote
                          ? ` · ${hallPass.reasonNote}`
                          : ''}{' '}
                        · Out {formatTime12h(hallPass.timeOut, true)}
                        {hallPass.timeBack
                          ? ` → ${formatTime12h(hallPass.timeBack, true)}`
                          : ' · No Time Back'}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {hallPass.timeBack && (
                        <span className="scan-code text-xs text-[var(--ink)]">
                          {formatElapsed(elapsedSeconds)}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => setEditingPass(entry)}
                        aria-label={`Edit Hall Pass for ${student.lastName}, ${student.firstName}`}
                        className="ios-btn-secondary shrink-0 px-3"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      <ManualAttendanceDialog
        open={manualOpen}
        onClose={() => setManualOpen(false)}
        service={service}
        classSession={activeSession}
        roster={roster}
        mode="hallPass"
        onStartHallPass={handleStartManualPass}
      />

      <PassReasonDialog
        prompt={passPrompt}
        submitting={submittingPass}
        errorMessage={passPromptError}
        onSelectReason={handleConfirmPassReason}
        onCancel={() => {
          setPassPrompt(null);
          setPassPromptError(null);
        }}
      />

      <HallPassEditDialog
        passView={editingPass}
        sessionDate={activeSession.date}
        service={service}
        onClose={() => setEditingPass(null)}
      />
    </div>
  );
}
