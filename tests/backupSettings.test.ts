import Dexie from 'dexie';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CHECKR_SCHEMA_VERSION,
  createCheckRDatabase,
  type CheckRDatabase,
} from '../src/db/database.ts';
import { DEFAULT_APP_SETTINGS } from '../src/db/types.ts';
import { createCheckRService } from '../src/service/index.ts';

const dbsToClose: CheckRDatabase[] = [];

function makeTestService() {
  const db = createCheckRDatabase(`checkr-test-${crypto.randomUUID()}`);
  dbsToClose.push(db);
  return { db, service: createCheckRService(db) };
}

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  while (dbsToClose.length > 0) {
    const db = dbsToClose.pop()!;
    await db.delete();
  }
});

describe('CheckR Settings & Backup Service', () => {
  it('returns default AppSettings and persists partial settings updates', async () => {
    const { service } = makeTestService();

    const initial = await service.getSettings();
    expect(initial).toEqual(DEFAULT_APP_SETTINGS);

    const updated = await service.updateSettings({
      defaultLateGracePeriodMinutes: 8,
      defaultPassTimeLimitMinutes: 12,
      soundMuted: true,
      preferredCamera: 'user',
    });

    expect(updated).toEqual({
      id: 'app',
      defaultLateGracePeriodMinutes: 8,
      defaultPassTimeLimitMinutes: 12,
      soundMuted: true,
      preferredCamera: 'user',
    });

    expect(await service.getSettings()).toEqual(updated);

    await expect(
      service.updateSettings({ defaultLateGracePeriodMinutes: -1 }),
    ).rejects.toThrow();
    await expect(
      service.updateSettings({ defaultPassTimeLimitMinutes: -5 }),
    ).rejects.toThrow();
  });

  it('computes 7-day backup reminder status and respects dismissal cooldown', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-01T08:00:00.000Z'));

    const { db, service } = makeTestService();

    // Fresh DB with zero mutations -> no reminder
    expect(await service.getBackupReminderStatus()).toEqual({
      shouldRemind: false,
      daysSinceBackup: null,
    });

    // Mutate data on Day 0, never backed up yet
    await service.createSection('Grade 10 - Rizal');

    // Day 6 -> still < 7 days
    vi.setSystemTime(new Date('2026-09-07T07:59:59.000Z'));
    expect(await service.getBackupReminderStatus()).toEqual({
      shouldRemind: false,
      daysSinceBackup: null,
    });

    // Exactly Day 7 -> should remind
    vi.setSystemTime(new Date('2026-09-08T08:00:00.000Z'));
    expect(await service.getBackupReminderStatus()).toEqual({
      shouldRemind: true,
      daysSinceBackup: null,
    });

    // Dismissing silences reminder for 24 hours
    await service.dismissBackupReminder();
    expect(await service.getBackupReminderStatus()).toEqual({
      shouldRemind: false,
      daysSinceBackup: null,
    });

    vi.setSystemTime(new Date('2026-09-09T07:59:59.000Z'));
    expect(await service.getBackupReminderStatus()).toEqual({
      shouldRemind: false,
      daysSinceBackup: null,
    });

    // After 24h, still unbacked up -> reminds again
    vi.setSystemTime(new Date('2026-09-09T08:00:00.000Z'));
    expect(await service.getBackupReminderStatus()).toEqual({
      shouldRemind: true,
      daysSinceBackup: null,
    });

    // Simulate a backup taken on Sep 10, no new mutations after -> no reminder even 10 days later
    const currentSettings = await service.getSettings();
    await db.settings.put({
      ...currentSettings,
      lastBackupAt: '2026-09-10T08:00:00.000Z',
      lastBackupReminderDismissedAt: undefined,
    });

    vi.setSystemTime(new Date('2026-09-20T08:00:00.000Z'));
    expect(await service.getBackupReminderStatus()).toEqual({
      shouldRemind: false,
      daysSinceBackup: 10,
    });

    // New mutation on Sep 12 (after Sep 10 backup), checked on Sep 16 (< 7d since backup) -> false
    vi.setSystemTime(new Date('2026-09-12T09:00:00.000Z'));
    await service.createSection('Grade 10 - Bonifacio');
    vi.setSystemTime(new Date('2026-09-16T08:00:00.000Z'));
    expect(await service.getBackupReminderStatus()).toEqual({
      shouldRemind: false,
      daysSinceBackup: 6,
    });

    // Checked on Sep 17 (>= 7d since Sep 10 backup, with mutation on Sep 12 > Sep 10) -> true
    vi.setSystemTime(new Date('2026-09-17T08:00:00.000Z'));
    expect(await service.getBackupReminderStatus()).toEqual({
      shouldRemind: true,
      daysSinceBackup: 7,
    });
  });

  it('triggers the 7-day backup reminder on day 7 even with daily mutations when never backed up', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { service } = makeTestService();

    // Day 0 initial mutation, followed by daily mutations on days 1..6 without any backup
    for (let day = 0; day <= 6; day += 1) {
      vi.setSystemTime(new Date(Date.UTC(2026, 8, 1 + day, 8, 0, 0)));
      await service.createSection(`Daily Section ${day}`);
      expect(await service.getBackupReminderStatus()).toEqual({
        shouldRemind: false,
        daysSinceBackup: null,
      });
    }

    // Day 7 (7 days after first mutation on Sep 1) -> reminder must trigger despite Sep 7 mutation
    vi.setSystemTime(new Date(Date.UTC(2026, 8, 8, 8, 0, 0)));
    expect(await service.getBackupReminderStatus()).toEqual({
      shouldRemind: true,
      daysSinceBackup: null,
    });
  });

  it('exports a complete CheckR JSON backup envelope and updates lastBackupAt', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-01T08:00:00.000Z'));

    const { db, service } = makeTestService();
    const section = await service.createSection('Grade 10 - Rizal');
    const student = await service.createStudent({
      sectionId: section.id,
      lastName: 'Reyes',
      firstName: 'Paolo',
    });

    const sessionId = crypto.randomUUID();
    await db.classSessions.add({
      id: sessionId,
      sectionId: section.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
      lateGracePeriodMinutes: 5,
      passTimeLimitMinutes: 10,
      status: 'Open',
      openedAt: '2026-09-01T08:00:00.000Z',
    });
    await db.attendanceRecords.add({
      id: crypto.randomUUID(),
      classSessionId: sessionId,
      studentId: student.id,
      status: 'Present',
      recordedAt: '2026-09-01T08:02:00.000Z',
      entryMethod: 'qr',
      updatedAt: '2026-09-01T08:02:00.000Z',
    });
    await db.hallPasses.add({
      id: crypto.randomUUID(),
      classSessionId: sessionId,
      studentId: student.id,
      reason: 'Restroom',
      timeOut: '2026-09-01T08:15:00.000Z',
      status: 'Active',
      entryMethod: 'qr',
      updatedAt: '2026-09-01T08:15:00.000Z',
    });

    vi.setSystemTime(new Date('2026-09-10T10:30:00.000Z'));
    const result = await service.exportJsonBackup();

    expect(result.filename).toMatch(/^checkr-backup-2026-09-10\.json$/);
    expect(result.envelope.app).toBe('CheckR');
    expect(result.envelope.schemaVersion).toBe(2);
    expect(result.envelope.exportedAt).toBe('2026-09-10T10:30:00.000Z');
    expect(result.envelope.data.sections).toHaveLength(1);
    expect(result.envelope.data.students).toHaveLength(1);
    expect(result.envelope.data.classSessions).toHaveLength(1);
    expect(result.envelope.data.attendanceRecords).toHaveLength(1);
    expect(result.envelope.data.hallPasses).toHaveLength(1);
    expect(result.envelope.data.settings).toHaveLength(1);
    expect(result.envelope.data.settings[0].lastBackupAt).toBe(
      '2026-09-10T10:30:00.000Z',
    );
    expect(JSON.parse(result.json)).toEqual(result.envelope);

    const settings = await service.getSettings();
    expect(settings.lastBackupAt).toBe('2026-09-10T10:30:00.000Z');
    expect((await service.getBackupReminderStatus()).shouldRemind).toBe(false);
  });

  it('validates backup structure strictly and previews counts without modifying DB', async () => {
    const { service } = makeTestService();
    const existingSection = await service.createSection('Existing Section');
    const exported = await service.exportJsonBackup(new Date('2026-09-10T10:30:00.000Z'));

    // Malformed JSON
    expect(() => service.validateAndPreviewBackup('{not valid json')).toThrow(
      /valid json/i,
    );

    // Wrong app
    const wrongApp = JSON.parse(exported.json);
    wrongApp.app = 'OtherApp';
    expect(() =>
      service.validateAndPreviewBackup(JSON.stringify(wrongApp)),
    ).toThrow(/CheckR/);

    // Legacy schemaVersion 1 and other unsupported schemaVersions are rejected
    const legacyVersion = JSON.parse(exported.json);
    legacyVersion.schemaVersion = 1;
    expect(() =>
      service.validateAndPreviewBackup(JSON.stringify(legacyVersion)),
    ).toThrow(/schemaVersion/i);

    const wrongVersion = JSON.parse(exported.json);
    wrongVersion.schemaVersion = 3;
    expect(() =>
      service.validateAndPreviewBackup(JSON.stringify(wrongVersion)),
    ).toThrow(/schemaVersion/i);

    // Missing or non-array table
    const corruptTable = JSON.parse(exported.json);
    corruptTable.data.students = 'not-an-array';
    expect(() =>
      service.validateAndPreviewBackup(JSON.stringify(corruptTable)),
    ).toThrow(/students/i);

    // Corrupt record inside table
    const corruptRow = JSON.parse(exported.json);
    corruptRow.data.sections = [{ id: '', name: 123 }];
    expect(() =>
      service.validateAndPreviewBackup(JSON.stringify(corruptRow)),
    ).toThrow(/sections/i);

    // Valid payload returns exportedAt and counts
    const preview = service.validateAndPreviewBackup(exported.json);
    expect(preview.exportedAt).toBe('2026-09-10T10:30:00.000Z');
    expect(preview.counts).toEqual({
      sections: 1,
      students: 0,
      classSessions: 0,
      attendanceRecords: 0,
      hallPasses: 0,
    });

    // Existing DB untouched
    const sections = await service.listSections();
    expect(sections.map((s) => s.id)).toEqual([existingSection.id]);
  });

  it('atomically replaces all 6 tables on restoreJsonBackup and rolls back on invalid/constraint errors', async () => {
    const source = makeTestService();
    const srcSection = await source.service.createSection('Grade 10 - Rizal');
    const srcStudent = await source.service.createStudent({
      sectionId: srcSection.id,
      lastName: 'Santos',
      firstName: 'Lia',
    });
    await source.service.updateSettings({
      defaultLateGracePeriodMinutes: 9,
      defaultPassTimeLimitMinutes: 14,
    });
    const backup = await source.service.exportJsonBackup(
      new Date('2026-09-05T08:00:00.000Z'),
    );

    const target = makeTestService();
    const oldSection = await target.service.createSection('Old Section');
    await target.service.createStudent({
      sectionId: oldSection.id,
      lastName: 'Old',
      firstName: 'Student',
    });

    // Invalid restore or legacy v1 backup leaves target untouched
    await expect(target.service.restoreJsonBackup('{"app":"Other"}')).rejects.toThrow();
    const legacyV1Backup = JSON.parse(backup.json);
    legacyV1Backup.schemaVersion = 1;
    await expect(
      target.service.restoreJsonBackup(JSON.stringify(legacyV1Backup)),
    ).rejects.toThrow(/schemaVersion/i);
    expect((await target.service.listSections()).map((s) => s.name)).toEqual([
      'Old Section',
    ]);

    // Duplicate scanCode constraint violation rolls back atomically
    const duplicateScanEnvelope = JSON.parse(backup.json);
    duplicateScanEnvelope.data.students.push({
      ...srcStudent,
      id: crypto.randomUUID(),
      firstName: 'Duplicate',
    });
    await expect(
      target.service.restoreJsonBackup(JSON.stringify(duplicateScanEnvelope)),
    ).rejects.toMatchObject({ name: 'StorageWriteError', code: 'CONSTRAINT' });
    expect((await target.service.listSections()).map((s) => s.name)).toEqual([
      'Old Section',
    ]);

    // Valid restore replaces all data cleanly
    const preview = await target.service.restoreJsonBackup(backup.json);
    expect(preview.counts.sections).toBe(1);
    expect(preview.counts.students).toBe(1);

    const restoredSections = await target.service.listSections();
    expect(restoredSections.map((s) => s.id)).toEqual([srcSection.id]);
    const restoredStudents = await target.service.listSectionStudents(srcSection.id);
    expect(restoredStudents.map((s) => s.id)).toEqual([srcStudent.id]);
    const restoredSettings = await target.service.getSettings();
    expect(restoredSettings.defaultLateGracePeriodMinutes).toBe(9);
    expect(restoredSettings.defaultPassTimeLimitMinutes).toBe(14);
    expect(restoredSettings.lastBackupAt).toBe('2026-09-05T08:00:00.000Z');
  });

  it('preserves Section defaultEndTime and ClassSession scheduledEndTime in backups while accepting v2 backups without them and rejecting invalid HH:mm values', async () => {
    const source = makeTestService();
    const withDefault = await source.service.createSection(
      'Grade 10 - Rizal',
      '09:30',
    );
    const withoutDefault = await source.service.createSection(
      'Grade 10 - Bonifacio',
    );

    const sessionWithEnd = await source.service.openClassSession({
      sectionId: withDefault.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
      scheduledEndTime: '09:30',
      now: new Date(2026, 8, 1, 7, 55),
    });
    const sessionWithoutEnd = await source.service.openClassSession({
      sectionId: withoutDefault.id,
      date: '2026-09-01',
      scheduledStartTime: '10:00',
      now: new Date(2026, 8, 1, 9, 55),
    });

    const exported = await source.service.exportJsonBackup(
      new Date('2026-09-01T11:00:00.000Z'),
    );

    // Unset optional fields are omitted cleanly in exported JSON
    const parsedExport = JSON.parse(exported.json);
    const exportedWithoutDefault = parsedExport.data.sections.find(
      (s: { id: string }) => s.id === withoutDefault.id,
    );
    const exportedSessionWithoutEnd = parsedExport.data.classSessions.find(
      (s: { id: string }) => s.id === sessionWithoutEnd.id,
    );
    expect('defaultEndTime' in exportedWithoutDefault).toBe(false);
    expect('scheduledEndTime' in exportedSessionWithoutEnd).toBe(false);

    // Restore preserves set fields and omits unset fields
    const target = makeTestService();
    await target.service.restoreJsonBackup(exported.json);
    expect((await target.service.getSection(withDefault.id))?.defaultEndTime).toBe(
      '09:30',
    );
    expect(
      'defaultEndTime' in
        ((await target.service.getSection(withoutDefault.id)) ?? {}),
    ).toBe(false);
    expect(
      (await target.service.getClassSession(sessionWithEnd.id))?.scheduledEndTime,
    ).toBe('09:30');
    expect(
      'scheduledEndTime' in
        ((await target.service.getClassSession(sessionWithoutEnd.id)) ?? {}),
    ).toBe(false);

    // Rejects invalid defaultEndTime on Section
    const badSectionBackup = JSON.parse(exported.json);
    badSectionBackup.data.sections[0].defaultEndTime = '9:30';
    expect(() =>
      target.service.validateAndPreviewBackup(JSON.stringify(badSectionBackup)),
    ).toThrow(/sections/i);

    const emptySectionEndBackup = JSON.parse(exported.json);
    emptySectionEndBackup.data.sections[0].defaultEndTime = '';
    expect(() =>
      target.service.validateAndPreviewBackup(
        JSON.stringify(emptySectionEndBackup),
      ),
    ).toThrow(/sections/i);

    // Rejects invalid scheduledEndTime on ClassSession
    const badSessionBackup = JSON.parse(exported.json);
    badSessionBackup.data.classSessions[0].scheduledEndTime = '24:00';
    expect(() =>
      target.service.validateAndPreviewBackup(JSON.stringify(badSessionBackup)),
    ).toThrow(/classSessions/i);

    // Accepts legacy v2 backup JSON with neither field present
    const legacyV2Backup = JSON.parse(exported.json);
    for (const sec of legacyV2Backup.data.sections) {
      delete sec.defaultEndTime;
    }
    for (const ses of legacyV2Backup.data.classSessions) {
      delete ses.scheduledEndTime;
      delete ses.autoClosed;
    }
    const legacyPreview = await target.service.restoreJsonBackup(
      JSON.stringify(legacyV2Backup),
    );
    expect(legacyPreview.counts.sections).toBe(2);
    expect(legacyPreview.counts.classSessions).toBe(2);
  });

  it('preserves ClassSession autoClosed boolean in backups while accepting v2 backups without it and rejecting non-booleans', async () => {
    const source = makeTestService();
    const section = await source.service.createSection('Grade 10 - Rizal', '09:00');
    const session = await source.service.openClassSession({
      sectionId: section.id,
      date: '2026-09-01',
      scheduledStartTime: '08:00',
      scheduledEndTime: '09:00',
      now: new Date(2026, 8, 1, 7, 55),
    });
    await source.db.classSessions.put({
      ...session,
      status: 'Closed',
      closedAt: new Date(2026, 8, 1, 9, 0).toISOString(),
      autoClosed: true,
    });

    const exported = await source.service.exportJsonBackup(
      new Date('2026-09-01T10:00:00.000Z'),
    );

    const target = makeTestService();
    await target.service.restoreJsonBackup(exported.json);
    const restored = await target.service.getClassSession(session.id);
    expect(restored?.autoClosed).toBe(true);

    // Rejects non-boolean autoClosed
    const badAutoClosed = JSON.parse(exported.json);
    badAutoClosed.data.classSessions[0].autoClosed = 'true';
    expect(() =>
      target.service.validateAndPreviewBackup(JSON.stringify(badAutoClosed)),
    ).toThrow(/classSessions/i);

    // Backward compatible with v2 backups lacking autoClosed
    const withoutAutoClosed = JSON.parse(exported.json);
    delete withoutAutoClosed.data.classSessions[0].autoClosed;
    const preview = await target.service.restoreJsonBackup(
      JSON.stringify(withoutAutoClosed),
    );
    expect(preview.counts.classSessions).toBe(1);
    expect('autoClosed' in ((await target.service.getClassSession(session.id)) ?? {})).toBe(
      false,
    );
  });

  it('cascade-deletes a Section and its related records while preserving other Sections', async () => {
    const { db, service } = makeTestService();
    const sectionA = await service.createSection('Grade 10 - Rizal');
    const sectionB = await service.createSection('Grade 10 - Bonifacio');

    const studentA = await service.createStudent({
      sectionId: sectionA.id,
      lastName: 'Cruz',
      firstName: 'Juan',
    });
    const studentB = await service.createStudent({
      sectionId: sectionB.id,
      lastName: 'Luna',
      firstName: 'Maria',
    });

    const sessionAId = crypto.randomUUID();
    const sessionBId = crypto.randomUUID();
    await db.classSessions.bulkAdd([
      {
        id: sessionAId,
        sectionId: sectionA.id,
        date: '2026-09-01',
        scheduledStartTime: '08:00',
        lateGracePeriodMinutes: 5,
        passTimeLimitMinutes: 10,
        status: 'Open',
        openedAt: '2026-09-01T08:00:00.000Z',
      },
      {
        id: sessionBId,
        sectionId: sectionB.id,
        date: '2026-09-01',
        scheduledStartTime: '09:00',
        lateGracePeriodMinutes: 5,
        passTimeLimitMinutes: 10,
        status: 'Open',
        openedAt: '2026-09-01T09:00:00.000Z',
      },
    ]);

    await db.attendanceRecords.bulkAdd([
      {
        id: crypto.randomUUID(),
        classSessionId: sessionAId,
        studentId: studentA.id,
        status: 'Present',
        recordedAt: '2026-09-01T08:01:00.000Z',
        entryMethod: 'qr',
        updatedAt: '2026-09-01T08:01:00.000Z',
      },
      {
        id: crypto.randomUUID(),
        classSessionId: sessionBId,
        studentId: studentB.id,
        status: 'Present',
        recordedAt: '2026-09-01T09:01:00.000Z',
        entryMethod: 'qr',
        updatedAt: '2026-09-01T09:01:00.000Z',
      },
    ]);

    await db.hallPasses.bulkAdd([
      {
        id: crypto.randomUUID(),
        classSessionId: sessionAId,
        studentId: studentA.id,
        reason: 'Restroom',
        timeOut: '2026-09-01T08:10:00.000Z',
        status: 'Active',
        entryMethod: 'qr',
        updatedAt: '2026-09-01T08:10:00.000Z',
      },
      {
        id: crypto.randomUUID(),
        classSessionId: sessionBId,
        studentId: studentB.id,
        reason: 'Clinic',
        timeOut: '2026-09-01T09:10:00.000Z',
        status: 'Active',
        entryMethod: 'qr',
        updatedAt: '2026-09-01T09:10:00.000Z',
      },
    ]);

    await service.deleteSection(sectionA.id);

    expect((await service.listSections()).map((s) => s.id)).toEqual([sectionB.id]);
    expect(await service.listSectionStudents(sectionA.id)).toHaveLength(0);
    expect((await service.listSectionStudents(sectionB.id)).map((s) => s.id)).toEqual([
      studentB.id,
    ]);
    expect((await db.classSessions.toArray()).map((s) => s.id)).toEqual([sessionBId]);
    expect((await db.attendanceRecords.toArray()).map((r) => r.classSessionId)).toEqual([
      sessionBId,
    ]);
    expect((await db.hallPasses.toArray()).map((p) => p.classSessionId)).toEqual([
      sessionBId,
    ]);

    await expect(service.deleteSection('nonexistent-id')).rejects.toThrow(/section/i);
  });

  it('clears all data tables and resets AppSettings cleanly on clearAllAppData', async () => {
    const { db, service } = makeTestService();
    const section = await service.createSection('Grade 10 - Rizal');
    const student = await service.createStudent({
      sectionId: section.id,
      lastName: 'Cruz',
      firstName: 'Juan',
    });
    await service.updateSettings({
      defaultLateGracePeriodMinutes: 15,
      defaultPassTimeLimitMinutes: 20,
    });
    await service.exportJsonBackup(new Date('2026-09-01T08:00:00.000Z'));

    const sessionId = crypto.randomUUID();
    await db.classSessions.add({
      id: sessionId,
      sectionId: section.id,
      date: '2026-09-02',
      scheduledStartTime: '08:00',
      lateGracePeriodMinutes: 15,
      passTimeLimitMinutes: 10,
      status: 'Open',
      openedAt: '2026-09-02T08:00:00.000Z',
    });
    await db.attendanceRecords.add({
      id: crypto.randomUUID(),
      classSessionId: sessionId,
      studentId: student.id,
      status: 'Present',
      recordedAt: '2026-09-02T08:02:00.000Z',
      entryMethod: 'qr',
      updatedAt: '2026-09-02T08:02:00.000Z',
    });
    await db.hallPasses.add({
      id: crypto.randomUUID(),
      classSessionId: sessionId,
      studentId: student.id,
      reason: 'Restroom',
      timeOut: '2026-09-02T08:15:00.000Z',
      status: 'Active',
      entryMethod: 'qr',
      updatedAt: '2026-09-02T08:15:00.000Z',
    });

    await service.clearAllAppData();

    expect(await service.listSections()).toHaveLength(0);
    expect(await db.students.count()).toBe(0);
    expect(await db.classSessions.count()).toBe(0);
    expect(await db.attendanceRecords.count()).toBe(0);
    expect(await db.hallPasses.count()).toBe(0);
    expect(await service.getSettings()).toEqual(DEFAULT_APP_SETTINGS);
    expect(await service.getBackupReminderStatus()).toEqual({
      shouldRemind: false,
      daysSinceBackup: null,
    });
  });

  it('migrates legacy v1 IndexedDB records to schema v2 and exports a valid v2 backup', async () => {
    const dbName = `checkr-v1-migration-${crypto.randomUUID()}`;
    const legacyDb = new Dexie(dbName);
    legacyDb.version(1).stores({
      sections: 'id, name',
      students: 'id, sectionId, &scanCode, active, lastName',
      classSessions: 'id, sectionId, date, status, [sectionId+date]',
      attendanceRecords:
        'id, &[classSessionId+studentId], classSessionId, studentId',
      hallPasses: 'id, classSessionId, studentId, status, [classSessionId+status]',
      settings: 'id',
    });

    const sectionId = crypto.randomUUID();
    const studentId = crypto.randomUUID();
    const sessionWithThresholdId = crypto.randomUUID();
    const sessionWithoutLimitId = crypto.randomUUID();

    await legacyDb.table('sections').add({
      id: sectionId,
      name: 'Grade 10 - Rizal',
      createdAt: '2026-09-01T08:00:00.000Z',
      updatedAt: '2026-09-01T08:00:00.000Z',
    });
    await legacyDb.table('students').add({
      id: studentId,
      sectionId,
      lastName: 'Reyes',
      firstName: 'Paolo',
      studentId: '123456789012',
      scanCode: 'CHK:TEST01',
      retiredScanCodes: [],
      active: true,
      createdAt: '2026-09-01T08:00:00.000Z',
      updatedAt: '2026-09-01T08:00:00.000Z',
    });
    await legacyDb.table('classSessions').bulkAdd([
      {
        id: sessionWithThresholdId,
        sectionId,
        date: '2026-09-01',
        scheduledStartTime: '08:00',
        lateGracePeriodMinutes: 5,
        overdueThresholdMinutes: 15,
        status: 'Open',
        openedAt: '2026-09-01T08:00:00.000Z',
      },
      {
        id: sessionWithoutLimitId,
        sectionId,
        date: '2026-09-02',
        scheduledStartTime: '08:00',
        lateGracePeriodMinutes: 5,
        status: 'Closed',
        openedAt: '2026-09-02T08:00:00.000Z',
        closedAt: '2026-09-02T09:00:00.000Z',
      },
    ]);
    await legacyDb.table('settings').put({
      id: 'app',
      defaultLateGracePeriodMinutes: 7,
      defaultOverdueThresholdMinutes: 12,
      soundMuted: true,
      preferredCamera: 'user',
      anonymizeExportDefault: true,
    });
    await legacyDb.close();

    expect(CHECKR_SCHEMA_VERSION).toBe(2);

    const migratedDb = createCheckRDatabase(dbName);
    dbsToClose.push(migratedDb);
    const service = createCheckRService(migratedDb);

    await migratedDb.open();
    expect(migratedDb.verno).toBe(2);

    const migratedStudent = await migratedDb.students.get(studentId);
    expect(migratedStudent).toBeDefined();
    expect('studentId' in (migratedStudent as unknown as Record<string, unknown>)).toBe(
      false,
    );

    const ses1 = await migratedDb.classSessions.get(sessionWithThresholdId);
    expect(ses1?.passTimeLimitMinutes).toBe(15);
    expect(
      'overdueThresholdMinutes' in (ses1 as unknown as Record<string, unknown>),
    ).toBe(false);

    const ses2 = await migratedDb.classSessions.get(sessionWithoutLimitId);
    expect(ses2?.passTimeLimitMinutes).toBe(
      DEFAULT_APP_SETTINGS.defaultPassTimeLimitMinutes,
    );

    const migratedSettings = await migratedDb.settings.get('app');
    expect(migratedSettings?.defaultPassTimeLimitMinutes).toBe(12);
    expect(migratedSettings?.defaultLateGracePeriodMinutes).toBe(7);
    expect(migratedSettings?.soundMuted).toBe(true);
    expect(migratedSettings?.preferredCamera).toBe('user');
    expect(
      'defaultOverdueThresholdMinutes' in
        (migratedSettings as unknown as Record<string, unknown>),
    ).toBe(false);
    expect(
      'anonymizeExportDefault' in
        (migratedSettings as unknown as Record<string, unknown>),
    ).toBe(false);

    const exported = await service.exportJsonBackup(
      new Date('2026-09-10T10:30:00.000Z'),
    );
    expect(exported.envelope.schemaVersion).toBe(2);

    const preview = service.validateAndPreviewBackup(exported.json);
    expect(preview.counts).toEqual({
      sections: 1,
      students: 1,
      classSessions: 2,
      attendanceRecords: 0,
      hallPasses: 0,
    });
  });
});
