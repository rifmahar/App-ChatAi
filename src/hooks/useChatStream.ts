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
  createCompactPayloadPreview,
  normalizeMemoryLevel,
  normalizeServerTimeoutSec,
  sendOpenRouterPayload,
  StreamPartialError,
} from '../lib/api';
import {
  detectTruncatedOutput,
  extractMemoryNotes,
  extractProposedEdits,
  extractReadFileRequests,
  stitchContinuedOutput,
} from '../lib/fileParser';
import type { PushToastFn } from './useToasts';

/**
 * Tag <read_file ... /> adalah instruksi internal Sandbox untuk memuat isi file.
 * Tag ini tidak boleh tampil mentah di UI, jadi dibersihkan dari konten final.
 */
const READ_FILE_TAG_RE = /<read_file\b[^>]*\/?>(?:[\s\S]*?<\/read_file>)?/gi;
const stripReadFileTags = (text: string): string => text.replace(READ_FILE_TAG_RE, '');

const SANDBOX_LIMIT_NOTICE =
  'Model meminta membaca file tambahan, tetapi batas konteks Sandbox tercapai. Persempit lampiran atau aktifkan Mode Sandbox Ringan, lalu kirim ulang.';

/**
 * Bersihkan tag <read_file> dari konten yang ditampilkan ke UI. Dipakai di
 * jalur sukses MAUPUN jalur abort/error agar tag internal tidak pernah bocor.
 * Jika setelah dibersihkan konten menjadi kosong padahal semula ada tag
 * (model hanya sempat meminta baca file), tampilkan pesan penjelasan.
 */
const toDisplayContent = (raw: string): string => {
  const stripped = stripReadFileTags(raw);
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
    const isTruncated =
      Boolean(result.truncated) || detectTruncatedOutput(cleanContent, result.finishReason);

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
    const sandboxReadSet = new Set<string>();
    let workingAttached = [...effectiveAttached];
    let currentPromptText = text;
    let currentBuilt = built;

    try {
      const maxRounds = config.sandboxIndexMode !== false && config.mode === 'builder' ? 6 : 1;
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

        const proposedSoFar = extractProposedEdits(result.content);
        const requestedPaths =
          config.sandboxIndexMode !== false && config.mode === 'builder'
            ? extractReadFileRequests(result.content, validWorkspacePaths).filter(
                (p) => !workingAttached.includes(p)
              )
            : [];

        if (requestedPaths.length > 0 && proposedSoFar.length === 0 && round < maxRounds - 1) {
          const limitedPaths = requestedPaths.slice(0, 8);
          
          // Budget check: cegah payload membengkak tak terkendali (maks ~80.000 karakter)
          const SANDBOX_MAX_CHARS = 80000;
          const currentTotalChars = workingAttached.reduce(
            (sum, p) => sum + (files.find((f) => f.path === p)?.content.length ?? 0),
            0
          );
          
          const pathsToAdd: string[] = [];
          let addedChars = 0;
          for (const p of limitedPaths) {
            const fileContent = files.find((f) => f.path === p)?.content ?? '';
            if (currentTotalChars + addedChars + fileContent.length > SANDBOX_MAX_CHARS) {
              // Lewati hanya file yang terlalu besar; file lebih kecil setelahnya
              // tetap bisa dimuat (sebelumnya `break` menghentikan seluruh loop,
              // padahal komentar mengatakan "lewati").
              continue;
            }
            pathsToAdd.push(p);
            addedChars += fileContent.length;
          }

          if (pathsToAdd.length === 0) {
            // Limit tercapai, tidak bisa menambah file baru. Paksa model menjawab.
            finalResult = result;
            const approxTokensLimit = Math.ceil(currentTotalChars / 4);
            pushToast({
              type: 'info',
              title: 'Batas Sandbox Tercapai',
              detail: `Konteks file mencapai ~${approxTokensLimit} token. Pemuatan file dihentikan.`,
            });
            break;
          }

          for (const p of pathsToAdd) {
            sandboxReadSet.add(p);
            if (!workingAttached.includes(p)) {
              workingAttached = [...workingAttached, p];
            }
          }
          
          const totalChars = currentTotalChars + addedChars;
          const approxTokens = Math.ceil(totalChars / 4);
          pushToast({
            type: 'info',
            title: 'Sandbox Membaca File',
            detail: `${pathsToAdd.length} file dimuat. Total ~${approxTokens} token.`,
          });

          currentPromptText = `${text}\n\n[Sistem Sandbox: Isi file yang Anda minta (${pathsToAdd.join(', ')}) telah dimuat ke bagian "Isi file terlampir" di atas. Lanjutkan menjawab permintaan pengguna secara lengkap tanpa mengulangi tag <read_file> untuk file yang sama.]`;
          continue;
        }

        finalResult = result;
        break;
      }

      if (finalResult) {
        processStreamResult(finalResult, assistantId, {
          sandboxReadFiles: Array.from(sandboxReadSet),
        });
      }
    } catch (err) {
      handleStreamCatch(err, assistantId, {});
    } finally {
      // Persist file yang dimuat Sandbox ke metadata pesan user supaya
      // "Lanjutkan Respons" & "Retry" membangun payload dengan konteks yang
      // sama seperti payload asli (file hasil <read_file> ikut terlampir).
      if (sandboxReadSet.size > 0) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === userMsg.id
              ? {
                  ...m,
                  attachedFiles: Array.from(
                    new Set([...(m.attachedFiles || []), ...sandboxReadSet])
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
    handleStopStreaming,
    handleRetryMessage,
    handleApplyProposedEdit,
    handleApplyAllEdits,
    handlePreviewProposedEdit,
    clearMessages,
    replaceMessages,
  };
}
