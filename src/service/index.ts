import { createCheckRDatabase, type CheckRDatabase } from '../db/database.ts';
import { createRosterService } from './roster.ts';
import { createSessionsService } from './sessions.ts';

export function createCheckRService(db: CheckRDatabase) {
  const roster = createRosterService(db);
  const sessions = createSessionsService(db);
  return {
    db,
    ...roster,
    ...sessions,
  };
}

export type CheckRService = ReturnType<typeof createCheckRService>;

export const defaultDb = createCheckRDatabase();
export const checkRService = createCheckRService(defaultDb);
