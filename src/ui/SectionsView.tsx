import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  ArrowRightLeft,
  CalendarClock,
  Check,
  ChevronDown,
  Pencil,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  Upload,
  UserCheck,
  UserPlus,
  UserX,
  X,
} from 'lucide-react';
import { unlockScanAudio } from '../adapters/audio.ts';
import type { ClassSession, Section, Student } from '../db/types.ts';
import type { CheckRService } from '../service/index.ts';
import {
  formatDateIso,
  formatTime12h,
  formatTime24h,
  parseLocalDateTime,
} from '../utils/time.ts';
import { BulkImportDialog } from './BulkImportDialog.tsx';
import { getBottomSheetProps } from './bottomSheet.ts';
import { useModalDialog } from './useModalDialog.ts';

interface SectionsViewProps {
  service: CheckRService;
  sections: Section[];
  activeSectionId: string | null;
  activeClassSessionId: string | null;
  onSelectSection: (sectionId: string) => void;
  onOpenSessionScanner: (classSessionId: string) => void;
  onOpenSessionRoster: (classSessionId: string) => void;
  onPrintReplacementCard?: (sectionId: string, studentId: string) => void;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return 'Could not save changes to local device storage.';
}

export function SectionsView({
  service,
  sections,
  activeSectionId,
  activeClassSessionId,
  onSelectSection,
  onOpenSessionScanner,
  onOpenSessionRoster,
  onPrintReplacementCard,
}: SectionsViewProps) {
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Create Section state
  const [showNewSection, setShowNewSection] = useState(false);
  const [newSectionName, setNewSectionName] = useState('');

  // Rename Section state
  const [renamingSection, setRenamingSection] = useState(false);
  const [renameValue, setRenameValue] = useState('');

  // Open Class Session bottom-sheet state
  const [showOpenSession, setShowOpenSession] = useState(false);
  const [sessionDate, setSessionDate] = useState(() => formatDateIso());
  const [sessionStartTime, setSessionStartTime] = useState(() =>
    formatTime24h(new Date()).slice(0, 5),
  );
  const [sessionLabel, setSessionLabel] = useState('');
  const [sessionLateGrace, setSessionLateGrace] = useState('5');
  const [sessionOverdueThreshold, setSessionOverdueThreshold] = useState('10');

  // Add Student state
  const [showAddStudent, setShowAddStudent] = useState(false);
  const [newLastName, setNewLastName] = useState('');
  const [newFirstName, setNewFirstName] = useState('');
  const [newStudentId, setNewStudentId] = useState('');

  // Bulk Import dialog state
  const [showBulkImport, setShowBulkImport] = useState(false);

  // Edit Student bottom-sheet state
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [editLastName, setEditLastName] = useState('');
  const [editFirstName, setEditFirstName] = useState('');
  const [editStudentId, setEditStudentId] = useState('');
  const [transferTargetId, setTransferTargetId] = useState('');
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [regeneratedCodes, setRegeneratedCodes] = useState<{
    oldCode: string;
    newCode: string;
  } | null>(null);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const sessionDialogRef = useRef<HTMLDialogElement | null>(null);
  const pointerDownOutsideRef = useRef(false);
  const sessionTitleId = useId();

  useModalDialog(
    sessionDialogRef,
    showOpenSession,
    () => setShowOpenSession(false),
    true,
  );

  const activeSection =
    sections.find((s) => s.id === activeSectionId) ?? null;

  const students = useLiveQuery(
    () =>
      activeSectionId
        ? service.listSectionStudents(activeSectionId)
        : Promise.resolve([] as Student[]),
    [service, activeSectionId],
    [] as Student[],
  );

  const classSessions = useLiveQuery(
    () =>
      activeSectionId
        ? service.listClassSessions(activeSectionId)
        : Promise.resolve([] as ClassSession[]),
    [service, activeSectionId],
    [] as ClassSession[],
  );

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (editingStudent) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [editingStudent]);

  useEffect(() => {
    setRenamingSection(false);
    setShowAddStudent(false);
    setShowBulkImport(false);
  }, [activeSectionId]);

  const activeStudents = students.filter((s) => s.active);
  const inactiveStudents = students.filter((s) => !s.active);
  const otherSections = sections.filter((s) => s.id !== activeSectionId);

  async function handleCreateSection(e: FormEvent) {
    e.preventDefault();
    setErrorBanner(null);
    try {
      const created = await service.createSection(newSectionName);
      setNewSectionName('');
      setShowNewSection(false);
      onSelectSection(created.id);
    } catch (err) {
      setErrorBanner(getErrorMessage(err));
    }
  }

  async function handleRenameSection(e: FormEvent) {
    e.preventDefault();
    if (!activeSection) return;
    setErrorBanner(null);
    try {
      await service.renameSection(activeSection.id, renameValue);
      setRenamingSection(false);
    } catch (err) {
      setErrorBanner(getErrorMessage(err));
    }
  }

  async function handleAddStudent(e: FormEvent) {
    e.preventDefault();
    if (!activeSection) return;
    setErrorBanner(null);
    try {
      await service.createStudent({
        sectionId: activeSection.id,
        lastName: newLastName,
        firstName: newFirstName,
        studentId: newStudentId,
      });
      setNewLastName('');
      setNewFirstName('');
      setNewStudentId('');
    } catch (err) {
      setErrorBanner(getErrorMessage(err));
    }
  }

  function closeEditStudent() {
    setEditingStudent(null);
    setSheetError(null);
    setConfirmRegenerate(false);
    setRegenerating(false);
    setRegeneratedCodes(null);
  }

  function openEditStudent(student: Student) {
    setErrorBanner(null);
    setSheetError(null);
    setConfirmRegenerate(false);
    setRegenerating(false);
    setRegeneratedCodes(null);
    setEditingStudent(student);
    setEditLastName(student.lastName);
    setEditFirstName(student.firstName);
    setEditStudentId(student.studentId ?? '');
    setTransferTargetId(otherSections[0]?.id ?? '');
  }

  async function handleSaveStudent(e: FormEvent) {
    e.preventDefault();
    if (!editingStudent) return;
    setSheetError(null);
    try {
      await service.updateStudent(editingStudent.id, {
        lastName: editLastName,
        firstName: editFirstName,
        studentId: editStudentId,
      });
      closeEditStudent();
    } catch (err) {
      setSheetError(getErrorMessage(err));
    }
  }

  async function handleToggleActive(student: Student) {
    setSheetError(null);
    try {
      const updated = await service.setStudentActive(student.id, !student.active);
      setEditingStudent(updated);
    } catch (err) {
      setSheetError(getErrorMessage(err));
    }
  }

  async function handleTransferStudent() {
    if (!editingStudent || !transferTargetId) return;
    setSheetError(null);
    try {
      await service.transferStudent(editingStudent.id, transferTargetId);
      closeEditStudent();
    } catch (err) {
      setSheetError(getErrorMessage(err));
    }
  }

  async function handleConfirmRegenerate() {
    if (!editingStudent) return;
    const oldCode = editingStudent.scanCode;
    setRegenerating(true);
    setSheetError(null);
    try {
      const updated = await service.regenerateScanCode(editingStudent.id);
      setEditingStudent(updated);
      setConfirmRegenerate(false);
      setRegeneratedCodes({ oldCode, newCode: updated.scanCode });
    } catch (err) {
      setSheetError(getErrorMessage(err));
    } finally {
      setRegenerating(false);
    }
  }

  async function handleStartOpenSession() {
    setErrorBanner(null);
    const settings = await service.getAppSettings();
    const now = new Date();
    setSessionDate(formatDateIso(now));
    setSessionStartTime(formatTime24h(now).slice(0, 5));
    setSessionLabel('');
    setSessionLateGrace(String(settings.defaultLateGracePeriodMinutes));
    setSessionOverdueThreshold(String(settings.defaultOverdueThresholdMinutes));
    setShowOpenSession(true);
  }

  async function handleCreateClassSession(e: FormEvent) {
    e.preventDefault();
    if (!activeSection) return;
    setErrorBanner(null);
    unlockScanAudio();
    try {
      const created = await service.openClassSession({
        sectionId: activeSection.id,
        date: sessionDate,
        scheduledStartTime: sessionStartTime,
        label: sessionLabel,
        lateGracePeriodMinutes: Number(sessionLateGrace),
        overdueThresholdMinutes: Number(sessionOverdueThreshold),
      });
      setShowOpenSession(false);
      onOpenSessionScanner(created.id);
    } catch (err) {
      setErrorBanner(getErrorMessage(err));
    }
  }

  return (
    <div className="space-y-4 p-4">
      {errorBanner && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-[var(--alert)] bg-[var(--alert-soft)] px-3.5 py-2.5 text-sm text-[#7F1D1D]"
        >
          <div className="flex items-start gap-2 pt-0.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--alert)]" />
            <span>{errorBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            aria-label="Dismiss error"
            className="inline-flex items-center justify-center rounded-lg px-2 text-[#7F1D1D] hover:bg-black/5"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Section Switcher */}
      <section aria-label="Sections" className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-[var(--ink)]">Sections</h2>
          <button
            type="button"
            onClick={() => setShowNewSection((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
          >
            <Plus className="h-4 w-4" />
            New Section
          </button>
        </div>

        {(showNewSection || sections.length === 0) && (
          <form
            onSubmit={handleCreateSection}
            className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 space-y-2.5"
          >
            <label className="block text-sm font-medium text-[var(--ink)]">
              Section name
              <input
                type="text"
                required
                value={newSectionName}
                onChange={(e) => setNewSectionName(e.target.value)}
                placeholder="e.g., Grade 10 - Rizal"
                className="mt-1.5 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--paper)] px-3 text-base text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
              />
            </label>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="flex-1 rounded-xl bg-[var(--attendance)] px-4 text-sm font-semibold text-white hover:bg-[var(--attendance-strong)]"
              >
                Create Section
              </button>
              {sections.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setShowNewSection(false);
                    setNewSectionName('');
                  }}
                  className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 text-sm font-medium text-[var(--ink-muted)]"
                >
                  Cancel
                </button>
              )}
            </div>
          </form>
        )}

        {sections.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {sections.map((section) => {
              const selected = section.id === activeSection?.id;
              return (
                <button
                  key={section.id}
                  type="button"
                  onClick={() => onSelectSection(section.id)}
                  aria-pressed={selected}
                  className={
                    selected
                      ? 'rounded-full bg-[var(--attendance)] px-3.5 text-sm font-semibold text-white'
                      : 'rounded-full border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)]'
                  }
                >
                  {section.name}
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Class Sessions for Active Section */}
      {activeSection && (
        <section
          aria-label="Class Sessions"
          className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--paper)] px-3.5 py-3">
            <div className="flex items-center gap-2 min-w-0">
              <CalendarClock className="h-4 w-4 shrink-0 text-[var(--attendance)]" />
              <h3 className="truncate text-sm font-semibold text-[var(--ink)]">
                Class Sessions
              </h3>
            </div>
            <button
              type="button"
              onClick={handleStartOpenSession}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[var(--attendance)] px-3 text-xs font-semibold text-white hover:bg-[var(--attendance-strong)]"
            >
              <Play className="h-3.5 w-3.5" />
              Open Class Session
            </button>
          </div>

          {classSessions.length === 0 ? (
            <div className="px-3.5 py-3.5 text-xs text-[var(--ink-muted)]">
              No Class Sessions yet for {activeSection.name}. Open one to start
              taking attendance.
            </div>
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {classSessions.slice(0, 5).map((session) => {
                const start12h = formatTime12h(
                  parseLocalDateTime(session.date, session.scheduledStartTime),
                );
                const isSelected = session.id === activeClassSessionId;
                return (
                  <li
                    key={session.id}
                    className="flex items-center justify-between gap-2 px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="tabular text-sm font-semibold text-[var(--ink)]">
                          {session.date} · {start12h}
                        </span>
                        <span
                          className={
                            session.status === 'Open'
                              ? 'rounded-full bg-[var(--success-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--success)]'
                              : 'rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)]'
                          }
                        >
                          {session.status}
                        </span>
                      </div>
                      <p className="tabular truncate text-xs text-[var(--ink-muted)]">
                        {session.label ? `${session.label} · ` : ''}
                        Opened {formatTime12h(session.openedAt)}
                        {session.closedAt
                          ? ` · Closed ${formatTime12h(session.closedAt)}`
                          : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenSessionRoster(session.id)}
                      className={
                        isSelected || session.status === 'Open'
                          ? 'shrink-0 rounded-xl bg-[var(--attendance-soft)] px-3 text-xs font-semibold text-[var(--attendance)] hover:bg-[#D1EBE2]'
                          : 'shrink-0 rounded-xl border border-[var(--border)] bg-[var(--paper)] px-3 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)]'
                      }
                    >
                      {session.status === 'Open' ? 'Resume' : 'Review'}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* Active Section Roster */}
      {activeSection && (
        <section
          aria-label="Section roster"
          className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden"
        >
          <div className="border-b border-[var(--border)] bg-[var(--paper)] px-3.5 py-3">
            {renamingSection ? (
              <form onSubmit={handleRenameSection} className="flex items-center gap-2">
                <input
                  type="text"
                  required
                  aria-label="Rename Section"
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  className="min-w-0 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-base text-[var(--ink)]"
                />
                <button
                  type="submit"
                  aria-label="Save Section name"
                  className="inline-flex items-center justify-center rounded-lg bg-[var(--attendance)] px-3 text-white"
                >
                  <Check className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setRenamingSection(false)}
                  aria-label="Cancel rename"
                  className="inline-flex items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-[var(--ink-muted)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </form>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="truncate text-base font-semibold text-[var(--ink)]">
                    {activeSection.name}
                  </h3>
                  <p className="tabular text-xs text-[var(--ink-muted)]">
                    {activeStudents.length} Active
                    {inactiveStudents.length > 0
                      ? ` · ${inactiveStudents.length} Inactive`
                      : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setRenameValue(activeSection.name);
                      setRenamingSection(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Rename
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowBulkImport(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Bulk Import
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddStudent((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--attendance)] px-3 text-xs font-semibold text-white hover:bg-[var(--attendance-strong)]"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    Add Student
                  </button>
                </div>
              </div>
            )}
          </div>

          {showAddStudent && (
            <form
              onSubmit={handleAddStudent}
              className="border-b border-[var(--border)] bg-[var(--attendance-soft)]/50 p-3.5 space-y-2.5"
            >
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs font-medium text-[var(--ink)]">
                  Last name
                  <input
                    type="text"
                    required
                    value={newLastName}
                    onChange={(e) => setNewLastName(e.target.value)}
                    placeholder="Dela Cruz"
                    className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 text-sm text-[var(--ink)]"
                  />
                </label>
                <label className="text-xs font-medium text-[var(--ink)]">
                  First name
                  <input
                    type="text"
                    required
                    value={newFirstName}
                    onChange={(e) => setNewFirstName(e.target.value)}
                    placeholder="Juan"
                    className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 text-sm text-[var(--ink)]"
                  />
                </label>
              </div>
              <label className="block text-xs font-medium text-[var(--ink)]">
                Student ID / LRN (optional)
                <input
                  type="text"
                  value={newStudentId}
                  onChange={(e) => setNewStudentId(e.target.value)}
                  placeholder="Blank by default"
                  className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 text-sm text-[var(--ink)]"
                />
              </label>
              <div className="flex items-center gap-2 pt-0.5">
                <button
                  type="submit"
                  className="flex-1 rounded-xl bg-[var(--attendance)] px-4 text-sm font-semibold text-white hover:bg-[var(--attendance-strong)]"
                >
                  Save Student
                </button>
                <button
                  type="button"
                  onClick={() => setShowAddStudent(false)}
                  className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 text-sm font-medium text-[var(--ink-muted)]"
                >
                  Close
                </button>
              </div>
            </form>
          )}

          {/* Active Student Rows */}
          {activeStudents.length === 0 ? (
            <div className="p-6 text-center space-y-2">
              <p className="text-sm font-medium text-[var(--ink)]">
                No Active Students in this Section yet.
              </p>
              <p className="text-xs text-[var(--ink-muted)]">
                Add a Student to automatically assign their unique Scan Code.
              </p>
              {!showAddStudent && (
                <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddStudent(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--attendance)] px-4 text-sm font-semibold text-white hover:bg-[var(--attendance-strong)]"
                  >
                    <UserPlus className="h-4 w-4" />
                    Add first Student
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowBulkImport(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-4 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
                  >
                    <Upload className="h-4 w-4" />
                    Bulk Import
                  </button>
                </div>
              )}
            </div>
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {activeStudents.map((student) => (
                <li
                  key={student.id}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-[var(--ink)]">
                      {student.lastName}, {student.firstName}
                    </p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2">
                      <span className="scan-code rounded-md bg-[var(--surface-subtle)] px-1.5 py-0.5 font-medium text-[var(--ink)]">
                        {student.scanCode}
                      </span>
                      {student.studentId && (
                        <span className="tabular text-xs text-[var(--ink-muted)]">
                          ID {student.studentId}
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openEditStudent(student)}
                    aria-label={`Edit ${student.lastName}, ${student.firstName}`}
                    className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--paper)] px-3 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Edit
                  </button>
                </li>
              ))}
            </ul>
          )}

          {/* Inactive Students */}
          {inactiveStudents.length > 0 && (
            <details className="border-t border-[var(--border)] bg-[var(--paper)]">
              <summary className="flex cursor-pointer items-center justify-between px-3.5 py-2.5 text-xs font-semibold text-[var(--ink-muted)]">
                <span className="tabular">
                  Inactive Students ({inactiveStudents.length})
                </span>
                <ChevronDown className="h-4 w-4" />
              </summary>
              <ul className="divide-y divide-[var(--border)] border-t border-[var(--border)] bg-[var(--surface)]">
                {inactiveStudents.map((student) => (
                  <li
                    key={student.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 opacity-75"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[var(--ink)]">
                        {student.lastName}, {student.firstName}
                      </p>
                      <div className="mt-0.5 flex items-center gap-2">
                        <span className="scan-code rounded-md bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[var(--ink-muted)]">
                          {student.scanCode}
                        </span>
                        <span className="text-xs text-[var(--ink-muted)]">
                          Inactive
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openEditStudent(student)}
                      className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--paper)] px-3 text-xs font-medium text-[var(--ink)]"
                    >
                      Manage
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

      <BulkImportDialog
        open={showBulkImport}
        section={activeSection}
        existingStudents={students}
        service={service}
        onClose={() => setShowBulkImport(false)}
      />

      {/* Edit / Deactivate / Transfer Student Sheet */}
      <dialog
        ref={dialogRef}
        className="bottom-sheet"
        aria-label="Edit Student"
        {...getBottomSheetProps(dialogRef, pointerDownOutsideRef, closeEditStudent)}
      >
        {editingStudent && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-[var(--ink)]">
                  {editingStudent.lastName}, {editingStudent.firstName}
                </h3>
                <p className="scan-code text-[var(--ink-muted)]">
                  Scan Code: {editingStudent.scanCode}
                  {editingStudent.retiredScanCodes.length > 0 && (
                    <span className="ml-2 font-sans text-xs">
                      ({editingStudent.retiredScanCodes.length} retired)
                    </span>
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={closeEditStudent}
                aria-label="Close Student editor"
                className="inline-flex items-center justify-center rounded-xl border border-[var(--border)] px-3 text-sm text-[var(--ink-muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {sheetError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-[var(--alert)] bg-[var(--alert-soft)] px-3 py-2 text-xs text-[#7F1D1D]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--alert)]" />
                <span>{sheetError}</span>
              </div>
            )}

            {regeneratedCodes && (
              <div
                role="status"
                className="rounded-xl border border-[var(--success)] bg-[var(--success-soft)] p-3 space-y-2 text-xs text-[#14532D]"
              >
                <p className="font-semibold">
                  New Scan Code{' '}
                  <span className="scan-code">{regeneratedCodes.newCode}</span>{' '}
                  assigned.
                </p>
                <p>
                  Previous code{' '}
                  <span className="scan-code">{regeneratedCodes.oldCode}</span>{' '}
                  is retired. Historical Attendance Records and Hall Passes are
                  preserved.
                </p>
                {onPrintReplacementCard && (
                  <button
                    type="button"
                    disabled={!editingStudent.active}
                    onClick={() => {
                      const { sectionId, id } = editingStudent;
                      closeEditStudent();
                      onPrintReplacementCard(sectionId, id);
                    }}
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--attendance)] px-3 text-sm font-semibold text-white hover:bg-[var(--attendance-strong)] disabled:cursor-not-allowed disabled:bg-[var(--border)] disabled:text-[var(--ink-muted)]"
                  >
                    <QrCode className="h-4 w-4" />
                    {editingStudent.active
                      ? 'Print Replacement Card'
                      : 'Mark Active to Print QR Card'}
                  </button>
                )}
              </div>
            )}

            <form onSubmit={handleSaveStudent} className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs font-medium text-[var(--ink)]">
                  Last name
                  <input
                    type="text"
                    required
                    value={editLastName}
                    onChange={(e) => setEditLastName(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--paper)] px-2.5 text-sm text-[var(--ink)]"
                  />
                </label>
                <label className="text-xs font-medium text-[var(--ink)]">
                  First name
                  <input
                    type="text"
                    required
                    value={editFirstName}
                    onChange={(e) => setEditFirstName(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--paper)] px-2.5 text-sm text-[var(--ink)]"
                  />
                </label>
              </div>
              <label className="block text-xs font-medium text-[var(--ink)]">
                Student ID / LRN (optional)
                <input
                  type="text"
                  value={editStudentId}
                  onChange={(e) => setEditStudentId(e.target.value)}
                  placeholder="Blank"
                  className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--paper)] px-2.5 text-sm text-[var(--ink)]"
                />
              </label>
              <button
                type="submit"
                className="w-full rounded-xl bg-[var(--attendance)] px-4 text-sm font-semibold text-white hover:bg-[var(--attendance-strong)]"
              >
                Save Student details
              </button>
            </form>

            <div className="border-t border-[var(--border)] pt-3 space-y-2.5">
              {onPrintReplacementCard && !regeneratedCodes && (
                <button
                  type="button"
                  disabled={!editingStudent.active}
                  onClick={() => {
                    const { sectionId, id } = editingStudent;
                    closeEditStudent();
                    onPrintReplacementCard(sectionId, id);
                  }}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--attendance)]/30 bg-[var(--attendance-soft)] px-4 text-sm font-semibold text-[var(--attendance)] hover:bg-[var(--attendance)] hover:text-white disabled:cursor-not-allowed disabled:border-[var(--border)] disabled:bg-[var(--paper)] disabled:text-[var(--ink-muted)]"
                >
                  <QrCode className="h-4 w-4" />
                  {editingStudent.active
                    ? 'Print Replacement Card'
                    : 'Mark Active to Print QR Card'}
                </button>
              )}

              <button
                type="button"
                onClick={() => handleToggleActive(editingStudent)}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--paper)] px-4 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
              >
                {editingStudent.active ? (
                  <>
                    <UserX className="h-4 w-4 text-[var(--hallpass)]" />
                    Mark Inactive for future Class Sessions
                  </>
                ) : (
                  <>
                    <UserCheck className="h-4 w-4 text-[var(--attendance)]" />
                    Mark Active
                  </>
                )}
              </button>

              {otherSections.length > 0 && (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--paper)] p-3 space-y-2">
                  <label className="block text-xs font-medium text-[var(--ink)]">
                    Transfer to another Section (preserves history)
                    <select
                      value={transferTargetId}
                      onChange={(e) => setTransferTargetId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 text-sm text-[var(--ink)]"
                    >
                      {otherSections.map((section) => (
                        <option key={section.id} value={section.id}>
                          {section.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    onClick={handleTransferStudent}
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)]"
                  >
                    <ArrowRightLeft className="h-4 w-4" />
                    Transfer Student
                  </button>
                </div>
              )}

              {/* Scan Code Replacement & Regeneration */}
              <div className="rounded-xl border border-[var(--border)] bg-[var(--paper)] p-3 space-y-2">
                <div className="space-y-0.5">
                  <p className="text-xs font-semibold text-[var(--ink)]">
                    Lost QR Card & Scan Code
                  </p>
                  <p className="text-[11px] text-[var(--ink-muted)]">
                    Regenerating retires{' '}
                    <span className="scan-code">{editingStudent.scanCode}</span>{' '}
                    and preserves all past records.
                  </p>
                </div>

                {confirmRegenerate ? (
                  <div className="rounded-xl border border-[var(--hallpass)] bg-[var(--hallpass-soft)] p-2.5 space-y-2">
                    <p className="text-xs font-medium text-[var(--hallpass-ink)]">
                      Retire{' '}
                      <span className="scan-code">
                        {editingStudent.scanCode}
                      </span>{' '}
                      and mint a new Scan Code? The old card will immediately
                      stop scanning.
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={regenerating}
                        onClick={handleConfirmRegenerate}
                        className="flex-1 rounded-xl bg-[var(--hallpass)] px-3 text-xs font-semibold text-white disabled:opacity-50"
                      >
                        {regenerating ? 'Regenerating…' : 'Confirm Regenerate'}
                      </button>
                      <button
                        type="button"
                        disabled={regenerating}
                        onClick={() => setConfirmRegenerate(false)}
                        className="rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--ink)]"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmRegenerate(true)}
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--hallpass)]/40 bg-[var(--hallpass-soft)]/60 px-3 text-sm font-medium text-[var(--hallpass-ink)] hover:bg-[var(--hallpass-soft)]"
                  >
                    <RefreshCw className="h-4 w-4" />
                    Regenerate Scan Code
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </dialog>

      {/* Open Class Session Sheet */}
      <dialog
        ref={sessionDialogRef}
        className="bottom-sheet"
        aria-labelledby={sessionTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onCancel={(e) => {
          e.preventDefault();
          setShowOpenSession(false);
        }}
        onClose={() => {
          if (showOpenSession) setShowOpenSession(false);
        }}
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h1
                id={sessionTitleId}
                className="text-base font-bold text-[var(--ink)]"
              >
                Open Class Session
              </h1>
              {activeSection && (
                <p className="text-xs text-[var(--ink-muted)]">
                  {activeSection.name}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowOpenSession(false)}
              aria-label="Close Open Class Session form"
              className="inline-flex items-center justify-center rounded-xl border border-[var(--border)] px-3 text-sm text-[var(--ink-muted)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={handleCreateClassSession} className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs font-medium text-[var(--ink)]">
                Date
                <input
                  type="date"
                  required
                  value={sessionDate}
                  onChange={(e) => setSessionDate(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--paper)] px-2.5 text-sm text-[var(--ink)]"
                />
              </label>
              <label className="text-xs font-medium text-[var(--ink)]">
                Scheduled start
                <input
                  type="time"
                  required
                  value={sessionStartTime}
                  onChange={(e) => setSessionStartTime(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--paper)] px-2.5 text-sm text-[var(--ink)]"
                />
              </label>
            </div>

            <label className="block text-xs font-medium text-[var(--ink)]">
              Label / Period (optional)
              <input
                type="text"
                value={sessionLabel}
                onChange={(e) => setSessionLabel(e.target.value)}
                placeholder="e.g., Period 1"
                className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--paper)] px-2.5 text-sm text-[var(--ink)]"
              />
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs font-medium text-[var(--ink)]">
                Late Grace Period (min)
                <input
                  type="number"
                  min={0}
                  step={1}
                  required
                  value={sessionLateGrace}
                  onChange={(e) => setSessionLateGrace(e.target.value)}
                  className="tabular mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--paper)] px-2.5 text-sm text-[var(--ink)]"
                />
              </label>
              <label className="text-xs font-medium text-[var(--ink)]">
                Overdue threshold (min)
                <input
                  type="number"
                  min={0}
                  step={1}
                  required
                  value={sessionOverdueThreshold}
                  onChange={(e) => setSessionOverdueThreshold(e.target.value)}
                  className="tabular mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--paper)] px-2.5 text-sm text-[var(--ink)]"
                />
              </label>
            </div>

            <button
              type="submit"
              className="w-full rounded-xl bg-[var(--attendance)] px-4 text-sm font-semibold text-white hover:bg-[var(--attendance-strong)]"
            >
              Start Class Session
            </button>
          </form>
        </div>
      </dialog>
    </div>
  );
}
