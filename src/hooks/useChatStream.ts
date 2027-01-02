/**
 * useChatStream — mengelola riwayat percakapan, streaming payload AI,
 * loop pembacaan file Sandbox (<read_file>), kelanjutan respons terpotong,
 * penyimpanan catatan memori Lv.3, serta penerapan edit penuh/parsial.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type {
  ChatImageAttachment,
  ChatMessage,
  FailedPatchBlockInfo,
  OpenRouterConfig,
  ProposedFileEdit,
  SettingsTab,
  WorkspaceFile,
} from '../types';
import {
  buildContinuationPayload,
  buildOpenRouterPayload,
  buildWorkspaceContextText,
  computeDynamicSandboxBudget,
  createCompactPayloadPreview,
  formatReadFileSlice,
  formatTokenCount,
  normalizeMemoryLevel,
  normalizeServerTimeoutSec,
  runWorkspaceCodeSearch,
  sendOpenRouterPayload,
  StreamPartialError,
} from '../lib/api';
import {
  buildFixFailedPatchPrompt,
  buildFixFailedPatchesBatchPrompt,
  extractMemoryNotes,
  extractProposedEdits,
  extractReadFileRequestsDetailed,
  extractSearchCodeRequests,
  getTruncationReason,
  stitchContinuedOutput,
} from '../lib/fileParser';
import { collectProposedChanges, type RightPanelTab } from '../lib/changesTracker';
import type { PushToastFn } from './useToasts';

/**
 * Tag <read_file ... /> dan <search_code ... /> adalah instruksi internal Sandbox.
 * Tag ini tidak boleh tampil mentah di UI, jadi dibersihkan dari konten final.
 */
const SANDBOX_TOOL_TAG_RE =
  /<(?:read_file|search_code)\b[^>]*\/?>(?:[\s\S]*?<\/(?:read_file|search_code)>)?/gi;
const stripSandboxToolTags = (text: string): string => text.replace(SANDBOX_TOOL_TAG_RE, '');

const SANDBOX_LIMIT_NOTICE =
  'Model masih mencoba membaca file tambahan setelah batas putaran Sandbox tercapai. Persempit pencarian ke folder/file terkait atau naikkan batas Context Window di Pengaturan, lalu kirim ulang.';

/**
 * RESUME OTOMATIS: jumlah maksimum percobaan lanjutan saat koneksi putus di
 * tengah stream (StreamPartialError). 0 berarti tanpa resume otomatis.
 */
const MAX_STREAM_RESUME_ATTEMPTS = 2;

/**
 * Bersihkan tag alat internal Sandbox dari konten yang ditampilkan ke UI. Dipakai di
 * jalur sukses MAUPUN jalur abort/error agar tag internal tidak pernah bocor.
 * Jika setelah dibersihkan konten menjadi kosong padahal semula ada tag alat,
 * tampilkan pesan penjelasan singkat.
 */
const toDisplayContent = (raw: string): string => {
  const stripped = stripSandboxToolTags(raw);
  if (stripped.trim()) return stripped;
  return stripped !== raw ? SANDBOX_LIMIT_NOTICE : stripped;
};

export interface ApplyWorkspaceEditResult {
  ok: boolean;
  error?: string;
  appliedPatches?: number;
  failedPatches?: number;
  failedBlocks?: FailedPatchBlockInfo[];
}

export interface UseChatStreamOptions {
  config: OpenRouterConfig;
  setConfig: Dispatch<SetStateAction<OpenRouterConfig>>;
  files: WorkspaceFile[];
  attachedPaths: string[];
  activeProviderId: string;
  activeConfigHasAuth: boolean;
  modelContextLimit?: number;
  setActiveFilePath?: (path: string | null) => void;
  setPreviewEdit: (edit: ProposedFileEdit | null) => void;
  applyEditToWorkspace: (edit: ProposedFileEdit) => ApplyWorkspaceEditResult;
  openSettings: (tab: SettingsTab) => void;
  onOpenEditorTab: (tab: RightPanelTab) => void;
  onSelectDiffFile: (path: string) => void;
  pushToast: PushToastFn;
}

