import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  ClipboardList,
  Clock,
  Lock,
  Pencil,
  ScanLine,
  Search,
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
import {
  formatElapsed,
  formatTime12h,
  parseLocalDateTime,
} from '../utils/time.ts';
import { HallPassEditDialog } from './HallPassEditDialog.tsx';
import { ManualAttendanceDialog } from './ManualAttendanceDialog.tsx';
import {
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

export function ActivePassesView({
  service,
  activeSection,
  classSessionId,
  onSelectSession,
  onOpenScanner,
  onOpenRoster,
  onOpenSections,
}: ActivePassesViewProps) {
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

  const thresholdMs = (activeSession?.overdueThresholdMinutes ?? 10) * 60_000;

  const liveActivePasses = useMemo(() => {
    return activePasses.map((entry) => {
      const elapsedMs = Math.max(
        0,
        nowTick - new Date(entry.hallPass.timeOut).getTime(),
      );
      return {
        ...entry,
        elapsedMs,
        elapsedSeconds: Math.floor(elapsedMs / 1000),
        isOverdue: elapsedMs > thresholdMs,
      };
    });
  }, [activePasses, nowTick, thresholdMs]);

  const overdueCount = useMemo(
    () => liveActivePasses.filter((p) => p.isOverdue).length,
    [liveActivePasses],
  );

  if (!activeSection) {
    return (
      <div className="p-4">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3">
          <h2 className="text-base font-semibold text-[var(--ink)]">
            No Section selected
          </h2>
          <p className="text-sm text-[var(--ink-muted)]">
            Create or select a Section first to monitor Hall Passes.
          </p>
          <button
            type="button"
            onClick={onOpenSections}
            className="rounded-xl bg-[var(--attendance)] px-4 text-sm font-semibold text-white hover:bg-[var(--attendance-strong)]"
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
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3">
          <div className="flex items-center gap-2 text-[var(--hallpass)]">
            <Clock className="h-5 w-5" />
            <h2 className="text-base font-semibold text-[var(--ink)]">
              No Class Session selected
            </h2>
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
            className="rounded-xl bg-[var(--attendance)] px-4 text-sm font-semibold text-white hover:bg-[var(--attendance-strong)]"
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
    const nowIso = new Date().toISOString();
    const rosterEntry = roster.find((e) => e.student.id === student.id);
    const existing = rosterEntry?.attendanceRecord ?? null;
    const needsAutoAttendance = !existing || existing.status === 'Absent';
    const autoAttendanceStatus = needsAutoAttendance
      ? service.classifyArrivalStatus(activeSession, nowIso)
      : null;
    const activeRestroomCount = activePasses.filter(
      (p) => p.hallPass.reason === 'Restroom',
    ).length;

    setPassPromptError(null);
    setPassPrompt({
      student,
      timeOut: nowIso,
      activeRestroomCount,
      needsAutoAttendance,
      autoAttendanceStatus,
      entryMethod: 'manual',
    });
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
    } catch (err) {
      setPassPromptError(
        err instanceof Error ? err.message : 'Could not start Hall Pass.',
      );
    } finally {
      setSubmittingPass(false);
    }
  }

  return (
    <div className="var-b-subview">
      {/* Sub-view Header */}
      <div className="var-b-subview-header space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-base font-bold text-[var(--ink)]">
                Active Hall Passes
              </h2>
              <span
                className={
                  activeSession.status === 'Open'
                    ? 'rounded-full bg-[var(--success-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--success)]'
                    : 'inline-flex items-center gap-1 rounded-full bg-[var(--surface-subtle)] px-2.5 py-0.5 text-xs font-semibold text-[var(--ink-muted)]'
                }
              >
                {activeSession.status === 'Closed' && (
                  <Lock className="h-3 w-3" />
                )}
                {activeSession.status}
              </span>
            </div>
            <p className="tabular mt-0.5 text-xs text-[var(--ink-muted)]">
              {activeSection.name}
              {activeSession.label ? ` · ${activeSession.label}` : ''} · Overdue
              &gt; {activeSession.overdueThresholdMinutes}m
            </p>
          </div>

          <button
            type="button"
            onClick={onOpenRoster}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--paper)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
          >
            <ClipboardList className="h-3.5 w-3.5" />
            Roster{activeSession.status === 'Open' ? ` (${unmarkedCount})` : ''}
          </button>
        </div>

        {sectionSessions.length > 1 && (
          <label className="flex items-center gap-2 text-xs font-medium text-[var(--ink-muted)]">
            <span className="shrink-0">Session:</span>
            <select
              aria-label="Switch Class Session"
              value={activeSession.id}
              onChange={(e) => onSelectSession(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--paper)] px-2.5 text-xs font-medium text-[var(--ink)]"
            >
              {sectionSessions.map((session) => {
                const start12h = formatTime12h(
                  parseLocalDateTime(session.date, session.scheduledStartTime),
                );
                return (
                  <option key={session.id} value={session.id}>
                    {session.date} · {start12h}
                    {session.label ? ` (${session.label})` : ''} —{' '}
                    {session.status}
                  </option>
                );
              })}
            </select>
          </label>
        )}

        <div className="tabular flex flex-wrap items-center gap-1.5 text-xs">
          <span className="rounded-lg bg-[var(--hallpass-soft)] px-2.5 py-1 font-semibold text-[var(--hallpass-ink)]">
            {liveActivePasses.length} Active
          </span>
          <span
            className={
              overdueCount > 0
                ? 'rounded-lg bg-[var(--alert-soft)] px-2.5 py-1 font-bold text-[var(--alert)]'
                : 'rounded-lg bg-[var(--surface-subtle)] px-2.5 py-1 font-medium text-[var(--ink-muted)]'
            }
          >
            {overdueCount} Overdue
          </span>
          <span className="rounded-lg bg-[var(--paper)] px-2.5 py-1 font-medium text-[var(--ink-muted)]">
            {completedPasses.length} Logged
          </span>
        </div>

        {errorBanner && (
          <div
            role="alert"
            className="flex items-start justify-between gap-2 rounded-xl border border-[var(--alert)] bg-[var(--alert-soft)] px-3 py-2 text-xs text-[#7F1D1D]"
          >
            <div className="flex items-start gap-2 pt-0.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--alert)]" />
              <span>{errorBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              aria-label="Dismiss error"
              className="inline-flex items-center justify-center rounded-lg px-2 text-[#7F1D1D]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      {/* Scrollable Passes List */}
      <div className="scroll-pane space-y-4">
        {liveActivePasses.length === 0 ? (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 text-center space-y-1.5">
            <p className="text-sm font-semibold text-[var(--ink)]">
              No Students currently out of the room
            </p>
            <p className="text-xs text-[var(--ink-muted)]">
              {activeSession.status === 'Open'
                ? 'Scan a Student card in Hall Pass mode or tap Manual below to start a Hall Pass.'
                : 'This Class Session is Closed.'}
            </p>
          </div>
        ) : (
          <ul className="space-y-2">
            {liveActivePasses.map((entry) => {
              const { hallPass, student, elapsedSeconds, isOverdue } = entry;
              const isReturning = returningId === hallPass.id;
              return (
                <li
                  key={hallPass.id}
                  className={`rounded-2xl border p-3 space-y-2 ${
                    isOverdue
                      ? 'border-[var(--alert)] bg-[var(--alert-soft)]/55'
                      : 'border-[var(--border)] bg-[var(--surface)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="truncate text-sm font-semibold text-[var(--ink)]">
                          {student.lastName}, {student.firstName}
                        </p>
                        {isOverdue && (
                          <span className="rounded-full bg-[var(--alert)] px-2 py-0.5 text-[11px] font-bold text-white">
                            Overdue
                          </span>
                        )}
                      </div>
                      <p className="tabular mt-0.5 text-xs text-[var(--ink-muted)]">
                        <span className="font-semibold text-[var(--hallpass-ink)]">
                          {hallPass.reason}
                        </span>
                        {hallPass.reasonNote ? ` · ${hallPass.reasonNote}` : ''}{' '}
                        · Out {formatTime12h(hallPass.timeOut, true)}
                      </p>
                    </div>

                    <div className="text-right shrink-0">
                      <p
                        className={`tabular text-base font-bold leading-tight ${
                          isOverdue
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
                      className="flex-1 rounded-xl bg-[var(--attendance)] px-3 text-xs font-semibold text-white hover:bg-[var(--attendance-strong)]"
                    >
                      {isReturning ? 'Returning...' : 'Return'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingPass(entry)}
                      aria-label={`Edit Hall Pass for ${student.lastName}, ${student.firstName}`}
                      className="inline-flex items-center justify-center rounded-xl border border-[var(--border-strong)] bg-[var(--paper)] px-3 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {completedPasses.length > 0 && (
          <section className="space-y-2">
            <h3 className="px-1 text-xs font-bold uppercase tracking-wide text-[var(--ink-muted)]">
              Session Hall Pass Log ({completedPasses.length})
            </h3>
            <ul className="space-y-2">
              {completedPasses.map((entry) => {
                const { hallPass, student, elapsedSeconds, isOverdue } = entry;
                return (
                  <li
                    key={hallPass.id}
                    className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="truncate text-sm font-semibold text-[var(--ink)]">
                          {student.lastName}, {student.firstName}
                        </p>
                        <span
                          className={
                            hallPass.status === 'Returned'
                              ? 'rounded-full bg-[var(--success-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--success)]'
                              : 'rounded-full bg-[var(--alert-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--alert)]'
                          }
                        >
                          {hallPass.status}
                        </span>
                        {isOverdue && (
                          <span className="rounded-full bg-[var(--alert)] px-2 py-0.5 text-[11px] font-bold text-white">
                            Overdue
                          </span>
                        )}
                      </div>
                      <p className="tabular mt-0.5 text-xs text-[var(--ink-muted)]">
                        {hallPass.reason}
                        {hallPass.reasonNote ? ` · ${hallPass.reasonNote}` : ''}{' '}
                        · Out {formatTime12h(hallPass.timeOut)}
                        {hallPass.timeBack
                          ? ` → ${formatTime12h(hallPass.timeBack)} (${formatElapsed(elapsedSeconds)})`
                          : ' · No Time Back'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditingPass(entry)}
                      aria-label={`Edit Hall Pass for ${student.lastName}, ${student.firstName}`}
                      className="inline-flex shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--paper)] px-3 text-xs font-medium text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)]"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>

      {/* Sticky Bottom Thumb Action Bar */}
      {activeSession.status === 'Open' && (
        <div className="var-b-sticky-foot">
          <button
            type="button"
            onClick={() => {
              unlockScanAudio();
              onOpenScanner();
            }}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--hallpass)] px-4 text-sm font-semibold text-white hover:bg-[var(--hallpass-ink)]"
          >
            <ScanLine className="h-4 w-4" />
            Scan Hall Pass
          </button>
          <button
            type="button"
            onClick={() => setManualOpen(true)}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--paper)] px-4 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
          >
            <Search className="h-4 w-4" />
            Manual
          </button>
        </div>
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
