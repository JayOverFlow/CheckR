import { describe, expect, it } from 'vitest';
import readmeRaw from '../README.md?raw';
import {
  extractTeacherUserManualMarkdown,
  parseInlineTokens,
  parseManualBlocks,
  parseTeacherUserManual,
} from '../src/ui/userManual.ts';

describe('CheckR Offline Teacher User Manual Parser', () => {
  it('extracts the Teacher User Manual section up to the next level-2 heading or EOF', () => {
    const sample = [
      '# CheckR',
      '',
      'Intro paragraph.',
      '',
      '## Teacher User Manual',
      '',
      '### 1. First Step',
      '',
      'Read this carefully.',
      '',
      '## Developer Quick Setup',
      '',
      'pnpm install',
    ].join('\n');

    expect(extractTeacherUserManualMarkdown(sample)).toBe(
      ['### 1. First Step', '', 'Read this carefully.'].join('\n'),
    );

    const atEof = [
      '## Teacher User Manual\r\n',
      '### Only Section\r\n',
      'Body text.\r\n',
    ].join('');
    expect(extractTeacherUserManualMarkdown(atEof)).toBe(
      ['### Only Section', 'Body text.'].join('\n'),
    );

    expect(extractTeacherUserManualMarkdown('# No Manual Here')).toBe('');
  });

  it('parses inline bold and code tokens while preserving unclosed markers as text', () => {
    expect(
      parseInlineTokens('Tap **Settings** then select `Present` or **unclosed'),
    ).toEqual([
      { type: 'text', text: 'Tap ' },
      { type: 'bold', text: 'Settings' },
      { type: 'text', text: ' then select ' },
      { type: 'code', text: 'Present' },
      { type: 'text', text: ' or **unclosed' },
    ]);
  });

  it('parses h3/h4 headings and paragraphs', () => {
    const md = [
      '### 1. Install CheckR',
      '',
      'Open **CheckR** from Home Screen.',
      'Second line of same paragraph.',
      '',
      '#### Backup tips',
      '',
      'Use `Export` weekly.',
    ].join('\n');

    expect(parseManualBlocks(md)).toEqual([
      { type: 'heading', level: 3, text: '1. Install CheckR' },
      {
        type: 'paragraph',
        tokens: [
          { type: 'text', text: 'Open ' },
          { type: 'bold', text: 'CheckR' },
          { type: 'text', text: ' from Home Screen. Second line of same paragraph.' },
        ],
      },
      { type: 'heading', level: 4, text: 'Backup tips' },
      {
        type: 'paragraph',
        tokens: [
          { type: 'text', text: 'Use ' },
          { type: 'code', text: 'Export' },
          { type: 'text', text: ' weekly.' },
        ],
      },
    ]);
  });

  it('parses ordered and unordered lists with inline formatting', () => {
    const md = [
      '1. Tap **Share**.',
      '2. Tap **Add to Home Screen**.',
      '',
      '- Keeps `Student` data local',
      '* Works offline',
    ].join('\n');

    expect(parseManualBlocks(md)).toEqual([
      {
        type: 'list',
        ordered: true,
        items: [
          [
            { type: 'text', text: 'Tap ' },
            { type: 'bold', text: 'Share' },
            { type: 'text', text: '.' },
          ],
          [
            { type: 'text', text: 'Tap ' },
            { type: 'bold', text: 'Add to Home Screen' },
            { type: 'text', text: '.' },
          ],
        ],
      },
      {
        type: 'list',
        ordered: false,
        items: [
          [
            { type: 'text', text: 'Keeps ' },
            { type: 'code', text: 'Student' },
            { type: 'text', text: ' data local' },
          ],
          [{ type: 'text', text: 'Works offline' }],
        ],
      },
    ]);
  });

  it('parses callout blockquotes (IMPORTANT, WARNING, NOTE, TIP) and markdown tables', () => {
    const md = [
      '> [!IMPORTANT]',
      '> Save a **weekly** backup.',
      '',
      '> [!WARNING]',
      '> Replaces existing data.',
      '',
      '> [!NOTE]',
      '> Works offline.',
      '',
      '> [!TIP]',
      '> Print at `100%`.',
      '',
      '| Report | What it includes |',
      '| --- | --- |',
      '| **Attendance Grid** | `Present` and `Late` |',
    ].join('\n');

    expect(parseManualBlocks(md)).toEqual([
      {
        type: 'callout',
        kind: 'IMPORTANT',
        tokens: [
          { type: 'text', text: 'Save a ' },
          { type: 'bold', text: 'weekly' },
          { type: 'text', text: ' backup.' },
        ],
      },
      {
        type: 'callout',
        kind: 'WARNING',
        tokens: [{ type: 'text', text: 'Replaces existing data.' }],
      },
      {
        type: 'callout',
        kind: 'NOTE',
        tokens: [{ type: 'text', text: 'Works offline.' }],
      },
      {
        type: 'callout',
        kind: 'TIP',
        tokens: [
          { type: 'text', text: 'Print at ' },
          { type: 'code', text: '100%' },
          { type: 'text', text: '.' },
        ],
      },
      {
        type: 'table',
        headers: [
          [{ type: 'text', text: 'Report' }],
          [{ type: 'text', text: 'What it includes' }],
        ],
        rows: [
          [
            [{ type: 'bold', text: 'Attendance Grid' }],
            [
              { type: 'code', text: 'Present' },
              { type: 'text', text: ' and ' },
              { type: 'code', text: 'Late' },
            ],
          ],
        ],
      },
    ]);
  });

  it('extracts and parses the actual repository README manual while omitting Developer Quick Setup', () => {
    const extracted = extractTeacherUserManualMarkdown(readmeRaw);

    expect(extracted).toContain('### 1. Install CheckR on your iPhone');
    expect(extracted).toContain('### 6. Review Analytics and export Excel reports');
    expect(extracted).not.toContain('Developer Quick Setup');
    expect(extracted).not.toContain('pnpm install');

    // Shipped UI vocabulary & workflows
    for (const term of [
      'Sections · Roster · Scanner · Passes · Settings',
      'Open New Class Session',
      'Save & Add Next',
      'Import Students',
      'CSV Template',
      'Time Limit',
      'Over Time',
      'View Passes',
      'Tools & Guide',
      'Printable QR Cards',
      'Teacher User Manual',
      'Appearance',
      'Light',
      'Dark',
      'Pink',
      'Month DD, YYYY',
      'Week',
      'Month',
      'Custom',
      'From',
      'To',
      'All Time',
      'Single Class Session',
      'Download Full Report Workbook (.xlsx)',
      'Full Report Workbook',
      'Attendance Grid',
      'Attendance Log',
      'Hall Pass Log',
      'Session Summary',
      'Overall Summary',
      '12-hour AM/PM',
      'Default End Time',
      'Edit Section',
      'Scheduled End',
      'Save as default end time',
      'Open Without End Time',
      'Set Scheduled End',
      'snackbar',
    ]) {
      expect(extracted).toContain(term);
    }

    // Legacy terms removed in v2 redesign and .xlsx analytics upgrade
    for (const legacy of [
      'Overdue',
      'Bulk',
      'Student ID',
      'LRN',
      'Anonymize export',
      'open **More**',
      'Open **More**',
      'CSV reports',
      'CSV report',
    ]) {
      expect(readmeRaw).not.toContain(legacy);
    }

    const blocks = parseTeacherUserManual(readmeRaw);
    const h3Headings = blocks
      .filter((b): b is Extract<typeof b, { type: 'heading' }> => b.type === 'heading' && b.level === 3)
      .map((b) => b.text);
    expect(h3Headings).toHaveLength(6);
    expect(blocks.some((b) => b.type === 'callout' && b.kind === 'IMPORTANT')).toBe(true);
    expect(blocks.some((b) => b.type === 'callout' && b.kind === 'WARNING')).toBe(true);
    expect(blocks.some((b) => b.type === 'callout' && b.kind === 'TIP')).toBe(true);

    const tables = blocks.filter((b): b is Extract<typeof b, { type: 'table' }> => b.type === 'table');
    expect(tables.length).toBeGreaterThan(0);
    for (const table of tables) {
      expect(table.headers.length).toBeGreaterThan(0);
      for (const row of table.rows) {
        expect(row).toHaveLength(table.headers.length);
      }
    }

    // Ensure no broken inline markdown tokens or unparsed markdown links/callouts
    const allTokenLists = blocks.flatMap((block) => {
      if (block.type === 'paragraph' || block.type === 'callout') return [block.tokens];
      if (block.type === 'list') return block.items;
      if (block.type === 'table') return [...block.headers, ...block.rows.flat()];
      return [];
    });
    for (const tokens of allTokenLists) {
      expect(tokens.length).toBeGreaterThan(0);
      for (const token of tokens) {
        if (token.type === 'text') {
          expect(token.text).not.toContain('**');
          expect(token.text).not.toContain('[!');
          expect(token.text).not.toContain('](');
        }
      }
    }
  });
});
