import { Brain, FolderTree, Sparkles } from 'lucide-react';
import { formatTokenCount } from '../../lib/api';

interface ReasoningActivityCardProps {
  elapsedSec: number;
  timeoutSec: number;
  hasContent: boolean;
  reasoningContent?: string;
  sandboxReadFiles?: string[];
  totalContextTokens: number;
}

const WAITING_STAGES = [
  { maxSec: 6, label: 'Mengirim konteks & membaca struktur proyek' },
  { maxSec: 16, label: 'Menganalisis instruksi & keterkaitan antar file' },
  { maxSec: 40, label: 'Menyusun rencana logika & arsitektur solusi' },
  { maxSec: 95, label: 'Penalaran mendalam berjalan di provider AI' },
  { maxSec: 180, label: 'Memproses analisis konteks panjang secara menyeluruh' },
  { maxSec: Infinity, label: 'Masih memproses — koneksi SSE aktif menunggu output final' },
];

function getStageText(
  elapsedSec: number,
  hasContent: boolean,
  hasReasoning: boolean,
  sandboxCount: number
): string {
  if (hasContent) {
    return sandboxCount > 0
      ? `Menulis respons & kode berdasarkan ${sandboxCount} item Sandbox`
      : 'Menulis respons & perubahan kode secara langsung';
  }
  if (sandboxCount > 0) {
    return `Melanjutkan penalaran setelah memeriksa ${sandboxCount} item proyek`;
  }
  if (hasReasoning) {
    return 'AI sedang menyusun alur penalaran & memverifikasi logika';
  }
  const found = WAITING_STAGES.find((s) => elapsedSec < s.maxSec);
  return found ? found.label : WAITING_STAGES[WAITING_STAGES.length - 1].label;
}

function NeuralWaveBars() {
  const delays = ['0ms', '140ms', '280ms', '420ms', '560ms'];
  return (
    <span className="inline-flex h-4 items-end gap-[3px]" aria-hidden="true">
      {delays.map((delay, idx) => (
        <span
          key={idx}
          style={{ animationDelay: delay }}
          className="kodesync-wave-bar h-3.5 w-[3px] rounded-full bg-indigo-600 dark:bg-indigo-400"
        />
      ))}
    </span>
  );
}

