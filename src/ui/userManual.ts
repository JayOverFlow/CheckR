export interface ManualInlineToken {
  type: 'text' | 'bold' | 'code';
  text: string;
}

export type ManualCalloutKind = 'IMPORTANT' | 'WARNING' | 'NOTE' | 'TIP';

export type ManualBlock =
  | { type: 'heading'; level: 3 | 4; text: string }
  | { type: 'paragraph'; tokens: ManualInlineToken[] }
  | { type: 'list'; ordered: boolean; items: ManualInlineToken[][] }
  | { type: 'callout'; kind: ManualCalloutKind; tokens: ManualInlineToken[] }
  | {
      type: 'table';
      headers: ManualInlineToken[][];
      rows: ManualInlineToken[][][];
    };

/**
 * Extracts the `## Teacher User Manual` section body from raw README markdown,
 * stopping at the next level-2 heading (`## `) or EOF.
 */
export function extractTeacherUserManualMarkdown(readmeMarkdown: string): string {
  const lines = readmeMarkdown.replace(/\r\n?/g, '\n').split('\n');
  const startIndex = lines.findIndex((line) =>
    /^##\s+Teacher User Manual\s*$/.test(line),
  );
  if (startIndex === -1) return '';

  const bodyLines: string[] = [];
  for (let i = startIndex + 1; i < lines.length; i += 1) {
    if (/^##(?!#)\s+/.test(lines[i])) break;
    bodyLines.push(lines[i]);
  }

  return bodyLines.join('\n').trim();
}

/**
 * Splits a markdown text span into plain text, `**bold**`, and `` `code` `` tokens.
 */
export function parseInlineTokens(text: string): ManualInlineToken[] {
  const tokens: ManualInlineToken[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;

  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      tokens.push({ type: 'text', text: text.slice(lastIndex, index) });
    }
    const raw = match[0];
    if (raw.startsWith('**')) {
      tokens.push({ type: 'bold', text: raw.slice(2, -2) });
    } else {
      tokens.push({ type: 'code', text: raw.slice(1, -1) });
    }
    lastIndex = index + raw.length;
  }

  if (lastIndex < text.length) {
    tokens.push({ type: 'text', text: text.slice(lastIndex) });
  }
  return tokens;
}

const HEADING_RE = /^(#{3,4})\s+(.+)$/;
const ORDERED_ITEM_RE = /^\d+\.\s+(.+)$/;
const BULLET_ITEM_RE = /^[-*]\s+(.+)$/;
const CALLOUT_TAG_RE = /^\[!(IMPORTANT|WARNING|NOTE|TIP)\]\s*(.*)$/;
const TABLE_SEP_RE = /^\|(?:\s*:?-{3,}:?\s*\|)+\s*$/;

function isTableRow(line: string): boolean {
  return line.startsWith('|') && line.endsWith('|') && line.includes('|');
}

function splitTableCells(line: string): ManualInlineToken[][] {
  return line
    .slice(1, -1)
    .split('|')
    .map((cell) => parseInlineTokens(cell.trim()));
}

function isBlockStart(line: string): boolean {
  return (
    HEADING_RE.test(line) ||
    ORDERED_ITEM_RE.test(line) ||
    BULLET_ITEM_RE.test(line) ||
    line.startsWith('>') ||
    isTableRow(line)
  );
}

/**
 * Parses extracted Teacher User Manual markdown into structured UI blocks.
 */
export function parseManualBlocks(markdown: string): ManualBlock[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: ManualBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index].trim();
    if (!line) {
      index += 1;
      continue;
    }

    const headingMatch = line.match(HEADING_RE);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length as 3 | 4,
        text: headingMatch[2].trim(),
      });
      index += 1;
      continue;
    }

    if (line.startsWith('>')) {
      const quoteLines: string[] = [];
      while (index < lines.length && lines[index].trim().startsWith('>')) {
        quoteLines.push(lines[index].trim().replace(/^>\s?/, ''));
        index += 1;
      }
      let kind: ManualCalloutKind = 'NOTE';
      const firstTag = quoteLines[0]?.match(CALLOUT_TAG_RE);
      if (firstTag) {
        kind = firstTag[1] as ManualCalloutKind;
        quoteLines[0] = firstTag[2];
      }
      const text = quoteLines.filter(Boolean).join(' ').trim();
      if (text) {
        blocks.push({ type: 'callout', kind, tokens: parseInlineTokens(text) });
      }
      continue;
    }

    if (
      isTableRow(line) &&
      index + 1 < lines.length &&
      TABLE_SEP_RE.test(lines[index + 1].trim())
    ) {
      const headers = splitTableCells(line);
      index += 2;
      const rows: ManualInlineToken[][][] = [];
      while (index < lines.length && isTableRow(lines[index].trim())) {
        rows.push(splitTableCells(lines[index].trim()));
        index += 1;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    const orderedMatch = line.match(ORDERED_ITEM_RE);
    const bulletMatch = line.match(BULLET_ITEM_RE);
    if (orderedMatch || bulletMatch) {
      const ordered = Boolean(orderedMatch);
      const itemRe = ordered ? ORDERED_ITEM_RE : BULLET_ITEM_RE;
      const items: ManualInlineToken[][] = [];
      while (index < lines.length) {
        const match = lines[index].trim().match(itemRe);
        if (!match) break;
        items.push(parseInlineTokens(match[1].trim()));
        index += 1;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    const paragraphLines: string[] = [line];
    index += 1;
    while (index < lines.length) {
      const next = lines[index].trim();
      if (!next || isBlockStart(next)) break;
      paragraphLines.push(next);
      index += 1;
    }
    blocks.push({
      type: 'paragraph',
      tokens: parseInlineTokens(paragraphLines.join(' ')),
    });
  }

  return blocks;
}

/**
 * Extracts and parses the `## Teacher User Manual` section from raw README markdown.
 */
export function parseTeacherUserManual(readmeMarkdown: string): ManualBlock[] {
  return parseManualBlocks(extractTeacherUserManualMarkdown(readmeMarkdown));
}