export function useChatStream({
  config,
  setConfig,
  files,
  attachedPaths,
  activeProviderId,
  activeConfigHasAuth,
  modelContextLimit,
  setPreviewEdit,
  applyEditToWorkspace,
  openSettings,
  onOpenEditorTab,
  onSelectDiffFile,
  pushToast,
}: UseChatStreamOptions) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const messagesRef = useRef<ChatMessage[]>([]);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  const [chatInput, setChatInput] = useState('');
  const [chatImages, setChatImages] = useState<ChatImageAttachment[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  // Guard berbasis ref: mencegah pengiriman ganda (mis. Enter + klik, atau retry
  // beruntun) pada tick yang sama, sebelum state `isStreaming` sempat di-commit.
  const isStreamingRef = useRef(false);

  const commitMemoryNotesFromContent = (rawContent: string): {
    cleanContent: string;
    newlySavedNotes: string[];
  } => {
    const { cleanContent, notes } = extractMemoryNotes(rawContent);
    let newlySavedNotes: string[] = [];
    if (notes.length > 0 && normalizeMemoryLevel(config.contextMemoryLevel) === 3) {
      const existingLines = (config.projectMemory || '')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const existingLower = new Set(existingLines.map((l) => l.toLowerCase()));
      const additions = notes
        .map((n) => (n.startsWith('-') ? n : `- ${n}`))
        .filter((line) => !existingLower.has(line.toLowerCase()));
      if (additions.length > 0) {
        newlySavedNotes = additions.map((a) => a.replace(/^- /, ''));
        const combined = [...existingLines, ...additions].join('\n').slice(-4000);
        setConfig((prev) => ({ ...prev, projectMemory: combined }));
      }
    }
    return { cleanContent, newlySavedNotes };
  };

  // THROTTLE STREAMING: buffer delta chunk lalu flush maksimal sekali per 80ms.
  // Tanpa ini, setiap chunk jaringan memicu setMessages -> re-render seluruh
  // daftar pesan (termasuk re-parse markdown) puluhan kali per detik.
  const streamBufferRef = useRef({ assistantId: '', content: '', reasoning: '' });
  const streamFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flushStreamBuffer = useCallback((): void => {
    if (streamFlushTimerRef.current !== null) {
      clearTimeout(streamFlushTimerRef.current);
      streamFlushTimerRef.current = null;
    }
    const buf = streamBufferRef.current;
    if (!buf.assistantId || (!buf.content && !buf.reasoning)) return;
    const { assistantId, content, reasoning } = buf;
    streamBufferRef.current = { assistantId: '', content: '', reasoning: '' };
    setMessages((prev) =>
      prev.map((m) =>
        m.id === assistantId
          ? {
              ...m,
              content: content ? m.content + content : m.content,
              reasoningContent: reasoning
                ? (m.reasoningContent || '') + reasoning
                : m.reasoningContent,
            }
          : m
      )
    );
  }, []);

  const scheduleStreamFlush = useCallback(
    (assistantId: string): void => {
      const buf = streamBufferRef.current;
      if (buf.assistantId && buf.assistantId !== assistantId) {
        // Pesan baru mulai streaming — flush sisa buffer pesan sebelumnya dulu.
        flushStreamBuffer();
      }
      streamBufferRef.current.assistantId = assistantId;
      if (streamFlushTimerRef.current === null) {
        streamFlushTimerRef.current = setTimeout(flushStreamBuffer, 80);
      }
    },
    [flushStreamBuffer]
  );

  // Helper: Streaming dengan resume otomatis saat koneksi terputus (StreamPartialError).
  // Jaminan anti-hilang & anti-duplikasi:
  // 1. err.partialContent dari providerClient adalah konten PENUH putaran tersebut
  //    (superset dari delta di buffer throttle) — dijadikan sumber kebenaran tunggal.
  // 2. Buffer di-flush & konten pesan disinkronkan sebelum resume, sehingga delta
  //    percobaan berikutnya ter-append ke konten yang sudah lengkap.
  // 3. Sambungan antar-percobaan dijahit stitchContinuedOutput (dedup ekor), bukan
  //    konkatenasi mentah, dan truncated dievaluasi ulang dari hasil jahitan.
  // 4. Jika seluruh percobaan gagal, error akhir membawa gabungan seluruh percobaan
  //    agar handleStreamCatch menampilkan hasil lengkap, bukan potongan terakhir.
  const streamPayloadWithResume = async (
    assistantId: string,
    built: { payload: any; customHeaders: Record<string, string> },
    timeoutSec: number,
    resumeHistory: ChatMessage[],
    resumeAttachedPaths: string[],
    onChunk: (delta: string) => void,
    onReasoningDelta?: (delta: string) => void
  ): Promise<Awaited<ReturnType<typeof sendOpenRouterPayload>>> => {
    let attempt = 0; // jumlah resume yang sudah dilakukan
    let committedContent = ''; // konten otoritatif lintas percobaan
    let currentBuilt = built;
    while (true) {
      try {
        const result = await streamPayload(
          assistantId,
          currentBuilt,
          timeoutSec,
          onChunk,
          onReasoningDelta
        );
        if (attempt === 0) return result;
        // Putaran resume sukses: jahit konten parsial + potongan lanjutan jadi satu hasil utuh.
        const stitched = stitchContinuedOutput(committedContent, result.content);
        return {
          ...result,
          content: stitched,
          truncated:
            Boolean(result.truncated) ||
            getTruncationReason(stitched, result.finishReason) !== null,
        };
      } catch (err) {
        if (!(err instanceof StreamPartialError)) throw err;
        const errPartial = err.partialContent || '';
        if (!errPartial.trim()) throw err;
        const mergedPartial =
          attempt === 0 ? errPartial : stitchContinuedOutput(committedContent, errPartial);
        if (attempt >= MAX_STREAM_RESUME_ATTEMPTS) {
          // Resume gagal seluruhnya: lempar ulang error dengan konten gabungan
          // agar tidak ada potongan percobaan awal yang hilang dari UI.
          throw new StreamPartialError(err.message, {
            partialContent: mergedPartial,
            partialReasoning: err.partialReasoning,
            model: err.model,
            finishReason: err.finishReason,
            usage: err.usage,
          });
        }
        attempt++;
        committedContent = mergedPartial;
        // Sinkronkan UI: flush buffer throttle lalu tampilkan konten otoritatif,
        // sehingga delta percobaan berikutnya menempel tanpa celah maupun tumpang tindih.
        flushStreamBuffer();
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, content: committedContent } : m))
        );
        pushToast({
          type: 'info',
          title: 'Koneksi terputus — melanjutkan otomatis',
          detail: `Percobaan resume ${attempt}/${MAX_STREAM_RESUME_ATTEMPTS}. Konten yang sudah diterima dipertahankan.`,
        });
        const resumed = buildContinuationPayload(
          config,
          resumeHistory,
          committedContent,
          files,
          resumeAttachedPaths
        );
        if (resumed.error) throw err;
        currentBuilt = resumed;
      }
    }
  };

  // Helper: Eksekusi streaming payload ke provider
  const streamPayload = async (
    assistantId: string,
    built: { payload: any; customHeaders: Record<string, string> },
    timeoutSec: number,
    onChunk: (delta: string) => void,
    onReasoningDelta?: (delta: string) => void
  ): Promise<Awaited<ReturnType<typeof sendOpenRouterPayload>>> => {
    // Ambil controller sekali di awal: bila streaming sudah dihentikan
    // (abortRef.current === null), lempar error yang jelas alih-alih TypeError
    // dari non-null assertion `abortRef.current!` di tengah alur async.
    const controller = abortRef.current;
    if (!controller) {
      throw new Error('Streaming sudah dihentikan sebelum dimulai.');
    }
    return sendOpenRouterPayload(
      config.apiKey.trim(),
      config.endpoint,
      built.payload,
      built.customHeaders,
      {
        signal: controller.signal,
        onReasoning: (delta) => {
          if (onReasoningDelta) {
            onReasoningDelta(delta);
            return;
          }
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? { ...m, reasoningContent: (m.reasoningContent || '') + delta }
                : m
            )
          );
        },
        onChunk,
      },
      config.secretEnvName,
      activeProviderId,
      timeoutSec
    );
  };

  // Helper: Proses hasil stream sukses
  const processStreamResult = (
    result: Awaited<ReturnType<typeof sendOpenRouterPayload>>,
    assistantId: string,
    opts: {
      baseContent?: string;
      prevAppliedKeys?: Set<string>;
      sandboxReadFiles?: string[];
      accumulatedReasoning?: string;
    }
  ) => {
    const { baseContent = '', prevAppliedKeys, sandboxReadFiles, accumulatedReasoning } = opts;
    // Flush buffer sebelum konten final ditimpa dari result.content agar tidak ada
    // delta tertunda yang ter-append setelahnya (risiko teks duplikat).
    flushStreamBuffer();
    const isContinuation = Boolean(baseContent);
    const finalRaw = isContinuation ? stitchContinuedOutput(baseContent, result.content) : result.content;
    const { cleanContent, newlySavedNotes } = commitMemoryNotesFromContent(finalRaw);
    const validWorkspacePaths = new Set(files.filter((f) => !f.deleted).map((f) => f.path));
    const proposedEdits = extractProposedEdits(cleanContent, validWorkspacePaths).map((e) =>
      prevAppliedKeys?.has(`${e.action}:${e.path}`) ? { ...e, applied: true } : e
    );
    // Bersihkan tag instruksi <read_file> agar tidak tampil sebagai teks mentah.
    const displayContent = toDisplayContent(cleanContent);
    // Pada mode lanjutan, result.content hanyalah potongan ekor (mis. penutup </file> atau ``` saja),
    // sehingga result.truncated dari chunk mentah sering false-positive. Evaluasi ulang dari
    // cleanContent yang sudah dijahit utuh + finishReason.
    const truncationReason = getTruncationReason(cleanContent, result.finishReason);
    const isTruncated = isContinuation
      ? truncationReason !== null
      : Boolean(result.truncated) || truncationReason !== null;
    const truncationLabelMap: Record<NonNullable<typeof truncationReason>, string> = {
      max_tokens: 'batas max output token',
      file: 'tag <file> belum ditutup dengan </file>',
      patch: 'tag <patch> belum ditutup dengan </patch>',
      search: 'tag <search> belum ditutup dengan </search>',
      replace: 'tag <replace> belum ditutup dengan </replace>',
      code_fence: 'blok kode markdown (```) belum ditutup',
    };
    const truncationDetail = isTruncated
      ? truncationReason
        ? isContinuation
          ? `Respons lanjutan masih belum selesai (${truncationLabelMap[truncationReason]}). Klik "Lanjutkan Respons" untuk menutupnya, atau "Sudah Lengkap" jika seluruh hasil sudah sesuai.`
          : `Respons terpotong karena ${truncationLabelMap[truncationReason]}.`
        : 'Respons terpotong karena batas max output token atau tag perubahan belum selesai.'
      : undefined;

    setMessages((prev) =>
      prev.map((m) =>
        m.id === assistantId
          ? {
              ...m,
              content: displayContent,
              reasoningContent:
                accumulatedReasoning && accumulatedReasoning.trim()
                  ? accumulatedReasoning
                  : result.reasoning
                  ? isContinuation
                    ? `${m.reasoningContent ? `${m.reasoningContent}\n` : ''}${result.reasoning}`
                    : result.reasoning
                  : m.reasoningContent,
              savedMemoryNotes:
                newlySavedNotes.length > 0
                  ? isContinuation
                    ? Array.from(new Set([...(m.savedMemoryNotes || []), ...newlySavedNotes]))
                    : newlySavedNotes
                  : m.savedMemoryNotes,
              model: result.model || m.model,
              finishReason: result.finishReason,
              truncated: isTruncated,
              error: false,
              errorDetail: truncationDetail,
              usage: result.usage || m.usage,
              proposedEdits,
              sandboxReadFiles:
                sandboxReadFiles && sandboxReadFiles.length > 0
                  ? sandboxReadFiles
                  : m.sandboxReadFiles,
            }
          : m
      )
    );
  };

  // Helper: Tangani error stream
  const handleStreamCatch = (
    err: unknown,
    assistantId: string,
    opts: {
      baseContent?: string;
      continuationBuffer?: string;
      prevAppliedKeys?: Set<string>;
      isContinuation?: boolean;
    }
  ) => {
    const { baseContent = '', continuationBuffer = '', prevAppliedKeys, isContinuation = false } = opts;
    // Pastikan seluruh delta yang sudah diterima masuk ke pesan sebelum status akhir di-set.
    flushStreamBuffer();
    const validWorkspacePaths = new Set(files.filter((f) => !f.deleted).map((f) => f.path));
    if (err instanceof Error && err.name === 'AbortError') {
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== assistantId) return m;
          if (isContinuation) {
            const merged = continuationBuffer
              ? stitchContinuedOutput(baseContent, continuationBuffer)
              : m.content;
            const partialEdits = extractProposedEdits(merged, validWorkspacePaths).map((e) =>
              prevAppliedKeys?.has(`${e.action}:${e.path}`) ? { ...e, applied: true } : e
            );
            return {
              ...m,
              content: toDisplayContent(merged),
              truncated: true,
              errorDetail: 'Lanjutan dihentikan sementara.',
              proposedEdits: partialEdits.length > 0 ? partialEdits : m.proposedEdits,
            };
          }
          if (!m.content.trim()) {
            return {
              ...m,
              error: true,
              content: 'Respons dihentikan sebelum model mengirimkan jawaban.',
            };
          }
          const partialEdits = extractProposedEdits(m.content, validWorkspacePaths);
          return {
            ...m,
            content: toDisplayContent(m.content),
            truncated: true,
            errorDetail: 'Streaming dihentikan sementara. Anda bisa melanjutkan bagian yang tersisa.',
            proposedEdits: partialEdits.length > 0 ? partialEdits : m.proposedEdits,
          };
        })
      );
      pushToast({ type: 'info', title: isContinuation ? 'Lanjutan dihentikan' : 'Streaming dihentikan' });
    } else {
      const errMsg =
        err instanceof Error
          ? err.message
          : 'Terjadi kesalahan saat mengirim payload ke provider.';
      const partialContent =
        err instanceof StreamPartialError ? err.partialContent : continuationBuffer;
      const merged = isContinuation
        ? stitchContinuedOutput(baseContent, partialContent)
        : partialContent;
      const partialEdits = extractProposedEdits(merged, validWorkspacePaths).map((e) =>
        prevAppliedKeys?.has(`${e.action}:${e.path}`) ? { ...e, applied: true } : e
      );

      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== assistantId) return m;
          if (!isContinuation && !m.content.trim() && !merged) {
            return { ...m, error: true, content: errMsg };
          }
          return {
            ...m,
            content: toDisplayContent(merged || m.content),
            reasoningContent:
              err instanceof StreamPartialError && err.partialReasoning
                ? m.reasoningContent && !m.reasoningContent.endsWith(err.partialReasoning)
                  ? `${m.reasoningContent}${err.partialReasoning}`
                  : m.reasoningContent || err.partialReasoning
                : m.reasoningContent,
            model: err instanceof StreamPartialError ? err.model || m.model : m.model,
            usage: err instanceof StreamPartialError ? err.usage || m.usage : m.usage,
            finishReason: err instanceof StreamPartialError ? err.finishReason : m.finishReason,
            error: true,
            truncated: true,
            errorDetail: errMsg,
            proposedEdits: partialEdits.length > 0 ? partialEdits : m.proposedEdits,
          };
        })
      );
    }
  };

  const handleSendMessage = async (
    overrideText?: string,
    baseHistory?: ChatMessage[],
    overrideAttachedPaths?: string[],
    overrideImages?: ChatImageAttachment[]
  ): Promise<void> => {
    const rawText = (overrideText ?? chatInput).trim();
    const effectiveImages =
      overrideImages ?? (overrideText === undefined ? chatImages : []);
    if ((!rawText && effectiveImages.length === 0) || isStreamingRef.current) return;

    const text = rawText || 'Tolong periksa tangkapan layar berikut.';

    if (!activeConfigHasAuth) {
      openSettings('openrouter');
      pushToast({
        type: 'info',
        title: `API Key ${config.providerName || 'Provider'} diperlukan`,
        detail: 'Isi API Key di Pengaturan lalu klik Simpan ke Sheet, atau tambahkan di Google Sheet global.',
      });
      return;
    }

    const historySnapshot = baseHistory ?? [...messages];
    const effectiveAttached = overrideAttachedPaths ?? attachedPaths;
    const timeoutSec = normalizeServerTimeoutSec(config.serverTimeoutSec);

    const built = buildOpenRouterPayload(
      config,
      historySnapshot,
      text,
      files,
      effectiveAttached,
      effectiveImages
    );
    if (built.error) {
      openSettings('openrouter');
      pushToast({ type: 'error', title: 'Payload tidak valid', detail: built.error });
      return;
    }

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: text,
      createdAt: Date.now(),
      // Metadata selalu mencerminkan lampiran efektif payload asli (tanpa bergantung
      // pada autoIncludeWorkspaceContext) agar Retry/Lanjutkan memakai konteks yang
      // sama — `??` pada pembacaan attachedFiles tidak menangani array kosong.
      attachedFiles: [...effectiveAttached],
      ...(effectiveImages.length > 0 ? { attachedImages: [...effectiveImages] } : {}),
    };

    const assistantId = `a-${Date.now()}`;
    const assistantMsg: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      reasoningContent: '',
      createdAt: Date.now(),
      model: String(built.payload.model || config.model),
      rawPayloadPreview: createCompactPayloadPreview(built.payload),
      retryPrompt: text,
    };

    setMessages([...historySnapshot, userMsg, assistantMsg]);
    if (overrideText === undefined) {
      setChatInput('');
    }
    if (overrideText === undefined && overrideImages === undefined) {
      setChatImages([]);
    }
    setIsStreaming(true);
    isStreamingRef.current = true;

    const controller = new AbortController();
    abortRef.current = controller;

    const validWorkspacePaths = new Set(files.filter((f) => !f.deleted).map((f) => f.path));
    const fileMap = new Map(files.filter((f) => !f.deleted).map((f) => [f.path, f]));
    const sandboxReadSet = new Set<string>();
    const sandboxFullReadSet = new Set<string>();
    const executedSearchKeys = new Set<string>();
    const executedSliceKeys = new Set<string>();
    const evidenceBlocks: string[] = [];
    let evidenceChars = 0;

    let workingAttached = [...effectiveAttached];
    let currentPromptText = text;
    let currentBuilt = built;
    let forceWrapUpNextRound = false;
    let accumulatedReasoning = '';
    let lastRoundLoadedLabel = '';

    const isSandboxBuilder = config.sandboxIndexMode !== false && config.mode === 'builder';
    const budget = computeDynamicSandboxBudget(config, modelContextLimit);
    const maxEvidenceChars = Math.min(180_000, Math.floor(budget.maxChars * 0.35));

    const appendEvidence = (block: string): boolean => {
      if (!block.trim()) return false;
      const addedLen = block.length + 2;
      if (evidenceChars + addedLen > maxEvidenceChars) {
        return false;
      }
      evidenceBlocks.push(block);
      evidenceChars += addedLen;
      return true;
    };

    try {
      const maxRounds = isSandboxBuilder ? budget.maxRounds : 1;
      let finalResult = null as Awaited<ReturnType<typeof sendOpenRouterPayload>> | null;

      for (let round = 0; round < maxRounds; round++) {
        if (round > 0) {
          currentBuilt = buildOpenRouterPayload(
            config,
            historySnapshot,
            currentPromptText,
            files,
            workingAttached,
            effectiveImages
          );
          if (currentBuilt.error) {
            throw new Error(currentBuilt.error);
          }
          const roundHeader = `--- Putaran ${round + 1}${
            lastRoundLoadedLabel ? ` · Membaca: ${lastRoundLoadedLabel}` : ''
          } ---`;
          accumulatedReasoning = accumulatedReasoning.trim()
            ? `${accumulatedReasoning.trimEnd()}\n\n${roundHeader}\n`
            : `${roundHeader}\n`;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    content: '',
                    // Pertahankan seluruh penalaran dari putaran sebelumnya agar hasil file 1 tidak hilang.
                    reasoningContent: accumulatedReasoning,
                    sandboxReadFiles: Array.from(sandboxReadSet),
                    rawPayloadPreview: createCompactPayloadPreview(currentBuilt.payload),
                  }
                : m
            )
          );
        }

        let roundReasoning = '';
        const result = await streamPayloadWithResume(
          assistantId,
          currentBuilt,
          timeoutSec,
          // Riwayat resume memuat pesan user asli agar payload lanjutan tetap tahu konteks pertanyaan.
          [...historySnapshot, userMsg],
          workingAttached,
          (delta) => {
            // Buffer delta, bukan setMessages per chunk (lihat throttle streaming di atas).
            streamBufferRef.current.content += delta;
            scheduleStreamFlush(assistantId);
          },
          (delta) => {
            roundReasoning += delta;
            streamBufferRef.current.reasoning += delta;
            scheduleStreamFlush(assistantId);
          }
        );
        // Segarkan tampilan dengan seluruh delta putaran ini sebelum evaluasi hasil.
        flushStreamBuffer();

        // Simpan penalaran putaran ini (mendukung streaming maupun non-streaming).
        if (roundReasoning.trim()) {
          accumulatedReasoning += roundReasoning;
        } else if (result.reasoning?.trim()) {
          accumulatedReasoning = accumulatedReasoning
            ? `${accumulatedReasoning}${result.reasoning}`
            : result.reasoning;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId ? { ...m, reasoningContent: accumulatedReasoning } : m
            )
          );
        }

        if (!isSandboxBuilder || forceWrapUpNextRound) {
          finalResult = result;
          break;
        }

        const proposedSoFar = extractProposedEdits(result.content, validWorkspacePaths);
        if (proposedSoFar.length > 0) {
          finalResult = result;
          break;
        }

        const searchRequests = extractSearchCodeRequests(result.content)
          .filter((req) => {
            const key = `${req.query.toLowerCase()}@@${(req.pathPrefix || '').toLowerCase()}`;
            return !executedSearchKeys.has(key);
          })
          .slice(0, budget.maxSearchesPerRound);

        const detailedReads = extractReadFileRequestsDetailed(result.content, validWorkspacePaths);
        const newSliceReads = detailedReads.filter((r) => {
          if (!r.startLine && !r.endLine) return false;
          const key = `${r.path}:${r.startLine ?? ''}-${r.endLine ?? ''}`;
          return !executedSliceKeys.has(key);
        });
        const newFullReads = detailedReads
          .filter((r) => !r.startLine && !r.endLine && !workingAttached.includes(r.path))
          .map((r) => r.path)
          .filter((p, idx, arr) => arr.indexOf(p) === idx)
          .slice(0, budget.maxFilesPerRound);

        if (searchRequests.length === 0 && newSliceReads.length === 0 && newFullReads.length === 0) {
          finalResult = result;
          break;
        }

        // 1. Jalankan pencarian teks lintas seluruh file proyek (<search_code>)
        const ranSearches: string[] = [];
        const skippedPaths: string[] = [];
        if (searchRequests.length > 0) {
          const searchOutput = runWorkspaceCodeSearch(files, searchRequests);
          if (appendEvidence(searchOutput)) {
            for (const req of searchRequests) {
              const key = `${req.query.toLowerCase()}@@${(req.pathPrefix || '').toLowerCase()}`;
              executedSearchKeys.add(key);
              const label = `cari:"${req.query}"${req.pathPrefix ? `@${req.pathPrefix}` : ''}`;
              sandboxReadSet.add(label);
              ranSearches.push(label);
            }
          } else {
            for (const req of searchRequests) {
              skippedPaths.push(`pencarian "${req.query}"`);
            }
          }
        }

        // 2. Jalankan pembacaan rentang baris (<read_file start="..." end="..." />)
        const loadedSlices: string[] = [];
        for (const req of newSliceReads) {
          const fileObj = fileMap.get(req.path);
          if (!fileObj) continue;
          const sliceText = formatReadFileSlice(fileObj, req);
          const key = `${req.path}:${req.startLine ?? ''}-${req.endLine ?? ''}`;
          if (!appendEvidence(sliceText)) {
            skippedPaths.push(`${req.path} (baris ${req.startLine ?? 1}-${req.endLine ?? 'akhir'})`);
            continue;
          }
          executedSliceKeys.add(key);
          const label = `${req.path} (${req.startLine ?? 1}-${req.endLine ?? 'akhir'})`;
          sandboxReadSet.add(label);
          loadedSlices.push(label);
        }

        // 3. Muat file penuh dengan batas karakter dinamis mengikuti Context Window
        const currentTotalChars = workingAttached.reduce(
          (sum, p) => sum + (fileMap.get(p)?.content.length ?? 0),
          0
        );
        const pathsToAdd: string[] = [];
        let addedChars = 0;
        for (const p of newFullReads) {
          const fileContent = fileMap.get(p)?.content ?? '';
          if (currentTotalChars + addedChars + fileContent.length > budget.maxChars) {
            skippedPaths.push(p);
            continue;
          }
          pathsToAdd.push(p);
          addedChars += fileContent.length;
        }

        for (const p of pathsToAdd) {
          sandboxReadSet.add(p);
          sandboxFullReadSet.add(p);
          if (!workingAttached.includes(p)) {
            workingAttached = [...workingAttached, p];
          }
        }

        const totalLoadedThisRound = ranSearches.length + loadedSlices.length + pathsToAdd.length;
        const roundLoadedItems = [...pathsToAdd, ...loadedSlices, ...ranSearches];
        lastRoundLoadedLabel =
          roundLoadedItems.length > 0
            ? roundLoadedItems.slice(0, 3).join(', ') +
              (roundLoadedItems.length > 3 ? ` +${roundLoadedItems.length - 3}` : '')
            : '';
        // Jika putaran ini tidak menghasilkan reasoning teks, catat ringkasan langkah ke riwayat penalaran
        // agar transisi baca file tetap terlihat jelas.
        if (!roundReasoning.trim() && !result.reasoning?.trim() && lastRoundLoadedLabel) {
          const autoNote = `Membaca ${lastRoundLoadedLabel}...`;
          accumulatedReasoning = accumulatedReasoning.trim()
            ? `${accumulatedReasoning.trimEnd()}\n${autoNote}`
            : autoNote;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    reasoningContent: accumulatedReasoning,
                    sandboxReadFiles: Array.from(sandboxReadSet),
                  }
                : m
            )
          );
        }
        const isLastToolRound = round >= maxRounds - 2;
        const hitHardBudget = totalLoadedThisRound === 0 && skippedPaths.length > 0;

        const evidenceSection =
          evidenceBlocks.length > 0
            ? `\n\n=== BUKTI KODE DARI PENCARIAN & POTONGAN FILE SANDBOX ===\n${evidenceBlocks.join('\n\n')}`
            : '';

        if (hitHardBudget || isLastToolRound) {
          forceWrapUpNextRound = true;
          const approxCurrent = formatTokenCount(
            Math.ceil((currentTotalChars + addedChars + evidenceChars) / 3.5)
          );
          pushToast({
            type: 'info',
            title: hitHardBudget ? 'Batas Konteks Sandbox Tercapai' : 'Menyusun Kesimpulan Akhir',
            detail: `~${approxCurrent} token bukti terkumpul. AI diminta merangkum hasil analisis sekarang.`,
          });

          const skippedNote =
            skippedPaths.length > 0
              ? `\nFile yang belum sempat dimuat penuh karena batas konteks (~${formatTokenCount(budget.approxTokens)} token): ${skippedPaths.join(', ')}.`
              : '';
          const newlyLoadedNote =
            pathsToAdd.length > 0 ? `\nFile penuh tambahan yang baru dimuat: ${pathsToAdd.join(', ')}.` : '';

          currentPromptText = `${text}${evidenceSection}\n\n[Sistem Sandbox — GILIRAN PENUTUP: ${
            hitHardBudget
              ? `Batas konteks otomatis (~${formatTokenCount(budget.approxTokens)} token) telah tercapai.`
              : 'Batas putaran pembacaan otomatis telah tercapai.'
          }${newlyLoadedNote}${skippedNote}\nINSTRUKSI WAJIB:\n1. DILARANG mengeluarkan tag <read_file> atau <search_code> lagi pada giliran ini.\n2. Berikan analisis bug, jawaban, atau patch terbaik Anda berdasarkan seluruh file dan bukti pencarian yang sudah dimuat.\n3. Jika masih ada file penting yang belum sempat diperiksa, sebutkan daftarnya dengan jujur di akhir jawaban agar pengguna dapat menanyakannya pada giliran berikutnya.]`;
          continue;
        }

        const totalChars = currentTotalChars + addedChars + evidenceChars;
        const approxTokens = formatTokenCount(Math.ceil(totalChars / 3.5));
        const parts: string[] = [];
        if (ranSearches.length > 0) parts.push(`${ranSearches.length} pencarian`);
        if (loadedSlices.length > 0) parts.push(`${loadedSlices.length} potongan baris`);
        if (pathsToAdd.length > 0) parts.push(`${pathsToAdd.length} file`);
        pushToast({
          type: 'info',
          title: 'Sandbox Memproses Kode',
          detail: `${parts.join(', ')} dimuat. Total ~${approxTokens} / ${formatTokenCount(budget.approxTokens)} token.`,
        });

        const statusNotes: string[] = [];
        if (pathsToAdd.length > 0) {
          statusNotes.push(`File penuh yang baru dimuat ke "Isi file terlampir": ${pathsToAdd.join(', ')}.`);
        }
        if (ranSearches.length > 0 || loadedSlices.length > 0) {
          statusNotes.push('Hasil <search_code> dan/atau potongan baris file tersedia di bagian BUKTI KODE di atas.');
        }
        if (skippedPaths.length > 0) {
          statusNotes.push(
            `File berikut dilewati karena mendekati batas konteks (${skippedPaths.join(', ')}). Gunakan <search_code> atau <read_file path="..." start="..." end="..." /> jika Anda hanya perlu bagian tertentu.`
          );
        }

        currentPromptText = `${text}${evidenceSection}\n\n[Sistem Sandbox: ${statusNotes.join(' ')} Lanjutkan analisis Anda secara menyeluruh tanpa mengulangi tag yang sama.]`;
        continue;
      }

      if (finalResult) {
        processStreamResult(finalResult, assistantId, {
          sandboxReadFiles: Array.from(sandboxReadSet),
          accumulatedReasoning,
        });
      }
    } catch (err) {
      handleStreamCatch(err, assistantId, {});
    } finally {
      // Persist hanya path file penuh yang dimuat Sandbox ke metadata pesan user
      // supaya "Lanjutkan Respons" & "Retry" membangun payload dengan konteks sama.
      if (sandboxFullReadSet.size > 0) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === userMsg.id
              ? {
                  ...m,
                  attachedFiles: Array.from(
                    new Set([...(m.attachedFiles || []), ...sandboxFullReadSet])
                  ),
                }
              : m
          )
        );
      }
      abortRef.current = null;
      isStreamingRef.current = false;
      setIsStreaming(false);
    }
  };

  const handleContinueMessage = async (targetMessageId: string): Promise<void> => {
    if (isStreamingRef.current) return;
    const targetIdx = messages.findIndex((m) => m.id === targetMessageId);
    if (targetIdx === -1) return;

    const targetMsg = messages[targetIdx];
    const baseContent = targetMsg.content;
    if (!baseContent.trim()) return;

    if (!activeConfigHasAuth) {
      openSettings('openrouter');
      pushToast({
        type: 'info',
        title: `API Key ${config.providerName || 'Provider'} diperlukan`,
      });
      return;
    }

    const prevUserMsg =
      targetIdx > 0 && messages[targetIdx - 1].role === 'user' ? messages[targetIdx - 1] : null;
    const effectiveAttached = prevUserMsg?.attachedFiles ?? attachedPaths;
    const priorHistory = messages.slice(0, targetIdx);
    const timeoutSec = normalizeServerTimeoutSec(config.serverTimeoutSec);

    const built = buildContinuationPayload(
      config,
      priorHistory,
      baseContent,
      files,
      effectiveAttached
    );
    if (built.error) {
      pushToast({ type: 'error', title: 'Gagal membangun lanjutan', detail: built.error });
      return;
    }

    const prevAppliedKeys = new Set(
      (targetMsg.proposedEdits || [])
        .filter((e) => e.applied)
        .map((e) => `${e.action}:${e.path}`)
    );

    setMessages((prev) =>
      prev.map((m) =>
        m.id === targetMessageId
          ? {
              ...m,
              error: false,
              errorDetail: undefined,
              truncated: false,
              rawPayloadPreview: createCompactPayloadPreview(built.payload),
            }
          : m
      )
    );
    setIsStreaming(true);
    isStreamingRef.current = true;

    const controller = new AbortController();
    abortRef.current = controller;
    let continuationBuffer = '';

    try {
      const result = await streamPayload(targetMessageId, built, timeoutSec, (delta) => {
        continuationBuffer += delta;
        const liveStitched = stitchContinuedOutput(baseContent, continuationBuffer);
        setMessages((prev) =>
          prev.map((m) => (m.id === targetMessageId ? { ...m, content: liveStitched } : m))
        );
      });

      processStreamResult(result, targetMessageId, { baseContent, prevAppliedKeys });
    } catch (err) {
      handleStreamCatch(err, targetMessageId, {
        baseContent,
        continuationBuffer,
        prevAppliedKeys,
        isContinuation: true,
      });
    } finally {
      abortRef.current = null;
      isStreamingRef.current = false;
      setIsStreaming(false);
    }
  };

  const handleStopStreaming = (): void => {
    abortRef.current?.abort();
  };

  const handleRetryMessage = (errorMessageId: string): void => {
    if (isStreamingRef.current) return;
    const errIdx = messages.findIndex((m) => m.id === errorMessageId);
    if (errIdx === -1) return;

    const errMsg = messages[errIdx];
    const prevUserMsg =
      errIdx > 0 && messages[errIdx - 1].role === 'user' ? messages[errIdx - 1] : null;
    const promptText = (errMsg.retryPrompt || prevUserMsg?.content || '').trim();
    const retryImages = prevUserMsg?.attachedImages ?? [];
    if (!promptText && retryImages.length === 0) return;

    const retryAttached = prevUserMsg?.attachedFiles ?? attachedPaths;
    const cleanedHistory = prevUserMsg
      ? [...messages.slice(0, errIdx - 1), ...messages.slice(errIdx + 1)]
      : [...messages.slice(0, errIdx), ...messages.slice(errIdx + 1)];

    void handleSendMessage(promptText, cleanedHistory, retryAttached, retryImages);
  };

  const syncProposedEditResult = (
    editId: string,
    res: ApplyWorkspaceEditResult
  ): void => {
    setMessages((prev) =>
      prev.map((m) =>
        m.proposedEdits?.some((e) => e.id === editId)
          ? {
              ...m,
              proposedEdits: m.proposedEdits.map((e) => {
                if (e.id !== editId) return e;
                if (!res.ok) {
                  return {
                    ...e,
                    applied: false,
                    partialApplied: false,
                    appliedPatchCount: res.appliedPatches ?? 0,
                    failedPatchCount: res.failedPatches,
                    failedBlocks: res.failedBlocks,
                    applyError: res.error || 'Blok kode tidak cocok dengan isi file saat ini.',
                  };
                }
                const isPartial = Boolean(res.failedPatches && res.failedPatches > 0);
                return {
                  ...e,
                  applied: true,
                  partialApplied: isPartial,
                  appliedPatchCount: res.appliedPatches,
                  failedPatchCount: res.failedPatches ?? 0,
                  failedBlocks: isPartial ? res.failedBlocks : undefined,
                  applyError: isPartial ? res.error : undefined,
                };
              }),
            }
          : m
      )
    );
  };

  const handleApplyProposedEdit = (messageId: string, edit: ProposedFileEdit): void => {
    if (edit.rejected) {
      pushToast({
        type: 'info',
        title: `${edit.path} berstatus ditolak`,
        detail: 'Buka kembali usulan di panel Asisten Koding jika ingin menerapkannya.',
      });
      return;
    }
    const res = applyEditToWorkspace(edit);
    if (!res.ok) {
      syncProposedEditResult(edit.id, res);
      onOpenEditorTab('changes');
      pushToast({
        type: 'error',
        title: `Gagal menerapkan ke ${edit.path}`,
        detail: `${res.error || 'Blok kode tidak cocok dengan isi file saat ini.'} Buka tab Perubahan untuk minta AI perbaiki.`,
      });
      return;
    }
    const isPartial = Boolean(res.failedPatches && res.failedPatches > 0);
    const nextMessages = messagesRef.current.map((m) =>
      m.id === messageId
        ? {
            ...m,
            proposedEdits: m.proposedEdits?.map((e) =>
              e.id === edit.id
                ? {
                    ...e,
                    applied: true,
                    partialApplied: isPartial,
                    appliedPatchCount: res.appliedPatches,
                    failedPatchCount: res.failedPatches ?? 0,
                    failedBlocks: isPartial ? res.failedBlocks : undefined,
                    applyError: isPartial ? res.error : undefined,
                  }
                : e
            ),
          }
        : m
    );
    messagesRef.current = nextMessages;
    setMessages(nextMessages);
    setPreviewEdit(null);

    const summary = collectProposedChanges(nextMessages);
    const nextStep = summary.nextActionItem;

    if (isPartial) {
      onOpenEditorTab('changes');
      pushToast({
        type: 'error',
        title: `Sebagian patch gagal di ${edit.path}`,
        detail: `${res.appliedPatches} blok diterapkan, ${res.failedPatches} blok tidak cocok (${res.error || 'cek tab Perubahan'}).`,
      });
    } else if (nextStep) {
      onOpenEditorTab('changes');
      const nextHint =
        nextStep.status === 'pending'
          ? `Berikutnya #${nextStep.order}: ${nextStep.edit.path} belum dijalankan.`
          : `Berikutnya #${nextStep.order}: ${nextStep.edit.path} perlu diperbaiki.`;
      pushToast({
        type: 'success',
        title: `Diterapkan ke ${edit.path} (${summary.appliedCount}/${summary.total})`,
        detail: nextHint,
      });
    } else {
      onOpenEditorTab('diff');
      pushToast({
        type: 'success',
        title: `Diterapkan ke ${edit.path}`,
        detail:
          summary.total > 1
            ? `Semua ${summary.total} perubahan selesai diterapkan. Tinjau Diff lalu Push saat siap.`
            : edit.action === 'patch' && res.appliedPatches
            ? `${res.appliedPatches} blok patch diterapkan. Tinjau Diff lalu Push saat siap.`
            : 'Tinjau Diff lalu Push lewat Pengaturan GitHub saat siap.',
      });
    }
  };

  const handleApplyAllEdits = (messageId: string, edits: ProposedFileEdit[]): void => {
    const pending = edits.filter((e) => !e.applied && !e.rejected);
    if (pending.length === 0) return; // Tidak ada yang perlu diterapkan; hindari toast "0 file berhasil".
    const resultById = new Map<string, ApplyWorkspaceEditResult>();
    let fullCount = 0;
    const partialPaths: string[] = [];
    const failedPaths: string[] = [];

    for (const edit of pending) {
      const res = applyEditToWorkspace(edit);
      resultById.set(edit.id, res);
      if (!res.ok) {
        failedPaths.push(edit.path);
      } else if (res.failedPatches && res.failedPatches > 0) {
        partialPaths.push(`${edit.path} (${res.failedPatches} gagal)`);
      } else {
        fullCount++;
      }
    }

    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId
          ? {
              ...m,
              proposedEdits: m.proposedEdits?.map((e) => {
                const res = resultById.get(e.id);
                if (!res) return e;
                if (!res.ok) {
                  return {
                    ...e,
                    applied: false,
                    partialApplied: false,
                    appliedPatchCount: res.appliedPatches ?? 0,
                    failedPatchCount: res.failedPatches,
                    failedBlocks: res.failedBlocks,
                    applyError: res.error || 'Blok kode tidak cocok dengan isi file saat ini.',
                  };
                }
                const isPartial = Boolean(res.failedPatches && res.failedPatches > 0);
                return {
                  ...e,
                  applied: true,
                  partialApplied: isPartial,
                  appliedPatchCount: res.appliedPatches,
                  failedPatchCount: res.failedPatches ?? 0,
                  failedBlocks: isPartial ? res.failedBlocks : undefined,
                  applyError: isPartial ? res.error : undefined,
                };
              }),
            }
          : m
      )
    );
    setPreviewEdit(null);
    if (failedPaths.length > 0 || partialPaths.length > 0) {
      onOpenEditorTab('changes');
      const parts: string[] = [];
      if (partialPaths.length > 0) parts.push(`Sebagian gagal: ${partialPaths.join(', ')}`);
      if (failedPaths.length > 0) parts.push(`Gagal cocok: ${failedPaths.join(', ')}`);
      pushToast({
        type: 'error',
        title: `${fullCount} sukses penuh, ${partialPaths.length} sebagian, ${failedPaths.length} gagal`,
        detail: `${parts.join(' · ')} — dipandu di tab Perubahan.`,
      });
    } else {
      if (fullCount > 0) onOpenEditorTab('diff');
      pushToast({
        type: 'success',
        title: `${fullCount} file berhasil diterapkan`,
      });
    }
  };

  const handleApplyBatchTrackedEdits = (
    items: Array<{ messageId: string; edit: ProposedFileEdit }>
  ): void => {
    const pending = items.filter((item) => !item.edit.applied && !item.edit.rejected);
    if (pending.length === 0) return;

    const resultByEditId = new Map<string, ApplyWorkspaceEditResult>();
    const messageIdByEditId = new Map<string, string>();
    let fullCount = 0;
    const partialPaths: string[] = [];
    const failedPaths: string[] = [];

    for (const { messageId, edit } of pending) {
      const res = applyEditToWorkspace(edit);
      resultByEditId.set(edit.id, res);
      messageIdByEditId.set(edit.id, messageId);
      if (!res.ok) {
        failedPaths.push(edit.path);
      } else if (res.failedPatches && res.failedPatches > 0) {
        partialPaths.push(`${edit.path} (${res.failedPatches} gagal)`);
      } else {
        fullCount++;
      }
    }

    const nextMessages = messagesRef.current.map((m) => ({
      ...m,
      proposedEdits: m.proposedEdits?.map((e) => {
        const res = resultByEditId.get(e.id);
        if (!res || messageIdByEditId.get(e.id) !== m.id) return e;
        if (!res.ok) {
          return {
            ...e,
            applied: false,
            partialApplied: false,
            appliedPatchCount: res.appliedPatches ?? 0,
            failedPatchCount: res.failedPatches,
            failedBlocks: res.failedBlocks,
            applyError: res.error || 'Blok kode tidak cocok dengan isi file saat ini.',
          };
        }
        const isPartial = Boolean(res.failedPatches && res.failedPatches > 0);
        return {
          ...e,
          applied: true,
          partialApplied: isPartial,
          appliedPatchCount: res.appliedPatches,
          failedPatchCount: res.failedPatches ?? 0,
          failedBlocks: isPartial ? res.failedBlocks : undefined,
          applyError: isPartial ? res.error : undefined,
        };
      }),
    }));
    messagesRef.current = nextMessages;
    setMessages(nextMessages);
    setPreviewEdit(null);

    if (failedPaths.length > 0 || partialPaths.length > 0) {
      onOpenEditorTab('changes');
      const parts: string[] = [];
      if (partialPaths.length > 0) parts.push(`Sebagian gagal: ${partialPaths.join(', ')}`);
      if (failedPaths.length > 0) parts.push(`Gagal cocok: ${failedPaths.join(', ')}`);
      pushToast({
        type: 'error',
        title: `${fullCount} sukses penuh, ${partialPaths.length} sebagian, ${failedPaths.length} gagal`,
        detail: `${parts.join(' · ')} — lanjutkan di tab Perubahan.`,
      });
    } else {
      pushToast({
        type: 'success',
        title: `${fullCount} file berhasil diterapkan`,
      });
    }
  };

  const handleRejectProposedEdit = (messageId: string, editId: string): void => {
    let rejectedPath = '';
    const nextMessages = messagesRef.current.map((m) =>
      m.id === messageId
        ? {
            ...m,
            proposedEdits: m.proposedEdits?.map((e) => {
              if (e.id !== editId || e.applied) return e;
              rejectedPath = e.path;
              return {
                ...e,
                rejected: true,
                applyError: undefined,
                failedBlocks: undefined,
              };
            }),
          }
        : m
    );
    messagesRef.current = nextMessages;
    setMessages(nextMessages);
    setPreviewEdit(null);
    if (rejectedPath) {
      pushToast({
        type: 'info',
        title: `Perubahan ${rejectedPath} ditolak`,
        detail: 'Tidak akan diterapkan atau diproses. Anda bisa membukanya kembali kapan saja.',
      });
    }
  };

  const handleRestoreRejectedEdit = (messageId: string, editId: string): void => {
    let restoredPath = '';
    const nextMessages = messagesRef.current.map((m) =>
      m.id === messageId
        ? {
            ...m,
            proposedEdits: m.proposedEdits?.map((e) => {
              if (e.id !== editId || e.applied) return e;
              restoredPath = e.path;
              return { ...e, rejected: false };
            }),
          }
        : m
    );
    messagesRef.current = nextMessages;
    setMessages(nextMessages);
    if (restoredPath) {
      pushToast({
        type: 'success',
        title: `Perubahan ${restoredPath} dibuka kembali`,
        detail: 'Kini kembali ke antrean menunggu di panel Asisten Koding.',
      });
    }
  };

  const handlePreviewProposedEdit = (edit: ProposedFileEdit): void => {
    onSelectDiffFile(edit.path);
    setPreviewEdit(edit);
  };

  const handleDismissTruncated = (messageId: string): void => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId
          ? { ...m, truncated: false, error: false, errorDetail: undefined }
          : m
      )
    );
  };

  const handleRequestAiFixPatch = (
    edit: ProposedFileEdit,
    liveFailedBlocks?: FailedPatchBlockInfo[]
  ): void => {
    if (isStreamingRef.current) return;
    const prompt = buildFixFailedPatchPrompt(edit, liveFailedBlocks);
    const hasFile = files.some((f) => !f.deleted && f.path === edit.path);
    const nextAttached = hasFile
      ? Array.from(new Set([...attachedPaths, edit.path]))
      : attachedPaths;
    setPreviewEdit(null);
    void handleSendMessage(prompt, undefined, nextAttached);
  };

  const handleRequestAiFixMultiplePatches = (edits: ProposedFileEdit[]): void => {
    if (isStreamingRef.current || edits.length === 0) return;
    if (edits.length === 1) {
      handleRequestAiFixPatch(edits[0]);
      return;
    }
    const prompt = buildFixFailedPatchesBatchPrompt(edits);
    const validTargetFiles = edits
      .map((e) => e.path)
      .filter((p, idx, arr) => arr.indexOf(p) === idx && files.some((f) => !f.deleted && f.path === p));
    const nextAttached =
      validTargetFiles.length > 0
        ? Array.from(new Set([...attachedPaths, ...validTargetFiles]))
        : attachedPaths;
    setPreviewEdit(null);
    void handleSendMessage(prompt, undefined, nextAttached);
  };

  const handleApprovePendingAction = (prompt: string, targetFiles: string[]): void => {
    if (isStreamingRef.current) return;
    const validTargetFiles = targetFiles.filter((p) =>
      files.some((f) => !f.deleted && f.path === p)
    );
    const nextAttached =
      validTargetFiles.length > 0
        ? Array.from(new Set([...attachedPaths, ...validTargetFiles]))
        : attachedPaths;

    let finalPrompt = prompt.trim();
    if (validTargetFiles.length > 0 && !config.autoIncludeWorkspaceContext) {
      const embeddedContext = buildWorkspaceContextText(files, validTargetFiles);
      if (embeddedContext) {
        finalPrompt = `${finalPrompt}\n\n${embeddedContext}`;
      }
    }

    void handleSendMessage(finalPrompt, undefined, nextAttached);
  };

  const clearMessages = useCallback((): void => {
    setMessages([]);
  }, []);

  const replaceMessages = useCallback((nextMessages: ChatMessage[]): void => {
    setMessages(Array.isArray(nextMessages) ? nextMessages : []);
  }, []);

  return {
    messages,
    chatInput,
    setChatInput,
    chatImages,
    setChatImages,
    isStreaming,
    handleSendMessage,
    handleContinueMessage,
    handleDismissTruncated,
    handleStopStreaming,
    handleRetryMessage,
    handleApplyProposedEdit,
    handleApplyAllEdits,
    handleApplyBatchTrackedEdits,
    handleRejectProposedEdit,
    handleRestoreRejectedEdit,
    handlePreviewProposedEdit,
    handleRequestAiFixPatch,
    handleRequestAiFixMultiplePatches,
    handleApprovePendingAction,
    syncProposedEditResult,
    clearMessages,
    replaceMessages,
  };
}
