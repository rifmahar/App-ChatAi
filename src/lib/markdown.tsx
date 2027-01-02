import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface Block {
  type: 'code' | 'file' | 'heading' | 'list' | 'paragraph';
  content: string;
  meta?: string;
  level?: number;
}

function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  // Lindungi tag <file path="..."> dan code fence agar mudah dibaca
  const tokenRegex = /(<file\s+path=["']([^"']+)["'][^>]*>\r?\n?([\s\S]*?)\r?\n?<\/file>|```([^\n`]*)\n([\s\S]*?)```)/gi;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  const pushProse = (prose: string): void => {
    const lines = prose.split('\n');
    let buffer: string[] = [];
    let listBuffer: string[] = [];

    const flushParagraph = (): void => {
      const joined = buffer.join('\n').trim();
      if (joined) {
        blocks.push({ type: 'paragraph', content: joined });
      }
      buffer = [];
    };

    const flushList = (): void => {
      if (listBuffer.length > 0) {
        blocks.push({ type: 'list', content: listBuffer.join('\n') });
        listBuffer = [];
      }
    };

    for (const rawLine of lines) {
      const line = rawLine.trimEnd();
      const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
      const listMatch = line.match(/^\s*(?:[-*]|\d+\.)\s+(.+)$/);

      if (!line.trim()) {
        flushParagraph();
        flushList();
      } else if (headingMatch) {
        flushParagraph();
        flushList();
        blocks.push({
          type: 'heading',
          level: headingMatch[1].length,
          content: headingMatch[2],
        });
      } else if (listMatch) {
        flushParagraph();
        listBuffer.push(listMatch[1]);
      } else {
        flushList();
        buffer.push(line);
      }
    }
    flushParagraph();
    flushList();
  };

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      pushProse(text.slice(lastIndex, match.index));
    }
    if (match[2] !== undefined) {
      blocks.push({
        type: 'file',
        meta: match[2],
        content: (match[3] || '').replace(/\r\n/g, '\n'),
      });
    } else {
      blocks.push({
        type: 'code',
        meta: (match[4] || '').trim() || 'kode',
        content: (match[5] || '').replace(/\n$/, ''),
      });
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    pushProse(text.slice(lastIndex));
  }

  return blocks;
}

function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Aman tanpa HTML injection: hanya parse **bold**, `code`, dan [label](https://...)
  const inlineRegex = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let keyCounter = 0;

  while ((match = inlineRegex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      nodes.push(text.slice(lastIdx, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={keyCounter++} className="font-semibold text-slate-900 dark:text-white">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={keyCounter++}
          className="rounded bg-slate-200/75 px-1.5 py-0.5 font-mono text-[12px] text-slate-800 dark:bg-slate-800 dark:text-slate-200"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else {
      const linkMatch = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
      if (linkMatch) {
        nodes.push(
          <a
            key={keyCounter++}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-blue-600 underline decoration-blue-600/30 underline-offset-2 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300"
          >
            {linkMatch[1]}
          </a>
        );
      } else {
        nodes.push(token);
      }
    }
    lastIdx = match.index + token.length;
  }

  if (lastIdx < text.length) {
    nodes.push(text.slice(lastIdx));
  }

  return nodes;
}

function CodeBlockCard({ label, content, isFile }: { label: string; content: string; isFile?: boolean }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = (): void => {
    navigator.clipboard?.writeText(content).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }).catch(() => {});
  };

  const lines = content.split('\n');
  const displayPreview = lines.length > 18 && isFile ? lines.slice(0, 18).join('\n') + `\n... (${lines.length - 18} baris lagi)` : content;

  return (
    <div className="my-2.5 overflow-hidden rounded-lg border border-slate-200 bg-slate-950 text-slate-100 dark:border-slate-800">
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/90 px-3 py-1.5">
        <span className="truncate font-mono text-[11px] text-slate-300">{label}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-[11px] text-slate-300 transition-colors hover:bg-indigo-950 hover:text-indigo-200 whitespace-nowrap"
        >
          {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
          {copied ? 'Disalin' : 'Salin'}
        </button>
      </div>
      <pre className="max-h-72 overflow-x-auto overflow-y-auto p-3 font-mono text-[12px] leading-relaxed text-slate-100">
        <code>{displayPreview}</code>
      </pre>
    </div>
  );
}

// React.memo: selama string content identik (pesan lama saat streaming), hasil
// parseBlocks tidak dihitung ulang — memangkas kerja regex O(n) per chunk.
export const SafeMarkdown = React.memo(function SafeMarkdown({ content }: { content: string }) {
  const blocks = parseBlocks(content);

  return (
    <div className="space-y-2 text-[13.5px] leading-relaxed text-slate-700 dark:text-slate-200">
      {blocks.map((block, idx) => {
        if (block.type === 'code') {
          return <CodeBlockCard key={idx} label={block.meta || 'kode'} content={block.content} />;
        }
        if (block.type === 'file') {
          return (
            <CodeBlockCard
              key={idx}
              label={`File: ${block.meta || 'untitled'}`}
              content={block.content}
              isFile
            />
          );
        }
        if (block.type === 'heading') {
          const sizeClass =
            block.level === 1
              ? 'text-base font-semibold text-slate-900 dark:text-white'
              : block.level === 2
              ? 'text-[15px] font-semibold text-slate-900 dark:text-white'
              : 'text-[14px] font-semibold text-slate-900 dark:text-white';
          return (
            <h4 key={idx} className={`pt-1 font-display ${sizeClass}`}>
              {renderInline(block.content)}
            </h4>
          );
        }
        if (block.type === 'list') {
          return (
            <ul key={idx} className="list-disc space-y-1 pl-5">
              {block.content.split('\n').map((item, i) => (
                <li key={i}>{renderInline(item)}</li>
              ))}
            </ul>
          );
        }
        return (
          <p key={idx} className="whitespace-pre-wrap break-words">
            {renderInline(block.content)}
          </p>
        );
      })}
    </div>
  );
});
