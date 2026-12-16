import { createCheckRDatabase, type CheckRDatabase } from '../db/database.ts';
import { createAnalyticsService } from './analytics.ts';
import { createBackupService } from './backup.ts';
import { createPrintableCardsService } from './printableCards.ts';
import { createRosterService } from './roster.ts';
import { createScannerService } from './scanner.ts';
import { createSessionsService } from './sessions.ts';

export type {
  AnalyticsCsvReport,
  AnalyticsPeriod,
  AnalyticsXlsxReport,
  AttendanceKpis,
  CsvExportResult,
  ExportAnalyticsCsvInput,
  ExportAnalyticsReportInput,
  GetSectionAnalyticsInput,
  HallPassKpis,
  PeriodBounds,
  SectionAnalyticsResult,
  SessionAnalyticsSummary,
  StudentAnalyticsSummary,
  StudentSessionRecordDetail,
  XlsxExportResult,
} from './analytics.ts';
export {
  getPeriodBounds,
  stepMonth,
  stepWeek,
  XLSX_MIME_TYPE,
} from './analytics.ts';

export type {
  BulkCreateStudentRow,
  BulkRosterPreviewRow,
  CreateStudentInput,
  StudentImportTemplateCsv,
  UpdateStudentInput,
} from './roster.ts';
export {
  buildStudentImportTemplateCsv,
  parseBulkRosterInput,
} from './roster.ts';
export type {
  AttendanceScanResult,
  CommonScanResult,
  ConfirmEarlyHallPassReturnInput,
  ConfirmHallPassDepartureInput,
  ConfirmHallPassDepartureResult,
  HallPassReturnResult,
  HallPassScanResult,
  HandleScanInput,
  HandleScanResult,
  MarkHallPassReturnedInput,
  ScanMode,
  UndoScanResult,
} from './scanner.ts';
export { EARLY_RETURN_GUARD_SECONDS, SCAN_COOLDOWN_MS } from './scanner.ts';
export type {
  HallPassView,
  SessionRosterEntry,
  UpdateHallPassInput,
} from './sessions.ts';

export function createCheckRService(db: CheckRDatabase) {
  const roster = createRosterService(db);
  const printableCards = createPrintableCardsService(db);
  const sessions = createSessionsService(db);
  const scanner = createScannerService(db);
  const backup = createBackupService(db);
  const analytics = createAnalyticsService(db);
  return {
    db,
    ...roster,
    ...printableCards,
    ...sessions,
    ...scanner,
    ...backup,
    ...analytics,
  };
}

export type CheckRService = ReturnType<typeof createCheckRService>;

export const defaultDb = createCheckRDatabase();
export const checkRService = createCheckRService(defaultDb);
