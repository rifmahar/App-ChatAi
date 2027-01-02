/**
 * useAssistantAi — mengelola konfigurasi endpoint/model Asisten Koding Hybrid,
 * review AI otomatis saat usulan baru selesai muncul, audit modal Arsip Perbaikan,
 * serta penghitung token sesi.
 *
 * Prinsip keamanan: API Key kustom hanya disimpan di memori React (tidak pernah di localStorage).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AIProviderConfig,
  AssistantAiAdvice,
  AssistantAiConfig,
  AssistantArchiveAudit,
  AssistantResponseReview,
  ChatMessage,
  OpenRouterConfig,
  OpenRouterKeyInfo,
  OpenRouterModel,
  WorkspaceFile,
} from '../types';
import type { ProposedChangesSummary } from '../lib/changesTracker';
import {
  DEFAULT_ASSISTANT_AI_CONFIG,
  resolveAssistantTarget,
  runAssistantAiAnalysis,
  runAssistantArchiveAudit,
  runAssistantResponseReview,
} from '../lib/assistantAdvisor';
import {
  buildLocalResponseReview,
  extractMainAiDigest,
} from '../lib/assistantDigest';
import { fetchProviderModels } from '../lib/providerClient';
import {
  normalizeSecretEnvName,
  runGatewayConnectionTest,
} from '../lib/providerHelpers';
import type { PushToastFn } from './useToasts';

const STORAGE_KEY = 'kodesync-assistant-ai-prefs';

export interface UseAssistantAiOptions {
  activeConfig: OpenRouterConfig;
  providers: AIProviderConfig[];
  configuredSecrets: string[];
  changesSummary: ProposedChangesSummary;
  workspaceFiles: WorkspaceFile[];
  messages: ChatMessage[];
  isMainStreaming: boolean;
  pushToast: PushToastFn;
}

export function useAssistantAi({
  activeConfig,
  providers,
  configuredSecrets,
  changesSummary,
  workspaceFiles,
  messages,
  isMainStreaming,
  pushToast,
}: UseAssistantAiOptions) {
  const [config, setConfig] = useState<AssistantAiConfig>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return DEFAULT_ASSISTANT_AI_CONFIG;
      const parsed = JSON.parse(raw) as Partial<AssistantAiConfig>;
      return {
        providerSource:
          typeof parsed.providerSource === 'string' && parsed.providerSource.trim()
            ? parsed.providerSource.trim()
            : '__active__',
        customEndpoint: typeof parsed.customEndpoint === 'string' ? parsed.customEndpoint : '',
        apiKey: '', // Tidak pernah dipulihkan dari localStorage
        secretEnvName:
          typeof parsed.secretEnvName === 'string' && parsed.secretEnvName.trim()
            ? parsed.secretEnvName.trim()
            : undefined,
        model: typeof parsed.model === 'string' ? parsed.model : '',
        autoAnalyzeOnFailure: Boolean(parsed.autoAnalyzeOnFailure),
        autoReviewOnNewEdits:
          typeof parsed.autoReviewOnNewEdits === 'boolean' ? parsed.autoReviewOnNewEdits : true,
      };
    } catch {
      return DEFAULT_ASSISTANT_AI_CONFIG;
    }
  });

  useEffect(() => {
    try {
      // Whitelist eksplisit — apiKey TIDAK PERNAH ditulis ke localStorage
      const nonSecretPrefs = {
        providerSource: config.providerSource,
        customEndpoint: config.customEndpoint,
        secretEnvName: config.secretEnvName,
        model: config.model,
        autoAnalyzeOnFailure: config.autoAnalyzeOnFailure,
        autoReviewOnNewEdits: config.autoReviewOnNewEdits,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(nonSecretPrefs));
    } catch {
      // Abaikan jika storage tidak tersedia
    }
  }, [config]);

  const [models, setModels] = useState<OpenRouterModel[]>([]);
  const [keyInfo, setKeyInfo] = useState<OpenRouterKeyInfo | null>(null);
  const [isLoadingModels, setIsLoadingModels] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testStatus, setTestStatus] = useState<'idle' | 'ok' | 'error'>('idle');
  const [testMessage, setTestMessage] = useState('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [advice, setAdvice] = useState<AssistantAiAdvice | null>(null);

  const [archiveAudit, setArchiveAudit] = useState<AssistantArchiveAudit | null>(null);
  const [isAuditingArchive, setIsAuditingArchive] = useState(false);
  const [archiveAuditError, setArchiveAuditError] = useState<string | null>(null);

  const [aiResponseReview, setAiResponseReview] = useState<AssistantResponseReview | null>(null);
  const [isReviewingResponse, setIsReviewingResponse] = useState(false);
  const [responseReviewError, setResponseReviewError] = useState<string | null>(null);

  const [sessionTokens, setSessionTokens] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const archiveAbortRef = useRef<AbortController | null>(null);
  const responseAbortRef = useRef<AbortController | null>(null);
  const lastAutoReviewKeyRef = useRef<string>('');
  const lastAutoResponseKeyRef = useRef<string>('');
  const lastAutoFailureKeyRef = useRef<string>('');

  // Ekstraksi lokal (0 token) jawaban AI utama terakhir — selalu siap bahkan sebelum API dipanggil
  const lastAssistantMessage = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role === 'assistant' && !m.error && m.content.trim()) return m;
    }
    return null;
  }, [messages]);

  const latestDigest = useMemo(() => {
    if (!lastAssistantMessage || isMainStreaming) return null;
    return extractMainAiDigest(lastAssistantMessage, workspaceFiles);
  }, [lastAssistantMessage, isMainStreaming, workspaceFiles]);

  const responseReview = useMemo<AssistantResponseReview | null>(() => {
    if (!latestDigest) return null;
    if (aiResponseReview && aiResponseReview.sourceMessageId === latestDigest.messageId) {
      return aiResponseReview;
    }
    return buildLocalResponseReview(latestDigest);
  }, [latestDigest, aiResponseReview]);

  const updateConfig = useCallback((patch: Partial<AssistantAiConfig>): void => {
    setConfig((prev) => ({ ...prev, ...patch }));
    if (patch.providerSource !== undefined || patch.customEndpoint !== undefined) {
      setModels([]);
      setKeyInfo(null);
    }
    if (
      patch.providerSource !== undefined ||
      patch.customEndpoint !== undefined ||
      patch.apiKey !== undefined ||
      patch.secretEnvName !== undefined
    ) {
      setTestStatus('idle');
      setTestMessage('');
    }
    setError(null);
  }, []);

  const clearAdvice = useCallback((): void => {
    setAdvice(null);
    setError(null);
  }, []);

  const clearArchiveAudit = useCallback((): void => {
    setArchiveAudit(null);
    setArchiveAuditError(null);
  }, []);

  const clearResponseReview = useCallback((): void => {
    setAiResponseReview(null);
    setResponseReviewError(null);
  }, []);

  const loadModels = useCallback(async (): Promise<void> => {
    let target;
    try {
      target = resolveAssistantTarget(config, activeConfig, providers);
      if (!target.baseUrl) {
        throw new Error('Isi endpoint/base URL terlebih dahulu untuk memuat daftar model.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Konfigurasi endpoint belum valid.';
      setError(msg);
      return;
    }

    setIsLoadingModels(true);
    setError(null);
    try {
      const fetched = await fetchProviderModels(
        target.baseUrl,
        target.apiKey,
        target.secretEnvName,
        target.providerId
      );
      setModels(fetched);
      pushToast({
        type: 'success',
        title: `${fetched.length} model Asisten dimuat`,
        detail: target.label,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memuat daftar model Asisten.';
      setError(msg);
      pushToast({ type: 'error', title: 'Gagal memuat model Asisten', detail: msg });
    } finally {
      setIsLoadingModels(false);
    }
  }, [config, activeConfig, providers, pushToast]);

  const effectiveTarget = (() => {
    try {
      return resolveAssistantTarget(config, activeConfig, providers);
    } catch {
      return null;
    }
  })();

  const canTestConnection = (() => {
    if (!effectiveTarget || !effectiveTarget.baseUrl) return false;
    const cleanSecret = normalizeSecretEnvName(effectiveTarget.secretEnvName || '');
    const secretReady = Boolean(cleanSecret) && configuredSecrets.includes(cleanSecret);
    const matchedProfile =
      effectiveTarget.providerId
        ? providers.find((p) => p.id === effectiveTarget.providerId)
        : undefined;
    const sheetKeyReady = Boolean(
      config.providerSource === '__active__'
        ? activeConfig.hasSheetApiKey
        : matchedProfile?.hasSheetApiKey
    );
    return Boolean(effectiveTarget.apiKey.trim()) || secretReady || sheetKeyReady;
  })();

  const testConnection = useCallback(async (): Promise<void> => {
    let target;
    try {
      target = resolveAssistantTarget(config, activeConfig, providers);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Konfigurasi endpoint belum valid.';
      setTestStatus('error');
      setTestMessage(msg);
      return;
    }

    const matchedProfile =
      target.providerId ? providers.find((p) => p.id === target.providerId) : undefined;
    const hasActiveSheetKey = Boolean(
      config.providerSource === '__active__'
        ? activeConfig.hasSheetApiKey
        : matchedProfile?.hasSheetApiKey
    );

    setIsTesting(true);
    setTestStatus('idle');
    setTestMessage('');
    setError(null);
    try {
      const result = await runGatewayConnectionTest({
        baseUrl: target.baseUrl,
        apiKey: target.apiKey,
        secretEnvName: target.secretEnvName,
        providerId: target.providerId,
        configuredSecrets,
        hasActiveSheetKey,
      });

      if (config.providerSource === '__custom__' && result.cleanUrl) {
        setConfig((prev) => ({ ...prev, customEndpoint: result.cleanUrl }));
      }

      if (result.ok) {
        setKeyInfo(result.keyInfo);
        setModels(result.models);
        if (!config.model.trim() && result.models.length > 0) {
          setConfig((prev) => ({ ...prev, model: result.models[0].id }));
        }
        setTestStatus('ok');
        setTestMessage(result.message);
      } else {
        setTestStatus('error');
        setTestMessage(result.message);
      }
    } finally {
      setIsTesting(false);
    }
  }, [config, activeConfig, providers, configuredSecrets]);

  const stopAnalysis = useCallback((): void => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsAnalyzing(false);
  }, []);

  const stopResponseReview = useCallback((): void => {
    responseAbortRef.current?.abort();
    responseAbortRef.current = null;
    setIsReviewingResponse(false);
  }, []);

  const runResponseReview = useCallback(
    async (opts?: { silent?: boolean }): Promise<void> => {
      if (!latestDigest) return;
      responseAbortRef.current?.abort();
      const controller = new AbortController();
      responseAbortRef.current = controller;

      setIsReviewingResponse(true);
      setResponseReviewError(null);
      try {
        const result = await runAssistantResponseReview({
          assistantConfig: config,
          activeConfig,
          providers,
          digest: latestDigest,
          messages,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setAiResponseReview(result);
        if (result.totalTokens && result.totalTokens > 0) {
          setSessionTokens((prev) => prev + (result.totalTokens || 0));
        }
        if (result.alignmentStatus === 'hallucinating' || result.verdict === 'halt') {
          pushToast({
            type: 'error',
            title: 'Asisten AI memberi peringatan pada jawaban utama',
            detail: result.hallucinationWarning || result.recommendation,
          });
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        const msg = err instanceof Error ? err.message : 'Gagal menganalisa jawaban AI utama.';
        setResponseReviewError(msg);
        if (!opts?.silent) {
          pushToast({ type: 'error', title: 'Analisa jawaban gagal', detail: msg });
        }
      } finally {
        if (responseAbortRef.current === controller) {
          responseAbortRef.current = null;
          setIsReviewingResponse(false);
        }
      }
    },
    [latestDigest, config, activeConfig, providers, messages, pushToast]
  );

  const runAnalysis = useCallback(
    async (opts?: { silent?: boolean }): Promise<void> => {
      if (changesSummary.total === 0) return;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setIsAnalyzing(true);
      setError(null);
      try {
        const result = await runAssistantAiAnalysis({
          assistantConfig: config,
          activeConfig,
          providers,
          summary: changesSummary,
          workspaceFiles,
          messages,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setAdvice(result);
        if (result.totalTokens && result.totalTokens > 0) {
          setSessionTokens((prev) => prev + (result.totalTokens || 0));
        }
        if (result.alignmentStatus === 'hallucinating') {
          pushToast({
            type: 'error',
            title: 'Asisten AI mendeteksi indikasi halu / melenceng',
            detail: result.hallucinationWarning || result.workSummary,
          });
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        const msg = err instanceof Error ? err.message : 'Gagal menjalankan review Asisten AI.';
        setError(msg);
        if (!opts?.silent) {
          pushToast({ type: 'error', title: 'Review Asisten AI gagal', detail: msg });
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          setIsAnalyzing(false);
        }
      }
    },
    [config, activeConfig, providers, changesSummary, workspaceFiles, messages, pushToast]
  );

  const runArchiveAudit = useCallback(async (): Promise<void> => {
    if (changesSummary.appliedItems.length === 0) return;
    archiveAbortRef.current?.abort();
    const controller = new AbortController();
    archiveAbortRef.current = controller;

    setIsAuditingArchive(true);
    setArchiveAuditError(null);
    try {
      const result = await runAssistantArchiveAudit({
        assistantConfig: config,
        activeConfig,
        providers,
        appliedItems: changesSummary.appliedItems,
        summary: changesSummary,
        workspaceFiles,
        messages,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setArchiveAudit(result);
      if (result.totalTokens && result.totalTokens > 0) {
        setSessionTokens((prev) => prev + (result.totalTokens || 0));
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      const msg = err instanceof Error ? err.message : 'Gagal menganalisa arsip perbaikan.';
      setArchiveAuditError(msg);
      pushToast({ type: 'error', title: 'Audit Arsip gagal', detail: msg });
    } finally {
      if (archiveAbortRef.current === controller) {
        archiveAbortRef.current = null;
        setIsAuditingArchive(false);
      }
    }
  }, [config, activeConfig, providers, changesSummary, workspaceFiles, messages, pushToast]);

  // Reset saat seluruh riwayat chat dibersihkan
  useEffect(() => {
    if (messages.length === 0) {
      setAiResponseReview(null);
      setResponseReviewError(null);
      lastAutoResponseKeyRef.current = '';
    }
    if (changesSummary.total === 0) {
      setAdvice(null);
      setError(null);
      setArchiveAudit(null);
      setArchiveAuditError(null);
      lastAutoReviewKeyRef.current = '';
      lastAutoFailureKeyRef.current = '';
    }
  }, [messages.length, changesSummary.total]);

  // REVIEW JAWABAN AI UTAMA OTOMATIS: membaca ringkasan jawaban (termasuk konfirmasi sebelum coding)
  useEffect(() => {
    if (!config.autoReviewOnNewEdits) return;
    if (isMainStreaming) return;
    if (!latestDigest) return;
    if (!canTestConnection || !effectiveTarget?.model) return;
    // Jika jawaban terakhir memiliki usulan edit pending, review kode yang lebih detail dijalankan oleh effect di bawah
    if (changesSummary.pendingItems.length > 0 && latestDigest.proposedEditCount > 0) return;

    const respKey = `${latestDigest.messageId}:${latestDigest.originalChars}`;
    if (respKey === lastAutoResponseKeyRef.current || isReviewingResponse) return;
    lastAutoResponseKeyRef.current = respKey;
    void runResponseReview({ silent: true });
  }, [
    config.autoReviewOnNewEdits,
    isMainStreaming,
    latestDigest,
    canTestConnection,
    effectiveTarget?.model,
    changesSummary.pendingItems.length,
    isReviewingResponse,
    runResponseReview,
  ]);

  // REVIEW AI OTOMATIS: berjalan begitu AI utama selesai streaming dan ada perubahan belum diterapkan
  useEffect(() => {
    if (!config.autoReviewOnNewEdits) return;
    if (isMainStreaming) return;
    if (!canTestConnection || !effectiveTarget?.model) return;
    if (changesSummary.pendingItems.length === 0) return;

    const reviewKey = changesSummary.pendingItems
      .map((i) => `${i.edit.id}:${i.edit.path}:${i.edit.action}`)
      .join('|');
    if (reviewKey === lastAutoReviewKeyRef.current || isAnalyzing) return;
    lastAutoReviewKeyRef.current = reviewKey;
    void runAnalysis({ silent: true });
  }, [
    config.autoReviewOnNewEdits,
    isMainStreaming,
    canTestConnection,
    effectiveTarget?.model,
    changesSummary.pendingItems,
    isAnalyzing,
    runAnalysis,
  ]);

  // Opsional: analisis ulang otomatis saat ada file gagal diterapkan
  useEffect(() => {
    if (!config.autoAnalyzeOnFailure) return;
    if (isMainStreaming || !canTestConnection || !effectiveTarget?.model) return;
    if (changesSummary.failedItems.length === 0) {
      lastAutoFailureKeyRef.current = '';
      return;
    }
    const key = changesSummary.failedItems
      .map((i) => `${i.edit.id}:${i.status}:${i.edit.failedPatchCount ?? 0}`)
      .join('|');
    if (key === lastAutoFailureKeyRef.current || isAnalyzing) return;
    lastAutoFailureKeyRef.current = key;
    void runAnalysis({ silent: true });
  }, [
    config.autoAnalyzeOnFailure,
    isMainStreaming,
    canTestConnection,
    effectiveTarget?.model,
    changesSummary.failedItems,
    isAnalyzing,
    runAnalysis,
  ]);

  return {
    config,
    updateConfig,
    models,
    keyInfo,
    isLoadingModels,
    loadModels,
    isTesting,
    testStatus,
    testMessage,
    canTestConnection,
    testConnection,
    isAnalyzing,
    runAnalysis,
    stopAnalysis,
    advice,
    clearAdvice,
    error,
    latestDigest,
    responseReview,
    isReviewingResponse,
    responseReviewError,
    runResponseReview,
    stopResponseReview,
    clearResponseReview,
    archiveAudit,
    isAuditingArchive,
    archiveAuditError,
    runArchiveAudit,
    clearArchiveAudit,
    sessionTokens,
    effectiveTarget,
  };
}
