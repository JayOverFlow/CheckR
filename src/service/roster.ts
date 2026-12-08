import { runAtomicWrite, type CheckRDatabase } from '../db/database.ts';
import type { Section, Student } from '../db/types.ts';
import { collectAllScanCodes, generateUniqueScanCode } from './scanCode.ts';

function normalizeRequiredText(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error(`${label} is required.`);
  }
  return trimmed;
}

function normalizeOptionalText(value?: string): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export function compareStudentsByName(a: Student, b: Student): number {
  const lastCmp = a.lastName.localeCompare(b.lastName, undefined, {
    sensitivity: 'base',
  });
  if (lastCmp !== 0) return lastCmp;
  const firstCmp = a.firstName.localeCompare(b.firstName, undefined, {
    sensitivity: 'base',
  });
  if (firstCmp !== 0) return firstCmp;
  return a.createdAt.localeCompare(b.createdAt);
}

export interface CreateStudentInput {
  sectionId: string;
  lastName: string;
  firstName: string;
  studentId?: string;
}

export interface UpdateStudentInput {
  lastName?: string;
  firstName?: string;
  studentId?: string;
}

export function createRosterService(db: CheckRDatabase) {
  return {
    async createSection(name: string): Promise<Section> {
      const normalizedName = normalizeRequiredText(name, 'Section name');
      const now = new Date().toISOString();
      const section: Section = {
        id: crypto.randomUUID(),
        name: normalizedName,
        createdAt: now,
        updatedAt: now,
      };
      return runAtomicWrite(db, [db.sections], async () => {
        await db.sections.add(section);
        return section;
      });
    },

    async listSections(): Promise<Section[]> {
      const sections = await db.sections.toArray();
      return sections.sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
      );
    },

    async getSection(id: string): Promise<Section | undefined> {
      return db.sections.get(id);
    },

    async renameSection(id: string, name: string): Promise<Section> {
      const normalizedName = normalizeRequiredText(name, 'Section name');
      return runAtomicWrite(db, [db.sections], async () => {
        const existing = await db.sections.get(id);
        if (!existing) {
          throw new Error('Section not found.');
        }
        const updated: Section = {
          ...existing,
          name: normalizedName,
          updatedAt: new Date().toISOString(),
        };
        await db.sections.put(updated);
        return updated;
      });
    },

    async createStudent(input: CreateStudentInput): Promise<Student> {
      const lastName = normalizeRequiredText(input.lastName, 'Last name');
      const firstName = normalizeRequiredText(input.firstName, 'First name');
      const studentId = normalizeOptionalText(input.studentId);

      return runAtomicWrite(db, [db.sections, db.students], async () => {
        const section = await db.sections.get(input.sectionId);
        if (!section) {
          throw new Error('Section not found.');
        }

        const existingCodes = await collectAllScanCodes(db);
        const scanCode = generateUniqueScanCode(existingCodes);
        const now = new Date().toISOString();
        const student: Student = {
          id: crypto.randomUUID(),
          sectionId: input.sectionId,
          lastName,
          firstName,
          ...(studentId !== undefined ? { studentId } : {}),
          scanCode,
          retiredScanCodes: [],
          active: true,
          createdAt: now,
          updatedAt: now,
        };
        await db.students.add(student);
        return student;
      });
    },

    async listSectionStudents(
      sectionId: string,
      options?: { includeInactive?: boolean },
    ): Promise<Student[]> {
      const includeInactive = options?.includeInactive ?? true;
      const students = await db.students
        .where('sectionId')
        .equals(sectionId)
        .toArray();
      const filtered = includeInactive
        ? students
        : students.filter((student) => student.active);
      return filtered.sort(compareStudentsByName);
    },

    async getStudent(id: string): Promise<Student | undefined> {
      return db.students.get(id);
    },

    async updateStudent(
      id: string,
      patch: UpdateStudentInput,
    ): Promise<Student> {
      const nextLastName =
        patch.lastName !== undefined
          ? normalizeRequiredText(patch.lastName, 'Last name')
          : undefined;
      const nextFirstName =
        patch.firstName !== undefined
          ? normalizeRequiredText(patch.firstName, 'First name')
          : undefined;

      return runAtomicWrite(db, [db.students], async () => {
        const existing = await db.students.get(id);
        if (!existing) {
          throw new Error('Student not found.');
        }

        const nextStudentId =
          'studentId' in patch
            ? normalizeOptionalText(patch.studentId)
            : existing.studentId;

        const updated: Student = {
          ...existing,
          lastName: nextLastName ?? existing.lastName,
          firstName: nextFirstName ?? existing.firstName,
          updatedAt: new Date().toISOString(),
        };
        if (nextStudentId !== undefined) {
          updated.studentId = nextStudentId;
        } else {
          delete updated.studentId;
        }

        await db.students.put(updated);
        return updated;
      });
    },

    async setStudentActive(id: string, active: boolean): Promise<Student> {
      return runAtomicWrite(db, [db.students], async () => {
        const existing = await db.students.get(id);
        if (!existing) {
          throw new Error('Student not found.');
        }
        const updated: Student = {
          ...existing,
          active,
          updatedAt: new Date().toISOString(),
        };
        await db.students.put(updated);
        return updated;
      });
    },

    async transferStudent(
      id: string,
      targetSectionId: string,
    ): Promise<Student> {
      return runAtomicWrite(db, [db.sections, db.students], async () => {
        const existing = await db.students.get(id);
        if (!existing) {
          throw new Error('Student not found.');
        }
        const targetSection = await db.sections.get(targetSectionId);
        if (!targetSection) {
          throw new Error('Target Section not found.');
        }
        const updated: Student = {
          ...existing,
          sectionId: targetSectionId,
          updatedAt: new Date().toISOString(),
        };
        await db.students.put(updated);
        return updated;
      });
    },
  };
}
