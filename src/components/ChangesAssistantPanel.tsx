/**
 * ChangesAssistantPanel — pusat tunggal review & keputusan perubahan file AI:
 * - Laporan Review AI otomatis sebelum kode diterapkan:
 *   rangkuman kerja, dampak penerapan, progres rencana (%), serta peringatan halu/melenceng.
 * - Keputusan user per file: Setujui & Terapkan, Tolak (tidak akan diproses), atau Perbaiki AI.
 * - File yang sudah berhasil diterapkan dipindahkan ke panel Arsip ringkas (dibuka lewat modal
 *   lengkap dengan tombol Analisa Arsip oleh Asisten AI).
 */
import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  Ban,
  Bot,
  CheckCircle2,
  Circle,
  FileDiff,
  KeyRound,
  Loader2,
  MessageSquare,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Square,
  ThumbsUp,
  X,
} from 'lucide-react';
import type {
  AIProviderConfig,
  AssistantAiAdvice,
  AssistantAiConfig,
  AssistantAiItemAdvice,
  AssistantAlignmentStatus,
  AssistantArchiveAudit,
  AssistantItemVerdict,
  AssistantResponseReview,
  AssistantResponseVerdict,
  OpenRouterKeyInfo,
  OpenRouterModel,
  ProposedFileEdit,
} from '../types';
import type {
  ProposedChangesSummary,
  TrackedChangeStatus,
  TrackedProposedChange,
} from '../lib/changesTracker';
import type { MainAiDigest } from '../lib/assistantDigest';
import { AppliedArchiveModal } from './AppliedArchiveModal';

type ChangeFilter = 'active' | 'pending' | 'failed' | 'rejected';

export interface AssistantAiPanelBinding {
  config: AssistantAiConfig;
  updateConfig: (patch: Partial<AssistantAiConfig>) => void;
  providers: AIProviderConfig[];
  configuredSecrets: string[];
  models: OpenRouterModel[];
  keyInfo: OpenRouterKeyInfo | null;
  isLoadingModels: boolean;
  onLoadModels: () => void;
  isTesting: boolean;
  testStatus: 'idle' | 'ok' | 'error';
  testMessage: string;
  canTestConnection: boolean;
  onTestConnection: () => void;
  isAnalyzing: boolean;
  onRunAnalysis: () => void;
  onStopAnalysis: () => void;
  advice: AssistantAiAdvice | null;
  onClearAdvice: () => void;
  error: string | null;
  latestDigest: MainAiDigest | null;
  responseReview: AssistantResponseReview | null;
  isReviewingResponse: boolean;
  responseReviewError: string | null;
  onRunResponseReview: () => void;
  onStopResponseReview: () => void;
  archiveAudit: AssistantArchiveAudit | null;
  isAuditingArchive: boolean;
  archiveAuditError: string | null;
  onRunArchiveAudit: () => void;
  onClearArchiveAudit: () => void;
  sessionTokens: number;
  effectiveLabel: string;
  effectiveModel: string;
  onOpenEngineSettings?: () => void;
}

export interface ChangesAssistantPanelProps {
  summary: ProposedChangesSummary;
  isStreaming: boolean;
  assistantAi: AssistantAiPanelBinding;
  onPreviewEdit: (edit: ProposedFileEdit) => void;
  onApplyEdit: (messageId: string, edit: ProposedFileEdit) => void;
  onApplyBatchItems: (items: Array<{ messageId: string; edit: ProposedFileEdit }>) => void;
  onRejectEdit: (messageId: string, editId: string) => void;
  onRestoreRejectedEdit: (messageId: string, editId: string) => void;
  onRequestAiFixPatch: (edit: ProposedFileEdit) => void;
  onRequestAiFixMultiplePatches: (edits: ProposedFileEdit[]) => void;
  onApprovePendingAction?: (prompt: string, targetFiles: string[]) => void;
  onJumpToChatEdit?: (msgId: string, editId: string) => void;
}

const STATUS_META: Record<
  Exclude<TrackedChangeStatus, 'applied'>,
  { label: string; badgeClass: string; rowBorderClass: string }
> = {
  pending: {
    label: 'Menunggu persetujuan',
    badgeClass:
      'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/70 dark:text-indigo-200 dark:border-indigo-800',
    rowBorderClass: 'border-slate-200 dark:border-slate-800',
  },
  partial: {
    label: 'Sebagian gagal',
    badgeClass:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800',
    rowBorderClass: 'border-amber-200 dark:border-amber-900',
  },
  failed: {
    label: 'Gagal',
    badgeClass:
      'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800',
    rowBorderClass: 'border-rose-200 dark:border-rose-900',
  },
  rejected: {
    label: 'Ditolak',
    badgeClass:
      'bg-slate-100 text-slate-600 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
    rowBorderClass: 'border-slate-200 bg-slate-50/60 opacity-85 dark:border-slate-800',
  },
};

const ALIGNMENT_META: Record<
  AssistantAlignmentStatus,
  { label: string; className: string }
> = {
  on_track: {
    label: 'Sesuai Rencana',
    className:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800',
  },
  partial_drift: {
    label: 'Agak Melenceng',
    className:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800',
  },
  hallucinating: {
    label: 'Terindikasi Halu',
    className:
      'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800',
  },
};

const VERDICT_META: Record<AssistantItemVerdict, { label: string; className: string }> = {
  approve: {
    label: 'Saran: Setujui',
    className:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800',
  },
  review: {
    label: 'Saran: Periksa',
    className:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800',
  },
  reject: {
    label: 'Saran: Tolak / Perbaiki',
    className:
      'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800',
  },
};

