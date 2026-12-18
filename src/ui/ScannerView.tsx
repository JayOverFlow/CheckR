import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardList,
  Footprints,
  Info,
  RefreshCw,
  Search,
  Volume2,
  VolumeX,
  X,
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
import type {
  CheckRService,
  HallPassView,
  ScanMode,
} from '../service/index.ts';
import {
  classifyArrivalStatus,
  type SessionRosterEntry,
} from '../service/sessions.ts';
import { evaluateHallPassTiming } from '../utils/hallPass.ts';
import {
  formatDateDisplay,
  formatElapsed,
  formatTime12h,
} from '../utils/time.ts';
import type { AppToastFn } from './appFeedback.ts';
import { ManualAttendanceDialog } from './ManualAttendanceDialog.tsx';
import {
  buildManualPassReasonPrompt,
  PassReasonDialog,
  type PassReasonPromptData,
} from './PassReasonDialog.tsx';
import { formatSessionScheduleRange } from './sessionSchedule.ts';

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
  onToast?: AppToastFn;
}

interface ScanBannerState {
  id: number;
  tone: 'green' | 'amber' | 'red' | 'neutral';
  title: string;
  detail: string;
  undoToken?: string;
  dismissible?: boolean;
  showLookupAction?: boolean;
  persist?: boolean;
  earlyReturn?: {
    hallPassId: string;
    student: Student;
  };
}

type AttendanceOverride = 'Present' | 'Late' | null;

function formatReturnedPassDetail(hallPass: HallPass): string {
  const timeBackDisplay = formatTime12h(hallPass.timeBack!, true);
  const outMs = Date.parse(hallPass.timeOut);
  const backMs = Date.parse(hallPass.timeBack!);
  if (Number.isFinite(outMs) && Number.isFinite(backMs) && backMs >= outMs) {
    const elapsedSeconds = Math.floor((backMs - outMs) / 1_000);
    return `Returned (${hallPass.reason}) · ${formatElapsed(elapsedSeconds)} · ${timeBackDisplay}`;
  }
  return `Returned (${hallPass.reason}) · ${timeBackDisplay}`;
}

