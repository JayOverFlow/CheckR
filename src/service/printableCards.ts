import { renderSVG } from 'uqr';
import type { CheckRDatabase } from '../db/database.ts';
import { compareStudentsByName } from './roster.ts';

export interface PrintableCard {
  studentId: string;
  sectionName: string;
  displayName: string;
  scanCode: string;
  svg: string;
}

export function createPrintableCardsService(db: CheckRDatabase) {
  return {
    async getPrintableCards(
      sectionId: string,
      studentIds?: string[],
    ): Promise<PrintableCard[]> {
      const section = await db.sections.get(sectionId);
      if (!section) {
        throw new Error('Section not found.');
      }

      const requestedIds = studentIds ? new Set(studentIds) : null;
      const students = await db.students
        .where('sectionId')
        .equals(sectionId)
        .toArray();

      const selected = students
        .filter((student) => {
          if (!student.active) return false;
          if (requestedIds && !requestedIds.has(student.id)) return false;
          return true;
        })
        .sort(compareStudentsByName);

      return selected.map((student) => ({
        studentId: student.id,
        sectionName: section.name,
        displayName: `${student.lastName.toUpperCase()}, ${student.firstName}`,
        scanCode: student.scanCode,
        svg: renderSVG(student.scanCode, {
          ecc: 'M',
          border: 4,
          blackColor: '#000000',
          whiteColor: '#ffffff',
        }),
      }));
    },
  };
}