const RESPONSE_VERDICT_META: Record<AssistantResponseVerdict, { label: string; className: string }> = {
  proceed: {
    label: 'Aman Lanjut',
    className:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800',
  },
  caution: {
    label: 'Hati-hati',
    className:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800',
  },
  clarify: {
    label: 'Tunggu Konfirmasi',
    className:
      'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/70 dark:text-indigo-200 dark:border-indigo-800',
  },
  halt: {
    label: 'Hentikan / Cek',
    className:
      'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800',
  },
};

function getActionLabel(edit: ProposedFileEdit): { text: string; colorClass: string } {
  if (edit.action === 'delete') {
    return { text: 'HAPUS', colorClass: 'text-rose-600 dark:text-rose-400' };
  }
  if (edit.action === 'patch') {
    return {
      text: `PATCH · ${edit.patches?.length || 1}`,
      colorClass: 'text-indigo-600 dark:text-indigo-400',
    };
  }
  return { text: 'SIMPAN', colorClass: 'text-emerald-600 dark:text-emerald-400' };
}

function renderStatusIcon(status: Exclude<TrackedChangeStatus, 'applied'>) {
  if (status === 'rejected') {
    return <Ban className="h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" />;
  }
  if (status === 'partial') {
    return <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />;
  }
  if (status === 'failed') {
    return <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />;
  }
  return <Circle className="h-4 w-4 shrink-0 text-indigo-500 dark:text-indigo-400" />;
}