export function ScannerView({
  service,
  activeSection,
  classSession,
  scanMode,
  onChangeScanMode,
  onOpenRoster,
  onOpenPasses,
  onOpenSections,
  onToast,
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
  const passTimeLimitMinutes = classSession?.passTimeLimitMinutes ?? 10;
  const overTimeCount = useMemo(
    () =>
      activePasses.filter(
        (p) =>
          evaluateHallPassTiming(p.hallPass, passTimeLimitMinutes, nowTick)
            .isOverTime,
      ).length,
    [activePasses, nowTick, passTimeLimitMinutes],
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

  const autoAttendanceStatus = useMemo(() => {
    if (!classSession) return 'Present' as const;
    return classifyArrivalStatus(classSession, new Date(nowTick));
  }, [classSession, nowTick]);

  // Refresh every 1s while Active Hall Passes exist (live Over Time check), otherwise 15s for Late grace cutoff.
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
            tone: result.record.status === 'Late' ? 'amber' : 'green',
            title: `${result.student.lastName}, ${result.student.firstName}`,
            detail: `Marked ${result.record.status} · ${formatTime12h(result.record.recordedAt, true)}`,
            undoToken: result.undoToken,
          });
        } else {
          onToast?.(
            `Returned Hall Pass for ${result.student.lastName}, ${result.student.firstName}.`,
          );
          setBanner({
            id,
            tone: 'green',
            title: `${result.student.lastName}, ${result.student.firstName}`,
            detail: formatReturnedPassDetail(result.hallPass),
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
          tone: 'neutral',
          title: `${result.student.lastName}, ${result.student.firstName}`,
          detail: `Already ${result.existingRecord.status} (${formatTime12h(result.existingRecord.recordedAt, true)})`,
          dismissible: true,
        });
      } else if (result.outcome === 'wrongSection') {
        playScanTone('error', settings.soundMuted);
        setBanner({
          id,
          tone: 'red',
          title: `Wrong Section · ${result.student.lastName}, ${result.student.firstName}`,
          detail: `Enrolled in ${result.actualSectionName} · ${formatTime12h(result.recordedAt, true)}`,
          showLookupAction: true,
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
          showLookupAction: true,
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
        dismissible: true,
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
    onToast?.(
      `Switched camera to ${nextCamera === 'environment' ? 'Back' : 'Front'}.`,
    );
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
    onToast?.(nextMuted ? 'Scan audio muted.' : 'Scan audio unmuted.');
  }

  async function handleUndo() {
    if (!banner?.undoToken) return;
    const token = banner.undoToken;
    setBanner(null);
    setBannerFocusHeld(false);
    await service.undoScanAction(token);
    onToast?.('Undid last scan action.');
  }

  function handleManualRecorded(student: Student, record: AttendanceRecord) {
    setBanner({
      id: Date.now() + Math.random(),
      tone: record.status === 'Late' ? 'amber' : 'green',
      title: `${student.lastName}, ${student.firstName}`,
      detail: `Marked ${record.status} (Manual) · ${formatTime12h(record.recordedAt, true)}`,
    });
  }

  function handleStartManualHallPass(student: Student) {
    if (!classSession) return;
    setPassPromptError(null);
    setPassPrompt(
      buildManualPassReasonPrompt(student, classSession, roster, activePasses),
    );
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
      onToast?.(
        `Started Hall Pass for ${res.student.lastName}, ${res.student.firstName} (${res.hallPass.reason}).`,
      );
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
      onToast?.(
        `Returned Hall Pass for ${res.student.lastName}, ${res.student.firstName}.`,
      );
      setBanner({
        id: Date.now() + Math.random(),
        tone: 'green',
        title: `${res.student.lastName}, ${res.student.firstName}`,
        detail: formatReturnedPassDetail(res.hallPass),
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
        dismissible: true,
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
      detail: formatReturnedPassDetail(hallPass),
      undoToken,
    });
  }

  if (!activeSection || !classSession) {
    return (
      <div className="p-4">
        <div className="ios-card p-5 space-y-3">
          <h1 className="font-display text-lg font-bold text-[var(--ink)]">
            No Open Class Session
          </h1>
          <p className="text-sm text-[var(--ink-muted)]">
            Open a Class Session from Sections to launch the QR Scanner.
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

  if (classSession.status === 'Closed') {
    const scheduleRange = formatSessionScheduleRange(classSession);
    return (
      <div className="p-4">
        <div className="ios-card p-5 space-y-3">
          <h1 className="font-display text-lg font-bold text-[var(--ink)]">
            Class Session is Closed
          </h1>
          <p className="text-sm text-[var(--ink-muted)]">
            {activeSection.name} · {formatDateDisplay(classSession.date)} (
            {scheduleRange}){' '}
            {classSession.autoClosed ? 'was auto-closed' : 'is Closed'}. Open a
            new Class Session to scan QR cards, or review and edit records in
            Roster.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onOpenRoster}
              className="ios-btn-primary"
            >
              <ClipboardList className="h-4 w-4" aria-hidden="true" />
              Open Roster
            </button>
            <button
              type="button"
              onClick={onOpenSections}
              className="ios-btn-secondary"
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
      {/* Top Edge-to-Edge Optical Viewfinder */}
      <div className="var-b-viewfinder">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          aria-label="Live QR Scanner viewfinder"
          className={`var-b-video${isFrontCamera ? ' mirrored' : ''}`}
        />

        {/* Top HUD Pills */}
        <div className="var-b-hud-top">
          <button
            type="button"
            onClick={onOpenRoster}
            className="hud-pill truncate"
            aria-label={`Roster progress: ${tallies.marked} of ${tallies.total} marked`}
          >
            <span className="truncate">
              {classSession.label || activeSection.name}
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular shrink-0">
              {tallies.marked}/{tallies.total}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenPasses}
            className="hud-pill shrink-0"
            aria-label={`Active Hall Passes: ${activePassCount}${
              overTimeCount > 0 ? `, ${overTimeCount} Over Time` : ''
            }`}
          >
            <span
              aria-hidden="true"
              className={`inline-block h-2 w-2 rounded-full ${
                overTimeCount > 0
                  ? 'bg-red-400'
                  : activePassCount > 0
                    ? 'bg-amber-400'
                    : 'bg-emerald-400'
              }`}
            />
            <span className="tabular">
              {activePassCount} Active
              {overTimeCount > 0 ? ` · ${overTimeCount} Over Time` : ''}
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
                  : scanMode === 'hallPass'
                    ? 'Scan Student QR card to start or return a Hall Pass'
                    : 'Frame Student QR card ~20 cm away'}
              </span>
            </div>
          </>
        )}

        {/* Camera Paused / Error Overlay */}
        {!cameraLive && (
          <div className="vf-paused-overlay">
            <Camera
              className="h-9 w-9 text-[#AEAEB2]"
              aria-hidden="true"
            />
            <div className="max-w-xs space-y-1">
              <p className="text-sm font-semibold">
                {cameraError ? 'Camera Unavailable' : 'Camera Paused'}
              </p>
              <p className="text-xs text-[#AEAEB2]">
                {cameraError ??
                  'Tap below to resume live QR scanning with rear camera.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={handleResumeCamera}
                className="inline-flex items-center gap-1.5 rounded-[8px] bg-white px-4 text-sm font-semibold text-[#111111]"
              >
                <Camera className="h-4 w-4" aria-hidden="true" />
                Resume Camera
              </button>
              <button
                type="button"
                onClick={() => setManualOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-[8px] border border-white/25 bg-white/10 px-4 text-sm font-semibold text-white"
              >
                <Search className="h-4 w-4" aria-hidden="true" />
                Manual Lookup
              </button>
            </div>
          </div>
        )}

        {/* Bottom-Anchored Non-Shifting Confirmation Banner */}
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
              key={banner.id}
              role="status"
              aria-live="polite"
              className={`scan-banner ${banner.tone}`}
            >
              <div className="flex min-w-0 items-start gap-2.5">
                {banner.tone === 'green' && (
                  <CheckCircle2
                    className="mt-0.5 h-5 w-5 shrink-0"
                    aria-hidden="true"
                  />
                )}
                {banner.tone === 'amber' && (
                  <AlertTriangle
                    className="mt-0.5 h-5 w-5 shrink-0"
                    aria-hidden="true"
                  />
                )}
                {banner.tone === 'red' && (
                  <XCircle
                    className="mt-0.5 h-5 w-5 shrink-0"
                    aria-hidden="true"
                  />
                )}
                {banner.tone === 'neutral' && (
                  <Info
                    className="mt-0.5 h-5 w-5 shrink-0"
                    aria-hidden="true"
                  />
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
              ) : banner.undoToken ? (
                <button
                  type="button"
                  onClick={handleUndo}
                  className="banner-btn"
                >
                  Undo
                </button>
              ) : banner.showLookupAction ? (
                <button
                  type="button"
                  onClick={() => {
                    setBanner(null);
                    setBannerFocusHeld(false);
                    setManualOpen(true);
                  }}
                  className="banner-btn solid"
                >
                  Lookup
                </button>
              ) : (
                banner.dismissible && (
                  <button
                    type="button"
                    onClick={() => {
                      setBanner(null);
                      setBannerFocusHeld(false);
                    }}
                    aria-label="Dismiss scan notice"
                    className="banner-btn px-2"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                )
              )}
            </div>
          </div>
        )}
      </div>

      {/* Compact CheckR iOS Thumb Deck */}
      <div className="var-b-deck">
        {/* Semantic Mode Switch: Attendance (emerald) | Hall Pass (amber) */}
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

        {/* Mode-Specific Control Strip */}
        {scanMode === 'attendance' ? (
          <div
            role="group"
            aria-label="Arrival classification"
            className="ios-segmented grid-cols-3"
          >
            <button
              type="button"
              aria-pressed={attendanceOverride === null}
              onClick={() => setAttendanceOverride(null)}
              className="ios-seg-btn text-xs"
            >
              Auto ({autoAttendanceStatus})
            </button>
            <button
              type="button"
              aria-pressed={attendanceOverride === 'Present'}
              onClick={() => setAttendanceOverride('Present')}
              className="ios-seg-btn text-xs"
            >
              Force Present
            </button>
            <button
              type="button"
              aria-pressed={attendanceOverride === 'Late'}
              onClick={() => setAttendanceOverride('Late')}
              className="ios-seg-btn text-xs"
            >
              Force Late
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onOpenPasses}
            className="ios-card flex w-full items-center justify-between gap-2 px-3 py-2 text-xs"
          >
            <span className="flex min-w-0 items-center gap-2 text-[var(--ink)]">
              <Footprints
                className="h-4 w-4 shrink-0 text-[var(--hallpass)]"
                aria-hidden="true"
              />
              <span className="truncate font-medium">
                {activePassCount === 0
                  ? 'No Active Hall Passes'
                  : `Out: ${activePasses[0].student.lastName}, ${activePasses[0].student.firstName}${
                      activePassCount > 1 ? ` +${activePassCount - 1}` : ''
                    }`}
              </span>
            </span>
            <span
              className={`tabular shrink-0 rounded-full px-2 py-0.5 font-bold ${
                overTimeCount > 0
                  ? 'bg-[var(--alert-soft)] text-[var(--alert)]'
                  : 'bg-[var(--hallpass-soft)] text-[var(--hallpass-ink)]'
              }`}
            >
              {overTimeCount > 0
                ? `${overTimeCount} Over Time`
                : `${activePassCount} Active`}
            </span>
          </button>
        )}

        {/* Thumb Action Row: Flip, Audio, Manual Lookup */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleFlipCamera}
            aria-label={`Flip camera (currently ${
              isFrontCamera ? 'front' : 'rear'
            })`}
            className="ios-btn-secondary shrink-0 px-3 text-xs"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Flip</span>
          </button>

          <button
            type="button"
            aria-pressed={settings.soundMuted}
            onClick={handleToggleMute}
            className="ios-btn-secondary shrink-0 px-3 text-xs"
          >
            {settings.soundMuted ? (
              <VolumeX
                className="h-4 w-4 text-[var(--alert)]"
                aria-hidden="true"
              />
            ) : (
              <Volume2
                className="h-4 w-4 text-[var(--attendance)]"
                aria-hidden="true"
              />
            )}
            <span>{settings.soundMuted ? 'Muted' : 'Audio'}</span>
          </button>

          <button
            type="button"
            onClick={() => setManualOpen(true)}
            className="ios-btn-primary flex-1 text-sm"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
            Manual Lookup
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
        onToast={onToast}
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
