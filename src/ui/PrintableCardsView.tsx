import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Info, Printer, QrCode, Search, X } from 'lucide-react';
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
  const [subsetQuery, setSubsetQuery] = useState('');

  useEffect(() => {
    if (!preset) return;
    if (activeSectionId !== preset.sectionId) {
      onSelectSection(preset.sectionId);
    }
    setSelectionMode('subset');
    setSelectedIds([preset.studentId]);
    setSubsetQuery('');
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

  const filteredSubsetStudents = useMemo(() => {
    const q = subsetQuery.trim().toLowerCase();
    if (!q) return activeStudents;
    return activeStudents.filter((student) => {
      const haystack = `${student.lastName}, ${student.firstName} ${student.firstName} ${student.lastName} ${student.scanCode} ${student.studentId ?? ''}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [activeStudents, subsetQuery]);

  const activeIdSet = new Set(activeStudents.map((s) => s.id));
  const validSelectedCount = selectedIds.filter((id) =>
    activeIdSet.has(id),
  ).length;

  function handleSectionChange(nextSectionId: string) {
    onSelectSection(nextSectionId);
    setSelectionMode('all');
    setSelectedIds([]);
    setSubsetQuery('');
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
        <div className="ios-card p-6 text-center space-y-2">
          <QrCode
            className="mx-auto h-7 w-7 text-[var(--outline)]"
            aria-hidden="true"
          />
          <h1 className="font-display text-lg font-bold text-[var(--ink)]">
            No Sections yet
          </h1>
          <p className="text-sm text-[var(--ink-muted)]">
            Create a Section and add Students in Sections before printing QR
            cards.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 p-4 pb-6 print:p-0">
      {/* Screen-only CheckR iOS Controls */}
      <div className="no-print space-y-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="ios-title">Cards</h1>
            <p className="tabular mt-0.5 text-xs text-[var(--ink-muted)]">
              {selectionMode === 'subset'
                ? `${validSelectedCount} selected · 20 per A4 sheet`
                : `${activeStudents.length} active ${
                    activeStudents.length === 1 ? 'Student' : 'Students'
                  } · 20 per A4 sheet`}
            </p>
          </div>

          <button
            type="button"
            disabled={cards.length === 0}
            onClick={() => window.print()}
            className="ios-btn-primary shrink-0 px-3.5 text-sm"
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            Print ({cards.length})
          </button>
        </div>

        {/* 100% / Actual Size Reminder Banner */}
        <div
          role="note"
          className="flex items-start gap-2.5 rounded-[10px] border border-[var(--hallpass)]/35 bg-[var(--hallpass-soft)] px-3.5 py-2.5 text-xs text-[var(--hallpass-ink)]"
        >
          <Info
            className="mt-0.5 h-4 w-4 shrink-0 text-[var(--hallpass)]"
            aria-hidden="true"
          />
          <p className="leading-relaxed">
            Print at <strong>100% / Actual Size</strong> on A4 portrait paper
            (disable &ldquo;Fit to Page&rdquo;) so each QR square measures ~39
            mm for reliable classroom scanning.
          </p>
        </div>

        {/* Section & Selection Controls */}
        <div className="ios-card p-3.5 space-y-3">
          <label className="flex items-center justify-between gap-3 text-sm font-medium text-[var(--ink)]">
            <span className="shrink-0">Section</span>
            <select
              value={activeSectionId ?? ''}
              onChange={(e) => handleSectionChange(e.target.value)}
              className="ios-input max-w-[65%] text-sm font-semibold"
            >
              {sections.map((section) => (
                <option key={section.id} value={section.id}>
                  {section.name}
                </option>
              ))}
            </select>
          </label>

          {activeStudents.length > 0 && (
            <div className="space-y-3 border-t border-[var(--border)] pt-3">
              <div
                role="tablist"
                aria-label="Card selection mode"
                className="ios-segmented grid-cols-2"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={selectionMode === 'all'}
                  onClick={() => setSelectionMode('all')}
                  className="ios-seg-btn tabular text-xs"
                >
                  All Active ({activeStudents.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={selectionMode === 'subset'}
                  onClick={() => setSelectionMode('subset')}
                  className="ios-seg-btn tabular text-xs"
                >
                  Select Subset ({validSelectedCount})
                </button>
              </div>

              {selectionMode === 'subset' && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="tabular text-xs font-semibold text-[var(--ink-muted)]">
                      {validSelectedCount} of {activeStudents.length} selected
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleSelectAll}
                        className="ios-btn-secondary px-3 text-xs"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        onClick={handleClearSelection}
                        className="ios-btn-secondary px-3 text-xs"
                      >
                        Clear
                      </button>
                    </div>
                  </div>

                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--outline)]"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      aria-label="Filter Students by name or Scan Code"
                      value={subsetQuery}
                      onChange={(e) => setSubsetQuery(e.target.value)}
                      placeholder="Filter Students by name or Scan Code"
                      className="ios-input pl-9 pr-9 text-sm"
                    />
                    {subsetQuery && (
                      <button
                        type="button"
                        onClick={() => setSubsetQuery('')}
                        aria-label="Clear filter"
                        className="absolute top-1/2 right-1 -translate-y-1/2 inline-flex h-11 w-11 items-center justify-center text-[var(--ink-muted)]"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>

                  <ul className="ios-list max-h-60 overflow-y-auto">
                    {filteredSubsetStudents.length === 0 ? (
                      <li className="p-4 text-center text-xs text-[var(--ink-muted)]">
                        No matching Students.
                      </li>
                    ) : (
                      filteredSubsetStudents.map((student) => {
                        const checked = selectedIds.includes(student.id);
                        return (
                          <li key={student.id}>
                            <label className="flex min-h-[46px] cursor-pointer items-center justify-between gap-3 px-3 py-2 hover:bg-[var(--surface-low)]">
                              <span className="flex min-w-0 items-center gap-2.5">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    handleToggleStudent(student.id)
                                  }
                                  className="h-5 w-5 shrink-0 accent-[var(--primary)]"
                                />
                                <span className="truncate text-sm font-semibold text-[var(--ink)]">
                                  {student.lastName.toUpperCase()},{' '}
                                  {student.firstName}
                                </span>
                              </span>
                              <span className="scan-code shrink-0 rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[var(--ink-muted)]">
                                {student.scanCode}
                              </span>
                            </label>
                          </li>
                        );
                      })
                    )}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Preview Header */}
        {cards.length > 0 && (
          <p className="tabular ios-section-label !mb-0">
            A4 Portrait Preview · 4 × 5 grid · {pages.length}{' '}
            {pages.length === 1 ? 'page' : 'pages'} ({cards.length}{' '}
            {cards.length === 1 ? 'card' : 'cards'})
          </p>
        )}
      </div>

      {/* Empty States */}
      {activeStudents.length === 0 ? (
        <div className="no-print ios-card p-6 text-center space-y-1.5">
          <p className="text-sm font-semibold text-[var(--ink)]">
            No active Students in this Section
          </p>
          <p className="text-xs text-[var(--ink-muted)]">
            Add or reactivate Students in Sections to generate printable QR
            cards.
          </p>
        </div>
      ) : cards.length === 0 ? (
        <div className="no-print ios-card p-6 text-center space-y-1.5">
          <p className="text-sm font-semibold text-[var(--ink)]">
            No Students selected
          </p>
          <p className="text-xs text-[var(--ink-muted)]">
            Check one or more Students above, or switch to All Active.
          </p>
        </div>
      ) : (
        /* Physical @media print A4 4x5 geometry & pure #000/#fff QR output intentionally untouched */
        <div className="print-preview-frame overflow-x-auto rounded-[10px] border border-[var(--border)] bg-[var(--desk)] p-3 sm:p-4">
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
