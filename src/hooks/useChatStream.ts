/**
 * useChatStream — mengelola riwayat percakapan, streaming payload AI,
 * loop pembacaan file Sandbox (<read_file>), kelanjutan respons terpotong,
 * penyimpanan catatan memori Lv.3, serta penerapan edit penuh/parsial.
 */
import { useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type {
  ChatMessage,
  OpenRouterConfig,
  ProposedFileEdit,
  SettingsTab,
  WorkspaceFile,
} from '../types';
import {
  buildContinuationPayload,
  buildOpenRouterPayload,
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
  detectTruncatedOutput,
  extractMemoryNotes,
  extractProposedEdits,
  extractReadFileRequestsDetailed,
  extractSearchCodeRequests,
  stitchContinuedOutput,
} from '../lib/fileParser';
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
  onOpenEditorTab: (tab: 'editor' | 'diff') => void;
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
  const [chatInput, setChatInput] = useState('');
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

  // Helper: Eksekusi streaming payload ke provider
  const streamPayload = async (
    assistantId: string,
    built: { payload: any; customHeaders: Record<string, string> },
    timeoutSec: number,
    onChunk: (delta: string) => void
  ): Promise<Awaited<ReturnType<typeof sendOpenRouterPayload>>> => {
    return sendOpenRouterPayload(
      config.apiKey.trim(),
      config.endpoint,
      built.payload,
      built.customHeaders,
      {
        signal: abortRef.current!.signal,
        onReasoning: (delta) => {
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
    }
  ) => {
    const { baseContent = '', prevAppliedKeys, sandboxReadFiles } = opts;
    const isContinuation = Boolean(baseContent);
    const finalRaw = isContinuation ? stitchContinuedOutput(baseContent, result.content) : result.content;
    const { cleanContent, newlySavedNotes } = commitMemoryNotesFromContent(finalRaw);
    const proposedEdits = extractProposedEdits(cleanContent).map((e) =>
      prevAppliedKeys?.has(`${e.action}:${e.path}`) ? { ...e, applied: true } : e
    );
    // Bersihkan tag instruksi <read_file> agar tidak tampil sebagai teks mentah.
    const displayContent = toDisplayContent(cleanContent);
    // Pada mode lanjutan, result.content hanyalah potongan ekor (mis. penutup </file> atau ``` saja),
    // sehingga result.truncated dari chunk mentah sering false-positive. Evaluasi ulang dari
    // cleanContent yang sudah dijahit utuh + finishReason.
    const isTruncated = isContinuation
      ? result.finishReason === 'length' ||
        result.finishReason === 'max_tokens' ||
        detectTruncatedOutput(cleanContent, result.finishReason)
      : Boolean(result.truncated) || detectTruncatedOutput(cleanContent, result.finishReason);

    setMessages((prev) =>
      prev.map((m) =>
        m.id === assistantId
          ? {
              ...m,
              content: displayContent,
              reasoningContent: result.reasoning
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
              errorDetail: isTruncated
                ? isContinuation
                  ? 'Respons lanjutan masih terpotong. Klik "Lanjutkan Respons" lagi untuk menyambung.'
                  : 'Respons terpotong karena batas max output token atau tag perubahan belum selesai.'
                : undefined,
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
    if (err instanceof Error && err.name === 'AbortError') {
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== assistantId) return m;
          if (isContinuation) {
            const merged = continuationBuffer
              ? stitchContinuedOutput(baseContent, continuationBuffer)
              : m.content;
            const partialEdits = extractProposedEdits(merged).map((e) =>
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
          const partialEdits = extractProposedEdits(m.content);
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
      const partialEdits = extractProposedEdits(merged).map((e) =>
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
              err instanceof StreamPartialError
                ? err.partialReasoning || m.reasoningContent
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
    overrideAttachedPaths?: string[]
  ): Promise<void> => {
    const text = (overrideText ?? chatInput).trim();
    if (!text || isStreamingRef.current) return;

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
      effectiveAttached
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
            workingAttached
          );
          if (currentBuilt.error) {
            throw new Error(currentBuilt.error);
          }
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    content: '',
                    reasoningContent: '',
                    sandboxReadFiles: Array.from(sandboxReadSet),
                    rawPayloadPreview: createCompactPayloadPreview(currentBuilt.payload),
                  }
                : m
            )
          );
        }

        const result = await streamPayload(assistantId, currentBuilt, timeoutSec, (delta) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, content: m.content + delta } : m))
          );
        });

        if (!isSandboxBuilder || forceWrapUpNextRound) {
          finalResult = result;
          break;
        }

        const proposedSoFar = extractProposedEdits(result.content);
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
    if (!promptText) return;

    const retryAttached = prevUserMsg?.attachedFiles ?? attachedPaths;
    const cleanedHistory = prevUserMsg
      ? [...messages.slice(0, errIdx - 1), ...messages.slice(errIdx + 1)]
      : [...messages.slice(0, errIdx), ...messages.slice(errIdx + 1)];

    void handleSendMessage(promptText, cleanedHistory, retryAttached);
  };

  const handleApplyProposedEdit = (messageId: string, edit: ProposedFileEdit): void => {
    const res = applyEditToWorkspace(edit);
    if (!res.ok) {
      pushToast({
        type: 'error',
        title: `Gagal menerapkan ke ${edit.path}`,
        detail: res.error || 'Blok kode tidak cocok dengan isi file saat ini.',
      });
      return;
    }
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId
          ? {
              ...m,
              proposedEdits: m.proposedEdits?.map((e) =>
                e.id === edit.id ? { ...e, applied: true } : e
              ),
            }
          : m
      )
    );
    setPreviewEdit(null);
    onOpenEditorTab('diff');
    if (res.failedPatches && res.failedPatches > 0) {
      pushToast({
        type: 'info',
        title: `Sebagian patch diterapkan ke ${edit.path}`,
        detail: `${res.appliedPatches} blok diterapkan, ${res.failedPatches} blok tidak cocok (${res.error || 'cek Diff'}).`,
      });
    } else {
      pushToast({
        type: 'success',
        title: `Diterapkan ke ${edit.path}`,
        detail:
          edit.action === 'patch' && res.appliedPatches
            ? `${res.appliedPatches} blok patch diterapkan. Tinjau Diff lalu Push saat siap.`
            : 'Tinjau Diff lalu Push lewat Pengaturan GitHub saat siap.',
      });
    }
  };

  const handleApplyAllEdits = (messageId: string, edits: ProposedFileEdit[]): void => {
    const pending = edits.filter((e) => !e.applied);
    if (pending.length === 0) return; // Tidak ada yang perlu diterapkan; hindari toast "0 file berhasil".
    const appliedIds = new Set<string>();
    const failedPaths: string[] = [];

    for (const edit of pending) {
      const res = applyEditToWorkspace(edit);
      if (res.ok) {
        appliedIds.add(edit.id);
      } else {
        failedPaths.push(edit.path);
      }
    }

    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId
          ? {
              ...m,
              proposedEdits: m.proposedEdits?.map((e) =>
                appliedIds.has(e.id) ? { ...e, applied: true } : e
              ),
            }
          : m
      )
    );
    setPreviewEdit(null);
    if (appliedIds.size > 0) {
      onOpenEditorTab('diff');
    }
    if (failedPaths.length > 0) {
      pushToast({
        type: 'error',
        title: `${appliedIds.size} diterapkan, ${failedPaths.length} gagal cocok`,
        detail: `Periksa patch pada: ${failedPaths.join(', ')}`,
      });
    } else {
      pushToast({
        type: 'success',
        title: `${appliedIds.size} file berhasil diterapkan`,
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

  const clearMessages = (): void => {
    setMessages([]);
  };

  const replaceMessages = (nextMessages: ChatMessage[]): void => {
    setMessages(Array.isArray(nextMessages) ? nextMessages : []);
  };

  return {
    messages,
    chatInput,
    setChatInput,
    isStreaming,
    handleSendMessage,
    handleContinueMessage,
    handleDismissTruncated,
    handleStopStreaming,
    handleRetryMessage,
    handleApplyProposedEdit,
    handleApplyAllEdits,
    handlePreviewProposedEdit,
    clearMessages,
    replaceMessages,
  };
}
