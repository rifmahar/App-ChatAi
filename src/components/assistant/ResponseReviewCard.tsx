/**
 * ResponseReviewCard — kartu "Analisa Jawaban AI Utama":
 * verdict, peringatan halu, inti jawaban, deteksi konfirmasi sebelum menulis kode,
 * progres rencana, dan poin inti hasil perangkuman.
 */
import { useState } from 'react';
import {
  AlertTriangle,
  CornerDownLeft,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import type { AssistantResponseReview } from '../../types';
import type { MainAiDigest } from '../../lib/assistantDigest';
import { RESPONSE_VERDICT_META } from './assistantShared';
import type { AssistantAiPanelBinding } from './assistantTypes';

interface ResponseReviewCardProps {
  assistantAi: AssistantAiPanelBinding;
  responseReview: AssistantResponseReview | null;
  latestDigest: MainAiDigest | null;
  isStreaming: boolean;
  /** Mode penuh (progres & poin inti selalu terlihat) vs ringkas. */
  expanded: boolean;
  /** Progres AKTUAL antrean (0-100) dari panel — menggantikan estimasi hardcoded mode lokal. */
  actualProgressPct?: number;
  onApprovePendingAction?: (prompt: string, targetFiles: string[]) => void;
  /**
   * Mengirim saran asisten ke kotak chat AI utama. Hanya aktif untuk review
   * mode 'ai' — saran mode lokal adalah template aturan, bukan opini AI, sehingga
   * sengaja tidak ditawarkan agar tidak menyesatkan.
   */
  onSendPromptToMainChat?: (prompt: string) => void;
}

export function ResponseReviewCard({
  assistantAi,
  responseReview,
  latestDigest,
  isStreaming,
  expanded,
  actualProgressPct,
  onApprovePendingAction,
  onSendPromptToMainChat,
}: ResponseReviewCardProps) {
  const [showDigestPoints, setShowDigestPoints] = useState(false);

  if (!responseReview && !assistantAi.isReviewingResponse) return null;
  const verdictMeta = responseReview ? RESPONSE_VERDICT_META[responseReview.verdict] : null;
  const pendingAct = latestDigest?.pendingAction ?? null;
  const hasConfirm = Boolean(responseReview?.confirmationPrompt || pendingAct);
  const savedPct =
    responseReview &&
    responseReview.originalChars > responseReview.digestChars &&
    responseReview.originalChars > 0
      ? Math.round((1 - responseReview.digestChars / responseReview.originalChars) * 100)
      : 0;
  // Mode lokal: pakai progres AKTUAL antrean, bukan estimasi hardcoded (60/25/40)
  // dari assistantDigest — agar persentase tidak "mentok" di angka tebakan.
  const progressPct =
    responseReview && responseReview.mode === 'local' && typeof actualProgressPct === 'number'
      ? actualProgressPct
      : (responseReview?.planProgressPct ?? 0);
  const shortModelLabel = assistantAi.effectiveModel
    ? assistantAi.effectiveModel.split('/').pop() || assistantAi.effectiveModel
    : 'Belum dipilih';
  // Saran hanya boleh dikirim bila benar-benar keluaran AI (bukan template lokal).
  const sendableRecommendation =
    Boolean(onSendPromptToMainChat) &&
    !isStreaming &&
    responseReview?.mode === 'ai' &&
    Boolean(responseReview.recommendation.trim());

  const handleSendRecommendation = (): void => {
    if (!onSendPromptToMainChat || !responseReview) return;
    const contextLine = latestDigest?.headline
      ? `Konteks jawaban AI utama: ${latestDigest.headline}`
      : '';
    const filesLine =
      latestDigest && latestDigest.mentionedFiles.length > 0
        ? `File terkait: ${latestDigest.mentionedFiles.join(', ')}`
        : '';
    onSendPromptToMainChat(
      [
        'Tindaklanjuti saran dari Asisten Koding berikut pada pekerjaan kita sekarang:',
        '',
        responseReview.recommendation.trim(),
        '',
        contextLine,
        filesLine,
        '',
        'Terapkan saran tersebut. Jika ada bagian yang kurang jelas, tanyakan dulu sebelum menulis kode.',
      ]
        .filter(Boolean)
        .join('\n')
    );
  };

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
              {responseReview.mode === 'ai' && (
                <span className="ml-1 align-middle text-[9.5px] font-semibold text-indigo-600 dark:text-indigo-300">
                  · dari {shortModelLabel}
                </span>
              )}
            </p>
            {sendableRecommendation && (
              <button
                type="button"
                onClick={handleSendRecommendation}
                title="Kirim saran ini ke kotak chat AI utama"
                className="inline-flex items-center gap-1 rounded border border-indigo-300 bg-white px-2 py-1 text-[10.5px] font-semibold text-indigo-700 transition-colors hover:bg-indigo-50 dark:border-indigo-700 dark:bg-slate-900 dark:text-indigo-200 dark:hover:bg-indigo-950/60"
              >
                <CornerDownLeft className="h-2.5 w-2.5" />
                Kirim saran ke AI utama
              </button>
            )}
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
                  {progressPct}%
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                    <div
                      className={`h-full transition-all ${
                        responseReview.alignmentStatus === 'hallucinating'
                          ? 'bg-rose-500'
                          : progressPct >= 90
                          ? 'bg-emerald-500'
                          : 'bg-indigo-600'
                      }`}
                      style={{ width: `${progressPct}%` }}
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
}