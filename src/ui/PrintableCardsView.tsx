import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Info, Printer, QrCode } from 'lucide-react';
import type { Section, Student } from '../db/types.ts';
import type { CheckRService } from '../service/index.ts';
import type { PrintableCard } from '../service/printableCards.ts';

export interface CardPrintPreset {
  sectionId: string;
  studentId: string;
  key: number;
}

interface PrintableCardsViewProps {
  service: CheckRService;
  sections: Section[];
  activeSectionId: string | null;
  onSelectSection: (sectionId: string) => void;
  preset?: CardPrintPreset | null;
  onConsumePreset?: () => void;
}

const CARDS_PER_PAGE = 20;

function chunkCards(cards: PrintableCard[], size: number): PrintableCard[][] {
  const pages: PrintableCard[][] = [];
  for (let i = 0; i < cards.length; i += size) {
    pages.push(cards.slice(i, i + size));
  }
  return pages;
}

export function PrintableCardsView({
  service,
  sections,
  activeSectionId,
  onSelectSection,
  preset,
  onConsumePreset,
}: PrintableCardsViewProps) {
  const [selectionMode, setSelectionMode] = useState<'all' | 'subset'>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  useEffect(() => {
    if (!preset) return;
    if (activeSectionId !== preset.sectionId) {
      onSelectSection(preset.sectionId);
    }
    setSelectionMode('subset');
    setSelectedIds([preset.studentId]);
    onConsumePreset?.();
  }, [preset, activeSectionId, onSelectSection, onConsumePreset]);

  const activeStudents = useLiveQuery(
    () =>
      activeSectionId
        ? service.listSectionStudents(activeSectionId, {
            includeInactive: false,
          })
        : Promise.resolve([] as Student[]),
    [service, activeSectionId],
    [] as Student[],
  );

  const cards = useLiveQuery(
    () => {
      if (!activeSectionId) return Promise.resolve([] as PrintableCard[]);
      return service.getPrintableCards(
        activeSectionId,
        selectionMode === 'subset' ? selectedIds : undefined,
      );
    },
    [service, activeSectionId, selectionMode, selectedIds],
    [] as PrintableCard[],
  );

  const activeIdSet = new Set(activeStudents.map((s) => s.id));
  const validSelectedCount = selectedIds.filter((id) =>
    activeIdSet.has(id),
  ).length;

  function handleSectionChange(nextSectionId: string) {
    onSelectSection(nextSectionId);
    setSelectionMode('all');
    setSelectedIds([]);
  }

  function handleToggleStudent(studentId: string) {
    setSelectedIds((prev) =>
      prev.includes(studentId)
        ? prev.filter((id) => id !== studentId)
        : [...prev, studentId],
    );
  }

  function handleSelectAll() {
    setSelectedIds(activeStudents.map((s) => s.id));
  }

  function handleClearSelection() {
    setSelectedIds([]);
  }

  const pages = chunkCards(cards, CARDS_PER_PAGE);

  if (sections.length === 0) {
    return (
      <div className="p-4">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center space-y-2">
          <QrCode className="mx-auto h-7 w-7 text-[var(--ink-muted)]" />
          <h2 className="text-base font-semibold text-[var(--ink)]">
            No Sections yet
          </h2>
          <p className="text-sm text-[var(--ink-muted)]">
            Create a Section and add Students in the Sections tab before
            printing QR cards.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 p-4 print:p-0">
      {/* Screen-only Controls */}
      <div className="no-print space-y-3">
        {/* 100% / Actual Size Reminder Banner */}
        <div
          role="note"
          className="flex items-start gap-2.5 rounded-xl border border-[#F59E0B]/40 bg-[var(--hallpass-soft)] px-3.5 py-2.5 text-xs text-[#78350F]"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--hallpass)]" />
          <p className="leading-relaxed">
            Print at <strong>100% / Actual Size</strong> on A4 portrait paper
            (disable &ldquo;Fit to Page&rdquo;) so each QR square measures ~39
            mm for reliable classroom scanning.
          </p>
        </div>

        {/* Section & Selection Controls */}
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5 space-y-3">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end sm:justify-between">
            <label className="block flex-1 text-xs font-medium text-[var(--ink)]">
              Section
              <select
                value={activeSectionId ?? ''}
                onChange={(e) => handleSectionChange(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--paper)] px-3 text-sm font-medium text-[var(--ink)]"
              >
                {sections.map((section) => (
                  <option key={section.id} value={section.id}>
                    {section.name}
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              disabled={cards.length === 0}
              onClick={() => window.print()}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--attendance)] px-4 text-sm font-semibold text-white hover:bg-[var(--attendance-strong)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Printer className="h-4 w-4" />
              Print Cards ({cards.length})
            </button>
          </div>

          {activeStudents.length > 0 && (
            <div className="space-y-2.5 border-t border-[var(--border)] pt-3">
              <div
                role="group"
                aria-label="Card selection mode"
                className="grid grid-cols-2 gap-1.5 rounded-xl bg-[var(--surface-subtle)] p-1"
              >
                <button
                  type="button"
                  aria-pressed={selectionMode === 'all'}
                  onClick={() => setSelectionMode('all')}
                  className={
                    selectionMode === 'all'
                      ? 'rounded-lg bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--ink)] shadow-xs'
                      : 'rounded-lg px-3 text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink)]'
                  }
                >
                  All Active Students ({activeStudents.length})
                </button>
                <button
                  type="button"
                  aria-pressed={selectionMode === 'subset'}
                  onClick={() => setSelectionMode('subset')}
                  className={
                    selectionMode === 'subset'
                      ? 'rounded-lg bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--ink)] shadow-xs'
                      : 'rounded-lg px-3 text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink)]'
                  }
                >
                  Selected Subset ({validSelectedCount})
                </button>
              </div>

              {selectionMode === 'subset' && (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--paper)] overflow-hidden">
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-3 py-2">
                    <span className="tabular text-xs font-medium text-[var(--ink-muted)]">
                      {validSelectedCount} of {activeStudents.length} selected
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleSelectAll}
                        className="rounded-lg px-2.5 text-xs font-semibold text-[var(--attendance)] hover:bg-[var(--attendance-soft)]"
                      >
                        Select all
                      </button>
                      <button
                        type="button"
                        onClick={handleClearSelection}
                        className="rounded-lg px-2.5 text-xs font-medium text-[var(--ink-muted)] hover:bg-[var(--surface-subtle)]"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                  <ul className="max-h-56 divide-y divide-[var(--border)] overflow-y-auto bg-[var(--surface)]">
                    {activeStudents.map((student) => {
                      const checked = selectedIds.includes(student.id);
                      return (
                        <li key={student.id}>
                          <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 px-3 py-1.5 hover:bg-[var(--paper)]">
                            <span className="flex min-w-0 items-center gap-2.5">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => handleToggleStudent(student.id)}
                                className="h-4.5 w-4.5 shrink-0 accent-[var(--attendance)]"
                              />
                              <span className="truncate text-sm font-medium text-[var(--ink)]">
                                {student.lastName.toUpperCase()},{' '}
                                {student.firstName}
                              </span>
                            </span>
                            <span className="scan-code shrink-0 rounded-md bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[var(--ink-muted)]">
                              {student.scanCode}
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Preview Header */}
        {cards.length > 0 && (
          <p className="tabular text-xs font-medium text-[var(--ink-muted)] px-0.5">
            A4 Portrait Preview · 4 × 5 grid · {pages.length}{' '}
            {pages.length === 1 ? 'page' : 'pages'} ({cards.length}{' '}
            {cards.length === 1 ? 'card' : 'cards'})
          </p>
        )}
      </div>

      {/* Empty States */}
      {activeStudents.length === 0 ? (
        <div className="no-print rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center space-y-1.5">
          <p className="text-sm font-semibold text-[var(--ink)]">
            No Active Students in this Section
          </p>
          <p className="text-xs text-[var(--ink-muted)]">
            Add or reactivate Students in the Sections tab to generate QR cards.
          </p>
        </div>
      ) : cards.length === 0 ? (
        <div className="no-print rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center space-y-1.5">
          <p className="text-sm font-semibold text-[var(--ink)]">
            No Students selected
          </p>
          <p className="text-xs text-[var(--ink-muted)]">
            Check one or more Students above, or switch to All Active Students.
          </p>
        </div>
      ) : (
        <div className="print-preview-frame overflow-x-auto rounded-2xl border border-[var(--border)] bg-[var(--desk)] p-3 sm:p-4">
          <div className="space-y-4 print:space-y-0">
            {pages.map((pageCards, pageIndex) => (
              <section
                key={pageIndex}
                aria-label={`Printable QR card sheet page ${pageIndex + 1}`}
                className="print-sheet mx-auto shadow-sm"
              >
                {pageCards.map((card) => (
                  <article key={card.studentId} className="qr-card">
                    <div
                      className="qr-card-svg"
                      aria-hidden="true"
                      dangerouslySetInnerHTML={{ __html: card.svg }}
                    />
                    <p className="qr-card-name">{card.displayName}</p>
                    <div className="qr-card-footer">
                      <span className="qr-card-meta">
                        <span className="qr-card-section">
                          {card.sectionName}
                        </span>
                        <span className="qr-card-code">
                          {' '}
                          · {card.scanCode}
                        </span>
                      </span>
                      <span className="qr-card-brand">CheckR</span>
                    </div>
                  </article>
                ))}
              </section>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
