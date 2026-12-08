import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardList,
  RefreshCw,
  Search,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import { playScanTone, unlockScanAudio } from '../adapters/audio.ts';
import {
  createCameraController,
  type CameraController,
} from '../adapters/camera.ts';
import {
  DEFAULT_APP_SETTINGS,
  type AttendanceRecord,
  type ClassSession,
  type HallPass,
  type PassReason,
  type PreferredCamera,
  type Section,
  type Student,
} from '../db/types.ts';
import type { CheckRService, HallPassView, ScanMode } from '../service/index.ts';
import { classifyArrivalStatus, type SessionRosterEntry } from '../service/sessions.ts';
import { formatTime12h, parseLocalDateTime } from '../utils/time.ts';
import { ManualAttendanceDialog } from './ManualAttendanceDialog.tsx';
import {
  PassReasonDialog,
  type PassReasonPromptData,
} from './PassReasonDialog.tsx';

const UNDO_BANNER_DURATION_MS = 5_000;
const BLUR_HINT_DELAY_MS = 4_000;

interface ScannerViewProps {
  service: CheckRService;
  activeSection: Section | null;
  classSession: ClassSession | null;
  scanMode: ScanMode;
  onChangeScanMode: (mode: ScanMode) => void;
  onOpenRoster: () => void;
  onOpenPasses: () => void;
  onOpenSections: () => void;
}

interface ScanBannerState {
  id: number;
  tone: 'green' | 'amber' | 'red';
  title: string;
  detail: string;
  undoToken?: string;
  persist?: boolean;
  earlyReturn?: {
    hallPassId: string;
    student: Student;
  };
}

type AttendanceOverride = 'Present' | 'Late' | null;

