import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  Download,
  FileSpreadsheet,
  Upload,
  X,
} from 'lucide-react';
import { shareOrDownloadFile } from '../adapters/exportFile.ts';
import type { Section, Student } from '../db/types.ts';
import type {
  BulkRosterPreviewRow,
  CheckRService,
} from '../service/index.ts';
import { getErrorMessage } from '../utils/errors.ts';
import type { AppToastFn } from './appFeedback.ts';
import { useModalDialog } from './useModalDialog.ts';

interface BulkImportDialogProps {
  open: boolean;
  section: Section | null;
  existingStudents: Student[];
  service: CheckRService;
  onClose: () => void;
  onImported?: (created: Student[]) => void;
  onToast?: AppToastFn;
}

export function BulkImportDialog({
  open,
  section,
  existingStudents,
  service,
  onClose,
  onImported,
  onToast,
}: BulkImportDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const titleId = useId();
  const isOpen = open && section !== null;

  const [rawText, setRawText] = useState('');
  const [rows, setRows] = useState<BulkRosterPreviewRow[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useModalDialog(dialogRef, isOpen, onClose, true);

  useEffect(() => {
    if (!isOpen) return;
    setRawText('');
    setRows([]);
    setErrorMessage(null);
    setSaving(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }, [isOpen]);

  function applyInputText(nextText: string): BulkRosterPreviewRow[] {
    const parsed = service.parseBulkRosterInput(nextText, existingStudents);
    setRawText(nextText);
    setRows(parsed);
    return parsed;
  }

  function handleTextChange(nextText: string) {
    setErrorMessage(null);
    applyInputText(nextText);
  }

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMessage(null);
    try {
      const content = await file.text();
      const parsed = applyInputText(content);
      if (parsed.length === 0) {
        setErrorMessage(
          'No Student rows found in that file. Add at least one Student below the header row and try again.',
        );
      }
    } catch {
      setErrorMessage('Unable to read the selected file.');
    } finally {
      e.target.value = '';
    }
  }

  async function handleDownloadTemplate() {
    if (!section) return;
    setErrorMessage(null);
    try {
      const template = service.buildStudentImportTemplateCsv(section.name);
      const outcome = await shareOrDownloadFile(
        template.filename,
        template.csv,
        template.mimeType,
      );
      if (outcome !== 'cancelled') {
        onToast?.(
          `${outcome === 'shared' ? 'Shared' : 'Downloaded'} ${template.filename}.`,
        );
      }
    } catch {
      setErrorMessage('Could not download the CSV template.');
    }
  }

  function updateRow(
    rowId: string,
    patch: Partial<
      Pick<BulkRosterPreviewRow, 'lastName' | 'firstName' | 'selected'>
    >,
  ) {
    setErrorMessage(null);
    setRows((prev) =>
      prev.map((row) => (row.rowId === rowId ? { ...row, ...patch } : row)),
    );
  }

  function toggleAllNonDuplicates() {
    const selectable = rows.filter(
      (r) => !r.isDuplicate && r.lastName.trim() && r.firstName.trim(),
    );
    const allSelected =
      selectable.length > 0 && selectable.every((r) => r.selected);
    setRows((prev) =>
      prev.map((r) =>
        r.isDuplicate ? r : { ...r, selected: !allSelected },
      ),
    );
  }

  async function handleSave() {
    if (!section) return;
    const selectedRows = rows.filter((r) => r.selected);
    if (selectedRows.length === 0) {
      setErrorMessage('Select at least one Student row to import.');
      return;
    }

    const incomplete = selectedRows.find(
      (r) => !r.lastName.trim() || !r.firstName.trim(),
    );
    if (incomplete) {
      setErrorMessage(
        'Every checked row needs both a Last name and a First name.',
      );
      return;
    }

    setSaving(true);
    setErrorMessage(null);
    try {
      const created = await service.bulkCreateStudents(
        section.id,
        selectedRows,
      );
      onImported?.(created);
      onToast?.(
        `Imported ${created.length} ${
          created.length === 1 ? 'Student' : 'Students'
        }.`,
      );
      onClose();
    } catch (err) {
      setErrorMessage(
        getErrorMessage(
          err,
          'Could not import Students to local device storage.',
        ),
      );
    } finally {
      setSaving(false);
    }
  }

  const selectedCount = rows.filter((r) => r.selected).length;
  const duplicateCount = rows.filter((r) => r.isDuplicate).length;

  return (
    <dialog
      ref={dialogRef}
      className="bottom-sheet"
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClose={() => {
        if (isOpen) onClose();
      }}
    >
      {section && (
        <div className="space-y-3.5">
          <div className="sheet-grabber" aria-hidden="true" />
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h1
                id={titleId}
                className="font-display text-lg font-bold text-[var(--ink)]"
              >
                Import Students
              </h1>
              <p className="truncate text-xs text-[var(--ink-muted)]">
                Target Section: {section.name}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Import Students"
              className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--ink-muted)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="ios-reveal flex items-start gap-2 rounded-[10px] border border-[var(--alert)] bg-[var(--alert-soft)] px-3 py-2 text-xs text-[var(--alert-ink)]"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--alert)]"
                aria-hidden="true"
              />
              <span>{errorMessage}</span>
            </div>
          )}

          <div className="ios-card p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="bulk-roster-textarea"
                className="text-xs font-semibold text-[var(--ink)]"
              >
                Paste roster lines or CSV/TSV
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadTemplate}
                  aria-label={`Download CSV template for ${section.name}`}
                  className="ios-btn-secondary min-h-[44px] px-3 text-xs"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  CSV Template
                </button>
                <label className="ios-btn-secondary min-h-[44px] cursor-pointer px-3 text-xs">
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  Choose CSV / TSV
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain"
                    onChange={handleFileChange}
                    className="sr-only"
                  />
                </label>
              </div>
            </div>
            <textarea
              id="bulk-roster-textarea"
              rows={4}
              value={rawText}
              onChange={(e) => handleTextChange(e.target.value)}
              placeholder={'Dela Cruz, Juan\nMaria Santos\nReyes, Paolo'}
              className="w-full rounded-[8px] border border-[var(--border)] bg-[var(--surface-low)] px-3 py-2 text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:border-[var(--primary)] focus:bg-[var(--surface)]"
            />
            <p className="text-[11px] text-[var(--ink-muted)]">
              Supports <span className="font-semibold">Last, First</span>,{' '}
              <span className="font-semibold">First Last</span>, or CSV/TSV.
              Blank lines and header rows are skipped.
            </p>
          </div>

          {rows.length > 0 && (
            <div className="space-y-2">
              <div className="ios-card flex items-center justify-between gap-2 px-3 py-2">
                <div className="flex items-center gap-2 text-xs">
                  <FileSpreadsheet
                    className="h-4 w-4 text-[var(--primary)]"
                    aria-hidden="true"
                  />
                  <span className="tabular font-semibold text-[var(--ink)]">
                    {selectedCount} of {rows.length} selected
                  </span>
                  {duplicateCount > 0 && (
                    <span className="tabular rounded-full bg-[var(--hallpass-soft)] px-2 py-0.5 font-semibold text-[var(--hallpass-ink)]">
                      {duplicateCount} duplicate
                      {duplicateCount === 1 ? '' : 's'}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={toggleAllNonDuplicates}
                  className="rounded-lg px-2 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-low)]"
                >
                  Toggle new
                </button>
              </div>

              <div className="max-h-[36dvh] overflow-y-auto pr-0.5">
                <table className="w-full border-collapse">
                  <thead className="sr-only">
                    <tr>
                      <th scope="col">Include</th>
                      <th scope="col">Last name and First name</th>
                    </tr>
                  </thead>
                  <tbody className="ios-list block">
                    {rows.map((row, index) => (
                      <tr
                        key={row.rowId}
                        className={`flex items-start gap-2.5 p-2.5 ${
                          row.isDuplicate ? 'bg-[var(--hallpass-soft)]/35' : ''
                        }`}
                      >
                        <td className="shrink-0 pt-1">
                          <input
                            type="checkbox"
                            checked={row.selected}
                            onChange={(e) =>
                              updateRow(row.rowId, {
                                selected: e.target.checked,
                              })
                            }
                            aria-label={`Include row ${index + 1}: ${row.lastName}, ${row.firstName}`}
                            className="h-5 w-5 accent-[var(--primary)]"
                          />
                        </td>
                        <td className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="tabular text-[11px] font-medium text-[var(--ink-muted)]">
                              Row {index + 1}
                            </span>
                            {row.isDuplicate && (
                              <span className="rounded-full bg-[var(--hallpass-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--hallpass-ink)]">
                                Duplicate
                              </span>
                            )}
                          </div>
                          <div className="grid grid-cols-2 gap-1.5">
                            <input
                              type="text"
                              value={row.lastName}
                              onChange={(e) =>
                                updateRow(row.rowId, {
                                  lastName: e.target.value,
                                })
                              }
                              aria-label={`Row ${index + 1} Last name`}
                              placeholder="Last name"
                              className="ios-input min-w-0 text-sm"
                            />
                            <input
                              type="text"
                              value={row.firstName}
                              onChange={(e) =>
                                updateRow(row.rowId, {
                                  firstName: e.target.value,
                                })
                              }
                              aria-label={`Row ${index + 1} First name`}
                              placeholder="First name"
                              className="ios-input min-w-0 text-sm"
                            />
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving || selectedCount === 0}
              onClick={handleSave}
              className="ios-btn-primary flex-1 text-sm"
            >
              {saving
                ? 'Importing…'
                : `Import ${selectedCount} ${
                    selectedCount === 1 ? 'Student' : 'Students'
                  }`}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="ios-btn-secondary px-4 text-sm"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
