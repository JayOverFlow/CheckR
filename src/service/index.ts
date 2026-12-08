import { createCheckRDatabase, type CheckRDatabase } from '../db/database.ts';
import { createPrintableCardsService } from './printableCards.ts';
import { createRosterService } from './roster.ts';

export type {
  BulkCreateStudentRow,
  BulkRosterPreviewRow,
  CreateStudentInput,
  UpdateStudentInput,
} from './roster.ts';
export { parseBulkRosterInput } from './roster.ts';

export function createCheckRService(db: CheckRDatabase) {
  const roster = createRosterService(db);
  const printableCards = createPrintableCardsService(db);
  return {
    db,
    ...roster,
    ...printableCards,
  };
}

export type CheckRService = ReturnType<typeof createCheckRService>;

export const defaultDb = createCheckRDatabase();
export const checkRService = createCheckRService(defaultDb);