export function ScannerView({
  service,
  activeSection,
  classSession,
  scanMode,
  onChangeScanMode,
  onOpenRoster,
  onOpenPasses,
  onOpenSections,
}: ScannerViewProps) {
  const [attendanceOverride, setAttendanceOverride] =
    useState<AttendanceOverride>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [passPrompt, setPassPrompt] = useState<PassReasonPromptData | null>(
    null,
  );
  const [passPromptError, setPassPromptError] = useState<string | null>(null);
  const [submittingPass, setSubmittingPass] = useState(false);
  const [cameraLive, setCameraLive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [banner, setBanner] = useState<ScanBannerState | null>(null);
  const [bannerFocusHeld, setBannerFocusHeld] = useState(false);
  const [showFurtherBackHint, setShowFurtherBackHint] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controllerRef = useRef<CameraController | null>(null);
  const inFlightScanRef = useRef(false);
  const manualOpenRef = useRef(manualOpen);
  manualOpenRef.current = manualOpen;
  const passPromptOpenRef = useRef(passPrompt !== null);
  passPromptOpenRef.current = passPrompt !== null;

  const settings = useLiveQuery(
    () => service.getSettings(),
    [service],
    DEFAULT_APP_SETTINGS,
  );

  const roster = useLiveQuery(
    () =>
      classSession
        ? service.getSessionRoster(classSession.id)
        : Promise.resolve([] as SessionRosterEntry[]),
    [service, classSession?.id],
    [] as SessionRosterEntry[],
  );

  const activePasses = useLiveQuery(
    () =>
      classSession
        ? service.listActiveHallPasses(classSession.id)
        : Promise.resolve([] as HallPassView[]),
    [service, classSession?.id],
    [] as HallPassView[],
  );

  const activePassCount = activePasses.length;
  const overdueThresholdMs =
    (classSession?.overdueThresholdMinutes ?? 10) * 60_000;
  const overdueCount = useMemo(
    () =>
      activePasses.filter(
        (p) => nowTick - new Date(p.hallPass.timeOut).getTime() > overdueThresholdMs,
      ).length,
    [activePasses, nowTick, overdueThresholdMs],
  );

  const tallies = useMemo(() => {
    let marked = 0;
    let unmarked = 0;
    for (const entry of roster) {
      if (entry.attendanceRecord) marked += 1;
      else unmarked += 1;
    }
    return { total: roster.length, marked, unmarked };
  }, [roster]);

  const effectiveAttendanceStatus = useMemo(() => {
    if (attendanceOverride) return attendanceOverride;
    if (!classSession) return 'Present' as const;
    return classifyArrivalStatus(classSession, new Date(nowTick));
  }, [attendanceOverride, classSession, nowTick]);

  // Refresh every 1s while Active Hall Passes exist (live Overdue check), otherwise 15s for Late grace cutoff.
  useEffect(() => {
    const intervalMs = activePassCount > 0 ? 1_000 : 15_000;
    const id = window.setInterval(() => setNowTick(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [activePassCount]);

  // Auto-dismiss confirmation banner after 5s unless persistent or focus is held inside it.
  useEffect(() => {
    if (!banner || banner.persist || bannerFocusHeld) return;
    const timer = window.setTimeout(() => {
      setBanner((current) => (current?.id === banner.id ? null : current));
    }, UNDO_BANNER_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [banner, bannerFocusHeld]);

  // Show gentle ~20cm distance fallback hint after 4s of scanning without a scan.
  useEffect(() => {
    if (!cameraLive || banner) {
      setShowFurtherBackHint(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setShowFurtherBackHint(true);
    }, BLUR_HINT_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [cameraLive, banner]);

  const latestScanRef = useRef<(rawPayload: string) => Promise<void>>(
    async () => {},
  );
  latestScanRef.current = async (rawPayload: string) => {
    if (
      !classSession ||
      classSession.status !== 'Open' ||
      manualOpenRef.current ||
      passPromptOpenRef.current ||
      inFlightScanRef.current
    ) {
      return;
    }

    inFlightScanRef.current = true;
    try {
      const result = await service.handleScan({
        rawPayload,
        classSessionId: classSession.id,
        mode: scanMode,
        attendanceOverride,
      });

      if (result.outcome === 'cooldown') {
        return;
      }

      const id = Date.now() + Math.random();
      if (result.outcome === 'logged') {
        playScanTone('logged', settings.soundMuted);
        if (result.mode === 'attendance') {
          setBanner({
            id,
            tone: 'green',
            title: `${result.student.lastName}, ${result.student.firstName}`,
            detail: `Marked ${result.record.status} · ${formatTime12h(result.record.recordedAt, true)}`,
            undoToken: result.undoToken,
          });
        } else {
          setBanner({
            id,
            tone: 'green',
            title: `${result.student.lastName}, ${result.student.firstName}`,
            detail: `Returned (${result.hallPass.reason}) · ${formatTime12h(result.hallPass.timeBack!, true)}`,
            undoToken: result.undoToken,
          });
        }
      } else if (result.outcome === 'promptPassReason') {
        setPassPromptError(null);
        setPassPrompt({
          student: result.student,
          timeOut: result.timeOut,
          activeRestroomCount: result.activeRestroomCount,
          needsAutoAttendance: result.needsAutoAttendance,
          autoAttendanceStatus: result.autoAttendanceStatus,
          entryMethod: 'qr',
        });
      } else if (result.outcome === 'promptEarlyReturn') {
        playScanTone('warning', settings.soundMuted);
        setBanner({
          id,
          tone: 'amber',
          title: `${result.student.lastName}, ${result.student.firstName}`,
          detail: `Just left ${result.elapsedSeconds}s ago — Mark Returned?`,
          persist: true,
          earlyReturn: {
            hallPassId: result.hallPass.id,
            student: result.student,
          },
        });
      } else if (result.outcome === 'duplicate') {
        playScanTone('warning', settings.soundMuted);
        setBanner({
          id,
          tone: 'amber',
          title: `${result.student.lastName}, ${result.student.firstName}`,
          detail: `Already ${result.existingRecord.status} (${formatTime12h(result.existingRecord.recordedAt, true)})`,
        });
      } else if (result.outcome === 'wrongSection') {
        playScanTone('error', settings.soundMuted);
        setBanner({
          id,
          tone: 'red',
          title: `Wrong Section · ${result.student.lastName}, ${result.student.firstName}`,
          detail: `Enrolled in ${result.actualSectionName} · ${formatTime12h(result.recordedAt, true)}`,
        });
      } else if (result.outcome === 'unrecognized') {
        playScanTone('error', settings.soundMuted);
        const detailByReason = {
          invalidFormat: 'Unrecognized QR code (not a CheckR card).',
          unknownOrRetired: 'Unknown or retired Scan Code.',
          inactiveStudent: 'Student is marked Inactive.',
        } as const;
        setBanner({
          id,
          tone: 'red',
          title: 'QR Not Accepted',
          detail: `${detailByReason[result.reason]} · ${formatTime12h(result.recordedAt, true)}`,
        });
      }
    } catch (error) {
      playScanTone('error', settings.soundMuted);
      setBanner({
        id: Date.now() + Math.random(),
        tone: 'red',
        title: 'Scan Could Not Be Saved',
        detail:
          error instanceof Error ? error.message : 'Device storage error.',
      });
    } finally {
      inFlightScanRef.current = false;
    }
  };

  // Mount camera controller for Open Class Session; dispose on leave/unmount.
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl || !classSession || classSession.status !== 'Open') {
      setCameraLive(false);
      return;
    }

    let cancelled = false;
    const controller = createCameraController({
      videoEl,
      facingMode: settings.preferredCamera,
      onQrDetected: (rawValue) => {
        void latestScanRef.current(rawValue);
      },
      onCameraError: (message) => {
        if (!cancelled) {
          setCameraLive(false);
          setCameraError(message);
        }
      },
      onCameraPaused: () => {
        if (!cancelled) {
          setCameraLive(false);
        }
      },
    });
    controllerRef.current = controller;

    void controller.start(settings.preferredCamera).then((started) => {
      if (!cancelled) {
        setCameraLive(started);
        if (started) setCameraError(null);
      }
    });

    return () => {
      cancelled = true;
      controller.dispose();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
      setCameraLive(false);
    };
    // Intentionally keyed on session identity & status; flip camera updates via handleFlipCamera.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classSession?.id, classSession?.status]);

  async function handleResumeCamera() {
    unlockScanAudio();
    const controller = controllerRef.current;
    if (!controller) return;
    setCameraError(null);
    const started = await controller.start(settings.preferredCamera);
    setCameraLive(started);
  }

  async function handleFlipCamera() {
    unlockScanAudio();
    const nextCamera: PreferredCamera =
      settings.preferredCamera === 'environment' ? 'user' : 'environment';
    await service.updateSettings({ preferredCamera: nextCamera });
    const controller = controllerRef.current;
    if (controller) {
      setCameraError(null);
      const started = await controller.start(nextCamera);
      setCameraLive(started);
    }
  }

  async function handleToggleMute() {
    const nextMuted = !settings.soundMuted;
    if (!nextMuted) {
      unlockScanAudio();
    }
    await service.updateSettings({ soundMuted: nextMuted });
  }

  function handleCycleOverride() {
    setAttendanceOverride((prev) => {
      if (prev === null) return 'Present';
      if (prev === 'Present') return 'Late';
      return null;
    });
  }

  async function handleUndo() {
    if (!banner?.undoToken) return;
    const token = banner.undoToken;
    setBanner(null);
    setBannerFocusHeld(false);
    await service.undoScanAction(token);
  }

  function handleManualRecorded(student: Student, record: AttendanceRecord) {
    setBanner({
      id: Date.now() + Math.random(),
      tone: 'green',
      title: `${student.lastName}, ${student.firstName}`,
      detail: `Marked ${record.status} (Manual) · ${formatTime12h(record.recordedAt, true)}`,
    });
  }

  function handleStartManualHallPass(student: Student) {
    if (!classSession) return;
    const nowIso = new Date().toISOString();
    const rosterEntry = roster.find((e) => e.student.id === student.id);
    const existing = rosterEntry?.attendanceRecord ?? null;
    const needsAutoAttendance = !existing || existing.status === 'Absent';
    const autoAttendanceStatus = needsAutoAttendance
      ? classifyArrivalStatus(classSession, nowIso)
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
    if (!classSession || !passPrompt) return;
    setPassPromptError(null);
    setSubmittingPass(true);
    try {
      const res = await service.confirmHallPassDeparture({
        classSessionId: classSession.id,
        studentId: passPrompt.student.id,
        reason,
        reasonNote,
        timeOut: passPrompt.timeOut,
        entryMethod: passPrompt.entryMethod,
      });
      setPassPrompt(null);
      if (res.autoAttendanceRecord) {
        playScanTone('warning', settings.soundMuted);
        setBanner({
          id: Date.now() + Math.random(),
          tone: 'amber',
          title: `${res.student.lastName}, ${res.student.firstName}`,
          detail: `Hall Pass (${res.hallPass.reason}) · Auto-marked ${res.autoAttendanceRecord.status} · ${formatTime12h(res.hallPass.timeOut, true)}`,
          undoToken: res.undoToken,
        });
      } else {
        playScanTone('logged', settings.soundMuted);
        setBanner({
          id: Date.now() + Math.random(),
          tone: 'green',
          title: `${res.student.lastName}, ${res.student.firstName}`,
          detail: `Hall Pass started (${res.hallPass.reason}) · Out ${formatTime12h(res.hallPass.timeOut, true)}`,
          undoToken: res.undoToken,
        });
      }
    } catch (error) {
      setPassPromptError(
        error instanceof Error ? error.message : 'Could not start Hall Pass.',
      );
    } finally {
      setSubmittingPass(false);
    }
  }

  async function handleConfirmEarlyReturn() {
    if (!banner?.earlyReturn) return;
    const { hallPassId } = banner.earlyReturn;
    try {
      const res = await service.confirmEarlyHallPassReturn({ hallPassId });
      playScanTone('logged', settings.soundMuted);
      setBannerFocusHeld(false);
      setBanner({
        id: Date.now() + Math.random(),
        tone: 'green',
        title: `${res.student.lastName}, ${res.student.firstName}`,
        detail: `Returned (${res.hallPass.reason}) · ${formatTime12h(res.hallPass.timeBack!, true)}`,
        undoToken: res.undoToken,
      });
    } catch (error) {
      playScanTone('error', settings.soundMuted);
      setBanner({
        id: Date.now() + Math.random(),
        tone: 'red',
        title: 'Return Failed',
        detail:
          error instanceof Error ? error.message : 'Could not return pass.',
      });
    }
  }

  function handleManualHallPassReturned(
    student: Student,
    hallPass: HallPass,
    undoToken: string,
  ) {
    setManualOpen(false);
    playScanTone('logged', settings.soundMuted);
    setBanner({
      id: Date.now() + Math.random(),
      tone: 'green',
      title: `${student.lastName}, ${student.firstName}`,
      detail: `Returned (${hallPass.reason}) · ${formatTime12h(hallPass.timeBack!, true)}`,
      undoToken,
    });
  }

  if (!activeSection || !classSession) {
    return (
      <div className="p-4">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3">
          <h2 className="text-base font-semibold text-[var(--ink)]">
            No Open Class Session
          </h2>
          <p className="text-sm text-[var(--ink-muted)]">
            Open a Class Session from Sections to launch the QR Scanner.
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

  if (classSession.status === 'Closed') {
    const start12h = formatTime12h(
      parseLocalDateTime(classSession.date, classSession.scheduledStartTime),
    );
    return (
      <div className="p-4">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3">
          <h2 className="text-base font-semibold text-[var(--ink)]">
            Class Session is Closed
          </h2>
          <p className="text-sm text-[var(--ink-muted)]">
            {activeSection.name} · {classSession.date} ({start12h}) is Closed.
            Open a new Class Session to scan QR cards, or review and edit records
            in the Roster.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onOpenRoster}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--attendance)] px-4 text-sm font-semibold text-white hover:bg-[var(--attendance-strong)]"
            >
              <ClipboardList className="h-4 w-4" />
              Open Roster
            </button>
            <button
              type="button"
              onClick={onOpenSections}
              className="rounded-xl border border-[var(--border-strong)] bg-[var(--paper)] px-4 text-sm font-medium text-[var(--ink)]"
            >
              Sections
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isFrontCamera = settings.preferredCamera === 'user';

  return (
    <div className="var-b-shell">
      {/* Top ~58% Edge-to-Edge Viewfinder */}
      <div className="var-b-viewfinder">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          aria-label="Live QR Scanner viewfinder"
          className={`var-b-video${isFrontCamera ? ' mirrored' : ''}`}
        />

        {/* Top Translucent HUD Pills */}
        <div className="var-b-hud-top">
          <div className="hud-pill truncate">
            <span className="truncate">{activeSection.name}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular shrink-0">
              {tallies.marked}/{tallies.total}
            </span>
          </div>

          <button
            type="button"
            onClick={onOpenPasses}
            className="hud-pill shrink-0"
            aria-label={`Active Hall Passes: ${activePassCount}${
              overdueCount > 0 ? `, ${overdueCount} Overdue` : ''
            }`}
          >
            <span
              className={`inline-block h-2 w-2 rounded-full ${
                overdueCount > 0
                  ? 'bg-red-400'
                  : activePassCount > 0
                    ? 'bg-amber-400'
                    : 'bg-emerald-400'
              }`}
            />
            <span className="tabular">
              {activePassCount} Active
              {overdueCount > 0 ? ` · ${overdueCount} Overdue` : ''}
            </span>
          </button>
        </div>

        {/* ~20 cm Framing Guide Reticle */}
        {cameraLive && (
          <>
            <div
              className={`vf-reticle${
                scanMode === 'hallPass' ? ' hallpass' : ''
              }`}
              aria-hidden="true"
            >
              <div className="vf-scanline" />
            </div>
            <div className="vf-distance-hint" aria-hidden="true">
              <span>
                {showFurtherBackHint
                  ? 'Hold slightly further back if blurry (~20 cm)'
                  : 'Frame QR card ~20 cm away'}
              </span>
            </div>
          </>
        )}

        {/* Camera Paused / Error Overlay */}
        {!cameraLive && (
          <div className="vf-paused-overlay">
            <Camera className="h-9 w-9 text-slate-300" />
            <div className="space-y-1 max-w-xs">
              <p className="text-sm font-semibold">
                {cameraError ? 'Camera Unavailable' : 'Camera Paused'}
              </p>
              <p className="text-xs text-slate-300">
                {cameraError ??
                  'Tap below to resume live QR scanning with rear camera.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={handleResumeCamera}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--attendance)] px-4 text-sm font-semibold text-white hover:bg-[var(--attendance-strong)]"
              >
                <Camera className="h-4 w-4" />
                Resume Camera
              </button>
              <button
                type="button"
                onClick={() => setManualOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-4 text-sm font-semibold text-white"
              >
                <Search className="h-4 w-4" />
                Manual
              </button>
            </div>
          </div>
        )}

        {/* Bottom-Anchored Confirmation Banner */}
        {banner && (
          <div
            className="var-b-banner-slot"
            onFocusCapture={() => setBannerFocusHeld(true)}
            onBlurCapture={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setBannerFocusHeld(false);
              }
            }}
            onPointerEnter={() => setBannerFocusHeld(true)}
            onPointerLeave={() => setBannerFocusHeld(false)}
          >
            <div
              role="status"
              aria-live="polite"
              className={`scan-banner ${banner.tone}`}
            >
              <div className="flex items-start gap-2.5 min-w-0">
                {banner.tone === 'green' && (
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
                )}
                {banner.tone === 'amber' && (
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
                )}
                {banner.tone === 'red' && (
                  <XCircle className="mt-0.5 h-5 w-5 shrink-0" />
                )}
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold">{banner.title}</p>
                  <p className="tabular text-xs opacity-95">{banner.detail}</p>
                </div>
              </div>

              {banner.earlyReturn ? (
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleConfirmEarlyReturn}
                    className="banner-btn solid"
                  >
                    Mark Returned
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBanner(null);
                      setBannerFocusHeld(false);
                    }}
                    className="banner-btn"
                  >
                    Keep Active
                  </button>
                </div>
              ) : (
                banner.undoToken && (
                  <button
                    type="button"
                    onClick={handleUndo}
                    className="banner-btn"
                  >
                    Undo
                  </button>
                )
              )}
            </div>
          </div>
        )}
      </div>

      {/* Lower ~42% Thumb Deck */}
      <div className="var-b-deck">
        {/* 52px Full-Width Mode Toggle */}
        <div
          className="mode-switch"
          role="group"
          aria-label="Scanner mode"
        >
          <button
            type="button"
            aria-pressed={scanMode === 'attendance'}
            onClick={() => {
              unlockScanAudio();
              onChangeScanMode('attendance');
            }}
            className={`mode-switch-btn${
              scanMode === 'attendance' ? ' active-attendance' : ''
            }`}
          >
            Attendance
          </button>
          <button
            type="button"
            aria-pressed={scanMode === 'hallPass'}
            onClick={() => {
              unlockScanAudio();
              onChangeScanMode('hallPass');
            }}
            className={`mode-switch-btn${
              scanMode === 'hallPass' ? ' active-hallpass' : ''
            }`}
          >
            Hall Pass
          </button>
        </div>

        {/* Contextual Strip + Manual Button */}
        <div className="var-b-context-row">
          {scanMode === 'attendance' ? (
            <button
              type="button"
              onClick={handleCycleOverride}
              aria-label={`Attendance marking mode: ${effectiveAttendanceStatus}${
                attendanceOverride ? ' override' : ' automatic grace period'
              }. Tap to change.`}
              className="marking-pill"
            >
              <span
                className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${
                  effectiveAttendanceStatus === 'Present'
                    ? 'bg-[var(--success)]'
                    : 'bg-[var(--hallpass)]'
                }`}
              />
              <span className="truncate">
                Marking: {effectiveAttendanceStatus}
              </span>
              <span className="shrink-0 rounded-md bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)]">
                {attendanceOverride ? 'Override' : 'Auto (Grace)'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenPasses}
              className="marking-pill justify-between"
            >
              <span className="truncate text-[var(--ink-muted)]">
                {activePassCount === 0
                  ? 'No Active Hall Passes'
                  : `Out: ${activePasses[0].student.lastName}, ${activePasses[0].student.firstName}${
                      activePassCount > 1 ? ` +${activePassCount - 1}` : ''
                    }`}
              </span>
              <span
                className={`tabular shrink-0 font-bold ${
                  overdueCount > 0
                    ? 'text-[var(--alert)]'
                    : 'text-[var(--hallpass-ink)]'
                }`}
              >
                {overdueCount > 0
                  ? `${overdueCount} overdue`
                  : `${activePassCount} out`}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setManualOpen(true)}
            className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-semibold text-white ${
              scanMode === 'hallPass'
                ? 'bg-[var(--hallpass)] hover:bg-[var(--hallpass-ink)]'
                : 'bg-[var(--attendance)] hover:bg-[var(--attendance-strong)]'
            }`}
          >
            <Search className="h-4 w-4" />
            Manual
          </button>
        </div>

        {/* 4-Column Thumb Utility Row */}
        <div className="var-b-util-row">
          <button
            type="button"
            onClick={handleFlipCamera}
            aria-label={`Flip camera (currently ${
              isFrontCamera ? 'front' : 'rear'
            })`}
            className="util-pill"
          >
            <RefreshCw className="h-4 w-4 text-[var(--ink-muted)]" />
            <span>Flip</span>
          </button>

          <button
            type="button"
            aria-pressed={settings.soundMuted}
            onClick={handleToggleMute}
            className="util-pill"
          >
            {settings.soundMuted ? (
              <VolumeX className="h-4 w-4 text-[var(--alert)]" />
            ) : (
              <Volume2 className="h-4 w-4 text-[var(--attendance)]" />
            )}
            <span>{settings.soundMuted ? 'Muted' : 'Audio'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenRoster}
            className="util-pill"
          >
            <strong className="tabular text-sm leading-none text-[var(--ink)]">
              {tallies.unmarked}
            </strong>
            <span>Unmarked</span>
          </button>

          <button
            type="button"
            onClick={onOpenPasses}
            className="util-pill"
          >
            <strong className="tabular text-sm leading-none text-[var(--ink)]">
              {activePassCount}
            </strong>
            <span>Passes</span>
          </button>
        </div>
      </div>

      <ManualAttendanceDialog
        open={manualOpen}
        onClose={() => setManualOpen(false)}
        service={service}
        classSession={classSession}
        roster={roster}
        mode={scanMode}
        onRecorded={handleManualRecorded}
        onStartHallPass={handleStartManualHallPass}
        onHallPassReturned={handleManualHallPassReturned}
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
    </div>
  );
}
