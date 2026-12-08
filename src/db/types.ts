export type ClassSessionStatus = 'Open' | 'Closed';

export type AttendanceStatus = 'Present' | 'Late' | 'Absent' | 'Excused';

export type EntryMethod = 'qr' | 'manual';

export type PassReason =
  | 'Restroom'
  | 'Clinic'
  | 'Errand'
  | 'Office/Guidance'
  | 'Other';

export const PASS_REASONS: readonly PassReason[] = [
  'Restroom',
  'Clinic',
  'Errand',
  'Office/Guidance',
  'Other',
];

export type HallPassStatus = 'Active' | 'Returned' | 'Unreturned';

export type HallPassCloseResolution = 'returnNow' | 'unreturned';

export type PreferredCamera = 'environment' | 'user';

export interface Section {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface Student {
  id: string;
  sectionId: string;
  lastName: string;
  firstName: string;
  studentId?: string;
  scanCode: string;
  retiredScanCodes: string[];
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ClassSession {
  id: string;
  sectionId: string;
  date: string;
  scheduledStartTime: string;
  label?: string;
  lateGracePeriodMinutes: number;
  overdueThresholdMinutes: number;
  status: ClassSessionStatus;
  openedAt: string;
  closedAt?: string;
}

export interface AttendanceRecord {
  id: string;
  classSessionId: string;
  studentId: string;
  status: AttendanceStatus;
  recordedAt: string;
  entryMethod: EntryMethod;
  note?: string;
  updatedAt: string;
}

export interface HallPass {
  id: string;
  classSessionId: string;
  studentId: string;
  reason: PassReason;
  reasonNote?: string;
  timeOut: string;
  timeBack?: string;
  status: HallPassStatus;
  entryMethod: EntryMethod;
  returnEntryMethod?: EntryMethod;
  updatedAt: string;
}

export interface AppSettings {
  id: 'app';
  defaultLateGracePeriodMinutes: number;
  defaultOverdueThresholdMinutes: number;
  soundMuted: boolean;
  preferredCamera: PreferredCamera;
  anonymizeExportDefault: boolean;
  lastBackupAt?: string;
  firstDataMutationAt?: string;
  lastDataMutationAt?: string;
  lastBackupReminderDismissedAt?: string;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  id: 'app',
  defaultLateGracePeriodMinutes: 5,
  defaultOverdueThresholdMinutes: 10,
  soundMuted: false,
  preferredCamera: 'environment',
  anonymizeExportDefault: false,
};

export interface BackupEnvelope {
  app: 'CheckR';
  schemaVersion: 1;
  exportedAt: string;
  data: {
    sections: Section[];
    students: Student[];
    classSessions: ClassSession[];
    attendanceRecords: AttendanceRecord[];
    hallPasses: HallPass[];
    settings: AppSettings[];
  };
}

export type StorageWriteErrorCode =
  | 'QUOTA_EXCEEDED'
  | 'ABORT'
  | 'CONSTRAINT'
  | 'UNKNOWN';

export class StorageWriteError extends Error {
  readonly code: StorageWriteErrorCode;
  override readonly cause?: unknown;

  constructor(code: StorageWriteErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = 'StorageWriteError';
    this.code = code;
    this.cause = cause;
  }
}
