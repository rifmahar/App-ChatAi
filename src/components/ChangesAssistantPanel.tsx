/**
 * ChangesAssistantPanel — pusat tunggal review & keputusan perubahan file AI:
 * - Laporan Review AI otomatis sebelum kode diterapkan (rangkuman, dampak,
 * * progres rencana, verdict per file, lint lokal 0-token, dan arsip perubahan yang sudah diterapkan.
 * Setelah refactor, panel ini hanya berperan sebagai orkestrator: kartu per file ada di
 * TrackedChangeCard, analisa jawaban AI utama ada di ResponseReviewCard, opsi cepat di
 * AssistantQuickSettings, dan kontrak tipe di assistantTypes.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  Archive,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Lightbulb,
  Loader2,
  ListChecks,
  RefreshCw,
  RotateCcw,
  Settings2,
  ShieldAlert,
  SlidersHorizontal,
  Square,
  Zap,
} from 'lucide-react';
import type { ProposedFileEdit } from '../types';
import type { ProposedChangesSummary as ChangesSummary } from '../lib/changesTracker';
import { isSensitivePath } from '../lib/assistantLint';
import { AppliedArchiveModal } from './AppliedArchiveModal';
import { AssistantFollowUpChat } from './assistant/AssistantFollowUpChat';
import { AssistantQuickSettings } from './assistant/AssistantQuickSettings';
import { WorkPlanCard } from './assistant/WorkPlanCard';
import { ResponseReviewCard } from './assistant/ResponseReviewCard';
import { TrackedChangeCard } from './assistant/TrackedChangeCard';
import { ALIGNMENT_META } from './assistant/assistantShared';
import type { ChangeFilter } from './assistant/assistantShared';
import type { AssistantAiPanelBinding } from './assistant/assistantTypes';

// Re-export agar seluruh import lama dari file ini tetap berfungsi tanpa perubahan
// (App.tsx, SettingsModal, dan section Pengaturan mengimpor tipe dari sini).
export type { AssistantAiPanelBinding } from './assistant/assistantTypes';

interface ChangesAssistantPanelProps {
  changesSummary: ChangesSummary;
  assistantAi: AssistantAiPanelBinding;
  isStreaming: boolean;
  onApplyTrackedEdit: (messageId: string, edit: ProposedFileEdit) => void;
  onApplyBatchItems: (items: { messageId: string; edit: ProposedFileEdit }[]) => void;
  onRejectEdit: (messageId: string, editId: string) => void;
  onRestoreRejectedEdit: (messageId: string, editId: string) => void;
  onRequestAiFixMultiplePatches: (edits: ProposedFileEdit[]) => void;
  onPreviewTrackedEdit: (edit: ProposedFileEdit) => void;
  onApprovePendingAction?: (prompt: string, targetFiles: string[]) => void;
  onJumpToChatEdit?: (msgId: string, editId: string) => void;
  /** Undo arsip: kembalikan file ke kondisi sebelum perubahan diterapkan. */
  onUndoAppliedEdit?: (edit: ProposedFileEdit) => void;
  /** Kirim prompt hasil tanya-jawab asisten ke kotak chat utama. */
  onSendPromptToMainChat?: (prompt: string) => void;
}

/** Scrollbar tipis & halus (Tailwind arbitrary) untuk area yang bisa digulir. */
const SCROLLBAR_CLS =
  '[scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-300 hover:[&::-webkit-scrollbar-thumb]:bg-slate-400 dark:[&::-webkit-scrollbar-thumb]:bg-slate-700 dark:hover:[&::-webkit-scrollbar-thumb]:bg-slate-600';

const FILTER_TABS: { key: ChangeFilter; label: string }[] = [
  { key: 'active', label: 'Aktif' },
  { key: 'pending', label: 'Menunggu' },
  { key: 'failed', label: 'Gagal' },
  { key: 'rejected', label: 'Ditolak' },
];

