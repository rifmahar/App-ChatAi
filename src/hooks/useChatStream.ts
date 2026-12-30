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

  const handleSendMessage = async (
    overrideText?: string,
    baseHistory?: ChatMessage[],
    overrideAttachedPaths?: string[]
  ): Promise<void> => {
    const text = (overrideText ?? chatInput).trim();
    if (!text || isStreaming) return;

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
      attachedFiles: config.autoIncludeWorkspaceContext ? [...effectiveAttached] : [],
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

        const result = await sendOpenRouterPayload(
          config.apiKey.trim(),
          config.endpoint,
          currentBuilt.payload,
          currentBuilt.customHeaders,
          {
            signal: controller.signal,
            onReasoning: (delta) => {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? { ...m, reasoningContent: (m.reasoningContent || '') + delta }
                    : m
                )
              );
            },
            onChunk: (delta) => {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId ? { ...m, content: m.content + delta } : m
                )
              );
            },
          },
          config.secretEnvName,
          activeProviderId,
          timeoutSec
        );

        const proposedSoFar = extractProposedEdits(result.content);
        const requestedPaths =
          config.sandboxIndexMode !== false && config.mode === 'builder'
            ? extractReadFileRequests(result.content, validWorkspacePaths).filter(
                (p) => !workingAttached.includes(p)
              )
            : [];

        if (
          requestedPaths.length > 0 &&
          proposedSoFar.length === 0 &&
          round < maxRounds - 1
        ) {
          const limitedPaths = requestedPaths.slice(0, 8);
          for (const p of limitedPaths) {
            sandboxReadSet.add(p);
            if (!workingAttached.includes(p)) {
              workingAttached = [...workingAttached, p];
            }
          }
          currentPromptText = `${text}\n\n[Sistem Sandbox: Isi file yang Anda minta (${limitedPaths.join(', ')}) telah dimuat ke bagian "Isi file terlampir" di atas. Lanjutkan menjawab permintaan pengguna secara lengkap tanpa mengulangi tag <read_file> untuk file yang sama.]`;
          continue;
        }

        finalResult = result;
        break;
      }

      if (finalResult) {
        const { cleanContent, newlySavedNotes } = commitMemoryNotesFromContent(finalResult.content);
        const proposedEdits = extractProposedEdits(cleanContent);
        const isTruncated =
          Boolean(finalResult.truncated) ||
          detectTruncatedOutput(cleanContent, finalResult.finishReason);

        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  content: cleanContent,
                  reasoningContent: finalResult.reasoning || m.reasoningContent,
                  sandboxReadFiles:
                    sandboxReadSet.size > 0 ? Array.from(sandboxReadSet) : undefined,
                  savedMemoryNotes:
                    newlySavedNotes.length > 0 ? newlySavedNotes : undefined,
                  model: finalResult.model || m.model,
                  finishReason: finalResult.finishReason,
                  truncated: isTruncated,
                  error: false,
                  errorDetail: isTruncated
                    ? 'Respons terpotong karena batas max output token atau tag perubahan belum selesai.'
                    : undefined,
                  usage: finalResult.usage,
                  proposedEdits,
                }
              : m
          )
        );
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== assistantId) return m;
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
              truncated: true,
              errorDetail: 'Streaming dihentikan sementara. Anda bisa melanjutkan bagian yang tersisa.',
              proposedEdits: partialEdits.length > 0 ? partialEdits : m.proposedEdits,
            };
          })
        );
        pushToast({ type: 'info', title: 'Streaming dihentikan' });
      } else if (err instanceof StreamPartialError) {
        const partialEdits = extractProposedEdits(err.partialContent);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  content: err.partialContent,
                  reasoningContent: err.partialReasoning || m.reasoningContent,
                  model: err.model || m.model,
                  usage: err.usage || m.usage,
                  finishReason: err.finishReason,
                  error: true,
                  truncated: true,
                  errorDetail: err.message,
                  proposedEdits: partialEdits.length > 0 ? partialEdits : undefined,
                }
              : m
          )
        );
      } else {
        const errMsg =
          err instanceof Error
            ? err.message
            : 'Terjadi kesalahan saat mengirim payload ke provider.';
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== assistantId) return m;
            if (m.content.trim()) {
              const partialEdits = extractProposedEdits(m.content);
              return {
                ...m,
                error: true,
                truncated: true,
                errorDetail: errMsg,
                proposedEdits: partialEdits.length > 0 ? partialEdits : m.proposedEdits,
              };
            }
            return {
              ...m,
              error: true,
              content: errMsg,
            };
          })
        );
      }
    } finally {
      abortRef.current = null;
      setIsStreaming(false);
    }
  };

  const handleContinueMessage = async (targetMessageId: string): Promise<void> => {
    if (isStreaming) return;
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

    const controller = new AbortController();
    abortRef.current = controller;
    let continuationBuffer = '';

    try {
      const result = await sendOpenRouterPayload(
        config.apiKey.trim(),
        config.endpoint,
        built.payload,
        built.customHeaders,
        {
          signal: controller.signal,
          onReasoning: (delta) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === targetMessageId
                  ? { ...m, reasoningContent: (m.reasoningContent || '') + delta }
                  : m
              )
            );
          },
          onChunk: (delta) => {
            continuationBuffer += delta;
            const liveStitched = stitchContinuedOutput(baseContent, continuationBuffer);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === targetMessageId ? { ...m, content: liveStitched } : m
              )
            );
          },
        },
        config.secretEnvName,
        activeProviderId,
        timeoutSec
      );

      const finalRaw = stitchContinuedOutput(baseContent, result.content);
      const { cleanContent, newlySavedNotes } = commitMemoryNotesFromContent(finalRaw);
      const proposedEdits = extractProposedEdits(cleanContent).map((e) =>
        prevAppliedKeys.has(`${e.action}:${e.path}`) ? { ...e, applied: true } : e
      );
      const stillTruncated =
        Boolean(result.truncated) || detectTruncatedOutput(cleanContent, result.finishReason);

      setMessages((prev) =>
        prev.map((m) =>
          m.id === targetMessageId
            ? {
                ...m,
                content: cleanContent,
                reasoningContent: result.reasoning
                  ? `${m.reasoningContent ? `${m.reasoningContent}\n` : ''}${result.reasoning}`
                  : m.reasoningContent,
                savedMemoryNotes:
                  newlySavedNotes.length > 0
                    ? Array.from(new Set([...(m.savedMemoryNotes || []), ...newlySavedNotes]))
                    : m.savedMemoryNotes,
                model: result.model || m.model,
                finishReason: result.finishReason,
                truncated: stillTruncated,
                error: false,
                errorDetail: stillTruncated
                  ? 'Respons lanjutan masih terpotong. Klik "Lanjutkan Respons" lagi untuk menyambung.'
                  : undefined,
                usage: result.usage || m.usage,
                proposedEdits,
              }
            : m
        )
      );
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== targetMessageId) return m;
            const merged = continuationBuffer
              ? stitchContinuedOutput(baseContent, continuationBuffer)
              : m.content;
            const partialEdits = extractProposedEdits(merged);
            return {
              ...m,
              content: merged,
              truncated: true,
              errorDetail: 'Lanjutan dihentikan sementara.',
              proposedEdits: partialEdits.length > 0 ? partialEdits : m.proposedEdits,
            };
          })
        );
        pushToast({ type: 'info', title: 'Lanjutan dihentikan' });
      } else {
        const merged =
          err instanceof StreamPartialError
            ? stitchContinuedOutput(baseContent, err.partialContent)
            : continuationBuffer
            ? stitchContinuedOutput(baseContent, continuationBuffer)
            : baseContent;
        const partialEdits = extractProposedEdits(merged).map((e) =>
          prevAppliedKeys.has(`${e.action}:${e.path}`) ? { ...e, applied: true } : e
        );
        setMessages((prev) =>
          prev.map((m) =>
            m.id === targetMessageId
              ? {
                  ...m,
                  content: merged,
                  error: true,
                  truncated: true,
                  errorDetail:
                    err instanceof Error
                      ? err.message
                      : 'Terjadi kesalahan saat melanjutkan respons.',
                  proposedEdits: partialEdits.length > 0 ? partialEdits : m.proposedEdits,
                }
              : m
          )
        );
      }
    } finally {
      abortRef.current = null;
      setIsStreaming(false);
    }
  };

  const handleStopStreaming = (): void => {
    abortRef.current?.abort();
  };

  const handleRetryMessage = (errorMessageId: string): void => {
    if (isStreaming) return;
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
