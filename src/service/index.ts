import { createCheckRDatabase, type CheckRDatabase } from '../db/database.ts';
import { createRosterService } from './roster.ts';

export function createCheckRService(db: CheckRDatabase) {
  const roster = createRosterService(db);
  return {
    db,
    ...roster,
  };
}

export type CheckRService = ReturnType<typeof createCheckRService>;

export const defaultDb = createCheckRDatabase();
export const checkRService = createCheckRService(defaultDb);
