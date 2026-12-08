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

export interface BulkRosterPreviewRow {
  rowId: string;
  lastName: string;
  firstName: string;
  studentId?: string;
  isDuplicate: boolean;
  selected: boolean;
}

export interface BulkCreateStudentRow {
  lastName: string;
  firstName: string;
  studentId?: string;
  selected?: boolean;
}

function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

function parseRowCells(line: string): string[] {
  if (line.includes('\t')) {
    return line.split('\t').map((cell) => cell.trim().replace(/^"(.*)"$/, '$1').trim());
  }
  return splitCsvLine(line);
}

function detectHeader(cells: string[]): { isHeader: boolean; firstBeforeLast: boolean } {
  const normalized = cells.map((c) => c.toLowerCase().replace(/[_-]+/g, ' ').trim());
  const headerPattern =
    /^(last\s*name|lastname|surname|family\s*name|first\s*name|firstname|given\s*name|student\s*id(\s*\/\s*lrn)?|lrn|id|student\s*name|full\s*name|name)$/;
  const isHeader = normalized.some((cell) => headerPattern.test(cell));
  const firstBeforeLast =
    isHeader &&
    normalized.length >= 2 &&
    /^(first\s*name|firstname|given\s*name)$/.test(normalized[0]) &&
    /^(last\s*name|lastname|surname|family\s*name)$/.test(normalized[1]);
  return { isHeader, firstBeforeLast };
}

function normalizeMatchValue(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function buildNameMatchKey(lastName: string, firstName: string): string {
  return `${normalizeMatchValue(lastName)}|${normalizeMatchValue(firstName)}`;
}

export function parseBulkRosterInput(
  rawText: string,
  existingStudentsInSection: Student[] = [],
): BulkRosterPreviewRow[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length === 0) return [];

  const seenNames = new Set<string>();
  const seenStudentIds = new Set<string>();
  for (const student of existingStudentsInSection) {
    seenNames.add(buildNameMatchKey(student.lastName, student.firstName));
    if (student.studentId) {
      const normalizedId = normalizeMatchValue(student.studentId);
      if (normalizedId) seenStudentIds.add(normalizedId);
    }
  }

  let startIndex = 0;
  let firstBeforeLast = false;
  const firstCells = parseRowCells(lines[0]);
  const headerInfo = detectHeader(firstCells);
  if (headerInfo.isHeader) {
    startIndex = 1;
    firstBeforeLast = headerInfo.firstBeforeLast;
  }

  const rows: BulkRosterPreviewRow[] = [];
  for (let i = startIndex; i < lines.length; i++) {
    const cells = parseRowCells(lines[i]);
    let lastName = '';
    let firstName = '';
    let studentId: string | undefined;

    if (cells.length >= 2) {
      lastName = (firstBeforeLast ? cells[1] : cells[0]) ?? '';
      firstName = (firstBeforeLast ? cells[0] : cells[1]) ?? '';
      studentId = normalizeOptionalText(cells[2]);
    } else {
      const tokens = (cells[0] ?? '').split(/\s+/).filter(Boolean);
      if (tokens.length >= 2) {
        firstName = tokens.slice(0, -1).join(' ');
        lastName = tokens[tokens.length - 1];
      } else if (tokens.length === 1) {
        lastName = tokens[0];
      }
    }

    const nameKey =
      lastName && firstName ? buildNameMatchKey(lastName, firstName) : '';
    const idKey = studentId ? normalizeMatchValue(studentId) : '';
    const isDuplicate =
      (nameKey !== '' && seenNames.has(nameKey)) ||
      (idKey !== '' && seenStudentIds.has(idKey));

    if (nameKey !== '') seenNames.add(nameKey);
    if (idKey !== '') seenStudentIds.add(idKey);

    const isComplete = lastName.length > 0 && firstName.length > 0;
    rows.push({
      rowId: crypto.randomUUID(),
      lastName,
      firstName,
      ...(studentId !== undefined ? { studentId } : {}),
      isDuplicate,
      selected: isComplete && !isDuplicate,
    });
  }

  return rows;
}

export function createRosterService(db: CheckRDatabase) {
  return {
    parseBulkRosterInput,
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

    async bulkCreateStudents(
      sectionId: string,
      rows: BulkCreateStudentRow[],
    ): Promise<Student[]> {
      const normalizedRows = rows
        .filter((row) => row.selected !== false)
        .map((row) => ({
          lastName: normalizeRequiredText(row.lastName, 'Last name'),
          firstName: normalizeRequiredText(row.firstName, 'First name'),
          studentId: normalizeOptionalText(row.studentId),
        }));

      return runAtomicWrite(db, [db.sections, db.students], async () => {
        const section = await db.sections.get(sectionId);
        if (!section) {
          throw new Error('Section not found.');
        }

        if (normalizedRows.length === 0) {
          return [];
        }

        const existingCodes = await collectAllScanCodes(db);
        const now = new Date().toISOString();
        const created: Student[] = normalizedRows.map((row) => {
          const scanCode = generateUniqueScanCode(existingCodes);
          existingCodes.add(scanCode);
          return {
            id: crypto.randomUUID(),
            sectionId,
            lastName: row.lastName,
            firstName: row.firstName,
            ...(row.studentId !== undefined ? { studentId: row.studentId } : {}),
            scanCode,
            retiredScanCodes: [],
            active: true,
            createdAt: now,
            updatedAt: now,
          };
        });

        await db.students.bulkAdd(created);
        return created;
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

    async regenerateScanCode(id: string): Promise<Student> {
      return runAtomicWrite(db, [db.students], async () => {
        const existing = await db.students.get(id);
        if (!existing) {
          throw new Error('Student not found.');
        }

        const existingCodes = await collectAllScanCodes(db);
        const nextScanCode = generateUniqueScanCode(existingCodes);
        const retiredScanCodes = [...existing.retiredScanCodes, existing.scanCode];

        const updated: Student = {
          ...existing,
          scanCode: nextScanCode,
          retiredScanCodes,
          updatedAt: new Date().toISOString(),
        };
        await db.students.put(updated);
        return updated;
      });
    },
  };
}
