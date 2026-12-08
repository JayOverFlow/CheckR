import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  BarChart3,
  ClipboardList,
  Clock,
  QrCode,
  ScanLine,
  Settings,
  Users,
} from 'lucide-react';
import type { Section } from '../db/types.ts';
import { checkRService } from '../service/index.ts';
import {
  PrintableCardsView,
  type CardPrintPreset,
} from './PrintableCardsView.tsx';
import { SectionsView } from './SectionsView.tsx';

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
  const [cardPrintPreset, setCardPrintPreset] =
    useState<CardPrintPreset | null>(null);

  const sections = useLiveQuery(
    () => checkRService.listSections(),
    [],
    [] as Section[],
  );

  useEffect(() => {
    if (sections.length === 0) {
      if (activeSectionId !== null) setActiveSectionId(null);
      return;
    }
    if (!activeSectionId || !sections.some((s) => s.id === activeSectionId)) {
      setActiveSectionId(sections[0].id);
    }
  }, [sections, activeSectionId]);

  const activeSection =
    sections.find((s) => s.id === activeSectionId) ?? null;

  function handlePrintReplacementCard(sectionId: string, studentId: string) {
    setActiveSectionId(sectionId);
    setCardPrintPreset({ sectionId, studentId, key: Date.now() });
    setActiveView('printableCards');
  }

  return (
    <div className="app-mount flex justify-center">
      <div
        className={`app-shell flex min-h-dvh w-full flex-col bg-[var(--paper)] sm:my-4 sm:min-h-[calc(100dvh-2rem)] sm:rounded-3xl sm:border sm:border-[var(--border)] sm:shadow-sm overflow-hidden ${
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

        <main className="app-main flex-1 overflow-y-auto">
          {activeView === 'sections' && (
            <SectionsView
              service={checkRService}
              sections={sections}
              activeSectionId={activeSectionId}
              onSelectSection={setActiveSectionId}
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
            <PlaceholderView
              title="Class Session Scanner"
              description="Open a Class Session and scan Student QR cards for Attendance and Hall Passes."
              activeSection={activeSection}
            />
          )}
          {activeView === 'sessionRoster' && (
            <PlaceholderView
              title="Session Roster"
              description="Mark or review Attendance Records for the active Class Session."
              activeSection={activeSection}
            />
          )}
          {activeView === 'sessionPasses' && (
            <PlaceholderView
              title="Active Hall Passes"
              description="Monitor out-of-room Hall Passes, Overdue alerts, and returns."
              activeSection={activeSection}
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
            <PlaceholderView
              title="Settings & Backup"
              description="Configure Late Grace Period, Overdue threshold, storage persistence, and JSON backup/restore."
              activeSection={activeSection}
            />
          )}
        </main>
      </div>
    </div>
  );
}
