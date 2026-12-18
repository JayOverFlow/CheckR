import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ClipboardList,
  Download,
  Footprints,
  Info,
  ScanLine,
  Settings,
  Smartphone,
  Users,
  X,
} from 'lucide-react';
import { shareOrDownloadFile } from '../adapters/exportFile.ts';
import { playScanTone, unlockScanAudio } from '../adapters/audio.ts';
import {
  isStandalonePwa,
  requestPersistentStorage,
} from '../adapters/storage.ts';
import {
  DEFAULT_APP_SETTINGS,
  type ClassSession,
  type Section,
} from '../db/types.ts';
import {
  checkRService,
  type HallPassView,
  type ScanMode,
} from '../service/index.ts';
import { evaluateHallPassTiming } from '../utils/hallPass.ts';
import { ActivePassesView } from './ActivePassesView.tsx';
import { AnalyticsView } from './AnalyticsView.tsx';
import {
  createOverTimeAlertState,
  dismissOverTimePasses,
  evaluateOverTimeAlerts,
  formatOverTimeBannerText,
  syncToastPopover,
  triggerOverTimeBrowserNotification,
  useAppToast,
  type OverTimeAlertState,
  type ToastTone,
} from './appFeedback.ts';
import {
  type AppView,
  canNavigateBack,
  createNavigationState,
  type EdgeSwipeState,
  finishEdgeSwipe,
  navigateBack,
  navigateToView,
  startEdgeSwipe,
  updateEdgeSwipe,
} from './appNavigation.ts';
import {
  PrintableCardsView,
  type CardPrintPreset,
} from './PrintableCardsView.tsx';
import { PwaUpdateBanner } from './PwaUpdateBanner.tsx';
import { ScannerView } from './ScannerView.tsx';
import { SectionsView } from './SectionsView.tsx';
import {
  formatAutoClosedToastMessage,
  getNextAutoCloseDelayMs,
} from './sessionSchedule.ts';
import { resolveActiveClassSession } from './sessionSelection.ts';
import { SessionRosterView } from './SessionRosterView.tsx';
import { SettingsView } from './SettingsView.tsx';
import { initAppTheme, setAppTheme, type AppTheme } from './theme.ts';
import { UserManualView } from './UserManualView.tsx';

export type { AppView };

const TOAST_TONE_STYLES: Record<
  ToastTone,
  {
    containerClass: string;
    iconClass: string;
    Icon: typeof CheckCircle2;
  }
> = {
  success: {
    containerClass:
      'border-[var(--on-primary)]/15 bg-[var(--primary)] text-[var(--on-primary)]',
    iconClass: 'text-[var(--toast-icon)]',
    Icon: CheckCircle2,
  },
  info: {
    containerClass:
      'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink)]',
    iconClass: 'text-[var(--ink-muted)]',
    Icon: Info,
  },
  error: {
    containerClass:
      'border-[var(--alert)]/60 bg-[var(--alert-soft)] text-[var(--alert-ink)]',
    iconClass: 'text-[var(--alert)]',
    Icon: AlertCircle,
  },
};

