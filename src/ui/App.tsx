import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  BarChart3,
  ClipboardList,
  Clock,
  Download,
  QrCode,
  ScanLine,
  Settings,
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
import { checkRService, type ScanMode } from '../service/index.ts';
import { ActivePassesView } from './ActivePassesView.tsx';
import {
  PrintableCardsView,
  type CardPrintPreset,
} from './PrintableCardsView.tsx';
import { PwaUpdateBanner } from './PwaUpdateBanner.tsx';
import { ScannerView } from './ScannerView.tsx';
import { SectionsView } from './SectionsView.tsx';
import { SessionRosterView } from './SessionRosterView.tsx';
import { SettingsView } from './SettingsView.tsx';

export type AppView =
  | 'sections'
  | 'printableCards'
  | 'sessionScanner'
  | 'sessionRoster'
  | 'sessionPasses'
  | 'analytics'
  | 'settings';

interface NavTab {
  id: AppView;
  label: string;
  icon: typeof Users;
}

const NAV_TABS: NavTab[] = [
  { id: 'sections', label: 'Sections', icon: Users },
  { id: 'printableCards', label: 'Cards', icon: QrCode },
  { id: 'sessionScanner', label: 'Scanner', icon: ScanLine },
  { id: 'sessionRoster', label: 'Roster', icon: ClipboardList },
  { id: 'sessionPasses', label: 'Passes', icon: Clock },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'settings', label: 'Settings', icon: Settings },
];

function PlaceholderView({
  title,
  description,
  activeSection,
}: {
  title: string;
  description: string;
  activeSection: Section | null;
}) {
  return (
    <div className="p-4">
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-2">
        <h2 className="text-base font-semibold text-[var(--ink)]">{title}</h2>
        <p className="text-sm text-[var(--ink-muted)]">{description}</p>
        {activeSection && (
          <p className="text-xs font-medium text-[var(--attendance)]">
            Active Section: {activeSection.name}
          </p>
        )}
      </div>
    </div>
  );
}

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

  const isLiveScannerLayout =
    activeView === 'sessionScanner' && activeClassSession?.status === 'Open';

  return (
    <div className="app-mount flex justify-center">
      <div
        className={`app-shell flex w-full flex-col bg-[var(--paper)] sm:my-4 sm:rounded-3xl sm:border sm:border-[var(--border)] sm:shadow-sm overflow-hidden ${
          isLiveScannerLayout
            ? 'h-dvh sm:h-[calc(100dvh-2rem)]'
            : 'min-h-dvh sm:min-h-[calc(100dvh-2rem)]'
        } ${
          activeView === 'printableCards' ? 'max-w-[840px]' : 'max-w-[480px]'
        }`}
      >
        <header className="no-print border-b border-[var(--border)] bg-[var(--surface)] px-4 pt-3 pb-2">
          <div className="flex items-center justify-between gap-2 pb-2">
            <h1 className="text-lg font-bold tracking-tight text-[var(--ink)]">
              CheckR
            </h1>
            {activeSection && (
              <span className="truncate rounded-full bg-[var(--attendance-soft)] px-3 py-1 text-xs font-semibold text-[var(--attendance)]">
                {activeSection.name}
              </span>
            )}
          </div>

          <nav
            role="tablist"
            aria-label="Primary views"
            className="flex gap-1.5 overflow-x-auto pb-1"
          >
            {NAV_TABS.map((tab) => {
              const Icon = tab.icon;
              const selected = activeView === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveView(tab.id)}
                  className={
                    selected
                      ? 'inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[var(--attendance)] px-3 text-xs font-semibold text-white'
                      : 'inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[var(--paper)] px-3 text-xs font-medium text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)]'
                  }
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </nav>
        </header>

        <main
          className={`app-main flex-1 min-h-0 flex flex-col ${
            isLiveScannerLayout ? 'overflow-hidden' : 'overflow-y-auto'
          }`}
        >
          {!isLiveScannerLayout && <PwaUpdateBanner />}
          {!isLiveScannerLayout && showInstallWarning && !installBannerDismissed && (
            <div
              role="status"
              className="no-print mx-4 mt-3 flex items-start justify-between gap-2.5 rounded-xl border border-[var(--hallpass)]/40 bg-[var(--hallpass-soft)] px-3.5 py-2.5 text-xs text-[var(--hallpass-ink)]"
            >
              <div className="flex items-start gap-2 pt-0.5">
                <Smartphone className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-semibold">Add CheckR to Home Screen</p>
                  <p>
                    Open in Safari and tap Share → Add to Home Screen before collecting pilot data so iOS preserves local storage.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInstallBannerDismissed(true)}
                aria-label="Dismiss Home Screen install warning"
                className="inline-flex shrink-0 items-center justify-center rounded-lg px-2 hover:bg-black/5"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {!isLiveScannerLayout && backupReminder.shouldRemind && (
            <div
              role="status"
              className="no-print mx-4 mt-3 rounded-xl border border-[var(--attendance)]/35 bg-[var(--attendance-soft)] px-3.5 py-2.5 text-xs text-[var(--ink)] space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-[var(--attendance-strong)]">
                    Weekly JSON backup recommended
                  </p>
                  <p className="text-[var(--ink-muted)]">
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
                  className="inline-flex shrink-0 items-center justify-center rounded-lg px-2 text-[var(--ink-muted)] hover:bg-black/5"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void handleQuickBackup();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--attendance)] px-3 text-xs font-semibold text-white hover:bg-[var(--attendance-strong)]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Back Up Now
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void checkRService.dismissBackupReminder();
                  }}
                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--ink-muted)]"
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
            <PlaceholderView
              title="Analytics & Exports"
              description="Inspect Class Session history, attendance rates, Hall Pass trends, and CSV exports."
              activeSection={activeSection}
            />
          )}
          {activeView === 'settings' && (
            <SettingsView
              service={checkRService}
              sections={sections}
              activeSectionId={activeSectionId}
            />
          )}
        </main>
      </div>
    </div>
  );
}
