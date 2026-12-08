import { afterEach, describe, expect, it } from 'vitest';
import {
  createCheckRDatabase,
  type CheckRDatabase,
} from '../src/db/database.ts';
import { createCheckRService } from '../src/service/index.ts';

const dbsToClose: CheckRDatabase[] = [];

function makeTestService() {
  const db = createCheckRDatabase(`checkr-test-${crypto.randomUUID()}`);
  dbsToClose.push(db);
  return { db, service: createCheckRService(db) };
}

afterEach(async () => {
  while (dbsToClose.length > 0) {
    const db = dbsToClose.pop()!;
    await db.delete();
  }
});

describe('CheckR Printable Cards Service', () => {
  it('returns cards for active Students in the Section sorted by lastName, firstName and omits Student ID / LRN', async () => {
    const { service } = makeTestService();
    const rizal = await service.createSection('Grade 10 - Rizal');
    const bonifacio = await service.createSection('Grade 10 - Bonifacio');

    const juan = await service.createStudent({
      sectionId: rizal.id,
      lastName: 'Dela Cruz',
      firstName: 'Juan',
      studentId: 'LRN-123456789012',
    });
    const ana = await service.createStudent({
      sectionId: rizal.id,
      lastName: 'Alvarez',
      firstName: 'Ana',
      studentId: 'LRN-999999999999',
    });
    const inactive = await service.createStudent({
      sectionId: rizal.id,
      lastName: 'Bautista',
      firstName: 'Marco',
    });
    await service.setStudentActive(inactive.id, false);
    await service.createStudent({
      sectionId: bonifacio.id,
      lastName: 'Santos',
      firstName: 'Clara',
    });

    const cards = await service.getPrintableCards(rizal.id);

    expect(cards).toHaveLength(2);
    expect(cards.map((c) => c.studentId)).toEqual([ana.id, juan.id]);
    expect(cards[0]).toMatchObject({
      studentId: ana.id,
      sectionName: 'Grade 10 - Rizal',
      displayName: 'ALVAREZ, Ana',
      scanCode: ana.scanCode,
    });
    expect(cards[1]).toMatchObject({
      studentId: juan.id,
      sectionName: 'Grade 10 - Rizal',
      displayName: 'DELA CRUZ, Juan',
      scanCode: juan.scanCode,
    });

    for (const card of cards) {
      expect(Object.keys(card).sort()).toEqual([
        'displayName',
        'scanCode',
        'sectionName',
        'studentId',
        'svg',
      ]);
      const serialized = JSON.stringify(card);
      expect(serialized).not.toContain('LRN-123456789012');
      expect(serialized).not.toContain('LRN-999999999999');
    }
  });

  it('filters to the requested subset of active Students in the Section', async () => {
    const { service } = makeTestService();
    const rizal = await service.createSection('Grade 10 - Rizal');
    const bonifacio = await service.createSection('Grade 10 - Bonifacio');

    const s1 = await service.createStudent({
      sectionId: rizal.id,
      lastName: 'Alvarez',
      firstName: 'Ana',
    });
    const s2 = await service.createStudent({
      sectionId: rizal.id,
      lastName: 'Bautista',
      firstName: 'Marco',
    });
    const inactive = await service.createStudent({
      sectionId: rizal.id,
      lastName: 'Castro',
      firstName: 'Lea',
    });
    await service.setStudentActive(inactive.id, false);
    const otherSectionStudent = await service.createStudent({
      sectionId: bonifacio.id,
      lastName: 'Dela Cruz',
      firstName: 'Juan',
    });

    const subset = await service.getPrintableCards(rizal.id, [
      s2.id,
      inactive.id,
      otherSectionStudent.id,
    ]);
    expect(subset.map((c) => c.studentId)).toEqual([s2.id]);
    expect(subset[0].displayName).toBe('BAUTISTA, Marco');

    const emptySubset = await service.getPrintableCards(rizal.id, []);
    expect(emptySubset).toEqual([]);

    const allActive = await service.getPrintableCards(rizal.id);
    expect(allActive.map((c) => c.studentId)).toEqual([s1.id, s2.id]);
  });

  it('renders a single-path #000000-on-#ffffff uqr SVG encoding only the Scan Code with ecc M and border 4', async () => {
    const { service } = makeTestService();
    const rizal = await service.createSection('Grade 10 - Rizal');
    const student = await service.createStudent({
      sectionId: rizal.id,
      lastName: 'Mendoza',
      firstName: 'Sofia',
      studentId: 'LRN-777888999000',
    });

    const [card] = await service.getPrintableCards(rizal.id);

    expect(card.scanCode).toBe(student.scanCode);
    expect(card.scanCode).toMatch(/^CHK:[2-9A-HJ-NP-Z]{4}$/);
    // Version 1 QR (21x21 modules) + 4-module quiet zone on all sides = 29x29 -> 290x290 at default pixelSize 10
    expect(card.svg).toContain('viewBox="0 0 290 290"');
    expect(card.svg).toContain('<rect fill="#ffffff" width="290" height="290"/>');
    const pathMatches = card.svg.match(/<path\b/g) ?? [];
    expect(pathMatches).toHaveLength(1);
    expect(card.svg).toContain('<path fill="#000000" d="');
    expect(card.svg).not.toContain('Mendoza');
    expect(card.svg).not.toContain('Sofia');
    expect(card.svg).not.toContain('LRN-777888999000');
  });

  it('throws when the Section does not exist', async () => {
    const { service } = makeTestService();
    await expect(
      service.getPrintableCards('missing-section-id'),
    ).rejects.toThrow('Section not found.');
  });
});
