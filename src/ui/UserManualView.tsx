import { useMemo } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ChevronLeft,
  Info,
  Lightbulb,
} from 'lucide-react';
import readmeRaw from '../../README.md?raw';
import {
  parseTeacherUserManual,
  type ManualBlock,
  type ManualCalloutKind,
  type ManualInlineToken,
} from './userManual.ts';

interface UserManualViewProps {
  onBack: () => void;
}

interface ManualSection {
  title: string | null;
  blocks: ManualBlock[];
}

const CALLOUT_STYLES: Record<
  ManualCalloutKind,
  {
    label: string;
    container: string;
    title: string;
    Icon: typeof Info;
  }
> = {
  IMPORTANT: {
    label: 'Important',
    container:
      'border-[var(--hallpass)]/35 bg-[var(--hallpass-soft)] text-[var(--hallpass-ink)]',
    title: 'text-[var(--hallpass-ink)]',
    Icon: AlertCircle,
  },
  WARNING: {
    label: 'Warning',
    container: 'border-[var(--alert)]/35 bg-[var(--alert-soft)] text-[#7F1D1D]',
    title: 'text-[var(--alert)]',
    Icon: AlertTriangle,
  },
  NOTE: {
    label: 'Note',
    container:
      'border-[var(--border)] bg-[var(--surface-low)] text-[var(--ink)]',
    title: 'text-[var(--ink)]',
    Icon: Info,
  },
  TIP: {
    label: 'Tip',
    container:
      'border-[var(--attendance)]/35 bg-[var(--attendance-soft)] text-[var(--attendance-strong)]',
    title: 'text-[var(--attendance-strong)]',
    Icon: Lightbulb,
  },
};

function groupSections(blocks: ManualBlock[]): ManualSection[] {
  const sections: ManualSection[] = [];
  let current: ManualSection | null = null;

  for (const block of blocks) {
    if (block.type === 'heading' && block.level === 3) {
      current = { title: block.text, blocks: [] };
      sections.push(current);
      continue;
    }
    if (!current) {
      current = { title: null, blocks: [] };
      sections.push(current);
    }
    current.blocks.push(block);
  }

  return sections;
}

function InlineTokens({ tokens }: { tokens: ManualInlineToken[] }) {
  return (
    <>
      {tokens.map((token, idx) => {
        if (token.type === 'bold') {
          return (
            <strong key={idx} className="font-semibold text-[var(--ink)]">
              {token.text}
            </strong>
          );
        }
        if (token.type === 'code') {
          return (
            <code
              key={idx}
              className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[12px] font-semibold text-[var(--ink)]"
            >
              {token.text}
            </code>
          );
        }
        return <span key={idx}>{token.text}</span>;
      })}
    </>
  );
}

function ManualBlockItem({ block }: { block: ManualBlock }) {
  if (block.type === 'heading') {
    return (
      <h3 className="font-display pt-1 text-[15px] font-bold text-[var(--ink)]">
        {block.text}
      </h3>
    );
  }

  if (block.type === 'paragraph') {
    return (
      <p className="text-sm leading-relaxed text-[var(--ink-muted)]">
        <InlineTokens tokens={block.tokens} />
      </p>
    );
  }

  if (block.type === 'list') {
    const ListTag = block.ordered ? 'ol' : 'ul';
    return (
      <ListTag
        className={`space-y-1.5 pl-5 text-sm leading-relaxed text-[var(--ink-muted)] ${
          block.ordered ? 'list-decimal tabular' : 'list-disc'
        }`}
      >
        {block.items.map((itemTokens, idx) => (
          <li key={idx}>
            <InlineTokens tokens={itemTokens} />
          </li>
        ))}
      </ListTag>
    );
  }

  if (block.type === 'callout') {
    const style = CALLOUT_STYLES[block.kind];
    const Icon = style.Icon;
    return (
      <div
        className={`flex items-start gap-2.5 rounded-[10px] border px-3 py-2.5 text-xs leading-relaxed ${style.container}`}
      >
        <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0 space-y-0.5">
          <p className={`font-semibold ${style.title}`}>{style.label}</p>
          <p>
            <InlineTokens tokens={block.tokens} />
          </p>
        </div>
      </div>
    );
  }

  if (block.type === 'table') {
    return (
      <div className="overflow-x-auto rounded-[8px] border border-[var(--border)]">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="bg-[var(--surface-low)] text-[var(--ink)]">
            <tr>
              {block.headers.map((headerTokens, idx) => (
                <th
                  key={idx}
                  className="border-b border-[var(--border)] px-3 py-2 font-semibold"
                >
                  <InlineTokens tokens={headerTokens} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)] bg-[var(--surface)] text-[var(--ink-muted)]">
            {block.rows.map((row, rowIdx) => (
              <tr key={rowIdx}>
                {row.map((cellTokens, cellIdx) => (
                  <td key={cellIdx} className="px-3 py-2 align-top">
                    <InlineTokens tokens={cellTokens} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return null;
}

export function UserManualView({ onBack }: UserManualViewProps) {
  const sections = useMemo(
    () => groupSections(parseTeacherUserManual(readmeRaw)),
    [],
  );

  return (
    <div className="space-y-4 p-4 pb-6">
      <div className="space-y-1.5">
        <button
          type="button"
          onClick={onBack}
          className="ios-btn-secondary -ml-1 px-3 text-xs"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          Back to Settings
        </button>
        <h1 className="ios-title">Teacher User Manual</h1>
      </div>

      {sections.length === 0 ? (
        <div className="ios-card p-5 text-sm text-[var(--ink-muted)]">
          User manual content is unavailable.
        </div>
      ) : (
        <div className="space-y-3.5">
          {sections.map((section, idx) => (
            <section
              key={section.title ?? idx}
              className="ios-card space-y-2.5 p-4"
            >
              {section.title && (
                <h2 className="font-display text-base font-bold text-[var(--ink)]">
                  {section.title}
                </h2>
              )}
              {section.blocks.map((block, blockIdx) => (
                <ManualBlockItem key={blockIdx} block={block} />
              ))}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
