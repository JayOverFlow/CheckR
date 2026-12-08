import { createCheckRDatabase, type CheckRDatabase } from '../db/database.ts';
import { createBackupService } from './backup.ts';
import { createPrintableCardsService } from './printableCards.ts';
import { createRosterService } from './roster.ts';
import { createScannerService } from './scanner.ts';
import { createSessionsService } from './sessions.ts';

export type {
  BulkCreateStudentRow,
  BulkRosterPreviewRow,
  CreateStudentInput,
  UpdateStudentInput,
} from './roster.ts';
export { parseBulkRosterInput } from './roster.ts';
export type {
  HandleScanInput,
  HandleScanResult,
  ScanMode,
  UndoScanResult,
} from './scanner.ts';
export { SCAN_COOLDOWN_MS } from './scanner.ts';

export function createCheckRService(db: CheckRDatabase) {
  const roster = createRosterService(db);
  const printableCards = createPrintableCardsService(db);
  const sessions = createSessionsService(db);
  const scanner = createScannerService(db);
  const backup = createBackupService(db);
  return {
    db,
    ...roster,
    ...printableCards,
    ...sessions,
    ...scanner,
    ...backup,
  };
}

export type CheckRService = ReturnType<typeof createCheckRService>;

export const defaultDb = createCheckRDatabase();
export const checkRService = createCheckRService(defaultDb);
