import { Brain } from 'lucide-react';
import { estimateTokens } from '../../lib/api';

interface ReasoningActivityCardProps {
  elapsedSec: number;
  hasContent: boolean;
  outputContent?: string;
  reasoningContent?: string;
}

export function ReasoningActivityCard({
  elapsedSec,
  outputContent,
  reasoningContent,
}: ReasoningActivityCardProps) {
  const runningTokens =
    estimateTokens(reasoningContent || '') + estimateTokens(outputContent || '');

  return (
    <div className="inline-flex select-none items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[12.5px] text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
      {/* Ikon otak dengan cincin berputar halus tanpa menggeser tata letak */}
      <span
        className="relative inline-flex h-5 w-5 shrink-0 items-center justify-center"
        aria-hidden="true"
      >
        <span className="absolute inset-0 will-change-transform animate-spin rounded-full border-2 border-indigo-200 border-t-indigo-600 dark:border-indigo-800 dark:border-t-indigo-400" />
        <Brain className="h-3 w-3 text-indigo-600 dark:text-indigo-400" />
      </span>

      <span className="font-medium text-slate-800 dark:text-slate-100">
        Reasoning
      </span>

      <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
        ·
      </span>

      <span className="min-w-[5rem] text-right font-mono text-[11.5px] tabular-nums text-indigo-600 dark:text-indigo-400">
        {runningTokens.toLocaleString('id-ID')} token
      </span>

      <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
        ·
      </span>

      <span className="min-w-[3.25rem] text-right font-mono text-[11.5px] tabular-nums text-slate-500 dark:text-slate-400">
        {elapsedSec} dtk
      </span>
    </div>
  );
}
