import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  BarChart3,
  Check,
  ChevronRight,
  ClipboardList,
  Download,
  Footprints,
  MoreHorizontal,
  QrCode,
  ScanLine,
  Settings,
  SlidersHorizontal,
  Smartphone,
  Users,
  X,
} from 'lucide-react';
import { shareOrDownloadFile } from '../adapters/exportFile.ts';
import { unlockScanAudio } from '../adapters/audio.ts';
import {
  isStandalonePwa,
  requestPersistentStorage,
} from '../adapters/storage.ts';
import type { ClassSession, Section } from '../db/types.ts';
import {
  checkRService,
  type HallPassView,
  type ScanMode,
} from '../service/index.ts';
import { evaluateHallPassTiming } from '../utils/hallPass.ts';
import { ActivePassesView } from './ActivePassesView.tsx';
import { AnalyticsView } from './AnalyticsView.tsx';
import {
  PrintableCardsView,
  type CardPrintPreset,
} from './PrintableCardsView.tsx';
import { PwaUpdateBanner } from './PwaUpdateBanner.tsx';
import { ScannerView } from './ScannerView.tsx';
import { SectionsView } from './SectionsView.tsx';
import { SessionRosterView } from './SessionRosterView.tsx';
import { SettingsView } from './SettingsView.tsx';
import { UserManualView } from './UserManualView.tsx';
import { useModalDialog } from './useModalDialog.ts';

export type AppView =
  | 'sections'
  | 'printableCards'
  | 'sessionScanner'
  | 'sessionRoster'
  | 'sessionPasses'
  | 'analytics'
  | 'settings'
  | 'userManual';

const MORE_VIEWS: readonly AppView[] = [
  'printableCards',
  'analytics',
  'settings',
  'userManual',
];

