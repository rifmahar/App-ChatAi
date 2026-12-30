/**
 * useChatStream — mengelola riwayat percakapan, streaming payload AI,
 * loop pembacaan file Sandbox (<read_file>), penyimpanan catatan memori Lv.3,
 * serta penerapan edit file usulan AI.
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
  buildOpenRouterPayload,
  createCompactPayloadPreview,
  normalizeMemoryLevel,
  sendOpenRouterPayload,
} from '../lib/api';
import {
  extractMemoryNotes,
  extractProposedEdits,
  extractReadFileRequests,
} from '../lib/fileParser';
import type { PushToastFn } from './useToasts';

export interface UseChatStreamOptions {
  config: OpenRouterConfig;
  setConfig: Dispatch<SetStateAction<OpenRouterConfig>>;
  files: WorkspaceFile[];
  attachedPaths: string[];
  activeProviderId: string;
  activeConfigHasAuth: boolean;
  setActiveFilePath?: (path: string | null) => void;
  setPreviewEdit: (edit: ProposedFileEdit | null) => void;
  applyEditToWorkspace: (edit: ProposedFileEdit) => void;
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
      const maxRounds = config.sandboxIndexMode !== false && config.mode === 'builder' ? 4 : 1;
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
          activeProviderId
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
          const limitedPaths = requestedPaths.slice(0, 6);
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
        const { cleanContent, notes } = extractMemoryNotes(finalResult.content);
        const proposedEdits = extractProposedEdits(cleanContent);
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
          prev.map((m) =>
            m.id === assistantId && !m.content.trim()
              ? {
                  ...m,
                  error: true,
                  content: 'Respons dihentikan sebelum model mengirimkan jawaban.',
                }
              : m
          )
        );
        pushToast({ type: 'info', title: 'Streaming dihentikan' });
      } else {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  error: true,
                  content:
                    err instanceof Error
                      ? err.message
                      : 'Terjadi kesalahan saat mengirim payload ke OpenRouter.',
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
    applyEditToWorkspace(edit);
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
    pushToast({
      type: 'success',
      title: `Diterapkan ke ${edit.path}`,
      detail: 'Tinjau Diff lalu Push lewat Pengaturan GitHub saat siap.',
    });
  };

  const handleApplyAllEdits = (messageId: string, edits: ProposedFileEdit[]): void => {
    const pending = edits.filter((e) => !e.applied);
    for (const edit of pending) {
      applyEditToWorkspace(edit);
    }
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId
          ? {
              ...m,
              proposedEdits: m.proposedEdits?.map((e) => ({ ...e, applied: true })),
            }
          : m
      )
    );
    setPreviewEdit(null);
    pushToast({
      type: 'success',
      title: `${pending.length} file berhasil diterapkan`,
    });
  };

  const handlePreviewProposedEdit = (edit: ProposedFileEdit): void => {
    onSelectDiffFile(edit.path);
    setPreviewEdit(edit);
  };

  const clearMessages = (): void => {
    setMessages([]);
  };

  return {
    messages,
    chatInput,
    setChatInput,
    isStreaming,
    handleSendMessage,
    handleStopStreaming,
    handleRetryMessage,
    handleApplyProposedEdit,
    handleApplyAllEdits,
    handlePreviewProposedEdit,
    clearMessages,
  };
}