export function ChangesAssistantPanel({
  changesSummary: summary,
  assistantAi,
  isStreaming,
  onApplyTrackedEdit,
  onApplyBatchItems,
  onRejectEdit,
  onRestoreRejectedEdit,
  onRequestAiFixMultiplePatches,
  onPreviewTrackedEdit,
  onApprovePendingAction,
  onJumpToChatEdit,
  onUndoAppliedEdit,
  onSendPromptToMainChat,
}: ChangesAssistantPanelProps) {
  const [showQuickSettings, setShowQuickSettings] = useState(false);
  const [filter, setFilter] = useState<ChangeFilter>('active');
  const [archiveOpen, setArchiveOpen] = useState(false);
  // COLLAPSE DAFTAR BAWAH: sembunyikan/tampilkan daftar perubahan + tombol batch.
  const [listCollapsed, setListCollapsed] = useState(false);
  // NAVIGASI KEYBOARD (B.9): indeks kartu yang sedang terfokus di daftar aktif.
  const [focusedIdx, setFocusedIdx] = useState(0);

  const advice = assistantAi.advice;
  const adviceByOrder = useMemo(() => {
    const map = new Map<number, NonNullable<typeof advice>['items'][number]>();
    if (advice) {
      for (const it of advice.items) map.set(it.order, it);
    }
    return map;
  }, [advice]);

  const pathByOrder = useMemo(() => {
    const map: Record<number, string> = {};
    for (const item of summary.items) map[item.order] = item.edit.path;
    return map;
  }, [summary.items]);

  // GUARDRAIL: file sensitif tidak boleh ikut tombol batch — wajib diterapkan
  // satu per satu lewat konfirmasi dua lapis di App.
  const applicablePendingItems = useMemo(
    () => summary.pendingItems.filter((item) => !isSensitivePath(item.edit.path)),
    [summary.pendingItems]
  );

  const safeApprovedPendingItems = useMemo(
    () =>
      applicablePendingItems.filter(
        (item) => adviceByOrder.get(item.order)?.verdict === 'approve'
      ),
    [applicablePendingItems, adviceByOrder]
  );

  const activeItems = useMemo(
    () => summary.items.filter((i) => i.status !== 'applied' && i.status !== 'rejected'),
    [summary.items]
  );

  const filterItems = useMemo(() => {
    switch (filter) {
      case 'pending':
        return summary.pendingItems;
      case 'failed':
        return summary.items.filter((i) => i.status === 'failed' || i.status === 'partial');
      case 'rejected':
        return summary.items.filter((i) => i.status === 'rejected');
      default:
        return activeItems;
    }
  }, [filter, activeItems, summary.pendingItems, summary.items]);

  // Reset fokus saat filter/daftar berubah, lalu gulir kartu terfokus agar selalu terlihat.
  useEffect(() => {
    setFocusedIdx(0);
  }, [filter, filterItems.length]);

  useEffect(() => {
    const item = filterItems[focusedIdx];
    if (!item) return;
    document.getElementById(`tracked-change-${item.order}`)?.scrollIntoView({ block: 'nearest' });
  }, [focusedIdx, filterItems]);

  // J/K atau panah = pindah item, A = setujui, R = tolak, D = buka diff.
  // Hanya aktif saat fokus berada di dalam daftar (bukan saat mengetik di input).
  const handleListKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return;
      const max = filterItems.length - 1;
      if (max < 0) return;
      const item = filterItems[focusedIdx];
      if (e.key === 'j' || e.key === 'J' || e.key === 'ArrowDown') {
        e.preventDefault();
        setFocusedIdx((i) => Math.min(max, i + 1));
      } else if (e.key === 'k' || e.key === 'K' || e.key === 'ArrowUp') {
        e.preventDefault();
        setFocusedIdx((i) => Math.max(0, i - 1));
      } else if (item) {
        if (e.key === 'a' || e.key === 'A') {
          e.preventDefault();
          onApplyTrackedEdit(item.msgId, item.edit);
        } else if ((e.key === 'r' || e.key === 'R') && item.status === 'pending') {
          e.preventDefault();
          onRejectEdit(item.msgId, item.edit.id);
        } else if (e.key === 'd' || e.key === 'D') {
          e.preventDefault();
          onPreviewTrackedEdit(item.edit);
        }
      }
    },
    [filterItems, focusedIdx, onApplyTrackedEdit, onRejectEdit, onPreviewTrackedEdit]
  );

  const filterCounts = useMemo(
    () => ({
      active: activeItems.length,
      pending: summary.pendingItems.length,
      failed: summary.items.filter((i) => i.status === 'failed' || i.status === 'partial').length,
      rejected: summary.items.filter((i) => i.status === 'rejected').length,
    }),
    [activeItems.length, summary.pendingItems.length, summary.items]
  );

  // Progres AKTUAL antrean (dihitung dari status item, bukan estimasi AI/basi) —
  // dipakai badge header & kartu review agar persentase selalu mencerminkan kenyataan.
  const actualProgressPct =
    summary.total > 0 ? Math.round((summary.appliedItems.length / summary.total) * 100) : 0;

  // Persentase pemakaian budget token sesi (untuk meter di header).
  const budgetPct = Math.min(
    100,
    Math.round((assistantAi.sessionTokens / Math.max(1, assistantAi.maxSessionTokens)) * 100)
  );

  // EKSPOR LAPORAN (D.15): unduh laporan review + temuan lint sebagai Markdown
  // (mis. untuk deskripsi PR atau dokumentasi tim) — murni lokal, 0 token.
  const handleExportReviewMarkdown = useCallback(() => {
    const a = assistantAi.advice;
    if (!a) return;
    const lines: string[] = [
      '# Laporan Review Asisten Koding',
      '',
      `_Diekspor: ${new Date().toLocaleString('id-ID')}_`,
      '',
      '## Ringkasan Kerja',
      a.workSummary,
      '',
    ];
    if (a.impactSummary) lines.push('## Dampak', a.impactSummary, '');
    lines.push('## Progres Rencana', `${a.planProgressPct}% — ${a.planProgressNote}`, '');
    lines.push('## Verdict per File', '');
    for (const it of a.items) {
      const itemPath = pathByOrder[it.order] || `#${it.order}`;
      lines.push(`- **#${it.order}** \`${itemPath}\` — verdict: **${it.verdict}**, risiko: ${it.risk}`);
      if (it.tip) lines.push(`  - Tip: ${it.tip}`);
    }
    if (assistantAi.lintFindings.length > 0) {
      lines.push('', '## Temuan Lint Lokal (0 token)', '');
      for (const f of assistantAi.lintFindings) {
        lines.push(`- **#${f.order}** \`${f.path}\` [${f.severity.toUpperCase()}] ${f.message}`);
      }
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `review-asisten-${new Date().toISOString().slice(0, 10)}.md`;
    link.click();
    URL.revokeObjectURL(url);
  }, [assistantAi.advice, assistantAi.lintFindings, pathByOrder]);

  const nextActionable = summary.pendingItems[0] || null;
  const alignmentMeta = advice ? ALIGNMENT_META[advice.alignmentStatus] : null;
  const hasSensitivePending = summary.pendingItems.some((i) => isSensitivePath(i.edit.path));

  return (
    <div className="flex h-full flex-col overflow-hidden bg-slate-50/60 dark:bg-slate-950">
      {/* ===================== KARTU HEADER ASISTEN ===================== */}
      {/* Diberi scroll sendiri (maks 58% tinggi panel): konten header — opsi cepat,
          statistik, budget, laporan review, ide saran, tanya asisten, analisa jawaban —
          bisa melebihi tinggi layar. Tanpa ini, bagian bawah header TERPOTONG mentok. */}
      <div
        className={`${SCROLLBAR_CLS} ${listCollapsed ? 'max-h-full' : 'max-h-[72%]'} shrink-0 space-y-2.5 overflow-y-auto border-b border-slate-200 bg-white px-3 pb-3.5 pt-3 dark:border-slate-800 dark:bg-slate-900`}
      >
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-indigo-100 text-indigo-700 dark:bg-indigo-900 dark:text-indigo-300">
              <ListChecks className="h-3.5 w-3.5" />
            </span>
            <span className="text-[12.5px] font-semibold text-slate-900 dark:text-white">
              Asisten Koding
            </span>
            {assistantAi.config.autoPilot && (
              <span
                title={`Auto-Pilot aktif — ${assistantAi.autoPilotActionsUsed} aksi otomatis terpakai`}
                className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300"
              >
                <Zap className="h-2.5 w-2.5" />
                Auto-Pilot
              </span>
            )}
            {alignmentMeta && (
              <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${alignmentMeta.className}`}>
                {alignmentMeta.label}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowQuickSettings((v) => !v)}
              title="Opsi cepat asisten"
              className="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={assistantAi.onOpenEngineSettings}
              title="Pengaturan provider & model"
              className="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800"
            >
              <Settings2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {showQuickSettings && (
          <AssistantQuickSettings
            assistantAi={assistantAi}
            onClose={() => setShowQuickSettings(false)}
          />
        )}

        {/* Ringkasan angka antrean */}
        <div className="grid grid-cols-4 gap-1.5 text-center">
          {[
            { label: 'Aktif', value: summary.total, cls: 'text-slate-900 dark:text-white' },
            {
              label: 'Menunggu',
              value: summary.pendingItems.length,
              cls: 'text-indigo-700 dark:text-indigo-300',
            },
            {
              label: 'Gagal',
              value: summary.failedCount,
              cls: 'text-rose-700 dark:text-rose-300',
            },
            {
              label: 'Diterapkan',
              value: summary.appliedItems.length,
              cls: 'text-emerald-700 dark:text-emerald-300',
            },
          ].map((s) => (
            <div
              key={s.label}
              className="rounded-lg border border-slate-200 bg-slate-50 px-1 py-1.5 dark:border-slate-800 dark:bg-slate-950"
            >
              <div className={`text-[15px] font-bold tabular-nums ${s.cls}`}>{s.value}</div>
              <div className="text-[9.5px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
                {s.label}
              </div>
            </div>
          ))}
        </div>

        {/* WORK PLAN (Fase 4): checklist tahapan kerja dari jawaban AI utama */}
        <WorkPlanCard assistantAi={assistantAi} isMainStreaming={isStreaming} />

        {/* BUDGET token sesi (C.11): meter pemakaian review AI berbayar */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10px]">
            <span className="font-medium uppercase tracking-wide text-slate-400 dark:text-slate-500">
              Budget token sesi
            </span>
            <span className="inline-flex items-center gap-1">
              <span
                className={`font-mono font-semibold tabular-nums ${
                  assistantAi.budgetExhausted
                    ? 'text-rose-700 dark:text-rose-300'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {assistantAi.sessionTokens.toLocaleString('id-ID')} /{' '}
                {assistantAi.maxSessionTokens.toLocaleString('id-ID')}
              </span>
              <button
                type="button"
                onClick={assistantAi.onResetSessionTokens}
                disabled={assistantAi.sessionTokens === 0}
                title="Reset penghitung token sesi asisten ke 0 (batas tetap)"
                className="rounded p-0.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-indigo-700 disabled:opacity-35 disabled:hover:bg-transparent dark:hover:bg-slate-800 dark:hover:text-indigo-300"
              >
                <RotateCcw className="h-2.5 w-2.5" />
              </button>
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
            <div
              className={`h-full transition-all ${
                assistantAi.budgetExhausted
                  ? 'bg-rose-500'
                  : budgetPct >= 80
                  ? 'bg-amber-500'
                  : 'bg-indigo-600'
              }`}
              style={{ width: `${budgetPct}%` }}
            />
          </div>
          {assistantAi.budgetExhausted && (
            <p className="text-[10px] leading-snug text-rose-700 dark:text-rose-300">
              Mode hemat aktif — review otomatis dijeda. Naikkan batas di Opsi Cepat.
            </p>
          )}
        </div>

        {/* Laporan Review AI (bila ada) */}
        {advice && (
          <div className="space-y-1.5 rounded-lg border border-indigo-200 bg-indigo-50/60 p-2.5 dark:border-indigo-800 dark:bg-indigo-950/40">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1 text-[11px] font-semibold text-indigo-900 dark:text-indigo-100">
                <BarChart3 className="h-3 w-3" />
                Laporan Review AI
              </span>
              <div className="flex items-center gap-1">
                {actualProgressPct > 0 && (
                  <span className="font-mono text-[10px] font-bold tabular-nums text-indigo-700 dark:text-indigo-300">
                    {actualProgressPct}%
                  </span>
                )}
                <button
                  type="button"
                  onClick={assistantAi.onClearAdvice}
                  title="Hapus laporan"
                  className="rounded p-0.5 text-indigo-400 hover:bg-indigo-100 hover:text-indigo-700 dark:hover:bg-indigo-900"
                >
                  ✕
                </button>
              </div>
            </div>
            <p className="text-[11.5px] leading-snug text-indigo-900 dark:text-indigo-100">
              {advice.workSummary}
            </p>
            {advice.impactSummary && (
              <p className="text-[11px] leading-snug text-indigo-800/90 dark:text-indigo-200/90">
                <strong>Dampak:</strong> {advice.impactSummary}
              </p>
            )}
            {/* Teks nextReason bisa berupa fallback statis saat parse JSON gagal —
                jangan tampilkan "Langkah berikutnya" jika sudah tidak ada yang perlu dikerjakan. */}
            {advice.nextReason && (summary.pendingItems.length > 0 || summary.failedItems.length > 0) && (
              <p className="rounded-md border border-indigo-200 bg-indigo-50/70 px-2.5 py-1.5 text-[11px] leading-snug text-indigo-800 dark:border-indigo-900 dark:bg-indigo-950/50 dark:text-indigo-200">
                <strong>Langkah berikutnya:</strong> {advice.nextReason}
              </p>
            )}

            {/* Tombol Keputusan Cepat untuk langkah aktif berikutnya */}
            {nextActionable && !isStreaming && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {safeApprovedPendingItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      onApplyBatchItems(
                        safeApprovedPendingItems.map((i) => ({
                          messageId: i.msgId,
                          edit: i.edit,
                        }))
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
                  >
                    <CheckCircle2 className="h-3 w-3" />
                    Setujui Aman ({safeApprovedPendingItems.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onApplyTrackedEdit(nextActionable.msgId, nextActionable.edit)}
                  className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-indigo-700 whitespace-nowrap"
                >
                  <Zap className="h-3 w-3" />
                  Terapkan #{nextActionable.order}
                </button>
              </div>
            )}
          </div>
        )}

        {/* AUTO-PILOT: ide pengembangan lanjutan setelah tugas selesai */}
        {assistantAi.autoPilotIdeas.length > 0 && (
          <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50/70 p-2.5 dark:border-amber-800 dark:bg-amber-950/40">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1 text-[11px] font-semibold text-amber-900 dark:text-amber-100">
                <Lightbulb className="h-3 w-3" />
                Ide Pengembangan Lanjutan
              </span>
              <button
                type="button"
                onClick={assistantAi.onClearAutoPilotIdeas}
                title="Hapus ide"
                className="rounded p-0.5 text-amber-500 hover:bg-amber-100 hover:text-amber-700 dark:hover:bg-amber-900"
              >
                ✕
              </button>
            </div>
            <ul className="space-y-1">
              {assistantAi.autoPilotIdeas.map((idea, idx) => (
                <li
                  key={idx}
                  className="flex items-start justify-between gap-2 text-[11px] leading-snug text-amber-900 dark:text-amber-100"
                >
                  <span className="min-w-0 flex-1">{idea}</span>
                  {onSendPromptToMainChat && (
                    <button
                      type="button"
                      disabled={isStreaming}
                      title={
                        isStreaming
                          ? 'Chat utama sedang streaming'
                          : 'Kirim ide ini ke chat utama sebagai permintaan'
                      }
                      onClick={() => onSendPromptToMainChat(idea)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md bg-amber-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                    >
                      <Zap className="h-2.5 w-2.5 fill-current" />
                      Kirim
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Tanya-jawab dengan Asisten — terikat pada laporan review aktif */}
        {(advice || assistantAi.followUpMessages.length > 0) && (
          <AssistantFollowUpChat
            assistantAi={assistantAi}
            itemPaths={pathByOrder}
            isMainStreaming={isStreaming}
            onSendPromptToMainChat={onSendPromptToMainChat}
          />
        )}

        {/* Status analisa / error */}
        {assistantAi.isAnalyzing && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50/70 px-2.5 py-2 text-[11.5px] text-indigo-800 dark:border-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-200">
            <span className="flex min-w-0 items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
              <span className="truncate">Asisten sedang menganalisa antrean perubahan...</span>
            </span>
            <button
              type="button"
              onClick={assistantAi.onStopAnalysis}
              className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 font-semibold hover:bg-indigo-100 dark:hover:bg-indigo-900"
            >
              <Square className="h-2.5 w-2.5 fill-current" /> Stop
            </button>
          </div>
        )}
        {assistantAi.error && !assistantAi.isAnalyzing && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50/70 px-2.5 py-1.5 text-[11px] text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300">
            <span className="min-w-0 flex-1">{assistantAi.error}</span>
            <button
              type="button"
              onClick={assistantAi.onRunAnalysis}
              className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 font-semibold hover:bg-rose-100 dark:hover:bg-rose-950"
            >
              <RefreshCw className="h-3 w-3" /> Coba
            </button>
          </div>
        )}

        {/* Analisa Jawaban AI Utama */}
        <ResponseReviewCard
          assistantAi={assistantAi}
          responseReview={assistantAi.responseReview}
          latestDigest={assistantAi.latestDigest}
          isStreaming={isStreaming}
          expanded={summary.pendingItems.length === 0}
          actualProgressPct={actualProgressPct}
          onApprovePendingAction={onApprovePendingAction}
          onSendPromptToMainChat={onSendPromptToMainChat}
        />
</parameter>
      </div>

      {/* ===================== DAFTAR PERUBAHAN ===================== */}
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 pt-2.5">
        <div className="flex flex-wrap items-center gap-1">
          {FILTER_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setFilter(t.key)}
              className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                filter === t.key
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {t.label}
              {filterCounts[t.key] > 0 && (
                <span className="ml-1 font-mono text-[10px] tabular-nums opacity-70">
                  {filterCounts[t.key]}
                </span>
              )}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setListCollapsed((v) => !v)}
          title={listCollapsed ? 'Tampilkan daftar perubahan' : 'Sembunyikan daftar perubahan'}
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800"
        >
          {listCollapsed ? <ChevronDown className="h-3 w-3" /> : <ChevronUp className="h-3 w-3" />}
          {listCollapsed ? 'Tampilkan' : 'Sembunyikan'}
        </button>
        <button
          type="button"
          onClick={handleExportReviewMarkdown}
          disabled={!advice}
          title={advice ? 'Unduh laporan review sebagai Markdown' : 'Jalankan review AI terlebih dahulu'}
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 disabled:opacity-40 disabled:hover:bg-transparent dark:text-slate-400 dark:hover:bg-slate-800"
        >
          <Download className="h-3 w-3" />
          Ekspor
        </button>
        <button
          type="button"
          onClick={() => setArchiveOpen(true)}
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800"
        >
          <Archive className="h-3 w-3" />
          Arsip ({summary.appliedItems.length})
        </button>
        <span className="hidden shrink-0 font-mono text-[9.5px] text-slate-400 2xl:inline dark:text-slate-500">
          J/K navigasi · A setujui · R tolak · D diff
        </span>
      </div>

      {/* Tombol batch */}
      {summary.pendingItems.length > 0 && !listCollapsed && (
        <div className="flex flex-wrap items-center justify-end gap-1.5 px-3 pt-2">
          {summary.pendingItems.length > 1 &&
            safeApprovedPendingItems.length !== summary.pendingItems.length &&
            applicablePendingItems.length > 0 && (
              <button
                type="button"
                title={
                  applicablePendingItems.length < summary.pendingItems.length
                    ? 'File sensitif tidak ikut tombol batch — terapkan satu per satu lewat konfirmasi.'
                    : undefined
                }
                onClick={() =>
                  onApplyBatchItems(
                    applicablePendingItems.map((i) => ({
                      messageId: i.msgId,
                      edit: i.edit,
                    }))
                  )
                }
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap"
              >
                Terapkan Semua ({applicablePendingItems.length})
              </button>
            )}
          {hasSensitivePending && (
            <span className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1.5 text-[10.5px] font-medium text-rose-700 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300">
              <ShieldAlert className="h-3 w-3" />
              Ada file sensitif — terapkan manual
            </span>
          )}
        </div>
      )}

      <div
        className={`${SCROLLBAR_CLS} ${listCollapsed ? 'hidden' : 'min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-4 pt-2.5 focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-indigo-400'}`}
        tabIndex={listCollapsed ? -1 : 0}
        role="list"
        aria-label="Daftar perubahan — J/K navigasi, A setujui, R tolak, D diff"
        onKeyDown={handleListKeyDown}
      >
        {filterItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-1.5 py-10 text-center">
            <CheckCircle2 className="h-7 w-7 text-emerald-500 dark:text-emerald-400" />
            <p className="text-[12.5px] font-semibold text-slate-800 dark:text-slate-100">
              {filter === 'active' ? 'Tidak ada perubahan aktif' : `Tidak ada item "${FILTER_TABS.find((t) => t.key === filter)?.label}"`}
            </p>
            <p className="max-w-[240px] text-[11px] leading-snug text-slate-500 dark:text-slate-400">
              Usulan perubahan file dari AI akan muncul di sini untuk ditinjau sebelum diterapkan.
            </p>
          </div>
        ) : (
          filterItems.map((item, idx) => (
            <TrackedChangeCard
              key={`${item.msgId}-${item.edit.id}`}
              item={item}
              isNext={filter === 'active' && item.order === nextActionable?.order}
              isFocused={idx === focusedIdx}
              itemAdvice={adviceByOrder.get(item.order)}
              lintFindings={assistantAi.lintFindings}
              isStreaming={isStreaming}
              onJumpToChatEdit={onJumpToChatEdit}
              onPreviewEdit={onPreviewTrackedEdit}
              onApplyEdit={onApplyTrackedEdit}
              onRejectEdit={onRejectEdit}
              onRestoreRejectedEdit={onRestoreRejectedEdit}
              onRequestAiFixPatch={(edit) => onRequestAiFixMultiplePatches([edit])}
            />
          ))
        )}
        {idxSpacer(filterItems.length)}
      </div>

      {/* ===================== MODAL ARSIP ===================== */}
      {archiveOpen && (
        <AppliedArchiveModal
          open={archiveOpen}
          onClose={() => setArchiveOpen(false)}
          appliedItems={summary.appliedItems}
          audit={assistantAi.archiveAudit}
          isAuditing={assistantAi.isAuditingArchive}
          auditError={assistantAi.archiveAuditError}
          onRunAudit={() => {
            void assistantAi.onRunArchiveAudit();
          }}
          onClearAudit={assistantAi.onClearArchiveAudit}
          effectiveModelLabel={assistantAi.effectiveModel || assistantAi.effectiveLabel}
          onPreviewEdit={onPreviewTrackedEdit}
          onJumpToChatEdit={onJumpToChatEdit}
          onUndoItem={
            onUndoAppliedEdit
              ? (item) => {
                  onUndoAppliedEdit(item.edit);
                  setArchiveOpen(false);
                }
              : undefined
          }
        />
      )}
    </div>
  );
}

/** Spacer kecil agar daftar pendek tidak menempel ke bawah panel. */
function idxSpacer(count: number): null {
  void count;
  return null;
}