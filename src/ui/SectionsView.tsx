import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  ArrowRightLeft,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Pencil,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  ScanLine,
  Upload,
  UserCheck,
  UserPlus,
  UserX,
  X,
} from 'lucide-react';
import { unlockScanAudio } from '../adapters/audio.ts';
import type { ClassSession, Section, Student } from '../db/types.ts';
import type {
  CheckRService,
  HallPassView,
  SessionRosterEntry,
} from '../service/index.ts';
import { getErrorMessage } from '../utils/errors.ts';
import { evaluateHallPassTiming } from '../utils/hallPass.ts';
import {
  formatDateIso,
  formatTime12h,
  formatTime24h,
  parseLocalDateTime,
} from '../utils/time.ts';
import { BulkImportDialog } from './BulkImportDialog.tsx';
import { useModalDialog, useRetainedValue } from './useModalDialog.ts';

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

interface SectionSummaryMeta {
  activeStudentCount: number;
  hasOpenSession: boolean;
  lastSessionDate: string | null;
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

  // Create Section sheet state
  const [showNewSection, setShowNewSection] = useState(false);
  const [newSectionName, setNewSectionName] = useState('');
  const [newSectionError, setNewSectionError] = useState<string | null>(null);

  // Rename Section sheet state
  const [renamingSection, setRenamingSection] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [renameSectionError, setRenameSectionError] = useState<string | null>(
    null,
  );

  // Open Class Session bottom-sheet state
  const [showOpenSession, setShowOpenSession] = useState(false);
  const [sessionDate, setSessionDate] = useState(() => formatDateIso());
  const [sessionStartTime, setSessionStartTime] = useState(() =>
    formatTime24h(new Date()).slice(0, 5),
  );
  const [sessionLabel, setSessionLabel] = useState('');
  const [sessionLateGrace, setSessionLateGrace] = useState('5');
  const [sessionOverdueThreshold, setSessionOverdueThreshold] = useState('10');

  // Add Student sheet state
  const [showAddStudent, setShowAddStudent] = useState(false);
  const [newLastName, setNewLastName] = useState('');
  const [newFirstName, setNewFirstName] = useState('');
  const [newStudentId, setNewStudentId] = useState('');
  const [addStudentError, setAddStudentError] = useState<string | null>(null);

  // Bulk Import dialog state
  const [showBulkImport, setShowBulkImport] = useState(false);

  // Edit Student bottom-sheet state
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const renderedEditingStudent = useRetainedValue(editingStudent);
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
  const [nowTick, setNowTick] = useState(() => Date.now());

  const newSectionDialogRef = useRef<HTMLDialogElement | null>(null);
  const newSectionInputRef = useRef<HTMLInputElement | null>(null);
  const renameSectionDialogRef = useRef<HTMLDialogElement | null>(null);
  const renameSectionInputRef = useRef<HTMLInputElement | null>(null);
  const addStudentDialogRef = useRef<HTMLDialogElement | null>(null);
  const addStudentLastNameRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const sessionDialogRef = useRef<HTMLDialogElement | null>(null);
  const newSectionTitleId = useId();
  const renameSectionTitleId = useId();
  const addStudentTitleId = useId();
  const editStudentTitleId = useId();
  const sessionTitleId = useId();

  useModalDialog(
    newSectionDialogRef,
    showNewSection,
    closeNewSection,
    true,
  );

  useModalDialog(
    renameSectionDialogRef,
    renamingSection,
    closeRenameSection,
    true,
  );

  useModalDialog(
    addStudentDialogRef,
    showAddStudent,
    closeAddStudent,
    true,
  );

  useModalDialog(
    dialogRef,
    editingStudent !== null,
    closeEditStudent,
    true,
  );

  useModalDialog(
    sessionDialogRef,
    showOpenSession,
    () => setShowOpenSession(false),
    true,
  );