export function App() {
  const [activeView, setActiveView] = useState<AppView>('sections');
  const [activeSectionId, setActiveSectionId] = useState<string | null>(null);
  const [activeClassSessionId, setActiveClassSessionId] = useState<
    string | null
  >(null);
  const [scanMode, setScanMode] = useState<ScanMode>('attendance');
  const [cardPrintPreset, setCardPrintPreset] =
    useState<CardPrintPreset | null>(null);
  const [installBannerDismissed, setInstallBannerDismissed] = useState(false);
  const [showInstallWarning, setShowInstallWarning] = useState(false);
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const moreDialogRef = useRef<HTMLDialogElement | null>(null);
  const moreTitleId = useId();

  useModalDialog(moreDialogRef, moreSheetOpen, () => setMoreSheetOpen(false));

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

  const activePasses = useLiveQuery(
    () =>
      activeClassSessionId
        ? checkRService.listActiveHallPasses(activeClassSessionId)
        : Promise.resolve([] as HallPassView[]),
    [activeClassSessionId],
    [] as HallPassView[],
  );

  const backupReminder = useLiveQuery(
    () => checkRService.getBackupReminderStatus(),
    [],
    { shouldRemind: false, daysSinceBackup: null },
  );

  useEffect(() => {
    void requestPersistentStorage();
    setShowInstallWarning(!isStandalonePwa());
  }, []);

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
    if (sectionSessions.length === 0) {
      if (activeClassSessionId !== null) setActiveClassSessionId(null);
      return;
    }
    if (
      !activeClassSessionId ||
      !sectionSessions.some((s) => s.id === activeClassSessionId)
    ) {
      const openSession = sectionSessions.find((s) => s.status === 'Open');
      setActiveClassSessionId((openSession ?? sectionSessions[0]).id);
    }
  }, [sectionSessions, activeClassSessionId]);

  const activeSection =
    sections.find((s) => s.id === activeSectionId) ?? null;
  const activeClassSession =
    sectionSessions.find((s) => s.id === activeClassSessionId) ?? null;

  const activePassCount = activePasses.length;
  const passTimeLimitMinutes =
    activeClassSession?.passTimeLimitMinutes ?? 10;

  useEffect(() => {
    if (activePassCount === 0) return;
    setNowTick(Date.now());
    const id = window.setInterval(() => setNowTick(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, [activePassCount]);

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

  function handleOpenSessionScanner(
    classSessionId: string,
    mode: ScanMode = 'attendance',
  ) {
    setActiveClassSessionId(classSessionId);
    setScanMode(mode);
    setActiveView('sessionScanner');
  }

  function handleOpenSessionRoster(classSessionId: string) {
    setActiveClassSessionId(classSessionId);
    setActiveView('sessionRoster');
  }

  function handlePrintReplacementCard(sectionId: string, studentId: string) {
    setActiveSectionId(sectionId);
    setCardPrintPreset({ sectionId, studentId, key: Date.now() });
    setActiveView('printableCards');
  }

  async function handleQuickBackup() {
    const { json, filename } = await checkRService.exportJsonBackup();
    await shareOrDownloadFile(filename, json, 'application/json');
  }

  function navigateFromMore(view: AppView) {
    setMoreSheetOpen(false);
    setActiveView(view);
  }

  const isLiveScannerLayout =
    activeView === 'sessionScanner' && activeClassSession?.status === 'Open';
  const isMoreActive = MORE_VIEWS.includes(activeView);

  return (
    <div className="app-mount flex justify-center">
      <div
        className={`app-shell flex w-full flex-col bg-[var(--paper)] sm:my-4 sm:rounded-[20px] sm:border sm:border-[var(--border)] overflow-hidden h-dvh sm:h-[calc(100dvh-2rem)] ${
          activeView === 'printableCards' ? 'max-w-[840px]' : 'max-w-[480px]'
        }`}
      >
        <header className="ios-top-header sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--paper)]/95 px-4 pb-2 backdrop-blur-sm">
          <button
            type="button"
            onClick={() => setActiveView('sections')}
            aria-label={
              activeSection
                ? `Active Section ${activeSection.name}. Open Sections`
                : 'CheckR. Open Sections'
            }
            className="flex min-w-0 items-center gap-2.5 rounded-lg pr-2 text-left hover:bg-[var(--surface-subtle)]/70"
          >
            <span
              aria-hidden="true"
              className="font-display flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] bg-[var(--primary)] text-sm font-bold text-white"
            >
              C
            </span>
            <span className="truncate text-[15px] font-semibold text-[var(--ink)]">
              {activeSection ? activeSection.name : 'CheckR'}
            </span>
          </button>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveView('analytics')}
              aria-label="Analytics"
              aria-current={activeView === 'analytics' ? 'page' : undefined}
              className={`inline-flex h-11 w-11 items-center justify-center rounded-full border transition-colors ${
                activeView === 'analytics'
                  ? 'border-[var(--primary)] bg-[var(--primary)] text-white'
                  : 'border-[var(--border)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-low)]'
              }`}
            >
              <BarChart3 className="h-[18px] w-[18px]" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setActiveView('settings')}
              aria-label="Settings"
              aria-current={activeView === 'settings' ? 'page' : undefined}
              className={`inline-flex h-11 w-11 items-center justify-center rounded-full border transition-colors ${
                activeView === 'settings'
                  ? 'border-[var(--primary)] bg-[var(--primary)] text-white'
                  : 'border-[var(--border)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-low)]'
              }`}
            >
              <SlidersHorizontal
                className="h-[18px] w-[18px]"
                aria-hidden="true"
              />
            </button>
          </div>
        </header>

        <main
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

          {activeView === 'sections' && (
            <SectionsView
              service={checkRService}
              sections={sections}
              activeSectionId={activeSectionId}
              activeClassSessionId={activeClassSessionId}
              onSelectSection={setActiveSectionId}
              onOpenSessionScanner={(sessionId) =>
                handleOpenSessionScanner(sessionId, 'attendance')
              }
              onOpenSessionRoster={handleOpenSessionRoster}
              onPrintReplacementCard={handlePrintReplacementCard}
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
            />
          )}
          {activeView === 'sessionScanner' && (
            <ScannerView
              service={checkRService}
              activeSection={activeSection}
              classSession={activeClassSession}
              scanMode={scanMode}
              onChangeScanMode={setScanMode}
              onOpenRoster={() => setActiveView('sessionRoster')}
              onOpenPasses={() => setActiveView('sessionPasses')}
              onOpenSections={() => setActiveView('sections')}
            />
          )}
          {activeView === 'sessionRoster' && (
            <SessionRosterView
              service={checkRService}
              activeSection={activeSection}
              classSessionId={activeClassSessionId}
              onSelectSession={setActiveClassSessionId}
              onOpenScanner={() => {
                unlockScanAudio();
                setScanMode('attendance');
                setActiveView('sessionScanner');
              }}
              onOpenSections={() => setActiveView('sections')}
            />
          )}
          {activeView === 'sessionPasses' && (
            <ActivePassesView
              service={checkRService}
              activeSection={activeSection}
              classSessionId={activeClassSessionId}
              onSelectSession={setActiveClassSessionId}
              onOpenScanner={() => {
                unlockScanAudio();
                setScanMode('hallPass');
                setActiveView('sessionScanner');
              }}
              onOpenRoster={() => setActiveView('sessionRoster')}
              onOpenSections={() => setActiveView('sections')}
            />
          )}
          {activeView === 'analytics' && (
            <AnalyticsView
              service={checkRService}
              sections={sections}
              activeSectionId={activeSectionId}
              onSelectSection={setActiveSectionId}
              onOpenSessionRoster={handleOpenSessionRoster}
              onOpenSections={() => setActiveView('sections')}
            />
          )}
          {activeView === 'settings' && (
            <SettingsView
              service={checkRService}
              sections={sections}
              activeSectionId={activeSectionId}
              onOpenPrintableCards={() => setActiveView('printableCards')}
              onOpenUserManual={() => setActiveView('userManual')}
            />
          )}
          {activeView === 'userManual' && (
            <UserManualView onBack={() => setActiveView('settings')} />
          )}
        </main>

        <nav
          aria-label="Primary"
          className="ios-bottom-bar sticky bottom-0 z-30 grid grid-cols-5 border-t border-[var(--border)] bg-[var(--surface)]/95 px-1 pt-1.5 backdrop-blur-sm"
        >
          <BottomTabButton
            label="Sections"
            active={activeView === 'sections'}
            onClick={() => setActiveView('sections')}
            icon={Users}
          />
          <BottomTabButton
            label="Scanner"
            active={activeView === 'sessionScanner'}
            onClick={() => {
              unlockScanAudio();
              setActiveView('sessionScanner');
            }}
            icon={ScanLine}
          />
          <BottomTabButton
            label="Roster"
            active={activeView === 'sessionRoster'}
            onClick={() => setActiveView('sessionRoster')}
            icon={ClipboardList}
          />
          <BottomTabButton
            label="Passes"
            active={activeView === 'sessionPasses'}
            onClick={() => setActiveView('sessionPasses')}
            icon={Footprints}
            badgeCount={activePassCount}
            badgeAlert={hasOverTimePass}
          />
          <BottomTabButton
            label="More"
            active={isMoreActive}
            isMenuTrigger
            onClick={() => setMoreSheetOpen(true)}
            icon={MoreHorizontal}
            ariaExpanded={moreSheetOpen}
          />
        </nav>

        <dialog
          ref={moreDialogRef}
          {...({ closedby: 'any' } as Record<string, string>)}
          aria-labelledby={moreTitleId}
          onCancel={(e) => {
            e.preventDefault();
            setMoreSheetOpen(false);
          }}
          onClose={() => setMoreSheetOpen(false)}
          className="bottom-sheet"
        >
          <div className="sheet-grabber" aria-hidden="true" />
          <div className="mb-3 flex items-center justify-between gap-2">
            <h1
              id={moreTitleId}
              className="font-display text-lg font-bold text-[var(--ink)]"
            >
              More
            </h1>
            <button
              type="button"
              onClick={() => setMoreSheetOpen(false)}
              aria-label="Close More menu"
              className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-[var(--surface)] text-[var(--ink-muted)] border border-[var(--border)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="ios-list">
            <MoreMenuItem
              icon={QrCode}
              title="Printable QR Cards"
              subtitle="A4 portrait sheets (4 × 5 cards) for active Students"
              active={activeView === 'printableCards'}
              onClick={() => navigateFromMore('printableCards')}
            />
            <MoreMenuItem
              icon={BarChart3}
              title="Analytics & CSV Exports"
              subtitle="Attendance rates, Hall Pass trends, and Excel-safe CSVs"
              active={activeView === 'analytics'}
              onClick={() => navigateFromMore('analytics')}
            />
            <MoreMenuItem
              icon={Settings}
              title="Settings & Backups"
              subtitle="Grace defaults, audio/camera, storage, and JSON backup"
              active={activeView === 'settings'}
              onClick={() => navigateFromMore('settings')}
            />
          </div>
        </dialog>
      </div>
    </div>
  );
}

interface BottomTabButtonProps {
  label: string;
  active: boolean;
  onClick: () => void;
  icon: typeof Users;
  badgeCount?: number;
  badgeAlert?: boolean;
  ariaExpanded?: boolean;
  isMenuTrigger?: boolean;
}

function BottomTabButton({
  label,
  active,
  onClick,
  icon: Icon,
  badgeCount = 0,
  badgeAlert = false,
  ariaExpanded,
  isMenuTrigger = false,
}: BottomTabButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={!isMenuTrigger && active ? 'page' : undefined}
      aria-haspopup={isMenuTrigger ? 'dialog' : undefined}
      aria-expanded={ariaExpanded}
      className={`relative flex min-h-[50px] flex-col items-center justify-center gap-0.5 rounded-lg px-1 text-[11px] transition-colors ${
        active
          ? 'font-semibold text-[var(--primary)]'
          : 'font-medium text-[var(--ink-muted)] hover:text-[var(--ink)]'
      }`}
    >
      <span className="relative inline-flex items-center justify-center">
        <Icon
          className="h-5 w-5"
          strokeWidth={active ? 2.4 : 1.8}
          aria-hidden="true"
        />
        {badgeCount > 0 && (
          <span
            className={`tabular absolute -top-1.5 -right-3.5 inline-flex h-[17px] min-w-[17px] items-center justify-center gap-0.5 rounded-full px-1 text-[10px] font-bold text-white ${
              badgeAlert ? 'bg-[var(--alert)]' : 'bg-[var(--primary)]'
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

interface MoreMenuItemProps {
  icon: typeof QrCode;
  title: string;
  subtitle: string;
  active: boolean;
  onClick: () => void;
}

function MoreMenuItem({
  icon: Icon,
  title,
  subtitle,
  active,
  onClick,
}: MoreMenuItemProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left transition-colors hover:bg-[var(--surface-low)]"
    >
      <div className="flex min-w-0 items-center gap-3">
        <span
          aria-hidden="true"
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
            active
              ? 'bg-[var(--primary)] text-white'
              : 'bg-[var(--surface-subtle)] text-[var(--ink)]'
          }`}
        >
          <Icon className="h-[18px] w-[18px]" />
        </span>
        <div className="min-w-0">
          <p className="text-[15px] font-semibold text-[var(--ink)]">{title}</p>
          <p className="truncate text-xs text-[var(--ink-muted)]">{subtitle}</p>
        </div>
      </div>
      {active ? (
        <Check
          className="h-4 w-4 shrink-0 text-[var(--primary)]"
          aria-hidden="true"
        />
      ) : (
        <ChevronRight
          className="h-4 w-4 shrink-0 text-[var(--outline)]"
          aria-hidden="true"
        />
      )}
    </button>
  );
}