export function ReasoningActivityCard({
  elapsedSec,
  timeoutSec,
  hasContent,
  reasoningContent,
  sandboxReadFiles,
  totalContextTokens,
}: ReasoningActivityCardProps) {
  const safeTimeout = Math.max(30, timeoutSec || 300);
  const progressPct = Math.min(98, Math.max(4, Math.round((elapsedSec / safeTimeout) * 100)));
  const hasReasoning = Boolean(reasoningContent && reasoningContent.trim());
  const sandboxCount = sandboxReadFiles?.length ?? 0;
  const stageText = getStageText(elapsedSec, hasContent, hasReasoning, sandboxCount);

  const liveReasoningTail = hasReasoning
    ? reasoningContent!
        .trim()
        .split('\n')
        .filter((l) => l.trim())
        .slice(-2)
        .join(' ')
        .slice(-180)
    : '';

  if (hasContent) {
    return (
      <div className="mt-2.5 overflow-hidden rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2.5 dark:border-indigo-900 dark:bg-indigo-950">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className="relative inline-flex h-6 w-6 shrink-0 items-center justify-center"
              aria-hidden="true"
            >
              <span className="absolute inset-0 animate-spin rounded-full border-2 border-indigo-200 border-t-indigo-600 dark:border-indigo-800 dark:border-t-indigo-400" />
              <Brain className="h-3 w-3 text-indigo-600 dark:text-indigo-400" />
            </span>
            <NeuralWaveBars />
            <span className="truncate text-[12.5px] font-medium text-indigo-950 dark:text-indigo-100">
              {stageText}
            </span>
          </div>
          <span className="shrink-0 font-mono text-[11px] tabular-nums text-indigo-700 dark:text-indigo-300">
            {elapsedSec} dtk / {safeTimeout} dtk
          </span>
        </div>
        <div className="relative mt-2 h-1 w-full overflow-hidden rounded-full bg-indigo-200 dark:bg-indigo-900">
          <div className="kodesync-shimmer-bar h-full w-2/5 rounded-full bg-indigo-600 dark:bg-indigo-400" />
        </div>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-indigo-200 bg-slate-50 p-4 shadow-xs dark:border-indigo-900 dark:bg-slate-900">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {/* Ikon reasoning berputar ganda */}
          <span
            className="relative inline-flex h-10 w-10 shrink-0 items-center justify-center"
            aria-hidden="true"
          >
            <span className="absolute inset-0 animate-spin rounded-full border-2 border-indigo-200 border-t-indigo-600 border-r-indigo-500 dark:border-indigo-900 dark:border-t-indigo-400 dark:border-r-indigo-400" />
            <span className="absolute inset-1.5 animate-pulse rounded-full bg-indigo-100 dark:bg-indigo-950" />
            <Brain className="relative h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400" />
          </span>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[13.5px] font-semibold text-slate-900 dark:text-white">
                {hasReasoning ? 'AI Sedang Berpikir' : 'Memproses Permintaan'}
              </span>
              <NeuralWaveBars />
            </div>
            <p className="mt-0.5 text-[12px] text-slate-600 dark:text-slate-300">
              {stageText}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {hasReasoning && (
            <span className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-white px-2 py-0.5 font-mono text-[11px] tabular-nums text-indigo-700 dark:border-indigo-800 dark:bg-slate-950 dark:text-indigo-300">
              <Sparkles className="h-3 w-3" />
              {reasoningContent!.length.toLocaleString('id-ID')} kar
            </span>
          )}
          <span className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-mono text-[11.5px] font-semibold tabular-nums text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200">
            {elapsedSec} / {safeTimeout} dtk
          </span>
        </div>
      </div>

      {/* Bar shimmer aktif + indikator progres waktu */}
      <div className="mt-3 space-y-1.5">
        <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
          <div
            style={{ width: `${progressPct}%` }}
            className="h-full rounded-full bg-indigo-200 transition-all duration-700 dark:bg-indigo-900"
          />
          <div className="kodesync-shimmer-bar absolute inset-y-0 left-0 w-1/3 rounded-full bg-indigo-600 dark:bg-indigo-400" />
        </div>
        <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <span>
            {sandboxCount > 0
              ? `${sandboxCount} item Sandbox sudah dibaca`
              : `Estimasi konteks: ~${formatTokenCount(totalContextTokens)} token`}
          </span>
          <span className="font-mono tabular-nums">
            {Math.max(0, safeTimeout - elapsedSec)} dtk tersisa
          </span>
        </div>
      </div>

      {/* Cuplikan langsung baris penalaran terbaru */}
      {liveReasoningTail && (
        <div className="mt-3 rounded-xl border border-slate-200 bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-950">
          <div className="mb-0.5 flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-indigo-600 dark:text-indigo-400">
            <span className="inline-block h-1.5 w-1.5 animate-ping rounded-full bg-indigo-500" />
            <span>Alur Penalaran Terbaru</span>
          </div>
          <p className="line-clamp-2 font-mono text-[11.5px] leading-relaxed text-slate-600 dark:text-slate-300">
            {liveReasoningTail}
          </p>
        </div>
      )}

      {/* Daftar singkat item sandbox jika sedang putaran baca file */}
      {sandboxCount > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] text-indigo-700 dark:text-indigo-300">
          <FolderTree className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate font-mono">
            {sandboxReadFiles!.slice(-4).join(' · ')}
          </span>
        </div>
      )}

      {elapsedSec >= 15 && totalContextTokens > 50_000 && (
        <p className="mt-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11.5px] text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
          Payload ~{formatTokenCount(totalContextTokens)} token sedang diproses provider. Jika terlalu lama, klik Stop lalu gunakan Mode Sandbox Ringan atau edit parsial.
        </p>
      )}
    </div>
  );
}