export function ChangesAssistantPanel({
  summary,
  isStreaming,
  assistantAi,
  onPreviewEdit,
  onApplyEdit,
  onApplyBatchItems,
  onRejectEdit,
  onRestoreRejectedEdit,
  onRequestAiFixPatch,
  onRequestAiFixMultiplePatches,
  onApprovePendingAction,
  onJumpToChatEdit,
}: ChangesAssistantPanelProps) {
  const [filter, setFilter] = useState<ChangeFilter>('active');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [sortByAiPriority, setSortByAiPriority] = useState(true);
  const [focusedOrder, setFocusedOrder] = useState<number | null>(null);
  const [showDigestPoints, setShowDigestPoints] = useState(false);

  const { advice, responseReview, latestDigest } = assistantAi;
  const failedTotal = summary.failedCount + summary.partialCount;

  const adviceByOrder = useMemo(() => {
    const map = new Map<number, AssistantAiItemAdvice>();
    if (advice?.items) {
      for (const item of advice.items) {
        map.set(item.order, item);
      }
    }
    return map;
  }, [advice]);

  const safeApprovedPendingItems = useMemo(() => {
    if (!advice) return [];
    return summary.pendingItems.filter(
      (item) => adviceByOrder.get(item.order)?.verdict === 'approve'
    );
  }, [advice, adviceByOrder, summary.pendingItems]);

  const filteredItems = useMemo<TrackedProposedChange[]>(() => {
    let base: TrackedProposedChange[];
    if (filter === 'pending') base = summary.pendingItems;
    else if (filter === 'failed') base = summary.failedItems;
    else if (filter === 'rejected') base = summary.rejectedItems;
    else base = summary.activeItems;

    if (sortByAiPriority && advice && advice.recommendedOrder.length > 0) {
      const rank = new Map<number, number>();
      advice.recommendedOrder.forEach((order, idx) => rank.set(order, idx));
      return [...base].sort((a, b) => {
        const ra = rank.has(a.order) ? rank.get(a.order)! : 999 + a.order;
        const rb = rank.has(b.order) ? rank.get(b.order)! : 999 + b.order;
        return ra - rb;
      });
    }
    return base;
  }, [filter, summary, sortByAiPriority, advice]);

  const aiFocusItem = useMemo(() => {
    if (!advice?.nextFocusOrder) return null;
    const found = summary.unresolvedItems.find((i) => i.order === advice.nextFocusOrder);
    return found ?? null;
  }, [advice, summary.unresolvedItems]);

  const activeNextItem = aiFocusItem ?? summary.nextActionItem;
  const isAllHandled = summary.total > 0 && summary.unresolvedItems.length === 0;
  const isNextFailed =
    activeNextItem !== null &&
    (activeNextItem.status === 'failed' || activeNextItem.status === 'partial');

  const isCustomSource = assistantAi.config.providerSource === '__custom__';
  const shortModelLabel = assistantAi.effectiveModel
    ? assistantAi.effectiveModel.split('/').pop() || assistantAi.effectiveModel
    : 'Belum dipilih';

  const renderQuickSettings = () => (
    <div className="mt-2.5 space-y-2 rounded-lg border border-slate-200 bg-white p-2.5 text-[11.5px] dark:border-slate-800 dark:bg-slate-950">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-slate-800 dark:text-slate-100">
          Opsi Cepat Asisten AI
        </span>
        <button
          type="button"
          onClick={() => setSettingsOpen(false)}
          className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-700 dark:text-slate-300">
        <input
          type="checkbox"
          checked={assistantAi.config.autoReviewOnNewEdits}
          onChange={(e) => assistantAi.updateConfig({ autoReviewOnNewEdits: e.target.checked })}
          className="h-3.5 w-3.5 rounded border-slate-300 accent-indigo-600"
        />
        <span>Otomatis analisa ringkasan tiap jawaban AI utama &amp; usulan file</span>
      </label>
      <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-700 dark:text-slate-300">
        <input
          type="checkbox"
          checked={assistantAi.config.autoAnalyzeOnFailure}
          onChange={(e) => assistantAi.updateConfig({ autoAnalyzeOnFailure: e.target.checked })}
          className="h-3.5 w-3.5 rounded border-slate-300 accent-indigo-600"
        />
        <span>Otomatis review ulang saat ada patch gagal diterapkan</span>
      </label>
      {isCustomSource && (
        <div className="flex items-center gap-1.5 text-[10.5px] text-slate-500">
          <KeyRound className="h-3 w-3 shrink-0" />
          <span className="truncate">{assistantAi.effectiveLabel}</span>
        </div>
      )}
      {assistantAi.onOpenEngineSettings && (
        <button
          type="button"
          onClick={assistantAi.onOpenEngineSettings}
          className="w-full rounded-md border border-indigo-200 bg-indigo-50/70 px-2.5 py-1.5 text-[11px] font-semibold text-indigo-700 transition-colors hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-200"
        >
          Atur Provider, Secret &amp; Model di Pengaturan
        </button>
      )}
    </div>
  );

  const renderResponseReviewCard = (expanded: boolean) => {
    if (!responseReview && !assistantAi.isReviewingResponse) return null;
    const verdictMeta = responseReview ? RESPONSE_VERDICT_META[responseReview.verdict] : null;
    const pendingAct = latestDigest?.pendingAction ?? null;
    const hasConfirm = Boolean(responseReview?.confirmationPrompt || pendingAct);
    const savedPct =
      responseReview && responseReview.originalChars > responseReview.digestChars && responseReview.originalChars > 0
        ? Math.round((1 - responseReview.digestChars / responseReview.originalChars) * 100)
        : 0;

    return (
      <div className="space-y-2 rounded-lg border border-slate-200/90 bg-white/95 p-2.5 text-[11.5px] dark:border-slate-800 dark:bg-slate-900">
        {/* Status header */}
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-100">
              Analisa Jawaban AI Utama
            </span>
            {responseReview && (
              <span
                className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                  responseReview.mode === 'ai'
                    ? 'border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-200'
                    : 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {responseReview.mode === 'ai' ? 'AI Aktif' : 'Ringkas Lokal · 0 tok'}
              </span>
            )}
            {verdictMeta && (
              <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${verdictMeta.className}`}>
                {verdictMeta.label}
              </span>
            )}
          </div>
          {responseReview && savedPct >= 15 && (
            <span
              title="Payload dipadatkan dari jawaban panjang AI utama agar hemat token & fokus"
              className="font-mono text-[10px] text-slate-500 tabular-nums dark:text-slate-400"
            >
              {responseReview.originalChars.toLocaleString('id-ID')}→
              {responseReview.digestChars.toLocaleString('id-ID')} kar (-{savedPct}%)
            </span>
          )}
        </div>

        {assistantAi.isReviewingResponse && (
          <div className="flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50/70 px-2.5 py-2 text-[11.5px] text-indigo-800 dark:border-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-200">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
            <span>Membaca ringkasan jawaban AI utama ({shortModelLabel})...</span>
          </div>
        )}

        {assistantAi.responseReviewError && !assistantAi.isReviewingResponse && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50/70 px-2.5 py-1.5 text-[11px] text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300">
            <span className="min-w-0 flex-1">{assistantAi.responseReviewError}</span>
            <button
              type="button"
              onClick={assistantAi.onRunResponseReview}
              className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 font-semibold hover:bg-rose-100 dark:hover:bg-rose-950"
            >
              <RefreshCw className="h-3 w-3" /> Coba
            </button>
          </div>
        )}

        {responseReview && !assistantAi.isReviewingResponse && (
          <>
            {/* Peringatan halu / melenceng */}
            {responseReview.alignmentStatus !== 'on_track' && responseReview.hallucinationWarning && (
              <div
                className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 text-[11.5px] leading-snug ${
                  responseReview.alignmentStatus === 'hallucinating'
                    ? 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/70 dark:text-rose-200'
                    : 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/70 dark:text-amber-200'
                }`}
              >
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <strong className="block">
                    {responseReview.alignmentStatus === 'hallucinating'
                      ? 'Peringatan: jawaban AI utama terindikasi halu / salah arah'
                      : 'Catatan: periksa bagian ini sebelum melanjutkan'}
                  </strong>
                  <span>{responseReview.hallucinationWarning}</span>
                </div>
              </div>
            )}

            {/* Rangkuman & Rekomendasi */}
            <div className="space-y-1 text-slate-700 dark:text-slate-200">
              <p className="leading-snug">
                <strong className="text-slate-900 dark:text-white">Inti jawaban:</strong>{' '}
                {responseReview.summary}
              </p>
              <p className="leading-snug">
                <strong className="text-slate-900 dark:text-white">Saran asisten:</strong>{' '}
                {responseReview.recommendation}
              </p>
            </div>

            {/* Deteksi Konfirmasi Sebelum Menulis Kode */}
            {hasConfirm && (
              <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50/80 p-2.5 dark:border-amber-800 dark:bg-amber-950/40">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div className="min-w-0 flex-1">
                    <div className="text-[11px] font-semibold text-amber-900 dark:text-amber-100">
                      AI Utama Menunggu Konfirmasi Sebelum Lanjut
                    </div>
                    <p className="mt-0.5 text-[11px] leading-snug text-amber-800 dark:text-amber-200">
                      {responseReview.confirmationPrompt || pendingAct?.headline}
                    </p>
                  </div>
                </div>
                {pendingAct && pendingAct.targetFiles.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {pendingAct.targetFiles.map((f) => (
                      <span
                        key={f}
                        className="rounded border border-amber-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-amber-900 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200"
                      >
                        {f}
                      </span>
                    ))}
                  </div>
                )}
                {onApprovePendingAction && (responseReview.suggestedReply || pendingAct) && (
                  <button
                    type="button"
                    disabled={isStreaming}
                    onClick={() =>
                      onApprovePendingAction(
                        pendingAct?.suggestedPrompt || responseReview.suggestedReply,
                        pendingAct?.targetFiles || []
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[11.5px] font-semibold text-white transition-colors hover:bg-indigo-700 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Play className="h-3 w-3 fill-current" />
                    {pendingAct ? pendingAct.buttonLabel : 'Setujui & Lanjutkan'}
                  </button>
                )}
              </div>
            )}

            {/* Progres Rencana (%) — tampil di mode penuh (saat belum ada kartu review edit) */}
            {expanded && (
              <div className="space-y-1 rounded-md border border-slate-200 bg-slate-50/80 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    Progres dari rencana kerja
                  </span>
                  <span className="font-mono font-bold tabular-nums text-indigo-700 dark:text-indigo-300">
                    {responseReview.planProgressPct}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                  <div
                    className={`h-full transition-all ${
                      responseReview.alignmentStatus === 'hallucinating'
                        ? 'bg-rose-500'
                        : responseReview.planProgressPct >= 90
                        ? 'bg-emerald-500'
                        : 'bg-indigo-600'
                    }`}
                    style={{ width: `${responseReview.planProgressPct}%` }}
                  />
                </div>
                {responseReview.planProgressNote && (
                  <p className="text-[10.5px] leading-snug text-slate-500 dark:text-slate-400">
                    {responseReview.planProgressNote}
                  </p>
                )}
              </div>
            )}

            {/* Poin penting hasil perangkuman */}
            {responseReview.keyPoints.length > 0 && (
              <div>
                <button
                  type="button"
                  onClick={() => setShowDigestPoints((v) => !v)}
                  className="text-[10.5px] font-semibold text-indigo-700 hover:underline dark:text-indigo-300"
                >
                  {expanded || showDigestPoints
                    ? `Sembunyikan poin inti (${responseReview.keyPoints.length})`
                    : `Lihat ${responseReview.keyPoints.length} poin inti dari jawaban AI`}
                </button>
                {(expanded || showDigestPoints) && (
                  <ul className="mt-1.5 space-y-1 border-l-2 border-indigo-200 pl-2.5 text-[11px] leading-snug text-slate-600 dark:border-indigo-800 dark:text-slate-300">
                    {responseReview.keyPoints.map((pt, idx) => (
                      <li key={idx}>{pt}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* Ajakan konfigurasi/analisa bila masih mode lokal */}
            {responseReview.mode === 'local' && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[10.5px] text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
                <span>
                  {assistantAi.canTestConnection && assistantAi.effectiveModel
                    ? 'Klik Analisa AI untuk ulasan kritis & deteksi halu.'
                    : 'Provider/model Asisten AI belum siap — memakai ringkasan lokal 0 token.'}
                </span>
                {assistantAi.canTestConnection && assistantAi.effectiveModel ? (
                  <button
                    type="button"
                    onClick={assistantAi.onRunResponseReview}
                    className="inline-flex items-center gap-1 rounded bg-indigo-600 px-2 py-1 text-[10.5px] font-semibold text-white hover:bg-indigo-700 whitespace-nowrap"
                  >
                    <Sparkles className="h-2.5 w-2.5" />
                    Analisa AI
                  </button>
                ) : (
                  assistantAi.onOpenEngineSettings && (
                    <button
                      type="button"
                      onClick={assistantAi.onOpenEngineSettings}
                      className="inline-flex items-center gap-1 rounded border border-indigo-300 bg-white px-2 py-1 text-[10.5px] font-semibold text-indigo-700 hover:bg-indigo-50 dark:border-indigo-700 dark:bg-slate-900 dark:text-indigo-200 whitespace-nowrap"
                    >
                      <SlidersHorizontal className="h-2.5 w-2.5" />
                      Atur AI
                    </button>
                  )
                )}
              </div>
            )}
          </>
        )}
      </div>
    );
  };

  if (summary.total === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3">
        {/* Kartu Asisten selalu aktif membaca jawaban AI utama meskipun belum ada edit file */}
        <div
          className={`rounded-xl border p-3 shadow-xs ${
            responseReview?.alignmentStatus === 'hallucinating'
              ? 'border-rose-300 bg-rose-50/80 dark:border-rose-800 dark:bg-rose-950/50'
              : responseReview?.alignmentStatus === 'partial_drift' ||
                responseReview?.kind === 'confirmation'
              ? 'border-amber-300 bg-amber-50/70 dark:border-amber-800 dark:bg-amber-950/40'
              : 'border-indigo-200 bg-indigo-50/60 dark:border-indigo-900 dark:bg-indigo-950/40'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white">
                <Bot className="h-3.5 w-3.5" />
              </span>
              <span className="text-[12.5px] font-semibold text-slate-900 dark:text-white">
                Asisten Koding
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {assistantAi.isReviewingResponse ? (
                <button
                  type="button"
                  onClick={assistantAi.onStopResponseReview}
                  className="inline-flex items-center gap-1 rounded-md border border-rose-300 bg-white px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-200 whitespace-nowrap"
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                  Batal
                </button>
              ) : latestDigest ? (
                <button
                  type="button"
                  onClick={assistantAi.onRunResponseReview}
                  className="inline-flex items-center gap-1 rounded-md border border-indigo-300 bg-white px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50 dark:border-indigo-700 dark:bg-slate-900 dark:text-indigo-200 whitespace-nowrap"
                >
                  <Sparkles className="h-3 w-3" />
                  {responseReview?.mode === 'ai' ? 'Analisa Ulang' : 'Analisa AI'}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setSettingsOpen((v) => !v)}
                title="Opsi Asisten AI"
                className={`inline-flex h-7 w-7 items-center justify-center rounded-md border transition-colors ${
                  settingsOpen
                    ? 'border-indigo-500 bg-indigo-600 text-white'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="mt-1.5 flex items-center justify-between gap-2 text-[10.5px] text-slate-500 dark:text-slate-400">
            <span className="truncate font-mono" title={assistantAi.effectiveLabel}>
              {shortModelLabel}
              {assistantAi.config.autoReviewOnNewEdits ? ' · auto-analisa' : ' · manual'}
              {assistantAi.sessionTokens > 0 && (
                <span className="ml-1.5 tabular-nums">
                  · {assistantAi.sessionTokens.toLocaleString('id-ID')} tok
                </span>
              )}
            </span>
          </div>

          {settingsOpen && renderQuickSettings()}

          <div className="mt-2.5">
            {isStreaming ? (
              <div className="flex items-center gap-2 rounded-lg border border-indigo-200 bg-white/90 px-2.5 py-2 text-[11.5px] text-indigo-800 dark:border-indigo-800 dark:bg-slate-900 dark:text-indigo-200">
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                <span>Menunggu AI utama selesai menjawab untuk dirangkum &amp; dianalisa...</span>
              </div>
            ) : responseReview || assistantAi.isReviewingResponse ? (
              renderResponseReviewCard(true)
            ) : (
              <div className="rounded-lg border border-slate-200 bg-white/90 p-3 text-center dark:border-slate-800 dark:bg-slate-900">
                <p className="text-[12px] font-medium text-slate-700 dark:text-slate-200">
                  Siap membaca jawaban AI utama
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  Kirim ide atau pertanyaan di chat. Begitu AI utama selesai menjawab, Asisten
                  Koding otomatis merangkum inti jawaban, mendeteksi konfirmasi sebelum menulis
                  kode, dan mengecek apakah arah AI sudah tepat.
                </p>
                {assistantAi.onOpenEngineSettings && (
                  <button
                    type="button"
                    onClick={assistantAi.onOpenEngineSettings}
                    className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    <SlidersHorizontal className="h-3 w-3" />
                    Atur Provider Asisten AI
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Bagian Atas: Kartu Asisten Koding Reviewer */}
      <div className="max-h-[55%] overflow-y-auto border-b border-slate-200 bg-slate-50/90 p-3 dark:border-slate-800 dark:bg-slate-950/70">
        <div
          className={`rounded-xl border p-3 shadow-xs ${
            advice?.alignmentStatus === 'hallucinating'
              ? 'border-rose-300 bg-rose-50/80 dark:border-rose-800 dark:bg-rose-950/50'
              : advice?.alignmentStatus === 'partial_drift'
              ? 'border-amber-300 bg-amber-50/80 dark:border-amber-800 dark:bg-amber-950/40'
              : isAllHandled
              ? 'border-emerald-200 bg-emerald-50/70 dark:border-emerald-900 dark:bg-emerald-950/40'
              : isNextFailed
              ? 'border-rose-200 bg-rose-50/70 dark:border-rose-900 dark:bg-rose-950/40'
              : 'border-indigo-200 bg-indigo-50/70 dark:border-indigo-900 dark:bg-indigo-950/40'
          }`}
        >
          {/* Judul + Tombol Review AI */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span
                className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ${
                  advice?.alignmentStatus === 'hallucinating' || isNextFailed
                    ? 'bg-rose-600 text-white'
                    : isAllHandled
                    ? 'bg-emerald-600 text-white'
                    : 'bg-indigo-600 text-white'
                }`}
              >
                <Bot className="h-3.5 w-3.5" />
              </span>
              <span className="text-[12.5px] font-semibold text-slate-900 dark:text-white">
                Asisten Koding
              </span>
              {advice && (
                <span
                  className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                    ALIGNMENT_META[advice.alignmentStatus].className
                  }`}
                >
                  {ALIGNMENT_META[advice.alignmentStatus].label}
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {assistantAi.isAnalyzing ? (
                <button
                  type="button"
                  onClick={assistantAi.onStopAnalysis}
                  className="inline-flex items-center gap-1 rounded-md border border-rose-300 bg-white px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-200 whitespace-nowrap"
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                  Batal
                </button>
              ) : (
                <button
                  type="button"
                  onClick={assistantAi.onRunAnalysis}
                  title={`Review perubahan memakai ${assistantAi.effectiveLabel} (${shortModelLabel})`}
                  className="inline-flex items-center gap-1 rounded-md border border-indigo-300 bg-white px-2 py-1 text-[11px] font-semibold text-indigo-700 transition-colors hover:bg-indigo-50 dark:border-indigo-700 dark:bg-slate-900 dark:text-indigo-200 whitespace-nowrap"
                >
                  <Sparkles className="h-3 w-3" />
                  {advice ? 'Review Ulang' : 'Review AI'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setSettingsOpen((v) => !v)}
                title="Opsi Asisten AI"
                className={`inline-flex h-7 w-7 items-center justify-center rounded-md border transition-colors ${
                  settingsOpen
                    ? 'border-indigo-500 bg-indigo-600 text-white'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="mt-1.5 flex items-center justify-between gap-2 text-[10.5px] text-slate-500 dark:text-slate-400">
            <span className="truncate font-mono" title={assistantAi.effectiveLabel}>
              {shortModelLabel}
              {assistantAi.config.autoReviewOnNewEdits ? ' · auto-review' : ' · manual'}
              {assistantAi.sessionTokens > 0 && (
                <span className="ml-1.5 tabular-nums">
                  · {assistantAi.sessionTokens.toLocaleString('id-ID')} tok
                </span>
              )}
            </span>
            <span className="shrink-0 font-mono font-semibold tabular-nums">
              {summary.appliedCount} arsip · {summary.unresolvedItems.length} aktif
              {summary.rejectedCount > 0 ? ` · ${summary.rejectedCount} tolak` : ''}
            </span>
          </div>

          {settingsOpen && renderQuickSettings()}

          {assistantAi.isAnalyzing && (
            <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-indigo-200 bg-white/90 px-2.5 py-2 text-[11.5px] text-indigo-800 dark:border-indigo-800 dark:bg-slate-900 dark:text-indigo-200">
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
              <span>Memeriksa rangkuman, dampak, progres &amp; potensi halu ({shortModelLabel})...</span>
            </div>
          )}

          {assistantAi.error && !assistantAi.isAnalyzing && (
            <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-white/90 px-2.5 py-1.5 text-[11px] text-rose-700 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-300">
              <span className="min-w-0 flex-1">{assistantAi.error}</span>
              <button
                type="button"
                onClick={assistantAi.onRunAnalysis}
                className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 font-semibold hover:bg-rose-50 dark:hover:bg-rose-950"
              >
                <RefreshCw className="h-3 w-3" /> Coba
              </button>
            </div>
          )}

          {/* Ringkasan & Konfirmasi Jawaban AI Utama (tampil bila belum ada laporan edit atau jawaban terakhir berupa teks/konfirmasi) */}
          {!assistantAi.isAnalyzing &&
            (responseReview || assistantAi.isReviewingResponse) &&
            (!advice || latestDigest?.proposedEditCount === 0) && (
              <div className="mt-2.5">{renderResponseReviewCard(false)}</div>
            )}

          {/* LAPORAN REVIEW AI (sebelum diterapkan) */}
          {advice && !assistantAi.isAnalyzing && (
            <div className="mt-2.5 space-y-2 rounded-lg border border-slate-200/90 bg-white/95 p-2.5 text-[11.5px] dark:border-slate-800 dark:bg-slate-900">
              {/* Peringatan Halu / Melenceng */}
              {advice.alignmentStatus !== 'on_track' && advice.hallucinationWarning && (
                <div
                  className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 text-[11.5px] leading-snug ${
                    advice.alignmentStatus === 'hallucinating'
                      ? 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/70 dark:text-rose-200'
                      : 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/70 dark:text-amber-200'
                  }`}
                >
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <strong className="block">
                      {advice.alignmentStatus === 'hallucinating'
                        ? 'Peringatan: AI koding terindikasi melenceng / halu'
                        : 'Catatan: sebagian perubahan perlu dicek ulang'}
                    </strong>
                    <span>{advice.hallucinationWarning}</span>
                  </div>
                </div>
              )}

              {/* Rangkuman kerja & Dampak */}
              <div className="space-y-1 text-slate-700 dark:text-slate-200">
                <p className="leading-snug">
                  <strong className="text-slate-900 dark:text-white">Rangkuman kerja:</strong>{' '}
                  {advice.workSummary}
                </p>
                <p className="leading-snug">
                  <strong className="text-slate-900 dark:text-white">Dampak penerapan:</strong>{' '}
                  {advice.impactSummary}
                </p>
              </div>

              {/* Estimasi Progres Rencana Kerja (%) */}
              <div className="space-y-1 rounded-md border border-slate-200 bg-slate-50/80 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    Progres dari rencana kerja
                  </span>
                  <span className="font-mono font-bold tabular-nums text-indigo-700 dark:text-indigo-300">
                    {advice.planProgressPct}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                  <div
                    className={`h-full transition-all ${
                      advice.alignmentStatus === 'hallucinating'
                        ? 'bg-rose-500'
                        : advice.planProgressPct >= 90
                        ? 'bg-emerald-500'
                        : 'bg-indigo-600'
                    }`}
                    style={{ width: `${advice.planProgressPct}%` }}
                  />
                </div>
                {advice.planProgressNote && (
                  <p className="text-[10.5px] leading-snug text-slate-500 dark:text-slate-400">
                    {advice.planProgressNote}
                  </p>
                )}
              </div>

              {/* Prioritas urutan */}
              {advice.recommendedOrder.length > 0 && (
                <div className="flex flex-wrap items-center gap-1 pt-0.5">
                  <span className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                    Urutan:
                  </span>
                  {advice.recommendedOrder.map((order, idx) => {
                    const target = summary.items.find((i) => i.order === order);
                    const done = target?.status === 'applied';
                    const rejected = target?.status === 'rejected';
                    return (
                      <span key={order} className="inline-flex items-center gap-1">
                        {idx > 0 && <ArrowRight className="h-2.5 w-2.5 text-slate-400" />}
                        <button
                          type="button"
                          onClick={() => {
                            setFocusedOrder(order);
                            setFilter(rejected ? 'rejected' : 'active');
                            const el = document.getElementById(`tracked-change-${order}`);
                            el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                          }}
                          className={`rounded px-1.5 py-0.5 font-mono text-[10.5px] font-semibold ${
                            done
                              ? 'bg-emerald-50 text-emerald-700 line-through dark:bg-emerald-950/60 dark:text-emerald-300'
                              : rejected
                              ? 'bg-slate-100 text-slate-500 line-through dark:bg-slate-800 dark:text-slate-400'
                              : target?.status === 'failed' || target?.status === 'partial'
                              ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-200'
                              : 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-200'
                          }`}
                        >
                          #{order}
                        </button>
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Tombol Keputusan Cepat untuk langkah aktif berikutnya */}
          {activeNextItem && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {activeNextItem.status === 'pending' ? (
                <>
                  <button
                    type="button"
                    onClick={() => onApplyEdit(activeNextItem.msgId, activeNextItem.edit)}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-[11.5px] font-semibold text-white hover:bg-indigo-700 dark:hover:bg-indigo-500 whitespace-nowrap"
                  >
                    <Play className="h-3 w-3" />
                    Setujui &amp; Terapkan #{activeNextItem.order}
                  </button>
                  {safeApprovedPendingItems.length > 1 && (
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
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11.5px] font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
                    >
                      <ThumbsUp className="h-3 w-3" />
                      Setujui Aman ({safeApprovedPendingItems.length})
                    </button>
                  )}
                  {summary.pendingItems.length > 1 &&
                    safeApprovedPendingItems.length !== summary.pendingItems.length && (
                      <button
                        type="button"
                        onClick={() =>
                          onApplyBatchItems(
                            summary.pendingItems.map((i) => ({
                              messageId: i.msgId,
                              edit: i.edit,
                            }))
                          )
                        }
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap"
                      >
                        Terapkan Semua ({summary.pendingItems.length})
                      </button>
                    )}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={isStreaming}
                    onClick={() => onRequestAiFixPatch(activeNextItem.edit)}
                    className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-[11.5px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Sparkles className="h-3 w-3" />
                    Perbaiki #{activeNextItem.order} dengan AI
                  </button>
                  {summary.failedItems.length > 1 && (
                    <button
                      type="button"
                      disabled={isStreaming}
                      onClick={() =>
                        onRequestAiFixMultiplePatches(summary.failedItems.map((i) => i.edit))
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-200 whitespace-nowrap"
                    >
                      <Sparkles className="h-3 w-3" />
                      Perbaiki Semua ({summary.failedItems.length})
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {/* Filter status antrean aktif */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: 'active', label: `Aktif (${summary.activeItems.length})` },
                { id: 'pending', label: `Menunggu (${summary.pendingCount})` },
                { id: 'failed', label: `Gagal (${failedTotal})` },
                { id: 'rejected', label: `Ditolak (${summary.rejectedCount})` },
              ] as Array<{ id: ChangeFilter; label: string }>
            ).map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setFilter(chip.id)}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  filter === chip.id
                    ? 'bg-slate-900 text-white dark:bg-indigo-600 dark:text-white'
                    : 'bg-white text-slate-600 hover:bg-slate-100 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>
          {advice && advice.recommendedOrder.length > 0 && (
            <button
              type="button"
              onClick={() => setSortByAiPriority((v) => !v)}
              className="rounded-md border border-indigo-200 bg-white px-2 py-1 text-[10.5px] font-medium text-indigo-700 hover:bg-indigo-50 dark:border-indigo-800 dark:bg-slate-900 dark:text-indigo-200 whitespace-nowrap"
            >
              Urut: {sortByAiPriority ? 'Prioritas AI' : 'Asli'}
            </button>
          )}
        </div>
      </div>

      {/* Daftar Antrean Aktif (file yang sudah diterapkan masuk ke Arsip) */}
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-white p-3 dark:bg-slate-900">
        {filteredItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-8 text-center">
            {isAllHandled && filter === 'active' ? (
              <>
                <CheckCircle2 className="h-7 w-7 text-emerald-500" />
                <p className="mt-2 text-[12.5px] font-semibold text-slate-700 dark:text-slate-200">
                  Tidak ada antrean perubahan aktif
                </p>
                <p className="mt-0.5 text-[11.5px] text-slate-500 dark:text-slate-400">
                  {summary.appliedCount} file berhasil diterapkan (lihat di Arsip Perbaikan di
                  bawah)
                  {summary.rejectedCount > 0 ? `, ${summary.rejectedCount} file ditolak.` : '.'}
                </p>
              </>
            ) : (
              <p className="text-[12px] text-slate-400">Tidak ada file pada filter ini.</p>
            )}
          </div>
        ) : (
          filteredItems.map((item) => {
            if (item.status === 'applied') return null;
            const meta = STATUS_META[item.status];
            const action = getActionLabel(item.edit);
            const isNext = activeNextItem?.edit.id === item.edit.id;
            const isFocused = focusedOrder === item.order;
            const isFailedOrPartial = item.status === 'failed' || item.status === 'partial';
            const itemAdvice = adviceByOrder.get(item.order);
            const verdictMeta = itemAdvice ? VERDICT_META[itemAdvice.verdict] : null;

            return (
              <div
                key={`${item.order}-${item.edit.path}`}
                id={`tracked-change-${item.order}`}
                className={`rounded-xl border p-2.5 transition-colors ${meta.rowBorderClass} ${
                  isFocused
                    ? 'bg-amber-50/60 ring-1 ring-inset ring-amber-400 dark:bg-amber-950/30 dark:ring-amber-600'
                    : isNext
                    ? 'bg-indigo-50/40 ring-1 ring-inset ring-indigo-300 dark:bg-indigo-950/25 dark:ring-indigo-700'
                    : 'bg-white dark:bg-slate-950'
                }`}
              >
                <div className="flex items-start gap-2">
                  <div className="mt-0.5">{renderStatusIcon(item.status)}</div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-[10.5px] font-bold tabular-nums text-slate-500 dark:text-slate-400">
                        #{item.order}
                      </span>
                      <span className={`font-mono text-[10px] font-semibold ${action.colorClass}`}>
                        {action.text}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                      {verdictMeta && item.status !== 'rejected' && (
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${verdictMeta.className}`}
                        >
                          {verdictMeta.label}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 break-all font-mono text-[12px] font-medium text-slate-900 dark:text-slate-100">
                      {item.edit.path}
                    </div>
                    {itemAdvice && item.status !== 'rejected' && (
                      <p className="mt-1 flex items-start gap-1 text-[11px] leading-snug text-indigo-700 dark:text-indigo-300">
                        <Sparkles className="mt-0.5 h-3 w-3 shrink-0" />
                        <span>{itemAdvice.tip}</span>
                      </p>
                    )}
                    {item.edit.applyError && isFailedOrPartial && (
                      <p className="mt-1 text-[11px] leading-snug text-rose-700 dark:text-rose-300">
                        {item.edit.applyError}
                      </p>
                    )}
                    {item.status === 'partial' && (
                      <p className="mt-0.5 text-[11px] text-amber-700 dark:text-amber-300">
                        {item.edit.appliedPatchCount ?? 0} blok cocok,{' '}
                        {item.edit.failedPatchCount ?? 0} blok gagal diterapkan.
                      </p>
                    )}
                  </div>
                </div>

                <div className="mt-2 flex flex-wrap items-center justify-end gap-1.5 border-t border-slate-100 pt-2 dark:border-slate-800/80">
                  {onJumpToChatEdit && (
                    <button
                      type="button"
                      onClick={() => onJumpToChatEdit(item.msgId, item.edit.id)}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <MessageSquare className="h-3 w-3" />
                      Chat
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onPreviewEdit(item.edit)}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-indigo-950 whitespace-nowrap"
                  >
                    <FileDiff className="h-3 w-3" />
                    Diff
                  </button>

                  {item.status === 'rejected' ? (
                    <button
                      type="button"
                      onClick={() => onRestoreRejectedEdit(item.msgId, item.edit.id)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Buka Kembali
                    </button>
                  ) : (
                    <>
                      {item.status === 'pending' && (
                        <button
                          type="button"
                          onClick={() => onRejectEdit(item.msgId, item.edit.id)}
                          title="Tolak usulan ini — file tidak akan diterapkan ke proyek"
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-rose-800 dark:hover:text-rose-300 whitespace-nowrap"
                        >
                          <Ban className="h-3 w-3" />
                          Tolak
                        </button>
                      )}
                      {isFailedOrPartial && (
                        <button
                          type="button"
                          disabled={isStreaming}
                          onClick={() => onRequestAiFixPatch(item.edit)}
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium disabled:opacity-50 whitespace-nowrap ${
                            item.status === 'partial'
                              ? 'border-amber-300 bg-white text-amber-800 hover:bg-amber-50 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200'
                              : 'border-rose-300 bg-white text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-200'
                          }`}
                        >
                          <Sparkles className="h-3 w-3" />
                          Perbaiki AI
                        </button>
                      )}
                      {item.status !== 'partial' && (
                        <button
                          type="button"
                          onClick={() => onApplyEdit(item.msgId, item.edit)}
                          className="rounded-md bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700 dark:hover:bg-indigo-500 whitespace-nowrap"
                        >
                          {item.status === 'failed' ? 'Coba Lagi' : 'Setujui & Terapkan'}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Panel Arsip Perbaikan Ringkas — klik untuk membuka modal + analisa AI */}
      <div className="shrink-0 border-t border-slate-200 bg-slate-50/90 px-3 py-2 dark:border-slate-800 dark:bg-slate-950/80">
        <button
          type="button"
          onClick={() => setArchiveOpen(true)}
          className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[12px] font-medium text-slate-700 transition-colors hover:border-emerald-300 hover:bg-emerald-50/60 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-emerald-800 dark:hover:bg-emerald-950/40"
        >
          <span className="inline-flex items-center gap-2">
            <Archive className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>Arsip Perbaikan Diterapkan</span>
            <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
              {summary.appliedCount}
            </span>
          </span>
          <span className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
            Buka Modal →
          </span>
        </button>
      </div>

      <AppliedArchiveModal
        open={archiveOpen}
        onClose={() => setArchiveOpen(false)}
        appliedItems={summary.appliedItems}
        audit={assistantAi.archiveAudit}
        isAuditing={assistantAi.isAuditingArchive}
        auditError={assistantAi.archiveAuditError}
        onRunAudit={assistantAi.onRunArchiveAudit}
        onClearAudit={assistantAi.onClearArchiveAudit}
        effectiveModelLabel={`${assistantAi.effectiveLabel} (${shortModelLabel})`}
        onPreviewEdit={onPreviewEdit}
        onJumpToChatEdit={onJumpToChatEdit}
      />
    </div>
  );
}