  useEffect(() => {
    if (!showNewSection) return;
    const id = requestAnimationFrame(() => newSectionInputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [showNewSection]);

  useEffect(() => {
    if (!renamingSection) return;
    const id = requestAnimationFrame(() =>
      renameSectionInputRef.current?.focus(),
    );
    return () => cancelAnimationFrame(id);
  }, [renamingSection]);

  useEffect(() => {
    if (!showAddStudent) return;
    const id = requestAnimationFrame(() =>
      addStudentLastNameRef.current?.focus(),
    );
    return () => cancelAnimationFrame(id);
  }, [showAddStudent]);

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

  const sectionIdsKey = sections.map((s) => s.id).join(',');
  const sectionSummaries = useLiveQuery(
    async () => {
      const entries: Record<string, SectionSummaryMeta> = {};
      for (const section of sections) {
        const [secStudents, secSessions] = await Promise.all([
          service.listSectionStudents(section.id),
          service.listClassSessions(section.id),
        ]);
        entries[section.id] = {
          activeStudentCount: secStudents.filter((st) => st.active).length,
          hasOpenSession: secSessions.some((cs) => cs.status === 'Open'),
          lastSessionDate: secSessions[0]?.date ?? null,
        };
      }
      return entries;
    },
    [service, sectionIdsKey],
    {} as Record<string, SectionSummaryMeta>,
  );

  const openSession =
    classSessions.find((session) => session.status === 'Open') ?? null;

  const openSessionStats = useLiveQuery(
    async () => {
      if (!openSession) return null;
      const [roster, passes]: [SessionRosterEntry[], HallPassView[]] =
        await Promise.all([
          service.getSessionRoster(openSession.id),
          service.listActiveHallPasses(openSession.id),
        ]);
      const marked = roster.filter((r) => r.attendanceRecord !== null).length;
      const unmarked = roster.length - marked;
      return {
        total: roster.length,
        marked,
        unmarked,
        activePasses: passes.length,
        passes,
      };
    },
    [service, openSession?.id],
    null,
  );

  const openSessionActivePassCount = openSessionStats?.activePasses ?? 0;

  useEffect(() => {
    if (openSessionActivePassCount === 0) return;
    setNowTick(Date.now());
    const id = window.setInterval(() => setNowTick(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, [openSessionActivePassCount]);

  const openSessionOverdueCount =
    openSession && openSessionStats
      ? openSessionStats.passes.filter(
          (p) =>
            evaluateHallPassTiming(
              p.hallPass,
              openSession.overdueThresholdMinutes,
              nowTick,
            ).isOverdue,
        ).length
      : 0;

  useEffect(() => {
    setRenamingSection(false);
    resetRenameSectionFields();
    setShowAddStudent(false);
    resetAddStudentFields();
    setShowBulkImport(false);
  }, [activeSectionId]);

  const activeStudents = students.filter((s) => s.active);
  const inactiveStudents = students.filter((s) => !s.active);
  const otherSections = sections.filter((s) => s.id !== activeSectionId);

  function resetNewSectionFields() {
    setNewSectionName('');
    setNewSectionError(null);
  }

  function closeNewSection() {
    setShowNewSection(false);
  }

  function openNewSection() {
    resetNewSectionFields();
    setShowNewSection(true);
  }

  async function handleCreateSection(e: FormEvent) {
    e.preventDefault();
    setNewSectionError(null);
    setErrorBanner(null);
    try {
      const created = await service.createSection(newSectionName);
      closeNewSection();
      onSelectSection(created.id);
    } catch (err) {
      setNewSectionError(getErrorMessage(err));
    }
  }

  function resetRenameSectionFields() {
    setRenameValue('');
    setRenameSectionError(null);
  }

  function closeRenameSection() {
    setRenamingSection(false);
  }

  function openRenameSection(sectionName: string) {
    setRenameValue(sectionName);
    setRenameSectionError(null);
    setRenamingSection(true);
  }

  async function handleRenameSection(e: FormEvent) {
    e.preventDefault();
    if (!activeSection) return;
    setRenameSectionError(null);
    setErrorBanner(null);
    try {
      await service.renameSection(activeSection.id, renameValue);
      closeRenameSection();
    } catch (err) {
      setRenameSectionError(getErrorMessage(err));
    }
  }

  function resetAddStudentFields() {
    setNewLastName('');
    setNewFirstName('');
    setNewStudentId('');
    setAddStudentError(null);
  }

  function closeAddStudent() {
    setShowAddStudent(false);
  }

  function openAddStudent() {
    resetAddStudentFields();
    setShowAddStudent(true);
  }

  async function handleAddStudent(e: FormEvent) {
    e.preventDefault();
    if (!activeSection) return;
    setAddStudentError(null);
    setErrorBanner(null);
    try {
      await service.createStudent({
        sectionId: activeSection.id,
        lastName: newLastName,
        firstName: newFirstName,
        studentId: newStudentId,
      });
      closeAddStudent();
    } catch (err) {
      setAddStudentError(getErrorMessage(err));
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
      const updated = await service.setStudentActive(
        student.id,
        !student.active,
      );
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
    const settings = await service.getSettings();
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
    <div className="space-y-5 p-4 pb-6">
      {/* Large iOS Title Row */}
      <div className="flex items-center justify-between gap-3">
        <h1 className="ios-title">Sections</h1>
        <button
          type="button"
          onClick={openNewSection}
          className="ios-btn-primary px-3.5 text-sm"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          New Section
        </button>
      </div>

      {errorBanner && (
        <div
          role="alert"
          className="ios-reveal flex items-start justify-between gap-3 rounded-[10px] border border-[var(--alert)] bg-[var(--alert-soft)] px-3.5 py-2.5 text-sm text-[#7F1D1D]"
        >
          <div className="flex items-start gap-2 pt-0.5">
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--alert)]"
              aria-hidden="true"
            />
            <span>{errorBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            aria-label="Dismiss error"
            className="inline-flex items-center justify-center rounded-lg px-2 text-[#7F1D1D] hover:bg-black/5"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Empty State when no Sections exist */}
      {sections.length === 0 && (
        <div className="ios-card p-6 text-center space-y-3">
          <h2 className="font-display text-lg font-bold text-[var(--ink)]">
            Create your first Section
          </h2>
          <p className="text-sm text-[var(--ink-muted)]">
            Add a Section (for example, Grade 10 - Rizal) to enroll Students,
            print QR cards, and open Class Sessions.
          </p>
          <button
            type="button"
            onClick={openNewSection}
            className="ios-btn-primary w-full"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            New Section
          </button>
        </div>
      )}

      {/* Open Class Session Summary Card */}
      {activeSection && openSession && (
        <section aria-labelledby="open-session-heading">
          <h2 id="open-session-heading" className="ios-section-label">
            Open Class Session
          </h2>
          <div className="ios-card overflow-hidden">
            <div className="p-3.5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-display truncate text-base font-bold text-[var(--ink)]">
                    {openSession.label
                      ? `${openSession.label} — ${openSession.date}`
                      : openSession.date}
                  </p>
                  <p className="tabular mt-0.5 text-xs text-[var(--ink-muted)]">
                    Start{' '}
                    {formatTime12h(
                      parseLocalDateTime(
                        openSession.date,
                        openSession.scheduledStartTime,
                      ),
                    )}{' '}
                    · {openSession.lateGracePeriodMinutes}m grace ·{' '}
                    {openSession.overdueThresholdMinutes}m Overdue threshold
                  </p>
                </div>
                <span className="inline-flex shrink-0 items-center rounded-full border border-[var(--attendance)]/25 bg-[var(--attendance-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--attendance-strong)]">
                  Open
                </span>
              </div>

              {openSessionStats && (
                <div className="tabular grid grid-cols-3 gap-2">
                  <div className="rounded-lg bg-[var(--surface-low)] px-2.5 py-2 border border-[var(--border)]/70">
                    <p className="text-sm font-bold text-[var(--ink)]">
                      {openSessionStats.marked}/{openSessionStats.total}
                    </p>
                    <p className="text-[11px] font-medium text-[var(--ink-muted)]">
                      Marked
                    </p>
                  </div>
                  <div className="rounded-lg bg-[var(--surface-low)] px-2.5 py-2 border border-[var(--border)]/70">
                    <p className="text-sm font-bold text-[var(--ink)]">
                      {openSessionStats.unmarked}
                    </p>
                    <p className="text-[11px] font-medium text-[var(--ink-muted)]">
                      Unmarked
                    </p>
                  </div>
                  <div
                    className={`rounded-lg px-2.5 py-2 border ${
                      openSessionOverdueCount > 0
                        ? 'border-[var(--alert)]/40 bg-[var(--alert-soft)]'
                        : 'border-[var(--border)]/70 bg-[var(--surface-low)]'
                    }`}
                  >
                    <p
                      className={`text-sm font-bold ${
                        openSessionOverdueCount > 0
                          ? 'text-[var(--alert)]'
                          : 'text-[var(--ink)]'
                      }`}
                    >
                      {openSessionStats.activePasses}
                    </p>
                    <p
                      className={`text-[11px] font-medium ${
                        openSessionOverdueCount > 0
                          ? 'text-[var(--alert)]'
                          : 'text-[var(--ink-muted)]'
                      }`}
                    >
                      {openSessionOverdueCount > 0
                        ? `${openSessionOverdueCount} Overdue`
                        : 'Active Passes'}
                    </p>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    unlockScanAudio();
                    onOpenSessionScanner(openSession.id);
                  }}
                  className="ios-btn-primary text-xs"
                >
                  <ScanLine className="h-4 w-4" aria-hidden="true" />
                  Open Scanner
                </button>
                <button
                  type="button"
                  onClick={() => onOpenSessionRoster(openSession.id)}
                  className="ios-btn-secondary text-xs"
                >
                  <ClipboardList className="h-4 w-4" aria-hidden="true" />
                  View Roster
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Your Sections Inset List */}
      {sections.length > 0 && (
        <section aria-labelledby="your-sections-heading">
          <h2 id="your-sections-heading" className="ios-section-label">
            Your Sections
          </h2>
          <div className="ios-list">
            {sections.map((section) => {
              const selected = section.id === activeSection?.id;
              const meta = sectionSummaries[section.id];
              return (
                <button
                  key={section.id}
                  type="button"
                  onClick={() => onSelectSection(section.id)}
                  aria-pressed={selected}
                  className={`flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left transition-colors ${
                    selected
                      ? 'bg-[var(--surface-low)]'
                      : 'bg-[var(--surface)] hover:bg-[var(--surface-low)]'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-semibold text-[var(--ink)]">
                      {section.name}
                    </p>
                    <p className="tabular mt-0.5 text-xs text-[var(--ink-muted)]">
                      {meta
                        ? `${meta.activeStudentCount} active ${
                            meta.activeStudentCount === 1
                              ? 'Student'
                              : 'Students'
                          }`
                        : 'Loading…'}
                      {meta?.hasOpenSession
                        ? ' · Class Session Open'
                        : meta?.lastSessionDate
                          ? ` · Last Class Session ${meta.lastSessionDate}`
                          : ''}
                    </p>
                  </div>
                  {selected ? (
                    <CheckCircle2
                      className="h-5 w-5 shrink-0 text-[var(--primary)]"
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
            })}
          </div>
        </section>
      )}

      {/* Section Setup Inset Action List */}
      {activeSection && (
        <section aria-labelledby="section-setup-heading">
          <h2 id="section-setup-heading" className="ios-section-label">
            Section Setup · {activeSection.name}
          </h2>
          <div className="ios-list">
            <button
              type="button"
              onClick={handleStartOpenSession}
              className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left hover:bg-[var(--surface-low)]"
            >
              <div className="flex items-center gap-3">
                <span
                  aria-hidden="true"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--attendance-soft)] text-[var(--attendance)]"
                >
                  <Play className="h-4 w-4" />
                </span>
                <span className="text-[15px] font-medium text-[var(--ink)]">
                  Open New Class Session
                </span>
              </div>
              <ChevronRight
                className="h-4 w-4 text-[var(--outline)]"
                aria-hidden="true"
              />
            </button>

            <button
              type="button"
              onClick={openAddStudent}
              className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left hover:bg-[var(--surface-low)]"
            >
              <div className="flex items-center gap-3">
                <span
                  aria-hidden="true"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-subtle)] text-[var(--ink)]"
                >
                  <UserPlus className="h-4 w-4" />
                </span>
                <span className="text-[15px] font-medium text-[var(--ink)]">
                  Add Student to Roster
                </span>
              </div>
              <ChevronRight
                className="h-4 w-4 text-[var(--outline)]"
                aria-hidden="true"
              />
            </button>

            <button
              type="button"
              onClick={() => setShowBulkImport(true)}
              className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left hover:bg-[var(--surface-low)]"
            >
              <div className="flex items-center gap-3">
                <span
                  aria-hidden="true"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-subtle)] text-[var(--ink)]"
                >
                  <Upload className="h-4 w-4" />
                </span>
                <span className="text-[15px] font-medium text-[var(--ink)]">
                  Bulk Import Students
                </span>
              </div>
              <ChevronRight
                className="h-4 w-4 text-[var(--outline)]"
                aria-hidden="true"
              />
            </button>

            <button
              type="button"
              onClick={() => openRenameSection(activeSection.name)}
              className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left hover:bg-[var(--surface-low)]"
            >
              <div className="flex items-center gap-3">
                <span
                  aria-hidden="true"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-subtle)] text-[var(--ink)]"
                >
                  <Pencil className="h-4 w-4" />
                </span>
                <span className="text-[15px] font-medium text-[var(--ink)]">
                  Rename Section
                </span>
              </div>
              <ChevronRight
                className="h-4 w-4 text-[var(--outline)]"
                aria-hidden="true"
              />
            </button>
          </div>
        </section>
      )}

      {/* Recent Class Sessions */}
      {activeSection && (
        <section aria-labelledby="recent-sessions-heading">
          <div className="mb-2 flex items-center justify-between px-1">
            <h2
              id="recent-sessions-heading"
              className="ios-section-label !mb-0 !px-0"
            >
              Recent Class Sessions
            </h2>
            <span className="tabular text-[11px] font-medium text-[var(--ink-muted)]">
              {classSessions.length} total
            </span>
          </div>

          {classSessions.length === 0 ? (
            <div className="ios-card p-4 text-xs text-[var(--ink-muted)] flex items-center gap-2.5">
              <CalendarClock
                className="h-4 w-4 shrink-0 text-[var(--outline)]"
                aria-hidden="true"
              />
              <span>
                No Class Sessions yet for {activeSection.name}. Tap Open New
                Class Session above to start taking attendance.
              </span>
            </div>
          ) : (
            <ul className="ios-list">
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
                              ? 'rounded-full border border-[var(--attendance)]/25 bg-[var(--attendance-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--attendance-strong)]'
                              : 'rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)]'
                          }
                        >
                          {session.status}
                        </span>
                      </div>
                      <p className="tabular truncate text-xs text-[var(--ink-muted)]">
                        {session.label ? `${session.label} · ` : ''}
                        Opened {formatTime12h(session.openedAt, true)}
                        {session.closedAt
                          ? ` · Closed ${formatTime12h(session.closedAt, true)}`
                          : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenSessionRoster(session.id)}
                      className={
                        isSelected || session.status === 'Open'
                          ? 'ios-btn-primary shrink-0 px-3 text-xs'
                          : 'ios-btn-secondary shrink-0 px-3 text-xs'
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
        <section aria-labelledby="section-roster-heading">
          <div className="mb-2 flex items-center justify-between px-1">
            <h2
              id="section-roster-heading"
              className="ios-section-label !mb-0 !px-0"
            >
              Section Roster
            </h2>
            <span className="tabular text-[11px] font-medium text-[var(--ink-muted)]">
              {activeStudents.length} Active
              {inactiveStudents.length > 0
                ? ` · ${inactiveStudents.length} Inactive`
                : ''}
            </span>
          </div>

          <div className="ios-card overflow-hidden">
            {activeStudents.length === 0 ? (
              <div className="p-6 text-center space-y-2.5">
                <p className="text-sm font-semibold text-[var(--ink)]">
                  No active Students in {activeSection.name} yet
                </p>
                <p className="text-xs text-[var(--ink-muted)]">
                  Add a Student or bulk import your roster to assign unique Scan
                  Codes automatically.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={openAddStudent}
                    className="ios-btn-primary px-4 text-xs"
                  >
                    <UserPlus className="h-4 w-4" aria-hidden="true" />
                    Add Student
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowBulkImport(true)}
                    className="ios-btn-secondary px-4 text-xs"
                  >
                    <Upload className="h-4 w-4" aria-hidden="true" />
                    Bulk Import
                  </button>
                </div>
              </div>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {activeStudents.map((student) => (
                  <li
                    key={student.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[15px] font-semibold text-[var(--ink)]">
                        {student.lastName}, {student.firstName}
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2">
                        <span className="scan-code rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[var(--ink)]">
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
                      className="ios-btn-secondary shrink-0 px-3 text-xs"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      Edit
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {inactiveStudents.length > 0 && (
              <details className="border-t border-[var(--border)] bg-[var(--surface-low)]">
                <summary className="flex min-h-[44px] cursor-pointer items-center justify-between px-3.5 py-2.5 text-xs font-semibold text-[var(--ink-muted)]">
                  <span className="tabular">
                    Inactive Students ({inactiveStudents.length})
                  </span>
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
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
                          <span className="scan-code rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[var(--ink-muted)]">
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
                        className="ios-btn-secondary shrink-0 px-3 text-xs"
                      >
                        Manage
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        </section>
      )}

      <BulkImportDialog
        open={showBulkImport}
        section={activeSection}
        existingStudents={students}
        service={service}
        onClose={() => setShowBulkImport(false)}
      />

      {/* New Section Sheet */}
      <dialog
        ref={newSectionDialogRef}
        className="bottom-sheet"
        aria-labelledby={newSectionTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onCancel={(e) => {
          e.preventDefault();
          closeNewSection();
        }}
        onClose={() => {
          if (showNewSection) {
            closeNewSection();
          }
          resetNewSectionFields();
        }}
      >
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h1
              id={newSectionTitleId}
              className="font-display text-lg font-bold text-[var(--ink)]"
            >
              New Section
            </h1>
            <button
              type="button"
              onClick={closeNewSection}
              aria-label="Cancel New Section"
              className="ios-btn-secondary px-3 text-xs"
            >
              Cancel
            </button>
          </div>

          {newSectionError && (
            <div
              role="alert"
              className="ios-reveal flex items-start gap-2 rounded-[10px] border border-[var(--alert)] bg-[var(--alert-soft)] px-3 py-2 text-xs text-[#7F1D1D]"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--alert)]"
                aria-hidden="true"
              />
              <span>{newSectionError}</span>
            </div>
          )}

          <form onSubmit={handleCreateSection} className="space-y-4">
            <div className="ios-card p-3.5 space-y-1.5">
              <label
                htmlFor="new-section-name-input"
                className="ios-section-label !mb-0 !px-0 block"
              >
                Section Name
              </label>
              <input
                ref={newSectionInputRef}
                id="new-section-name-input"
                type="text"
                required
                value={newSectionName}
                onChange={(e) => setNewSectionName(e.target.value)}
                placeholder="e.g., Grade 10 - Rizal"
                className="ios-input"
              />
              <p className="text-xs text-[var(--ink-muted)]">
                Use a clear Section name that matches your Student roster.
              </p>
            </div>

            <button type="submit" className="ios-btn-primary w-full">
              Create Section
            </button>
          </form>
        </div>
      </dialog>

      {/* Rename Section Sheet */}
      <dialog
        ref={renameSectionDialogRef}
        className="bottom-sheet"
        aria-labelledby={renameSectionTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onCancel={(e) => {
          e.preventDefault();
          closeRenameSection();
        }}
        onClose={() => {
          if (renamingSection) {
            closeRenameSection();
          }
          resetRenameSectionFields();
        }}
      >
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h1
              id={renameSectionTitleId}
              className="font-display text-lg font-bold text-[var(--ink)]"
            >
              Rename Section
            </h1>
            <button
              type="button"
              onClick={closeRenameSection}
              aria-label="Cancel Rename Section"
              className="ios-btn-secondary px-3 text-xs"
            >
              Cancel
            </button>
          </div>

          {renameSectionError && (
            <div
              role="alert"
              className="ios-reveal flex items-start gap-2 rounded-[10px] border border-[var(--alert)] bg-[var(--alert-soft)] px-3 py-2 text-xs text-[#7F1D1D]"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--alert)]"
                aria-hidden="true"
              />
              <span>{renameSectionError}</span>
            </div>
          )}

          <form onSubmit={handleRenameSection} className="space-y-4">
            <div className="ios-card p-3.5 space-y-1.5">
              <label
                htmlFor="rename-section-name-input"
                className="ios-section-label !mb-0 !px-0 block"
              >
                Section Name
              </label>
              <input
                ref={renameSectionInputRef}
                id="rename-section-name-input"
                type="text"
                required
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                placeholder="e.g., Grade 10 - Rizal"
                className="ios-input"
              />
            </div>

            <button type="submit" className="ios-btn-primary w-full">
              Save Name
            </button>
          </form>
        </div>
      </dialog>

      {/* Add Student Sheet */}
      <dialog
        ref={addStudentDialogRef}
        className="bottom-sheet"
        aria-labelledby={addStudentTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onCancel={(e) => {
          e.preventDefault();
          closeAddStudent();
        }}
        onClose={() => {
          if (showAddStudent) {
            closeAddStudent();
          }
          resetAddStudentFields();
        }}
      >
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h1
                id={addStudentTitleId}
                className="font-display text-lg font-bold text-[var(--ink)]"
              >
                Add Student to Roster
              </h1>
              {activeSection && (
                <p className="text-xs text-[var(--ink-muted)]">
                  {activeSection.name}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={closeAddStudent}
              aria-label="Cancel Add Student"
              className="ios-btn-secondary px-3 text-xs"
            >
              Cancel
            </button>
          </div>

          {addStudentError && (
            <div
              role="alert"
              className="ios-reveal flex items-start gap-2 rounded-[10px] border border-[var(--alert)] bg-[var(--alert-soft)] px-3 py-2 text-xs text-[#7F1D1D]"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--alert)]"
                aria-hidden="true"
              />
              <span>{addStudentError}</span>
            </div>
          )}

          <form onSubmit={handleAddStudent} className="space-y-4">
            <div className="ios-card p-3.5 space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <label className="min-w-0 text-xs font-medium text-[var(--ink)]">
                  Last name
                  <input
                    ref={addStudentLastNameRef}
                    type="text"
                    required
                    value={newLastName}
                    onChange={(e) => setNewLastName(e.target.value)}
                    placeholder="Dela Cruz"
                    className="ios-input mt-1 min-w-0 text-sm"
                  />
                </label>
                <label className="min-w-0 text-xs font-medium text-[var(--ink)]">
                  First name
                  <input
                    type="text"
                    required
                    value={newFirstName}
                    onChange={(e) => setNewFirstName(e.target.value)}
                    placeholder="Juan"
                    className="ios-input mt-1 min-w-0 text-sm"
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
                  className="ios-input mt-1 text-sm"
                />
              </label>
            </div>

            <button type="submit" className="ios-btn-primary w-full">
              Save Student
            </button>
          </form>
        </div>
      </dialog>

      {/* Edit / Deactivate / Transfer Student Sheet */}
      <dialog
        ref={dialogRef}
        className="bottom-sheet"
        aria-labelledby={editStudentTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onCancel={(e) => {
          e.preventDefault();
          closeEditStudent();
        }}
        onClose={() => {
          if (editingStudent) closeEditStudent();
        }}
      >
        {renderedEditingStudent && (
          <div className="space-y-4">
            <div className="sheet-grabber" aria-hidden="true" />
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h1
                  id={editStudentTitleId}
                  className="font-display truncate text-lg font-bold text-[var(--ink)]"
                >
                  {renderedEditingStudent.lastName},{' '}
                  {renderedEditingStudent.firstName}
                </h1>
                <p className="scan-code text-[var(--ink-muted)]">
                  Scan Code: {renderedEditingStudent.scanCode}
                  {renderedEditingStudent.retiredScanCodes.length > 0 && (
                    <span className="ml-2 font-sans text-xs font-normal">
                      ({renderedEditingStudent.retiredScanCodes.length} retired)
                    </span>
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={closeEditStudent}
                aria-label="Close Student editor"
                className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--ink-muted)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {sheetError && (
              <div
                role="alert"
                className="ios-reveal flex items-start gap-2 rounded-[10px] border border-[var(--alert)] bg-[var(--alert-soft)] px-3 py-2 text-xs text-[#7F1D1D]"
              >
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0 text-[var(--alert)]"
                  aria-hidden="true"
                />
                <span>{sheetError}</span>
              </div>
            )}

            {regeneratedCodes && (
              <div
                role="status"
                className="ios-reveal rounded-[10px] border border-[var(--attendance)]/40 bg-[var(--attendance-soft)] p-3 space-y-2 text-xs text-[var(--attendance-strong)]"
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
                    disabled={!renderedEditingStudent.active}
                    onClick={() => {
                      const { sectionId, id } = renderedEditingStudent;
                      closeEditStudent();
                      onPrintReplacementCard(sectionId, id);
                    }}
                    className="ios-btn-primary w-full text-xs"
                  >
                    <QrCode className="h-4 w-4" aria-hidden="true" />
                    {renderedEditingStudent.active
                      ? 'Print Replacement Card'
                      : 'Mark Active to Print QR Card'}
                  </button>
                )}
              </div>
            )}

            <form
              onSubmit={handleSaveStudent}
              className="ios-card p-3.5 space-y-3"
            >
              <div className="grid grid-cols-2 gap-2">
                <label className="min-w-0 text-xs font-medium text-[var(--ink)]">
                  Last name
                  <input
                    type="text"
                    required
                    value={editLastName}
                    onChange={(e) => setEditLastName(e.target.value)}
                    className="ios-input mt-1 min-w-0 text-sm"
                  />
                </label>
                <label className="min-w-0 text-xs font-medium text-[var(--ink)]">
                  First name
                  <input
                    type="text"
                    required
                    value={editFirstName}
                    onChange={(e) => setEditFirstName(e.target.value)}
                    className="ios-input mt-1 min-w-0 text-sm"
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
                  className="ios-input mt-1 text-sm"
                />
              </label>
              <button type="submit" className="ios-btn-primary w-full text-sm">
                Save Student Details
              </button>
            </form>

            <div className="space-y-2.5">
              {onPrintReplacementCard && !regeneratedCodes && (
                <button
                  type="button"
                  disabled={!renderedEditingStudent.active}
                  onClick={() => {
                    const { sectionId, id } = renderedEditingStudent;
                    closeEditStudent();
                    onPrintReplacementCard(sectionId, id);
                  }}
                  className="ios-btn-secondary w-full text-sm"
                >
                  <QrCode className="h-4 w-4" aria-hidden="true" />
                  {renderedEditingStudent.active
                    ? 'Print Replacement Card'
                    : 'Mark Active to Print QR Card'}
                </button>
              )}

              <button
                type="button"
                onClick={() => handleToggleActive(renderedEditingStudent)}
                className="ios-btn-secondary w-full text-sm"
              >
                {renderedEditingStudent.active ? (
                  <>
                    <UserX
                      className="h-4 w-4 text-[var(--hallpass)]"
                      aria-hidden="true"
                    />
                    Mark Inactive for future Class Sessions
                  </>
                ) : (
                  <>
                    <UserCheck
                      className="h-4 w-4 text-[var(--attendance)]"
                      aria-hidden="true"
                    />
                    Mark Active
                  </>
                )}
              </button>

              {otherSections.length > 0 && (
                <div className="ios-card p-3.5 space-y-2.5">
                  <label className="block text-xs font-semibold text-[var(--ink)]">
                    Transfer to another Section (preserves history)
                    <select
                      value={transferTargetId}
                      onChange={(e) => setTransferTargetId(e.target.value)}
                      className="ios-input mt-1.5 text-sm font-normal"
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
                    className="ios-btn-secondary w-full text-sm"
                  >
                    <ArrowRightLeft className="h-4 w-4" aria-hidden="true" />
                    Transfer Student
                  </button>
                </div>
              )}

              <div className="ios-card p-3.5 space-y-2.5">
                <div className="space-y-0.5">
                  <p className="text-xs font-semibold text-[var(--ink)]">
                    Lost QR Card & Scan Code
                  </p>
                  <p className="text-xs text-[var(--ink-muted)]">
                    Regenerating retires{' '}
                    <span className="scan-code">
                      {renderedEditingStudent.scanCode}
                    </span>{' '}
                    and preserves all past records.
                  </p>
                </div>

                {confirmRegenerate ? (
                  <div className="ios-reveal rounded-[10px] border border-[var(--hallpass)] bg-[var(--hallpass-soft)] p-3 space-y-2.5">
                    <p className="text-xs font-medium text-[var(--hallpass-ink)]">
                      Retire{' '}
                      <span className="scan-code">
                        {renderedEditingStudent.scanCode}
                      </span>{' '}
                      and assign a new Scan Code? The old card will stop
                      scanning immediately.
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={regenerating}
                        onClick={handleConfirmRegenerate}
                        className="flex-1 rounded-[8px] bg-[var(--hallpass)] px-3 text-xs font-semibold text-white disabled:opacity-50"
                      >
                        {regenerating ? 'Regenerating…' : 'Confirm Regenerate'}
                      </button>
                      <button
                        type="button"
                        disabled={regenerating}
                        onClick={() => setConfirmRegenerate(false)}
                        className="ios-btn-secondary px-3 text-xs"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmRegenerate(true)}
                    className="flex w-full items-center justify-center gap-1.5 rounded-[8px] border border-[var(--hallpass)]/40 bg-[var(--hallpass-soft)]/70 px-3 text-sm font-semibold text-[var(--hallpass-ink)] hover:bg-[var(--hallpass-soft)]"
                  >
                    <RefreshCw className="h-4 w-4" aria-hidden="true" />
                    Regenerate Scan Code
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </dialog>

      {/* Start Class Session Sheet */}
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
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h1
                id={sessionTitleId}
                className="font-display text-lg font-bold text-[var(--ink)]"
              >
                Start Class Session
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
              aria-label="Cancel Start Class Session"
              className="ios-btn-secondary px-3 text-xs"
            >
              Cancel
            </button>
          </div>

          <form onSubmit={handleCreateClassSession} className="space-y-4">
            <div>
              <p className="ios-section-label">Schedule</p>
              <div className="ios-list">
                <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                  <span className="text-sm font-medium text-[var(--ink)]">
                    Section
                  </span>
                  <span className="truncate text-sm font-semibold text-[var(--ink-muted)]">
                    {activeSection?.name}
                  </span>
                </div>
                <label className="flex items-center justify-between gap-3 px-3.5 py-1.5">
                  <span className="shrink-0 text-sm font-medium text-[var(--ink)]">
                    Date
                  </span>
                  <input
                    type="date"
                    required
                    value={sessionDate}
                    onChange={(e) => setSessionDate(e.target.value)}
                    className="tabular min-w-0 rounded-lg bg-[var(--surface-low)] px-2.5 text-right text-sm font-medium text-[var(--ink)] border border-[var(--border)]"
                  />
                </label>
                <label className="flex items-center justify-between gap-3 px-3.5 py-1.5">
                  <span className="shrink-0 text-sm font-medium text-[var(--ink)]">
                    Scheduled Start
                  </span>
                  <input
                    type="time"
                    required
                    value={sessionStartTime}
                    onChange={(e) => setSessionStartTime(e.target.value)}
                    className="tabular min-w-0 rounded-lg bg-[var(--surface-low)] px-2.5 text-right text-sm font-medium text-[var(--ink)] border border-[var(--border)]"
                  />
                </label>
                <label className="flex items-center justify-between gap-3 px-3.5 py-1.5">
                  <span className="shrink-0 text-sm font-medium text-[var(--ink)]">
                    Period / Label
                  </span>
                  <input
                    type="text"
                    value={sessionLabel}
                    onChange={(e) => setSessionLabel(e.target.value)}
                    placeholder="e.g., Period 2"
                    className="min-w-0 w-40 max-w-full rounded-lg bg-[var(--surface-low)] px-2.5 text-right text-sm text-[var(--ink)] border border-[var(--border)]"
                  />
                </label>
              </div>
            </div>

            <div>
              <p className="ios-section-label">Class Session Rules</p>
              <div className="ios-list">
                <label className="flex items-center justify-between gap-3 px-3.5 py-2">
                  <div className="min-w-0">
                    <span className="block text-sm font-medium text-[var(--ink)]">
                      Late Grace Period
                    </span>
                    <span className="block text-xs text-[var(--ink-muted)]">
                      Minutes after start before Late
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <input
                      type="number"
                      min={0}
                      step={1}
                      required
                      value={sessionLateGrace}
                      onChange={(e) => setSessionLateGrace(e.target.value)}
                      className="tabular w-16 rounded-lg border border-[var(--border)] bg-[var(--surface-low)] px-2 text-right text-sm font-semibold text-[var(--ink)]"
                    />
                    <span className="text-xs font-medium text-[var(--ink-muted)]">
                      min
                    </span>
                  </div>
                </label>
                <label className="flex items-center justify-between gap-3 px-3.5 py-2">
                  <div className="min-w-0">
                    <span className="block text-sm font-medium text-[var(--ink)]">
                      Overdue Threshold
                    </span>
                    <span className="block text-xs text-[var(--ink-muted)]">
                      Flag Active Hall Pass as Overdue
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <input
                      type="number"
                      min={0}
                      step={1}
                      required
                      value={sessionOverdueThreshold}
                      onChange={(e) =>
                        setSessionOverdueThreshold(e.target.value)
                      }
                      className="tabular w-16 rounded-lg border border-[var(--border)] bg-[var(--surface-low)] px-2 text-right text-sm font-semibold text-[var(--ink)]"
                    />
                    <span className="text-xs font-medium text-[var(--ink-muted)]">
                      min
                    </span>
                  </div>
                </label>
              </div>
            </div>

            <button type="submit" className="ios-btn-primary w-full">
              Open Class Session
            </button>
          </form>
        </div>
      </dialog>
    </div>
  );
}
