import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  ArrowRightLeft,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  Clock,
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
  formatDateDisplay,
  formatDateIso,
  formatTime12h,
  formatTime24h,
  formatTimeHHmm12h,
} from '../utils/time.ts';
import type { AppToastFn } from './appFeedback.ts';
import { BulkImportDialog } from './BulkImportDialog.tsx';
import {
  evaluateOpenSessionSchedulePrompt,
  formatSessionScheduleRange,
  shouldShowSaveAsDefaultEndTime,
  validateScheduledEndTimeInput,
  type OpenSessionSchedulePrompt,
} from './sessionSchedule.ts';
import { useModalDialog, useRetainedValue } from './useModalDialog.ts';

interface SectionsViewProps {
  service: CheckRService;
  sections: Section[];
  activeSectionId: string | null;
  activeClassSessionId: string | null;
  onSelectSection: (sectionId: string) => void;
  onOpenSessionScanner: (classSession: ClassSession) => void;
  onOpenSessionRoster: (classSessionId: string) => void;
  onPrintReplacementCard?: (sectionId: string, studentId: string) => void;
  onToast?: AppToastFn;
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
  onToast,
}: SectionsViewProps) {
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Create Section sheet state
  const [showNewSection, setShowNewSection] = useState(false);
  const [newSectionName, setNewSectionName] = useState('');
  const [newSectionEndTime, setNewSectionEndTime] = useState('');
  const [newSectionError, setNewSectionError] = useState<string | null>(null);

  // Edit Section sheet state
  const [editingSection, setEditingSection] = useState(false);
  const [editSectionName, setEditSectionName] = useState('');
  const [editSectionEndTime, setEditSectionEndTime] = useState('');
  const [editSectionError, setEditSectionError] = useState<string | null>(
    null,
  );

  // Open Class Session bottom-sheet state
  const [showOpenSession, setShowOpenSession] = useState(false);
  const [sessionDate, setSessionDate] = useState(() => formatDateIso());
  const [sessionStartTime, setSessionStartTime] = useState(() =>
    formatTime24h(new Date()).slice(0, 5),
  );
  const [sessionEndTime, setSessionEndTime] = useState('');
  const [saveAsDefaultEndTime, setSaveAsDefaultEndTime] = useState(false);
  const [sessionLabel, setSessionLabel] = useState('');
  const [sessionLateGrace, setSessionLateGrace] = useState('5');
  const [sessionTimeLimit, setSessionTimeLimit] = useState('10');
  const [sessionError, setSessionError] = useState<string | null>(null);

  // Already-ended confirmation dialog state
  const [endTimePrompt, setEndTimePrompt] =
    useState<OpenSessionSchedulePrompt | null>(null);
  const renderedEndTimePrompt = useRetainedValue(endTimePrompt);

  // Add Student sheet state
  const [showAddStudent, setShowAddStudent] = useState(false);
  const [newLastName, setNewLastName] = useState('');
  const [newFirstName, setNewFirstName] = useState('');
  const [addStudentError, setAddStudentError] = useState<string | null>(null);
  const [addStudentNotice, setAddStudentNotice] = useState<string | null>(null);
  const [addingStudent, setAddingStudent] = useState(false);

  // Import Students dialog state
  const [showImportStudents, setShowImportStudents] = useState(false);

  // Edit Student bottom-sheet state
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const renderedEditingStudent = useRetainedValue(editingStudent);
  const [editLastName, setEditLastName] = useState('');
  const [editFirstName, setEditFirstName] = useState('');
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
  const editSectionDialogRef = useRef<HTMLDialogElement | null>(null);
  const editSectionInputRef = useRef<HTMLInputElement | null>(null);
  const addStudentDialogRef = useRef<HTMLDialogElement | null>(null);
  const addStudentFormRef = useRef<HTMLFormElement | null>(null);
  const addStudentLastNameRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const sessionDialogRef = useRef<HTMLDialogElement | null>(null);
  const endTimePromptDialogRef = useRef<HTMLDialogElement | null>(null);
  const newSectionTitleId = useId();
  const editSectionTitleId = useId();
  const addStudentTitleId = useId();
  const editStudentTitleId = useId();
  const sessionTitleId = useId();
  const endTimePromptTitleId = useId();

  useModalDialog(
    newSectionDialogRef,
    showNewSection,
    closeNewSection,
    true,
  );

  useModalDialog(
    editSectionDialogRef,
    editingSection,
    closeEditSection,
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

  useModalDialog(
    endTimePromptDialogRef,
    endTimePrompt !== null,
    () => setEndTimePrompt(null),
    true,
  );

  useEffect(() => {
    if (!showNewSection) return;
    const id = requestAnimationFrame(() => newSectionInputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [showNewSection]);

  useEffect(() => {
    if (!editingSection) return;
    const id = requestAnimationFrame(() =>
      editSectionInputRef.current?.focus(),
    );
    return () => cancelAnimationFrame(id);
  }, [editingSection]);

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

  const openSessionOverTimeCount =
    openSession && openSessionStats
      ? openSessionStats.passes.filter(
          (p) =>
            evaluateHallPassTiming(
              p.hallPass,
              openSession.passTimeLimitMinutes,
              nowTick,
            ).isOverTime,
        ).length
      : 0;

  useEffect(() => {
    setEditingSection(false);
    resetEditSectionFields();
    setShowAddStudent(false);
    resetAddStudentFields();
    setShowImportStudents(false);
    setEndTimePrompt(null);
    setShowOpenSession(false);
  }, [activeSectionId]);

  const activeStudents = students.filter((s) => s.active);
  const inactiveStudents = students.filter((s) => !s.active);
  const otherSections = sections.filter((s) => s.id !== activeSectionId);

  function resetNewSectionFields() {
    setNewSectionName('');
    setNewSectionEndTime('');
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
      const created = await service.createSection(
        newSectionName,
        newSectionEndTime || undefined,
      );
      closeNewSection();
      onSelectSection(created.id);
      onToast?.(`Created Section "${created.name}".`);
    } catch (err) {
      setNewSectionError(getErrorMessage(err));
    }
  }

  function resetEditSectionFields() {
    setEditSectionName('');
    setEditSectionEndTime('');
    setEditSectionError(null);
  }

  function closeEditSection() {
    setEditingSection(false);
  }

  function openEditSection(section: Section) {
    setEditSectionName(section.name);
    setEditSectionEndTime(section.defaultEndTime ?? '');
    setEditSectionError(null);
    setEditingSection(true);
  }

  async function handleEditSection(e: FormEvent) {
    e.preventDefault();
    if (!activeSection) return;
    setEditSectionError(null);
    setErrorBanner(null);
    try {
      const updated = await service.updateSection(activeSection.id, {
        name: editSectionName,
        defaultEndTime:
          editSectionEndTime.trim() === '' ? null : editSectionEndTime,
      });
      closeEditSection();
      onToast?.(`Updated Section "${updated.name}".`);
    } catch (err) {
      setEditSectionError(getErrorMessage(err));
    }
  }

  function resetAddStudentFields() {
    setNewLastName('');
    setNewFirstName('');
    setAddStudentError(null);
    setAddStudentNotice(null);
    setAddingStudent(false);
  }

  function closeAddStudent() {
    setShowAddStudent(false);
  }

  function openAddStudent() {
    resetAddStudentFields();
    setShowAddStudent(true);
  }

  async function submitAddStudent(mode: 'addNext' | 'close') {
    if (!activeSection || addingStudent) return;
    setAddStudentError(null);
    setErrorBanner(null);
    setAddingStudent(true);
    try {
      const created = await service.createStudent({
        sectionId: activeSection.id,
        lastName: newLastName,
        firstName: newFirstName,
      });
      onToast?.(`Added ${created.lastName}, ${created.firstName}.`);
      if (mode === 'addNext') {
        setNewLastName('');
        setNewFirstName('');
        setAddStudentNotice(`Added ${created.lastName}, ${created.firstName}.`);
        requestAnimationFrame(() => addStudentLastNameRef.current?.focus());
      } else {
        closeAddStudent();
      }
    } catch (err) {
      setAddStudentNotice(null);
      setAddStudentError(getErrorMessage(err));
    } finally {
      setAddingStudent(false);
    }
  }

  function handleAddStudentSubmit(e: FormEvent) {
    e.preventDefault();
    void submitAddStudent('addNext');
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
    setTransferTargetId(otherSections[0]?.id ?? '');
  }

  async function handleSaveStudent(e: FormEvent) {
    e.preventDefault();
    if (!editingStudent) return;
    setSheetError(null);
    try {
      const updated = await service.updateStudent(editingStudent.id, {
        lastName: editLastName,
        firstName: editFirstName,
      });
      closeEditStudent();
      onToast?.(`Updated ${updated.lastName}, ${updated.firstName}.`);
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
      onToast?.(
        `Marked ${updated.lastName}, ${updated.firstName} ${
          updated.active ? 'Active' : 'Inactive'
        }.`,
      );
    } catch (err) {
      setSheetError(getErrorMessage(err));
    }
  }

  async function handleTransferStudent() {
    if (!editingStudent || !transferTargetId) return;
    setSheetError(null);
    try {
      const targetSection = sections.find((s) => s.id === transferTargetId);
      await service.transferStudent(editingStudent.id, transferTargetId);
      closeEditStudent();
      onToast?.(
        targetSection
          ? `Transferred ${editingStudent.lastName}, ${editingStudent.firstName} to ${targetSection.name}.`
          : `Transferred ${editingStudent.lastName}, ${editingStudent.firstName}.`,
      );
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
      onToast?.(
        `Regenerated Scan Code for ${updated.lastName}, ${updated.firstName}.`,
      );
    } catch (err) {
      setSheetError(getErrorMessage(err));
    } finally {
      setRegenerating(false);
    }
  }

  async function openStartSessionSheet(prefillEndTime: string) {
    const settings = await service.getSettings();
    const now = new Date();
    setSessionDate(formatDateIso(now));
    setSessionStartTime(formatTime24h(now).slice(0, 5));
    setSessionEndTime(prefillEndTime);
    setSaveAsDefaultEndTime(false);
    setSessionLabel('');
    setSessionLateGrace(String(settings.defaultLateGracePeriodMinutes));
    setSessionTimeLimit(String(settings.defaultPassTimeLimitMinutes));
    setSessionError(null);
    setShowOpenSession(true);
  }

  async function handleStartOpenSession() {
    if (!activeSection) return;
    setErrorBanner(null);
    const prompt = evaluateOpenSessionSchedulePrompt(
      activeSection,
      classSessions,
      new Date(),
    );
    if (prompt.shouldPrompt) {
      setEndTimePrompt(prompt);
      return;
    }
    await openStartSessionSheet(activeSection.defaultEndTime ?? '');
  }

  async function handleConfirmEndTimePrompt() {
    setEndTimePrompt(null);
    await openStartSessionSheet('');
  }

  function handleSessionEndTimeChange(nextValue: string) {
    setSessionEndTime(nextValue);
    setSessionError(null);
    if (
      !shouldShowSaveAsDefaultEndTime(nextValue, activeSection?.defaultEndTime)
    ) {
      setSaveAsDefaultEndTime(false);
    }
  }

  const scheduledEndError = showOpenSession
    ? validateScheduledEndTimeInput(
        sessionDate,
        sessionStartTime,
        sessionEndTime,
      )
    : null;
  const showSaveDefaultToggle = shouldShowSaveAsDefaultEndTime(
    sessionEndTime,
    activeSection?.defaultEndTime,
  );

  async function handleCreateClassSession(e: FormEvent) {
    e.preventDefault();
    if (!activeSection) return;
    setErrorBanner(null);
    setSessionError(null);
    const validationError = validateScheduledEndTimeInput(
      sessionDate,
      sessionStartTime,
      sessionEndTime,
    );
    if (validationError) {
      setSessionError(validationError);
      return;
    }
    unlockScanAudio();
    try {
      const trimmedEnd = sessionEndTime.trim();
      const created = await service.openClassSession({
        sectionId: activeSection.id,
        date: sessionDate,
        scheduledStartTime: sessionStartTime,
        ...(trimmedEnd ? { scheduledEndTime: trimmedEnd } : {}),
        label: sessionLabel,
        lateGracePeriodMinutes: Number(sessionLateGrace),
        passTimeLimitMinutes: Number(sessionTimeLimit),
      });
      if (
        saveAsDefaultEndTime &&
        shouldShowSaveAsDefaultEndTime(trimmedEnd, activeSection.defaultEndTime)
      ) {
        await service.updateSection(activeSection.id, {
          defaultEndTime: trimmedEnd,
        });
      }
      setShowOpenSession(false);
      onToast?.(`Opened Class Session for ${activeSection.name}.`);
      onOpenSessionScanner(created);
    } catch (err) {
      setSessionError(getErrorMessage(err));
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
          className="ios-reveal flex items-start justify-between gap-3 rounded-[10px] border border-[var(--alert)] bg-[var(--alert-soft)] px-3.5 py-2.5 text-sm text-[var(--alert-ink)]"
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
            className="inline-flex items-center justify-center rounded-lg px-2 text-[var(--alert-ink)] hover:bg-[var(--ink)]/10"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Empty State when no Sections exist */}
      {sections.length === 0 && (
        <div className="ios-card p-6 text-center space-y-2">
          <h2 className="font-display text-lg font-bold text-[var(--ink)]">
            Create your first Section
          </h2>
          <p className="text-sm text-[var(--ink-muted)]">
            Add a Section (for example, Grade 10 - Rizal) to enroll Students,
            print QR cards, and open Class Sessions.
          </p>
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
                      ? `${openSession.label} — ${formatDateDisplay(openSession.date)}`
                      : formatDateDisplay(openSession.date)}
                  </p>
                  <p className="tabular mt-0.5 text-xs text-[var(--ink-muted)]">
                    {openSession.scheduledEndTime
                      ? formatSessionScheduleRange(openSession)
                      : `Start ${formatSessionScheduleRange(openSession)}`}{' '}
                    · {openSession.lateGracePeriodMinutes}m grace ·{' '}
                    {openSession.passTimeLimitMinutes}m Time Limit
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
                      openSessionOverTimeCount > 0
                        ? 'border-[var(--alert)]/40 bg-[var(--alert-soft)]'
                        : 'border-[var(--border)]/70 bg-[var(--surface-low)]'
                    }`}
                  >
                    <p
                      className={`text-sm font-bold ${
                        openSessionOverTimeCount > 0
                          ? 'text-[var(--alert)]'
                          : 'text-[var(--ink)]'
                      }`}
                    >
                      {openSessionStats.activePasses}
                    </p>
                    <p
                      className={`text-[11px] font-medium ${
                        openSessionOverTimeCount > 0
                          ? 'text-[var(--alert)]'
                          : 'text-[var(--ink-muted)]'
                      }`}
                    >
                      {openSessionOverTimeCount > 0
                        ? `${openSessionOverTimeCount} Over Time`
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
                    onOpenSessionScanner(openSession);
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

      {/* Your Sections Switcher & Open New Class Session */}
      {sections.length > 0 && (
        <section aria-labelledby="your-sections-heading">
          <h2 id="your-sections-heading" className="ios-section-label">
            Your Sections
          </h2>
          <div className="ios-card p-3.5 space-y-3">
            <div className="flex items-center gap-2">
              <select
                aria-label="Active Section"
                value={activeSection?.id ?? ''}
                onChange={(e) => onSelectSection(e.target.value)}
                className="ios-input min-w-0 flex-1 text-sm font-semibold"
              >
                {sections.map((section) => (
                  <option key={section.id} value={section.id}>
                    {section.name}
                  </option>
                ))}
              </select>
              {activeSection && (
                <button
                  type="button"
                  onClick={() => openEditSection(activeSection)}
                  aria-label="Edit Section"
                  className="ios-btn-secondary h-11 w-11 shrink-0 px-0"
                >
                  <Pencil className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>

            {activeSection && (
              <div className="flex items-center gap-1.5 px-0.5 text-xs text-[var(--ink-muted)]">
                <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  Default End Time:{' '}
                  <strong className="tabular font-semibold text-[var(--ink)]">
                    {activeSection.defaultEndTime
                      ? formatTimeHHmm12h(activeSection.defaultEndTime)
                      : 'Not set'}
                  </strong>
                </span>
              </div>
            )}

            {activeSection && (
              <button
                type="button"
                onClick={handleStartOpenSession}
                className="ios-btn-primary w-full text-sm"
              >
                <Play className="h-4 w-4" aria-hidden="true" />
                Open New Class Session
              </button>
            )}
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
                const scheduleRange = formatSessionScheduleRange(session);
                const isSelected = session.id === activeClassSessionId;
                return (
                  <li
                    key={session.id}
                    className="flex items-center justify-between gap-2 px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="tabular text-sm font-semibold text-[var(--ink)]">
                          {formatDateDisplay(session.date)} · {scheduleRange}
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
                        {session.status === 'Closed' && session.autoClosed && (
                          <span className="rounded-full border border-[var(--border-strong)] bg-[var(--surface-low)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-muted)]">
                            Auto-closed
                          </span>
                        )}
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

          <div className="mb-2.5 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={openAddStudent}
              className="ios-btn-primary px-2.5 text-xs"
            >
              <UserPlus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Add Student to Roster</span>
            </button>
            <button
              type="button"
              onClick={() => setShowImportStudents(true)}
              className="ios-btn-secondary px-2.5 text-xs"
            >
              <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Import Students</span>
            </button>
          </div>

          <div className="ios-card overflow-hidden">
            {activeStudents.length === 0 ? (
              <div className="p-6 text-center space-y-1.5">
                <p className="text-sm font-semibold text-[var(--ink)]">
                  No active Students in {activeSection.name} yet
                </p>
                <p className="text-xs text-[var(--ink-muted)]">
                  Add a Student or import your roster above to assign unique
                  Scan Codes automatically.
                </p>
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
        open={showImportStudents}
        section={activeSection}
        existingStudents={students}
        service={service}
        onClose={() => setShowImportStudents(false)}
        onToast={onToast}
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
              className="ios-reveal flex items-start gap-2 rounded-[10px] border border-[var(--alert)] bg-[var(--alert-soft)] px-3 py-2 text-xs text-[var(--alert-ink)]"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--alert)]"
                aria-hidden="true"
              />
              <span>{newSectionError}</span>
            </div>
          )}

          <form onSubmit={handleCreateSection} className="space-y-4">
            <div className="ios-card p-3.5 space-y-3">
              <div className="space-y-1.5">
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

              <div className="space-y-1.5 border-t border-[var(--border)] pt-3">
                <label
                  htmlFor="new-section-end-time-input"
                  className="ios-section-label !mb-0 !px-0 block"
                >
                  Default End Time (Optional)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="new-section-end-time-input"
                    type="time"
                    value={newSectionEndTime}
                    onChange={(e) => setNewSectionEndTime(e.target.value)}
                    className="ios-input tabular min-w-0 flex-1"
                  />
                  {newSectionEndTime !== '' && (
                    <button
                      type="button"
                      onClick={() => setNewSectionEndTime('')}
                      className="ios-btn-secondary shrink-0 px-3 text-xs"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <p className="text-xs text-[var(--ink-muted)]">
                  Changes apply to future Class Sessions only.
                </p>
              </div>
            </div>

            <button type="submit" className="ios-btn-primary w-full">
              Create Section
            </button>
          </form>
        </div>
      </dialog>

      {/* Edit Section Sheet */}
      <dialog
        ref={editSectionDialogRef}
        className="bottom-sheet"
        aria-labelledby={editSectionTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onCancel={(e) => {
          e.preventDefault();
          closeEditSection();
        }}
        onClose={() => {
          if (editingSection) {
            closeEditSection();
          }
          resetEditSectionFields();
        }}
      >
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h1
              id={editSectionTitleId}
              className="font-display text-lg font-bold text-[var(--ink)]"
            >
              Edit Section
            </h1>
            <button
              type="button"
              onClick={closeEditSection}
              aria-label="Cancel Edit Section"
              className="ios-btn-secondary px-3 text-xs"
            >
              Cancel
            </button>
          </div>

          {editSectionError && (
            <div
              role="alert"
              className="ios-reveal flex items-start gap-2 rounded-[10px] border border-[var(--alert)] bg-[var(--alert-soft)] px-3 py-2 text-xs text-[var(--alert-ink)]"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--alert)]"
                aria-hidden="true"
              />
              <span>{editSectionError}</span>
            </div>
          )}

          <form onSubmit={handleEditSection} className="space-y-4">
            <div className="ios-card p-3.5 space-y-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="edit-section-name-input"
                  className="ios-section-label !mb-0 !px-0 block"
                >
                  Section Name
                </label>
                <input
                  ref={editSectionInputRef}
                  id="edit-section-name-input"
                  type="text"
                  required
                  value={editSectionName}
                  onChange={(e) => setEditSectionName(e.target.value)}
                  placeholder="e.g., Grade 10 - Rizal"
                  className="ios-input"
                />
              </div>

              <div className="space-y-1.5 border-t border-[var(--border)] pt-3">
                <label
                  htmlFor="edit-section-end-time-input"
                  className="ios-section-label !mb-0 !px-0 block"
                >
                  Default End Time (Optional)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="edit-section-end-time-input"
                    type="time"
                    value={editSectionEndTime}
                    onChange={(e) => setEditSectionEndTime(e.target.value)}
                    className="ios-input tabular min-w-0 flex-1"
                  />
                  {editSectionEndTime !== '' && (
                    <button
                      type="button"
                      onClick={() => setEditSectionEndTime('')}
                      className="ios-btn-secondary shrink-0 px-3 text-xs"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <p className="text-xs text-[var(--ink-muted)]">
                  Changes apply to future Class Sessions only.
                </p>
              </div>
            </div>

            <button type="submit" className="ios-btn-primary w-full">
              Save Changes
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
              className="ios-reveal flex items-start gap-2 rounded-[10px] border border-[var(--alert)] bg-[var(--alert-soft)] px-3 py-2 text-xs text-[var(--alert-ink)]"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--alert)]"
                aria-hidden="true"
              />
              <span>{addStudentError}</span>
            </div>
          )}

          {addStudentNotice && (
            <div
              role="status"
              className="ios-reveal flex items-start gap-2 rounded-[10px] border border-[var(--attendance)]/35 bg-[var(--attendance-soft)] px-3 py-2 text-xs font-medium text-[var(--attendance-strong)]"
            >
              <CheckCircle2
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--attendance)]"
                aria-hidden="true"
              />
              <span>{addStudentNotice}</span>
            </div>
          )}

          <form
            ref={addStudentFormRef}
            onSubmit={handleAddStudentSubmit}
            className="space-y-4"
          >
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
            </div>

            <div className="space-y-2">
              <button
                type="submit"
                disabled={addingStudent}
                className="ios-btn-primary w-full"
              >
                Save &amp; Add Next
              </button>
              <button
                type="button"
                disabled={addingStudent}
                onClick={() => {
                  if (
                    addStudentFormRef.current &&
                    !addStudentFormRef.current.reportValidity()
                  ) {
                    return;
                  }
                  void submitAddStudent('close');
                }}
                className="ios-btn-secondary w-full"
              >
                Save
              </button>
            </div>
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
                className="ios-reveal flex items-start gap-2 rounded-[10px] border border-[var(--alert)] bg-[var(--alert-soft)] px-3 py-2 text-xs text-[var(--alert-ink)]"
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
                        className="flex-1 rounded-[8px] bg-[var(--hallpass)] px-3 text-xs font-semibold text-[var(--on-accent)] disabled:opacity-50"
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

      {/* Already Ended Today Confirmation Sheet */}
      <dialog
        ref={endTimePromptDialogRef}
        className="bottom-sheet"
        aria-labelledby={endTimePromptTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onCancel={(e) => {
          e.preventDefault();
          setEndTimePrompt(null);
        }}
        onClose={() => {
          if (endTimePrompt !== null) setEndTimePrompt(null);
        }}
      >
        <div className="sheet-grabber" aria-hidden="true" />
        {renderedEndTimePrompt && (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h1
                  id={endTimePromptTitleId}
                  className="font-display text-lg font-bold text-[var(--ink)]"
                >
                  Scheduled Class Session Ended
                </h1>
                {activeSection && (
                  <p className="text-xs text-[var(--ink-muted)]">
                    {activeSection.name}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setEndTimePrompt(null)}
                aria-label="Cancel Open Class Session"
                className="ios-btn-secondary px-3 text-xs"
              >
                Cancel
              </button>
            </div>

            <div className="ios-card p-3.5 space-y-2 text-sm text-[var(--ink)]">
              <p>
                {renderedEndTimePrompt.timePassed &&
                renderedEndTimePrompt.closedToday &&
                renderedEndTimePrompt.defaultEndTime
                  ? `Today's Default End Time (${formatTimeHHmm12h(renderedEndTimePrompt.defaultEndTime)}) has already passed, and a Class Session for this Section already closed today.`
                  : renderedEndTimePrompt.timePassed &&
                      renderedEndTimePrompt.defaultEndTime
                    ? `Today's Default End Time (${formatTimeHHmm12h(renderedEndTimePrompt.defaultEndTime)}) has already passed.`
                    : 'A Class Session for this Section already closed today.'}
              </p>
              <p className="text-xs text-[var(--ink-muted)]">
                Continue to Start Class Session with Scheduled End cleared so
                you can open a session manually or set a new end time.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setEndTimePrompt(null)}
                className="ios-btn-secondary text-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmEndTimePrompt}
                className="ios-btn-primary text-sm"
              >
                Open Without End Time
              </button>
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

          {sessionError && (
            <div
              role="alert"
              className="ios-reveal flex items-start gap-2 rounded-[10px] border border-[var(--alert)] bg-[var(--alert-soft)] px-3 py-2 text-xs text-[var(--alert-ink)]"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--alert)]"
                aria-hidden="true"
              />
              <span>{sessionError}</span>
            </div>
          )}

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
                <label className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
                  <span className="shrink-0 text-sm font-medium text-[var(--ink)]">
                    Date
                  </span>
                  <input
                    type="date"
                    required
                    value={sessionDate}
                    onChange={(e) => {
                      setSessionDate(e.target.value);
                      setSessionError(null);
                    }}
                    className="ios-input tabular w-auto min-w-0 max-w-full text-right text-sm font-medium"
                  />
                </label>
                <label className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
                  <span className="shrink-0 text-sm font-medium text-[var(--ink)]">
                    Scheduled Start
                  </span>
                  <input
                    type="time"
                    required
                    value={sessionStartTime}
                    onChange={(e) => {
                      setSessionStartTime(e.target.value);
                      setSessionError(null);
                    }}
                    className="ios-input tabular w-auto min-w-0 max-w-full text-right text-sm font-medium"
                  />
                </label>
                <div className="px-3.5 py-2 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="session-end-time-input"
                      className="shrink-0 text-sm font-medium text-[var(--ink)]"
                    >
                      Scheduled End
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        id="session-end-time-input"
                        type="time"
                        value={sessionEndTime}
                        onChange={(e) =>
                          handleSessionEndTimeChange(e.target.value)
                        }
                        className="ios-input tabular w-auto min-w-0 max-w-full text-right text-sm font-medium"
                      />
                      {sessionEndTime !== '' && (
                        <button
                          type="button"
                          onClick={() => handleSessionEndTimeChange('')}
                          aria-label="Clear Scheduled End"
                          className="ios-btn-secondary shrink-0 px-2.5 text-xs"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                  {scheduledEndError && (
                    <p
                      role="alert"
                      className="text-xs font-medium text-[var(--alert)]"
                    >
                      {scheduledEndError}
                    </p>
                  )}
                </div>
                {showSaveDefaultToggle && (
                  <label className="flex min-h-[44px] cursor-pointer items-start gap-3 px-3.5 py-2.5">
                    <input
                      type="checkbox"
                      checked={saveAsDefaultEndTime}
                      onChange={(e) =>
                        setSaveAsDefaultEndTime(e.target.checked)
                      }
                      className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--primary)]"
                    />
                    <span className="min-w-0 space-y-0.5">
                      <span className="block text-sm font-medium text-[var(--ink)]">
                        Save as default end time
                      </span>
                      <span className="block text-xs text-[var(--ink-muted)]">
                        Saving applies to future Class Sessions only.
                      </span>
                    </span>
                  </label>
                )}
                <label className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
                  <span className="shrink-0 text-sm font-medium text-[var(--ink)]">
                    Period / Label
                  </span>
                  <input
                    type="text"
                    value={sessionLabel}
                    onChange={(e) => setSessionLabel(e.target.value)}
                    placeholder="e.g., Period 2"
                    className="ios-input w-40 min-w-0 max-w-full text-right text-sm"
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
                      Time Limit
                    </span>
                    <span className="block text-xs text-[var(--ink-muted)]">
                      Flag Active Hall Pass as Over Time
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <input
                      type="number"
                      min={0}
                      step={1}
                      required
                      value={sessionTimeLimit}
                      onChange={(e) => setSessionTimeLimit(e.target.value)}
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
