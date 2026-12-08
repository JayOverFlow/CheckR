import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { AlertCircle, FileSpreadsheet, Upload, X } from 'lucide-react';
import type { Section, Student } from '../db/types.ts';
import type { BulkRosterPreviewRow, CheckRService } from '../service/index.ts';
import { getBottomSheetProps } from './bottomSheet.ts';

interface BulkImportDialogProps {
  open: boolean;
  section: Section | null;
  existingStudents: Student[];
  service: CheckRService;
  onClose: () => void;
  onImported?: (created: Student[]) => void;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return 'Could not import Students to local device storage.';
}

export function BulkImportDialog({
  open,
  section,
  existingStudents,
  service,
  onClose,
  onImported,
}: BulkImportDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pointerDownOutsideRef = useRef(false);

  const [rawText, setRawText] = useState('');
  const [rows, setRows] = useState<BulkRosterPreviewRow[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && section) {
      setRawText('');
      setRows([]);
      setErrorMessage(null);
      setSaving(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open, section]);

  function handleTextChange(nextText: string) {
    setRawText(nextText);
    setErrorMessage(null);
    setRows(service.parseBulkRosterInput(nextText, existingStudents));
  }

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMessage(null);
    try {
      const content = await file.text();
      handleTextChange(content);
    } catch {
      setErrorMessage('Unable to read the selected file.');
    }
  }

  function updateRow(
    rowId: string,
    patch: Partial<Pick<BulkRosterPreviewRow, 'lastName' | 'firstName' | 'studentId' | 'selected'>>,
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
      const created = await service.bulkCreateStudents(section.id, selectedRows);
      onImported?.(created);
      onClose();
    } catch (err) {
      setErrorMessage(getErrorMessage(err));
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
      aria-label="Bulk Import Students"
      {...getBottomSheetProps(dialogRef, pointerDownOutsideRef, onClose)}
    >
      {section && (
        <div className="space-y-3.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-[var(--ink)]">
                Bulk Import Students
              </h3>
              <p className="truncate text-xs text-[var(--ink-muted)]">
                Target Section: {section.name}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Bulk Import"
              className="inline-flex items-center justify-center rounded-xl border border-[var(--border)] px-3 text-sm text-[var(--ink-muted)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-[var(--alert)] bg-[var(--alert-soft)] px-3 py-2 text-xs text-[#7F1D1D]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--alert)]" />
              <span>{errorMessage}</span>
            </div>
          )}

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="bulk-roster-textarea"
                className="text-xs font-medium text-[var(--ink)]"
              >
                Paste roster lines or CSV/TSV
              </label>
              <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--paper)] px-3 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)]">
                <Upload className="h-3.5 w-3.5" />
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
            <textarea
              id="bulk-roster-textarea"
              rows={4}
              value={rawText}
              onChange={(e) => handleTextChange(e.target.value)}
              placeholder={
                'Dela Cruz, Juan\nMaria Santos\nReyes, Paolo, LRN-2026-003'
              }
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--paper)] px-3 py-2 text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
            />
            <p className="text-[11px] text-[var(--ink-muted)]">
              Supports <span className="font-medium">Last, First</span>,{' '}
              <span className="font-medium">First Last</span>, or CSV/TSV with
              optional Student ID / LRN. Blank lines and header rows are skipped.
            </p>
          </div>

          {rows.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 rounded-xl bg-[var(--paper)] px-3 py-2">
                <div className="flex items-center gap-2 text-xs">
                  <FileSpreadsheet className="h-4 w-4 text-[var(--attendance)]" />
                  <span className="tabular font-semibold text-[var(--ink)]">
                    {selectedCount} of {rows.length} selected
                  </span>
                  {duplicateCount > 0 && (
                    <span className="tabular rounded-full bg-[var(--hallpass-soft)] px-2 py-0.5 font-medium text-[var(--hallpass-ink)]">
                      {duplicateCount} duplicate{duplicateCount === 1 ? '' : 's'}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={toggleAllNonDuplicates}
                  className="rounded-lg px-2 text-xs font-medium text-[var(--attendance)] hover:bg-[var(--attendance-soft)]"
                >
                  Toggle new
                </button>
              </div>

              <div className="max-h-[38dvh] space-y-2 overflow-y-auto pr-0.5">
                <table className="w-full border-collapse">
                  <thead className="sr-only">
                    <tr>
                      <th>Include</th>
                      <th>Last name, First name, and Student ID</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface)] block">
                    {rows.map((row, index) => (
                      <tr
                        key={row.rowId}
                        className={`flex items-start gap-2.5 p-2.5 ${
                          row.isDuplicate ? 'bg-[var(--hallpass-soft)]/35' : ''
                        }`}
                      >
                        <td className="pt-1">
                          <input
                            type="checkbox"
                            checked={row.selected}
                            onChange={(e) =>
                              updateRow(row.rowId, {
                                selected: e.target.checked,
                              })
                            }
                            aria-label={`Include row ${index + 1}: ${row.lastName}, ${row.firstName}`}
                            className="h-5 w-5 accent-[var(--attendance)]"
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
                              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--paper)] px-2.5 text-sm text-[var(--ink)]"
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
                              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--paper)] px-2.5 text-sm text-[var(--ink)]"
                            />
                          </div>
                          <input
                            type="text"
                            value={row.studentId ?? ''}
                            onChange={(e) =>
                              updateRow(row.rowId, {
                                studentId: e.target.value,
                              })
                            }
                            aria-label={`Row ${index + 1} Student ID`}
                            placeholder="Student ID / LRN (optional)"
                            className="w-full rounded-lg border border-[var(--border)] bg-[var(--paper)] px-2.5 text-xs text-[var(--ink)]"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              disabled={saving || selectedCount === 0}
              onClick={handleSave}
              className="flex-1 rounded-xl bg-[var(--attendance)] px-4 text-sm font-semibold text-white hover:bg-[var(--attendance-strong)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving
                ? 'Importing…'
                : `Import ${selectedCount} ${selectedCount === 1 ? 'Student' : 'Students'}`}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 text-sm font-medium text-[var(--ink-muted)]"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
