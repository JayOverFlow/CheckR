import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertCircle, Check, CheckCircle2, Info, Printer, QrCode, Search, X } from 'lucide-react';
import { shareOrDownloadFile } from '../adapters/exportFile.ts';
import type { Section, Student } from '../db/types.ts';
import type { CheckRService } from '../service/index.ts';
import type { PrintableCard } from '../service/printableCards.ts';
import {
  buildPrintableCardsPdfFilename,
  CARDS_PER_PAGE,
  renderPrintableCardsPdf,
} from '../service/printableCardsPdf.ts';
import { matchesStudentQuery } from './rosterFilter.ts';
import { useTransientFeedback } from './useTransientFeedback.ts';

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
  const [isExporting, setIsExporting] = useState(false);
  const [exportNotice, setExportNotice] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);
  const pdfFeedback = useTransientFeedback();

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

  const filteredSubsetStudents = useMemo(
    () =>
      activeStudents.filter((student) =>
        matchesStudentQuery(student, subsetQuery),
      ),
    [activeStudents, subsetQuery],
  );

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

  async function handleExportPdf() {
    if (cards.length === 0 || isExporting) return;
    setIsExporting(true);
    setExportNotice(null);
    pdfFeedback.clear('print-pdf');
    try {
      const activeSection = sections.find((s) => s.id === activeSectionId);
      const filename = buildPrintableCardsPdfFilename(
        activeSection?.name ?? cards[0].sectionName,
      );
      const pdfBytes = renderPrintableCardsPdf(cards);
      const blob = new Blob([pdfBytes.slice()], { type: 'application/pdf' });
      const outcome = await shareOrDownloadFile(
        filename,
        blob,
        'application/pdf',
      );
      if (outcome !== 'cancelled') {
        setExportNotice({
          tone: 'success',
          text: `${outcome === 'shared' ? 'Shared' : 'Downloaded'} ${filename} (${cards.length} ${cards.length === 1 ? 'card' : 'cards'}).`,
        });
        pdfFeedback.trigger('print-pdf');
      }
    } catch (err) {
      setExportNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Could not generate PDF.',
      });
    } finally {
      setIsExporting(false);
    }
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
    <div className="space-y-4 p-4 pb-6">
      <div className="space-y-3.5">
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
            disabled={cards.length === 0 || isExporting}
            onClick={handleExportPdf}
            className="ios-btn-primary shrink-0 px-3.5 text-sm"
          >
            {isExporting ? (
              <>
                <Printer className="h-4 w-4" aria-hidden="true" />
                Building PDF…
              </>
            ) : pdfFeedback.isConfirmed('print-pdf') ? (
              <>
                <Check className="h-4 w-4" aria-hidden="true" />
                PDF Exported
              </>
            ) : (
              <>
                <Printer className="h-4 w-4" aria-hidden="true" />
                {`Print PDF (${cards.length})`}
              </>
            )}
          </button>
        </div>

        {exportNotice && (
          <div
            role="status"
            className={`ios-reveal flex items-start justify-between gap-2 rounded-[10px] border px-3 py-2.5 text-xs ${
              exportNotice.tone === 'success'
                ? 'border-[var(--attendance)]/35 bg-[var(--attendance-soft)] text-[var(--attendance-strong)]'
                : 'border-[var(--alert)]/40 bg-[var(--alert-soft)] text-[#7F1D1D]'
            }`}
          >
            <div className="flex min-w-0 items-start gap-2 pt-0.5">
              {exportNotice.tone === 'success' ? (
                <CheckCircle2
                  className="mt-0.5 h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
              ) : (
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
              )}
              <span className="break-all">{exportNotice.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setExportNotice(null)}
              aria-label="Dismiss PDF export notice"
              className="inline-flex shrink-0 items-center justify-center rounded-lg px-2"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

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
            Exports an A4 PDF with 4 mm margins and dashed cutting guides.
            Print the PDF at <strong>100% / Actual Size</strong> (disable
            &ldquo;Fit to Page&rdquo;) so each QR square measures ~42 mm.
          </p>
        </div>

        {/* Section & Selection Controls */}
        <div className="ios-card p-3.5 space-y-3">
          <label className="flex items-center justify-between gap-3 text-sm font-medium text-[var(--ink)]">
            <span className="shrink-0">Section</span>
            <select
              value={activeSectionId ?? ''}
              onChange={(e) => handleSectionChange(e.target.value)}
              className="ios-input min-w-0 max-w-[65%] text-sm font-semibold"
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
                role="group"
                aria-label="Card selection mode"
                className="ios-segmented grid-cols-2"
              >
                <button
                  type="button"
                  aria-pressed={selectionMode === 'all'}
                  onClick={() => setSelectionMode('all')}
                  className="ios-seg-btn tabular text-xs"
                >
                  All Active ({activeStudents.length})
                </button>
                <button
                  type="button"
                  aria-pressed={selectionMode === 'subset'}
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
        <div className="ios-card p-6 text-center space-y-1.5">
          <p className="text-sm font-semibold text-[var(--ink)]">
            No active Students in this Section
          </p>
          <p className="text-xs text-[var(--ink-muted)]">
            Add or reactivate Students in Sections to generate printable QR
            cards.
          </p>
        </div>
      ) : cards.length === 0 ? (
        <div className="ios-card p-6 text-center space-y-1.5">
          <p className="text-sm font-semibold text-[var(--ink)]">
            No Students selected
          </p>
          <p className="text-xs text-[var(--ink-muted)]">
            Check one or more Students above, or switch to All Active.
          </p>
        </div>
      ) : (
        <div className="print-preview-frame overflow-x-auto rounded-[10px] border border-[var(--border)] bg-[var(--desk)] p-3 sm:p-4">
          <div className="space-y-4">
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