export function App() {
  const [navState, setNavState] = useState(() =>
    createNavigationState('sections'),
  );
  const [activeSectionId, setActiveSectionId] = useState<string | null>(null);
  const [activeClassSessionId, setActiveClassSessionId] = useState<
    string | null
  >(null);
  const [pendingClassSession, setPendingClassSession] =
    useState<ClassSession | null>(null);
  const [scanMode, setScanMode] = useState<ScanMode>('attendance');
  const [cardPrintPreset, setCardPrintPreset] =
    useState<CardPrintPreset | null>(null);
  const [installBannerDismissed, setInstallBannerDismissed] = useState(false);
  const [showInstallWarning, setShowInstallWarning] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [theme, setTheme] = useState<AppTheme>(() => initAppTheme());
  const { toast, showToast, dismissToast } = useAppToast();
  const toastHostRef = useRef<HTMLDivElement | null>(null);
  const [overTimeState, setOverTimeState] = useState<OverTimeAlertState>(() =>
    createOverTimeAlertState(null),
  );
  const mainRef = useRef<HTMLElement | null>(null);
  const swipeRef = useRef<{
    pointerId: number;
    state: EdgeSwipeState;
    leftEdgeOffset: number;
  } | null>(null);

  const activeView = navState.current;
  const canGoBack = canNavigateBack(navState);

  const sections = useLiveQuery(
    () => checkRService.listSections(),
    [],
    [] as Section[],
  );

  const sectionSessions = useLiveQuery(
    () =>
      activeSectionId
        ? checkRService.listClassSessions(activeSectionId)
        : Promise.resolve([] as ClassSession[]),
    [activeSectionId],
    [] as ClassSession[],
  );

  const resolvedClassSession = resolveActiveClassSession({
    activeSectionId,
    sectionSessions,
    activeClassSessionId,
    pendingSession: pendingClassSession,
  });
  const resolvedClassSessionId = resolvedClassSession.activeClassSessionId;
  const activeClassSession = resolvedClassSession.activeClassSession;

  const activePasses = useLiveQuery(
    async () => {
      if (!resolvedClassSessionId) return [] as HallPassView[];
      try {
        return await checkRService.listActiveHallPasses(
          resolvedClassSessionId,
        );
      } catch (err) {
        if (
          err instanceof Error &&
          err.message === 'Class Session not found.'
        ) {
          return [] as HallPassView[];
        }
        throw err;
      }
    },
    [resolvedClassSessionId],
    [] as HallPassView[],
  );

  const backupReminder = useLiveQuery(
    () => checkRService.getBackupReminderStatus(),
    [],
    { shouldRemind: false, daysSinceBackup: null },
  );

  const settings = useLiveQuery(
    () => checkRService.getSettings(),
    [],
    DEFAULT_APP_SETTINGS,
  );

  const allClassSessions = useLiveQuery(
    () => checkRService.listClassSessions(),
    [],
    [] as ClassSession[],
  );

  const autoCloseInFlightRef = useRef(false);
  const runAutoCloseCheck = useCallback(async () => {
    if (autoCloseInFlightRef.current) return;
    autoCloseInFlightRef.current = true;
    try {
      const closed = await checkRService.autoCloseDueSessions();
      if (closed.length > 0) {
        showToast(formatAutoClosedToastMessage(closed), 'info');
      }
    } catch {
      // Best-effort background auto-close; manual Close Session remains available.
    } finally {
      autoCloseInFlightRef.current = false;
    }
  }, [showToast]);

  useEffect(() => {
    void requestPersistentStorage();
    setShowInstallWarning(!isStandalonePwa());
  }, []);

  useEffect(() => {
    void runAutoCloseCheck();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void runAutoCloseCheck();
      }
    };
    const handleFocus = () => {
      void runAutoCloseCheck();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleFocus);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleFocus);
    };
  }, [runAutoCloseCheck]);

  useEffect(() => {
    let cancelled = false;
    let timerId: number | null = null;

    const scheduleNext = (minDelayMs = 0) => {
      if (cancelled) return;
      const delayMs = getNextAutoCloseDelayMs(allClassSessions, Date.now());
      if (delayMs === null) return;
      timerId = window.setTimeout(() => {
        void runAutoCloseCheck().finally(() => {
          if (!cancelled) {
            scheduleNext(1_000);
          }
        });
      }, Math.max(delayMs, minDelayMs));
    };

    scheduleNext();
    return () => {
      cancelled = true;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [allClassSessions, runAutoCloseCheck]);

  useEffect(() => {
    if (sections.length === 0) {
      if (activeSectionId !== null) setActiveSectionId(null);
      return;
    }
    if (!activeSectionId || !sections.some((s) => s.id === activeSectionId)) {
      setActiveSectionId(sections[0].id);
    }
  }, [sections, activeSectionId]);

  useEffect(() => {
    if (resolvedClassSessionId !== activeClassSessionId) {
      setActiveClassSessionId(resolvedClassSessionId);
    }
    if (resolvedClassSession.pendingSession !== pendingClassSession) {
      setPendingClassSession(resolvedClassSession.pendingSession);
    }
  }, [
    resolvedClassSessionId,
    resolvedClassSession.pendingSession,
    activeClassSessionId,
    pendingClassSession,
  ]);

  const activeSection =
    sections.find((s) => s.id === activeSectionId) ?? null;

  const activePassCount = activePasses.length;
  const passTimeLimitMinutes =
    activeClassSession?.passTimeLimitMinutes ??
    settings.defaultPassTimeLimitMinutes;

  useEffect(() => {
    if (activePassCount === 0) return;
    setNowTick(Date.now());
    const id = window.setInterval(() => setNowTick(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, [activePassCount]);

  const overTimeEvaluation = useMemo(
    () =>
      evaluateOverTimeAlerts(overTimeState, {
        activeClassSessionId: resolvedClassSessionId,
        passes: activePasses,
        passTimeLimitMinutes,
        nowMs: nowTick,
      }),
    [
      overTimeState,
      resolvedClassSessionId,
      activePasses,
      passTimeLimitMinutes,
      nowTick,
    ],
  );

  useEffect(() => {
    if (overTimeEvaluation.state !== overTimeState) {
      setOverTimeState(overTimeEvaluation.state);
    }
    if (overTimeEvaluation.newlyOverTimePasses.length > 0) {
      playScanTone('warning', settings.soundMuted);
      triggerOverTimeBrowserNotification(
        overTimeEvaluation.newlyOverTimePasses,
        passTimeLimitMinutes,
        nowTick,
      );
    }
  }, [
    overTimeEvaluation,
    overTimeState,
    settings.soundMuted,
    passTimeLimitMinutes,
    nowTick,
  ]);

  const overTimeBannerPasses = overTimeEvaluation.bannerPasses;
  const overTimeBannerText = useMemo(
    () =>
      formatOverTimeBannerText(
        overTimeBannerPasses,
        passTimeLimitMinutes,
        nowTick,
      ),
    [overTimeBannerPasses, passTimeLimitMinutes, nowTick],
  );

  const hasOverTimePass = useMemo(
    () =>
      activePasses.some(
        (item) =>
          evaluateHallPassTiming(
            item.hallPass,
            passTimeLimitMinutes,
            nowTick,
          ).isOverTime,
      ),
    [activePasses, passTimeLimitMinutes, nowTick],
  );

  function handleChangeTheme(nextTheme: AppTheme) {
    setTheme(setAppTheme(nextTheme));
  }

  function handleNavigate(view: AppView) {
    setNavState((prev) => navigateToView(prev, view));
  }

  function handleNavigateBack() {
    setNavState((prev) => navigateBack(prev));
  }

  function handleSelectClassSession(classSessionId: string) {
    setPendingClassSession(null);
    setActiveClassSessionId(classSessionId);
  }

  function handleOpenSessionScanner(
    classSession: ClassSession,
    mode: ScanMode = 'attendance',
  ) {
    setPendingClassSession(classSession);
    setActiveClassSessionId(classSession.id);
    setScanMode(mode);
    handleNavigate('sessionScanner');
  }

  function handleOpenSessionRoster(classSessionId: string) {
    setPendingClassSession(null);
    setActiveClassSessionId(classSessionId);
    handleNavigate('sessionRoster');
  }

  function handlePrintReplacementCard(sectionId: string, studentId: string) {
    setActiveSectionId(sectionId);
    setCardPrintPreset({ sectionId, studentId, key: Date.now() });
    handleNavigate('printableCards');
  }

  async function handleQuickBackup() {
    try {
      const { json, filename } = await checkRService.exportJsonBackup();
      const outcome = await shareOrDownloadFile(
        filename,
        json,
        'application/json',
      );
      if (outcome !== 'cancelled') {
        showToast(
          outcome === 'shared'
            ? 'JSON backup shared.'
            : `Downloaded ${filename}.`,
        );
      }
    } catch {
      showToast('Could not export JSON backup.', 'error');
    }
  }

  function handleMainPointerDown(e: ReactPointerEvent<HTMLElement>) {
    const leftEdgeOffset = mainRef.current?.getBoundingClientRect().left ?? 0;
    const hasOpenModal =
      typeof document !== 'undefined' &&
      document.querySelector('dialog[open]') !== null;
    const isPrimaryPointer =
      e.isPrimary && (e.pointerType !== 'mouse' || e.button === 0);
    const nextState = startEdgeSwipe({
      clientX: e.clientX - leftEdgeOffset,
      clientY: e.clientY,
      timestampMs: e.timeStamp,
      canGoBack,
      hasOpenModal,
      isPrimaryPointer,
    });
    if (!nextState) {
      swipeRef.current = null;
      return;
    }
    swipeRef.current = {
      pointerId: e.pointerId,
      state: nextState,
      leftEdgeOffset,
    };
  }

  function handleMainPointerMove(e: ReactPointerEvent<HTMLElement>) {
    const active = swipeRef.current;
    if (!active || active.pointerId !== e.pointerId) return;
    const nextState = updateEdgeSwipe(active.state, {
      clientX: e.clientX - active.leftEdgeOffset,
      clientY: e.clientY,
      timestampMs: e.timeStamp,
    });
    if (!nextState || nextState.phase === 'cancelled') {
      swipeRef.current = null;
      return;
    }
    if (active.state.phase !== 'dragging' && nextState.phase === 'dragging') {
      try {
        e.currentTarget.setPointerCapture?.(e.pointerId);
      } catch {
        // Ignore when pointer capture is unavailable (e.g. synthetic events).
      }
    }
    active.state = nextState;
  }

  function handleMainPointerUp(e: ReactPointerEvent<HTMLElement>) {
    const active = swipeRef.current;
    if (!active || active.pointerId !== e.pointerId) return;
    swipeRef.current = null;
    const outcome = finishEdgeSwipe(active.state, {
      clientX: e.clientX - active.leftEdgeOffset,
      timestampMs: e.timeStamp,
    });
    if (outcome === 'back') {
      handleNavigateBack();
    }
  }

  function handleMainPointerCancel(e: ReactPointerEvent<HTMLElement>) {
    if (swipeRef.current?.pointerId === e.pointerId) {
      swipeRef.current = null;
    }
  }

  useLayoutEffect(() => {
    const host = toastHostRef.current;
    if (!toast || !host) return;
    syncToastPopover(host, true);
    return () => {
      syncToastPopover(host, false);
    };
  }, [toast]);

  const isLiveScannerLayout =
    activeView === 'sessionScanner' && activeClassSession?.status === 'Open';

  return (
    <div className="app-mount flex justify-center">
      <div
        className={`app-shell relative flex w-full flex-col bg-[var(--paper)] sm:my-4 sm:rounded-[20px] sm:border sm:border-[var(--border)] overflow-hidden h-dvh sm:h-[calc(100dvh-2rem)] ${
          activeView === 'printableCards' ? 'max-w-[840px]' : 'max-w-[480px]'
        }`}
      >
        <header className="ios-top-header sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--paper)]/95 px-4 pb-2 backdrop-blur-sm">
          <button
            type="button"
            onClick={() => handleNavigate('sections')}
            aria-label={
              activeSection
                ? `Active Section ${activeSection.name}. Open Sections`
                : 'CheckR. Open Sections'
            }
            className="flex min-w-0 items-center gap-2.5 rounded-lg pr-2 text-left hover:bg-[var(--surface-subtle)]/70"
          >
            <svg
              viewBox="0 0 256 256"
              width={28}
              height={28}
              aria-hidden="true"
              className="h-7 w-7 shrink-0"
            >
              <rect width="256" height="256" rx="57.6" fill="var(--primary)" />
              <g transform="translate(33.92 33.92) scale(0.735)" fill="none">
                <path
                  d="M20 108V36A16 16 0 0 1 36 20H108V48H48V108H20Z"
                  fill="var(--on-primary)"
                />
                <path
                  d="M236 148V220A16 16 0 0 1 220 236H148V208H208V148H236Z"
                  fill="var(--on-primary)"
                />
                <path
                  d="M78 108L110 140L178 72L200 94L110 184L56 130L78 108Z"
                  fill="var(--on-primary)"
                />
              </g>
            </svg>
            <span className="truncate text-[15px] font-semibold text-[var(--ink)]">
              {activeSection ? activeSection.name : 'CheckR'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleNavigate('analytics')}
            aria-label="Analytics"
            aria-current={activeView === 'analytics' ? 'page' : undefined}
            className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border transition-colors ${
              activeView === 'analytics'
                ? 'border-[var(--primary)] bg-[var(--primary)] text-[var(--on-primary)]'
                : 'border-[var(--border)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-low)]'
            }`}
          >
            <BarChart3 className="h-[18px] w-[18px]" aria-hidden="true" />
          </button>
        </header>

        <main
          ref={mainRef}
          onPointerDown={handleMainPointerDown}
          onPointerMove={handleMainPointerMove}
          onPointerUp={handleMainPointerUp}
          onPointerCancel={handleMainPointerCancel}
          className={`app-main flex-1 min-h-0 flex flex-col ${
            isLiveScannerLayout ? 'overflow-hidden' : 'overflow-y-auto'
          }`}
        >
          {!isLiveScannerLayout && <PwaUpdateBanner />}

          {!isLiveScannerLayout &&
            showInstallWarning &&
            !installBannerDismissed && (
              <div
                role="status"
                className="ios-reveal ios-card mx-4 mt-3 flex items-start justify-between gap-2.5 p-3 text-xs text-[var(--ink)]"
              >
                <div className="flex items-start gap-2.5">
                  <span
                    aria-hidden="true"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--hallpass-soft)] text-[var(--hallpass-ink)]"
                  >
                    <Smartphone className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="font-semibold text-[var(--ink)]">
                      Add CheckR to Home Screen
                    </p>
                    <p className="mt-0.5 text-[var(--ink-muted)]">
                      In Safari, tap Share → Add to Home Screen so iOS preserves
                      offline storage and camera access.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setInstallBannerDismissed(true)}
                  aria-label="Dismiss Home Screen install warning"
                  className="inline-flex shrink-0 items-center justify-center rounded-lg px-2 text-[var(--ink-muted)] hover:bg-[var(--surface-low)]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            )}

          {!isLiveScannerLayout && backupReminder.shouldRemind && (
            <div
              role="status"
              className="ios-reveal ios-card mx-4 mt-3 space-y-2.5 p-3 text-xs text-[var(--ink)]"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-[var(--ink)]">
                    Weekly JSON backup recommended
                  </p>
                  <p className="mt-0.5 text-[var(--ink-muted)]">
                    {backupReminder.daysSinceBackup !== null
                      ? `${backupReminder.daysSinceBackup} days since your last backup and new records exist on this device.`
                      : '7+ days since your first records with no JSON backup saved yet.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void checkRService.dismissBackupReminder();
                  }}
                  aria-label="Dismiss backup reminder"
                  className="inline-flex shrink-0 items-center justify-center rounded-lg px-2 text-[var(--ink-muted)] hover:bg-[var(--surface-low)]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void handleQuickBackup();
                  }}
                  className="ios-btn-primary px-3 text-xs"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  Back Up Now
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void checkRService.dismissBackupReminder();
                  }}
                  className="ios-btn-secondary px-3 text-xs"
                >
                  Remind Later
                </button>
              </div>
            </div>
          )}

          {overTimeBannerPasses.length > 0 && (
            <div
              role="alert"
              className={`ios-reveal shrink-0 flex items-center justify-between gap-2.5 rounded-[10px] border border-[var(--alert)]/40 bg-[var(--alert-soft)] px-3 py-2 text-xs text-[var(--alert-ink)] ${
                isLiveScannerLayout ? 'mx-3 my-2' : 'mx-4 mt-3'
              }`}
            >
              <div className="flex min-w-0 items-start gap-2">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-[var(--alert)]"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="font-semibold">{overTimeBannerText.title}</p>
                  <p className="tabular truncate text-[11px]">
                    {overTimeBannerText.detail}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {activeView !== 'sessionPasses' && (
                  <button
                    type="button"
                    onClick={() => handleNavigate('sessionPasses')}
                    className="inline-flex items-center justify-center rounded-lg bg-[var(--alert)] px-2.5 text-xs font-semibold text-[var(--on-accent)] hover:opacity-90"
                  >
                    View Passes
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setOverTimeState((prev) =>
                      dismissOverTimePasses(
                        prev,
                        overTimeBannerPasses.map((p) => p.hallPass.id),
                      ),
                    )
                  }
                  aria-label="Dismiss Over Time alert"
                  className="inline-flex items-center justify-center rounded-lg px-2 text-[var(--alert-ink)] hover:bg-[var(--ink)]/10"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          <div
            key={activeView}
            className={`ios-tab-view ${
              isLiveScannerLayout ? 'flex flex-1 min-h-0 flex-col' : ''
            }`}
          >
            {activeView === 'sections' && (
              <SectionsView
                service={checkRService}
                sections={sections}
                activeSectionId={activeSectionId}
                activeClassSessionId={resolvedClassSessionId}
                onSelectSection={setActiveSectionId}
                onOpenSessionScanner={(classSession) =>
                  handleOpenSessionScanner(classSession, 'attendance')
                }
                onOpenSessionRoster={handleOpenSessionRoster}
                onPrintReplacementCard={handlePrintReplacementCard}
                onToast={showToast}
              />
            )}
            {activeView === 'printableCards' && (
              <PrintableCardsView
                service={checkRService}
                sections={sections}
                activeSectionId={activeSectionId}
                onSelectSection={setActiveSectionId}
                preset={cardPrintPreset}
                onConsumePreset={() => setCardPrintPreset(null)}
                onToast={showToast}
              />
            )}
            {activeView === 'sessionScanner' && (
              <ScannerView
                service={checkRService}
                activeSection={activeSection}
                classSession={activeClassSession}
                scanMode={scanMode}
                onChangeScanMode={setScanMode}
                onOpenRoster={() => handleNavigate('sessionRoster')}
                onOpenPasses={() => handleNavigate('sessionPasses')}
                onOpenSections={() => handleNavigate('sections')}
                onToast={showToast}
              />
            )}
            {activeView === 'sessionRoster' && (
              <SessionRosterView
                service={checkRService}
                activeSection={activeSection}
                classSessionId={resolvedClassSessionId}
                onSelectSession={handleSelectClassSession}
                onOpenSections={() => handleNavigate('sections')}
                onToast={showToast}
              />
            )}
            {activeView === 'sessionPasses' && (
              <ActivePassesView
                service={checkRService}
                activeSection={activeSection}
                classSessionId={resolvedClassSessionId}
                onSelectSession={handleSelectClassSession}
                onOpenSections={() => handleNavigate('sections')}
                onToast={showToast}
              />
            )}
            {activeView === 'analytics' && (
              <AnalyticsView
                service={checkRService}
                sections={sections}
                activeSectionId={activeSectionId}
                onSelectSection={setActiveSectionId}
                onOpenSessionRoster={handleOpenSessionRoster}
                onOpenSections={() => handleNavigate('sections')}
                onToast={showToast}
              />
            )}
            {activeView === 'settings' && (
              <SettingsView
                service={checkRService}
                sections={sections}
                activeSectionId={activeSectionId}
                theme={theme}
                onChangeTheme={handleChangeTheme}
                onOpenPrintableCards={() => handleNavigate('printableCards')}
                onOpenUserManual={() => handleNavigate('userManual')}
                onToast={showToast}
              />
            )}
            {activeView === 'userManual' && (
              <UserManualView onBack={handleNavigateBack} />
            )}
          </div>
        </main>

        {toast && (() => {
          const toneStyle = TOAST_TONE_STYLES[toast.tone];
          const ToneIcon = toneStyle.Icon;
          const isError = toast.tone === 'error';
          return (
            <div
              ref={toastHostRef}
              key={toast.id}
              popover="manual"
              role={isError ? 'alert' : 'status'}
              aria-live={isError ? 'assertive' : 'polite'}
              aria-atomic="true"
              className="ios-snackbar-host"
            >
              <div
                className={`ios-toast-pill pointer-events-auto flex w-fit max-w-full items-start gap-2.5 rounded-2xl border px-3.5 py-2.5 text-[13px] font-medium leading-[1.35] shadow-[0_8px_24px_var(--sheet-shadow)] ${toneStyle.containerClass}`}
              >
                <ToneIcon
                  className={`mt-[1px] h-4 w-4 shrink-0 ${toneStyle.iconClass}`}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 break-words line-clamp-3">
                  {toast.message}
                </span>
                {isError && (
                  <button
                    type="button"
                    onClick={dismissToast}
                    aria-label="Dismiss notification"
                    className="-my-1.5 -mr-1.5 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[var(--alert-ink)] transition-colors hover:bg-[var(--alert)]/15 active:scale-95"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          );
        })()}

        <nav
          aria-label="Primary"
          className="ios-bottom-bar sticky bottom-0 z-30 grid grid-cols-5 border-t border-[var(--border)] bg-[var(--surface)]/95 px-1 backdrop-blur-sm"
        >
          <BottomTabButton
            label="Sections"
            active={activeView === 'sections'}
            onClick={() => handleNavigate('sections')}
            icon={Users}
          />
          <BottomTabButton
            label="Roster"
            active={activeView === 'sessionRoster'}
            onClick={() => handleNavigate('sessionRoster')}
            icon={ClipboardList}
          />
          <BottomTabButton
            label="Scanner"
            active={activeView === 'sessionScanner'}
            prominent
            onClick={() => {
              unlockScanAudio();
              handleNavigate('sessionScanner');
            }}
            icon={ScanLine}
          />
          <BottomTabButton
            label="Passes"
            active={activeView === 'sessionPasses'}
            onClick={() => handleNavigate('sessionPasses')}
            icon={Footprints}
            badgeCount={activePassCount}
            badgeAlert={hasOverTimePass}
          />
          <BottomTabButton
            label="Settings"
            active={activeView === 'settings'}
            onClick={() => handleNavigate('settings')}
            icon={Settings}
          />
        </nav>
      </div>
    </div>
  );
}

interface BottomTabButtonProps {
  label: string;
  active: boolean;
  onClick: () => void;
  icon: typeof Users;
  prominent?: boolean;
  badgeCount?: number;
  badgeAlert?: boolean;
}

function BottomTabButton({
  label,
  active,
  onClick,
  icon: Icon,
  prominent = false,
  badgeCount = 0,
  badgeAlert = false,
}: BottomTabButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={`relative flex min-h-[54px] flex-col items-center justify-center gap-0.5 rounded-lg px-1 pb-1 text-[11px] transition-colors ${
        prominent ? 'pt-1' : 'pt-1.5'
      } ${
        active
          ? 'font-semibold text-[var(--primary)]'
          : prominent
            ? 'font-medium text-[var(--ink)] hover:text-[var(--primary)]'
            : 'font-medium text-[var(--ink-muted)] hover:text-[var(--ink)]'
      }`}
    >
      {active && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -top-px inset-x-2 h-[2px] rounded-full bg-[var(--primary)]"
        />
      )}
      <span className="relative inline-flex items-center justify-center">
        {prominent ? (
          <span
            aria-hidden="true"
            className={`inline-flex h-8 w-12 items-center justify-center rounded-full transition-all ${
              active
                ? 'bg-[var(--primary)] text-[var(--on-primary)] shadow-[0_2px_8px_var(--shadow-soft)] ring-2 ring-[var(--primary)]/20 ring-offset-1 ring-offset-[var(--surface)]'
                : 'bg-[var(--primary-strong)] text-[var(--on-primary)] shadow-[0_1px_4px_var(--shadow-soft)]'
            }`}
          >
            <Icon className="h-[18px] w-[18px]" strokeWidth={2.2} />
          </span>
        ) : (
          <Icon
            className="h-5 w-5"
            strokeWidth={active ? 2.4 : 1.8}
            aria-hidden="true"
          />
        )}
        {badgeCount > 0 && (
          <span
            className={`tabular absolute -top-1.5 -right-3.5 inline-flex h-[17px] min-w-[17px] items-center justify-center gap-0.5 rounded-full px-1 text-[10px] font-bold ${
              badgeAlert
                ? 'bg-[var(--alert)] text-[var(--on-accent)]'
                : 'bg-[var(--primary)] text-[var(--on-primary)]'
            }`}
          >
            {badgeAlert && (
              <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
            )}
            <span>{badgeCount}</span>
            {badgeAlert && <span className="sr-only"> Over Time</span>}
          </span>
        )}
      </span>
      <span>{label}</span>
    </button>
  );
}
