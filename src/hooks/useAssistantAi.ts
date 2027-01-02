/**
 * useAssistantAi — mengelola konfigurasi endpoint/model Asisten Koding Hybrid,
 * review AI otomatis saat usulan baru selesai muncul (dengan debounce anti-spam),
 * audit modal Arsip Perbaikan, serta budget token sesi (mode hemat saat cap tercapai).
 *
 * Prinsip keamanan: API Key kustom hanya disimpan di memori React (tidak pernah di localStorage).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AIProviderConfig,
  AssistantAiAdvice,
  AssistantAiConfig,
  AssistantArchiveAudit,
  AssistantFollowUpMessage,
  AssistantResponseReview,
  ChatMessage,
  OpenRouterConfig,
  OpenRouterKeyInfo,
  OpenRouterModel,
  ProposedFileEdit,
  WorkspaceFile,
} from '../types';
import type { ProposedChangesSummary } from '../lib/changesTracker';
import {
  DEFAULT_ASSISTANT_AI_CONFIG,
  resolveAssistantTarget,
  runAssistantAiAnalysis,
  runAssistantArchiveAudit,
  runAssistantFollowUp,
  runAssistantResponseReview,
} from '../lib/assistantAdvisor';
import {
  buildLocalResponseReview,
  extractMainAiDigest,
} from '../lib/assistantDigest';
import { fetchProviderModels } from '../lib/providerClient';
import { runLocalAssistantLint } from '../lib/assistantLint';
import { detectPendingAiAction } from '../lib/pendingActionDetector';
import {
  applyProgressToPlan,
  extractWorkPlanFromText,
  isPlanComplete,
  nextPendingStep,
  parseWorkPlanAiResponse,
  type WorkPlan,
} from '../lib/workPlan';
import {
  normalizeSecretEnvName,
  runGatewayConnectionTest,
} from '../lib/providerHelpers';
import { useDebouncedValue } from './useDebouncedValue';
import type { PushToastFn } from './useToasts';

const STORAGE_KEY = 'kodesync-assistant-ai-prefs';
const BUDGET_STORAGE_KEY = 'kodesync-assistant-ai-budget-cap';
const DEFAULT_MAX_SESSION_TOKENS = 20000;
const MIN_BUDGET_TOKENS = 1000;
const MAX_BUDGET_TOKENS = 2_000_000;
// Jeda sebelum auto-review dipicu setelah antrean berhenti berubah — mencegah
// review berbayar terpanggil berulang saat user menolak/menerapkan file satu per satu.
const AUTO_REVIEW_DEBOUNCE_MS = 1500;

// ===== PERSIST REVIEW (Fase 2) =====
// Cache hasil review + thread follow-up per sesi chat di sessionStorage agar
// bertahan melewati reload tab. Kunci validasi (digestMessageId) memastikan cache
// hanya dipulihkan untuk pesan AI utama yang sama.
const REVIEW_CACHE_KEY = 'kodesync-assistant-review-cache';
// Batas ukuran payload cache — digest/advice ekstrem tidak boleh mengguncang kuota storage.
const MAX_REVIEW_CACHE_BYTES = 120_000;

// ===== AUTO-PILOT =====
// Batas aksi otomatis per sesi chat — mencegah loop tak terkendali (mis. continue
// berulang tanpa kemajuan). Setelah habis, Auto-Pilot berhenti dan memberi tahu user.
const AUTO_PILOT_MAX_ACTIONS = 10;

export interface UseAssistantAiOptions {
  activeConfig: OpenRouterConfig;
  providers: AIProviderConfig[];
  configuredSecrets: string[];
  changesSummary: ProposedChangesSummary;
  workspaceFiles: WorkspaceFile[];
  messages: ChatMessage[];
  isMainStreaming: boolean;
  pushToast: PushToastFn;
  /** AUTO-PILOT: lanjutkan respons AI utama yang terpotong (dipanggil otomatis). */
  onContinueMessage: (messageId: string) => void;
  /** AUTO-PILOT: minta AI utama membuat ulang patch yang gagal diterapkan. */
  onRequestAiFixMultiplePatches: (edit: ProposedFileEdit) => void;
  /** WORK PLAN: masukkan prompt pemicu tahap ke kotak chat utama (menunggu klik user). */
  onSendPromptToMainChat: (prompt: string) => void;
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
  onContinueMessage,
  onRequestAiFixMultiplePatches,
  onSendPromptToMainChat,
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
        autoPilot: parsed.autoPilot === true,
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
        autoPilot: config.autoPilot === true,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(nonSecretPrefs));
    } catch {
      // Abaikan jika storage tidak tersedia
    }
  }, [config]);

  // ===== BUDGET TOKEN SESI (C.11) =====
  // Batas dipersist terpisah dari prefs (angka non-sensitif, tidak perlu menyentuh AssistantAiConfig).
  const [maxSessionTokens, setMaxSessionTokens] = useState<number>(() => {
    try {
      const raw = localStorage.getItem(BUDGET_STORAGE_KEY);
      const n = raw ? Number.parseInt(raw, 10) : NaN;
      return Number.isFinite(n) && n >= MIN_BUDGET_TOKENS ? n : DEFAULT_MAX_SESSION_TOKENS;
    } catch {
      return DEFAULT_MAX_SESSION_TOKENS;
    }
  });

  const updateBudgetCap = useCallback((n: number): void => {
    const safe = Number.isFinite(n)
      ? Math.min(MAX_BUDGET_TOKENS, Math.max(MIN_BUDGET_TOKENS, Math.round(n)))
      : DEFAULT_MAX_SESSION_TOKENS;
    setMaxSessionTokens(safe);
    try {
      localStorage.setItem(BUDGET_STORAGE_KEY, String(safe));
    } catch {
      // Abaikan jika storage tidak tersedia
    }
  }, []);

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

  // ===== FOLLOW-UP CHAT (tanya-jawab dengan Asisten pada laporan review) =====
  const [followUpMessages, setFollowUpMessages] = useState<AssistantFollowUpMessage[]>([]);
  const [isAskingFollowUp, setIsAskingFollowUp] = useState(false);
  const [followUpError, setFollowUpError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const archiveAbortRef = useRef<AbortController | null>(null);
  const responseAbortRef = useRef<AbortController | null>(null);
  const lastAutoReviewKeyRef = useRef<string>('');
  const lastAutoResponseKeyRef = useRef<string>('');
  const lastAutoFailureKeyRef = useRef<string>('');
  const budgetWarnedRef = useRef(false);
  const followUpAbortRef = useRef<AbortController | null>(null);
  // Ref agar askFollowUp selalu membaca riwayat terbaru tanpa masuk deps callback.
  const followUpMessagesRef = useRef<AssistantFollowUpMessage[]>([]);
  useEffect(() => {
    followUpMessagesRef.current = followUpMessages;
  }, [followUpMessages]);

  // ===== AUTO-PILOT: state & ref dedupe =====
  const [autoPilotActionsUsed, setAutoPilotActionsUsed] = useState(0);
  const [autoPilotIdeas, setAutoPilotIdeas] = useState<string[]>([]);
  const autoContinuedMsgIdRef = useRef('');
  const autoFixKeyRef = useRef('');
  const fileAskNotifiedRef = useRef('');
  const ideasDoneKeyRef = useRef('');
  const autoPilotWarnedRef = useRef(false);

  const clearAutoPilotIdeas = useCallback((): void => {
    setAutoPilotIdeas([]);
  }, []);

  // ===== WORK PLAN TRACKER (Fase 4) =====
  // Rencana kerja bertahan lintas giliran chat (tidak tertimpa digest baru).
  const [workPlan, setWorkPlan] = useState<WorkPlan | null>(null);
  /** Tahap yang ditawarkan lewat popup "Mulai Tahap N" — menunggu klik user. */
  const [planPromptStep, setPlanPromptStep] = useState<number | null>(null);
  const planPromptedKeyRef = useRef('');
  const planFinalReviewedRef = useRef('');
  const planAiTriedMsgIdRef = useRef('');

  const clearWorkPlan = useCallback((): void => {
    setWorkPlan(null);
    setPlanPromptStep(null);
  }, []);

  const dismissPlanPrompt = useCallback((): void => {
    setPlanPromptStep(null);
  }, []);

  /** Popup menunggu klik user: tombol pada kartu memasukkan prompt ke chat utama. */
  const startPlanStep = useCallback(
    (stepNo: number, title: string): void => {
      onSendPromptToMainChat(
        `Silakan lanjutkan mengerjakan Tahap ${stepNo} — ${title} sesuai rencana kerja.`
      );
      setPlanPromptStep(null);
    },
    [onSendPromptToMainChat]
  );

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

  // ===== PULIHKAN CACHE REVIEW (Fase 2) — sekali, saat digest pertama tersedia =====
  const reviewCacheRestoredRef = useRef(false);
  useEffect(() => {
    if (!latestDigest || reviewCacheRestoredRef.current) return;
    reviewCacheRestoredRef.current = true;
    try {
      const raw = sessionStorage.getItem(REVIEW_CACHE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        digestMessageId?: string | null;
        pendingKey?: string;
        failedKey?: string;
        advice?: AssistantAiAdvice | null;
        responseReview?: AssistantResponseReview | null;
        followUpMessages?: AssistantFollowUpMessage[];
        workPlan?: WorkPlan | null;
        sessionTokens?: number;
      };
      // Cache dari pesan/chat lain → buang, jangan dipulihkan.
      if (parsed.digestMessageId !== latestDigest.messageId) {
        sessionStorage.removeItem(REVIEW_CACHE_KEY);
        return;
      }
      // 1) Laporan review changes (validasi bentuk minimum).
      if (parsed.advice && typeof parsed.advice.workSummary === 'string') {
        setAdvice(parsed.advice);
      }
      // 2) Review jawaban AI utama — hanya hasil mode 'ai' (mode lokal dihitung ulang gratis).
      if (
        parsed.responseReview &&
        parsed.responseReview.mode === 'ai' &&
        parsed.responseReview.sourceMessageId === latestDigest.messageId
      ) {
        setAiResponseReview(parsed.responseReview);
        // Cegah auto-review mengulang hasil yang sudah ada.
        lastAutoResponseKeyRef.current = `${latestDigest.messageId}:${latestDigest.originalChars}`;
      }
      // 3) Thread follow-up.
      if (Array.isArray(parsed.followUpMessages)) {
        setFollowUpMessages(parsed.followUpMessages);
      }
      // 3b) Work plan — hanya bila masih milik pesan AI utama yang sama.
      if (
        parsed.workPlan &&
        parsed.workPlan.sourceMessageId === latestDigest.messageId &&
        Array.isArray(parsed.workPlan.steps)
      ) {
        setWorkPlan(parsed.workPlan);
      }
      // 4) Pemakaian budget token sesi.
      if (Number.isFinite(parsed.sessionTokens) && (parsed.sessionTokens ?? 0) > 0) {
        setSessionTokens(parsed.sessionTokens as number);
      }
      // 5) Anti-review-ulang: bila antrean pending/failed identik dengan saat save,
      //    pulihkan kunci dedupe agar reload tidak memicu review berbayar ulang.
      const currentPendingKey = changesSummary.pendingItems
        .map((i) => `${i.edit.id}:${i.edit.path}:${i.edit.action}`)
        .join('|');
      if (parsed.pendingKey !== undefined && parsed.pendingKey === currentPendingKey) {
        lastAutoReviewKeyRef.current = currentPendingKey;
      }
      const currentFailedKey = changesSummary.failedItems
        .map((i) => `${i.edit.id}:${i.status}:${i.edit.failedPatchCount ?? 0}`)
        .join('|');
      if (parsed.failedKey !== undefined && parsed.failedKey === currentFailedKey) {
        lastAutoFailureKeyRef.current = currentFailedKey;
      }
    } catch {
      // Cache korup / JSON tidak valid → abaikan dan biarkan dibuat ulang.
      try {
        sessionStorage.removeItem(REVIEW_CACHE_KEY);
      } catch {
        // storage tidak tersedia
      }
      // Auto-Pilot: reset seluruh penghitung & dedupe per sesi chat.
      setAutoPilotActionsUsed(0);
      setAutoPilotIdeas([]);
      autoContinuedMsgIdRef.current = '';
      autoFixKeyRef.current = '';
      fileAskNotifiedRef.current = '';
      ideasDoneKeyRef.current = '';
      autoPilotWarnedRef.current = false;
      // Work Plan Tracker ikut dibersihkan bersama sesi chat.
      setWorkPlan(null);
      setPlanPromptStep(null);
      planPromptedKeyRef.current = '';
      planFinalReviewedRef.current = '';
      planAiTriedMsgIdRef.current = '';
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latestDigest]);

  // ===== SIMPAN CACHE REVIEW (Fase 2) — setelah upaya pemulihan pertama selesai =====
  useEffect(() => {
    if (!reviewCacheRestoredRef.current) return;
    try {
      const payload = JSON.stringify({
        digestMessageId: latestDigest?.messageId ?? null,
        pendingKey: changesSummary.pendingItems
          .map((i) => `${i.edit.id}:${i.edit.path}:${i.edit.action}`)
          .join('|'),
        failedKey: changesSummary.failedItems
          .map((i) => `${i.edit.id}:${i.status}:${i.edit.failedPatchCount ?? 0}`)
          .join('|'),
        advice,
        responseReview: aiResponseReview,
        followUpMessages,
        workPlan,
        sessionTokens,
        savedAt: Date.now(),
      });
      if (payload.length <= MAX_REVIEW_CACHE_BYTES) {
        sessionStorage.setItem(REVIEW_CACHE_KEY, payload);
      }
    } catch {
      // Kuota penuh / storage tidak tersedia — persist bersifat best-effort.
    }
  }, [latestDigest, advice, aiResponseReview, followUpMessages, sessionTokens, changesSummary.pendingItems, changesSummary.failedItems]);

  // ===== DEBOUNCE AUTO-REVIEW (3.16) =====
  // Selama streaming / saat user menolak-menerapkan file beruntun, identitas array
  // terus berubah dan debounce terus di-reset. Review AI hanya dipicu 1,5 detik
  // SETELAH antrean benar-benar stabil — panggilan berbayar jauh lebih hemat.
  const debouncedPendingItems = useDebouncedValue(
    changesSummary.pendingItems,
    AUTO_REVIEW_DEBOUNCE_MS
  );
  const debouncedFailedItems = useDebouncedValue(
    changesSummary.failedItems,
    AUTO_REVIEW_DEBOUNCE_MS
  );
  const debouncedLatestDigest = useDebouncedValue(latestDigest, AUTO_REVIEW_DEBOUNCE_MS);
  // Respons AI utama terakhir (versi stabil) — dasar semua aksi Auto-Pilot.
  const debouncedLastAssistant = useDebouncedValue(lastAssistantMessage, 1200);

  const budgetExhausted = sessionTokens >= maxSessionTokens;
  const budgetGuardMessage = useMemo(
    () =>
      `Budget token sesi tercapai (${sessionTokens.toLocaleString('id-ID')}/` +
      `${maxSessionTokens.toLocaleString('id-ID')}). ` +
      'Naikkan batas di Opsi Cepat Asisten untuk melanjutkan review AI.',
    [sessionTokens, maxSessionTokens]
  );

  // Di-memo agar referensi objek stabil. `effectiveTarget` dipakai sebagai dependency
  // useMemo(assistantAiPanelBinding) di App — versi IIFE membuat memo itu selalu pecah,
  // sehingga SettingsModal & EditorAndDiffPanel ikut render ulang tiap render App.
  const effectiveTarget = useMemo(() => {
    try {
      return resolveAssistantTarget(config, activeConfig, providers);
    } catch {
      return null;
    }
  }, [config, activeConfig, providers]);

  // Lint lokal 0-token atas seluruh antrean usulan — diekspos ke panel dan
  // otomatis ikut disisipkan ke prompt review AI oleh assistantAdvisor.
  const lintFindings = useMemo(
    () => runLocalAssistantLint(changesSummary.items, workspaceFiles),
    [changesSummary.items, workspaceFiles]
  );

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

  const runArchiveAuditRef = useRef<(() => Promise<void>) | null>(null);

  // ===== WORK PLAN: ekstraksi regex 0-token dari jawaban AI utama =====
  useEffect(() => {
    const m = debouncedLastAssistant;
    if (!m || m.role !== 'assistant' || m.error || isMainStreaming) return;
    const found = extractWorkPlanFromText(m.content, m.id);
    if (found) {
      // Pertahankan progres plan lama bila jumlah tahap sama (jawaban berulang),
      // selain itu gunakan plan baru dengan status awal.
      setWorkPlan((prev) => {
        if (
          prev &&
          prev.steps.length === found.steps.length &&
          prev.steps.every((s, i) => s.no === found.steps[i].no)
        ) {
          return { ...found, steps: prev.steps.map((s) => ({ ...s })) };
        }
        return found;
      });
      planAiTriedMsgIdRef.current = m.id;
    } else if (
      // FALLBACK AI: regex tidak menemukan apa pun → minta asisten mengekstrak
      // (berbayar — hanya sekali per pesan, guard budget & koneksi).
      config.autoPilot &&
      canTestConnection &&
      effectiveTarget?.model &&
      !budgetExhausted &&
      planAiTriedMsgIdRef.current !== m.id
    ) {
      planAiTriedMsgIdRef.current = m.id;
      void (async () => {
        try {
          const res = await runAssistantFollowUp({
            assistantConfig: config,
            activeConfig,
            providers,
            question:
              'Dari jawaban AI utama di bawah, ekstrak rencana kerja bertahap bila ADA. ' +
              'Jawab HANYA baris berformat "TAHAP N: judul singkat" (satu baris per tahap, urut). ' +
              'Bila tidak ada tahapan, jawab persis: TIDAK ADA.',
            digest: latestDigest,
            advice: null,
            history: [],
            queueStats: {
              total: changesSummary.total,
              pending: changesSummary.pendingItems.length,
              failed: changesSummary.failedItems.length,
              applied: changesSummary.appliedItems.length,
              rejected: changesSummary.rejectedCount,
            },
          });
          if (res.totalTokens && res.totalTokens > 0) {
            setSessionTokens((prev) => prev + (res.totalTokens || 0));
          }
          if (/^TIDAK ADA/i.test(res.content.trim())) return;
          const plan = parseWorkPlanAiResponse(res.content, m.id);
          if (plan) setWorkPlan(plan);
        } catch {
          // Ekstraksi plan bersifat bonus — kegagalan diabaikan.
        }
      })();
    }
  }, [
    debouncedLastAssistant,
    isMainStreaming,
    config.autoPilot,
    config,
    activeConfig,
    providers,
    latestDigest,
    changesSummary,
    canTestConnection,
    effectiveTarget?.model,
    budgetExhausted,
  ]);

  // ===== WORK PLAN: update status tahapan dari progres review AI / antrean =====
  useEffect(() => {
    if (!workPlan) return;
    let doneCount: number | null = null;
    if (advice && advice.planProgressPct > 0) {
      // Progres persen dari review AI dipetakan proporsional ke jumlah tahap.
      doneCount = (advice.planProgressPct / 100) * workPlan.steps.length;
    } else if (
      changesSummary.pendingItems.length === 0 &&
      changesSummary.failedItems.length === 0 &&
      changesSummary.appliedItems.length > 0
    ) {
      // Semua file usulan sudah diterapkan → seluruh tahap selesai.
      doneCount = workPlan.steps.length;
    }
    if (doneCount === null) return;
    setWorkPlan((prev) => (prev ? applyProgressToPlan(prev, doneCount as number) : prev));
  }, [workPlan, advice, changesSummary]);

  // ===== WORK PLAN: popup "Mulai Tahap N" saat Auto-Pilot aktif — MENUNGGU KLIK USER =====
  useEffect(() => {
    if (!config.autoPilot || !workPlan || isMainStreaming) return;
    if (isPlanComplete(workPlan)) return;
    const step = nextPendingStep(workPlan);
    if (!step) return;
    const key = `${workPlan.id}:${step.no}`;
    if (planPromptedKeyRef.current === key) return;
    planPromptedKeyRef.current = key;
    setPlanPromptStep(step.no);
    pushToast({
      type: 'info',
      title: `Rencana kerja terdeteksi: ${workPlan.steps.length} tahap`,
      detail: `Tahap berikutnya: Tahap ${step.no} — ${step.title}. Buka panel Asisten untuk memulai.`,
    });
  }, [config.autoPilot, workPlan, isMainStreaming, pushToast]);

  // ===== WORK PLAN: tahap terakhir selesai → review hasil akhir OTOMATIS =====
  useEffect(() => {
    if (!config.autoPilot || !workPlan || budgetExhausted) return;
    if (!isPlanComplete(workPlan)) return;
    if (planFinalReviewedRef.current === workPlan.id) return;
    if (changesSummary.appliedItems.length === 0) return;
    planFinalReviewedRef.current = workPlan.id;
    pushToast({
      type: 'success',
      title: 'Auto-Pilot: seluruh tahapan selesai',
      detail: 'Menjalankan review hasil akhir atas seluruh perubahan yang diterapkan...',
    });
    void runArchiveAuditRef.current?.();
  }, [config.autoPilot, workPlan, budgetExhausted, changesSummary.appliedItems.length]);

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

  const clearFollowUps = useCallback((): void => {
    setFollowUpMessages([]);
    setFollowUpError(null);
  }, []);

  /** Reset penghitung token sesi asisten ke 0 (tombol ↺ di meter budget).
   *  Mode hemat otomatis nonaktif kembali; batas (cap) tidak berubah. */
  const resetSessionTokens = useCallback((): void => {
    setSessionTokens(0);
    budgetWarnedRef.current = false;
  }, []);

  const stopFollowUp = useCallback((): void => {
    followUpAbortRef.current?.abort();
    followUpAbortRef.current = null;
    setIsAskingFollowUp(false);
  }, []);

  /**
   * Tanya Asisten tentang laporan review / item antrean.
   * BOLEH dijalankan saat chat utama masih streaming (endpoint asisten terpisah);
   * yang dikunci saat streaming hanyalah tombol "Kirim ke Chat Utama" di UI.
   * Token pemakaian dihitung ke budget sesi yang sama dengan review lain.
   */
  const askFollowUp = useCallback(
    async (question: string, itemOrder?: number): Promise<void> => {
      const q = question.trim();
      if (!q) return;
      // GUARD BUDGET: follow-up juga berbayar — ikut cap token sesi.
      if (budgetExhausted) {
        setFollowUpError(budgetGuardMessage);
        return;
      }
      if (!canTestConnection || !effectiveTarget?.model) {
        setFollowUpError(
          'Provider/model Asisten AI belum siap — atur terlebih dahulu di Pengaturan Asisten.'
        );
        return;
      }
      followUpAbortRef.current?.abort();
      const controller = new AbortController();
      followUpAbortRef.current = controller;

      const userMsg: AssistantFollowUpMessage = {
        id: `fu-${Date.now()}-u`,
        role: 'user',
        content: q,
        createdAt: Date.now(),
        itemOrder,
      };
      setFollowUpMessages((prev) => [...prev, userMsg]);
      setIsAskingFollowUp(true);
      setFollowUpError(null);
      try {
        const result = await runAssistantFollowUp({
          assistantConfig: config,
          activeConfig,
          providers,
          question: q,
          itemOrder,
          advice,
          digest: latestDigest,
          history: followUpMessagesRef.current
            .slice(-6)
            .map((m) => ({ role: m.role, content: m.content })),
          queueStats: {
            total: changesSummary.total,
            pending: changesSummary.pendingCount,
            failed: changesSummary.failedCount,
            applied: changesSummary.appliedCount,
            rejected: changesSummary.rejectedCount,
          },
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        const assistantMsg: AssistantFollowUpMessage = {
          id: `fu-${Date.now()}-a`,
          role: 'assistant',
          content: result.content || '(Asisten tidak memberikan jawaban.)',
          createdAt: Date.now(),
          itemOrder,
          model: result.model,
          totalTokens: result.totalTokens,
        };
        setFollowUpMessages((prev) => [...prev, assistantMsg]);
        if (result.totalTokens && result.totalTokens > 0) {
          setSessionTokens((prev) => prev + (result.totalTokens || 0));
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        const msg = err instanceof Error ? err.message : 'Gagal bertanya ke Asisten AI.';
        setFollowUpError(msg);
      } finally {
        if (followUpAbortRef.current === controller) {
          followUpAbortRef.current = null;
          setIsAskingFollowUp(false);
        }
      }
    },
    [
      config,
      activeConfig,
      providers,
      advice,
      latestDigest,
      changesSummary,
      canTestConnection,
      effectiveTarget?.model,
      budgetExhausted,
      budgetGuardMessage,
    ]
  );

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
      // GUARD BUDGET: hentikan review berbayar bila token sesi sudah habis.
      if (budgetExhausted) {
        setResponseReviewError(budgetGuardMessage);
        if (!opts?.silent) {
          pushToast({ type: 'error', title: 'Mode hemat aktif', detail: budgetGuardMessage });
        }
        return;
      }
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
    [latestDigest, config, activeConfig, providers, messages, pushToast, budgetExhausted, budgetGuardMessage]
  );

  const runAnalysis = useCallback(
    async (opts?: { silent?: boolean }): Promise<void> => {
      if (changesSummary.total === 0) return;
      // GUARD BUDGET: hentikan review berbayar bila token sesi sudah habis.
      if (budgetExhausted) {
        setError(budgetGuardMessage);
        if (!opts?.silent) {
          pushToast({ type: 'error', title: 'Mode hemat aktif', detail: budgetGuardMessage });
        }
        return;
      }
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
    [config, activeConfig, providers, changesSummary, workspaceFiles, messages, pushToast, budgetExhausted, budgetGuardMessage]
  );

  const runArchiveAudit = useCallback(async (): Promise<void> => {
    if (changesSummary.appliedItems.length === 0) return;
    // GUARD BUDGET: hentikan audit berbayar bila token sesi sudah habis.
    if (budgetExhausted) {
      setArchiveAuditError(budgetGuardMessage);
      pushToast({ type: 'error', title: 'Mode hemat aktif', detail: budgetGuardMessage });
      return;
    }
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
  }, [config, activeConfig, providers, changesSummary, workspaceFiles, messages, pushToast, budgetExhausted, budgetGuardMessage]);

  useEffect(() => {
    runArchiveAuditRef.current = runArchiveAudit;
  }, [runArchiveAudit]);

  // Reset saat seluruh riwayat chat dibersihkan
  useEffect(() => {
    if (messages.length === 0) {
      setAiResponseReview(null);
      setResponseReviewError(null);
      lastAutoResponseKeyRef.current = '';
      // Reset penghitung token agar laporan biaya tidak menumpuk antar-chat.
      setSessionTokens(0);
      // Thread follow-up terikat pada sesi chat — ikut dibersihkan.
      setFollowUpMessages([]);
      setFollowUpError(null);
      // Cache persist review juga milik sesi chat ini — hapus dari storage.
      try {
        sessionStorage.removeItem(REVIEW_CACHE_KEY);
      } catch {
        // storage tidak tersedia
      }
    }
    if (changesSummary.total === 0) {
      setAdvice(null);
      setError(null);
      setArchiveAudit(null);
      setArchiveAuditError(null);
      // Laporan review hilang → thread follow-up ikut terhapus (relasinya jelas).
      setFollowUpMessages([]);
      setFollowUpError(null);
      lastAutoReviewKeyRef.current = '';
      lastAutoFailureKeyRef.current = '';
    }
  }, [messages.length, changesSummary.total]);

  // Toast SEKALI saat budget pertama kali habis; reset bila batas dinaikkan / chat baru.
  useEffect(() => {
    if (budgetExhausted && !budgetWarnedRef.current) {
      budgetWarnedRef.current = true;
      pushToast({
        type: 'info',
        title: 'Mode hemat aktif',
        detail: budgetGuardMessage,
      });
    }
    if (!budgetExhausted) budgetWarnedRef.current = false;
  }, [budgetExhausted, budgetGuardMessage, pushToast]);

  // REVIEW JAWABAN AI UTAMA OTOMATIS (debounced): membaca ringkasan jawaban
  // (termasuk konfirmasi sebelum coding) 1,5 detik setelah jawaban stabil.
  useEffect(() => {
    if (!config.autoReviewOnNewEdits) return;
    if (isMainStreaming) return;
    if (budgetExhausted) return;
    if (!debouncedLatestDigest) return;
    if (!canTestConnection || !effectiveTarget?.model) return;
    // Jika jawaban terakhir memiliki usulan edit pending, review kode yang lebih detail dijalankan oleh effect di bawah
    if (changesSummary.pendingItems.length > 0 && debouncedLatestDigest.proposedEditCount > 0) return;

    const respKey = `${debouncedLatestDigest.messageId}:${debouncedLatestDigest.originalChars}`;
    if (respKey === lastAutoResponseKeyRef.current || isReviewingResponse) return;
    lastAutoResponseKeyRef.current = respKey;
    void runResponseReview({ silent: true });
  }, [
    config.autoReviewOnNewEdits,
    isMainStreaming,
    budgetExhausted,
    debouncedLatestDigest,
    canTestConnection,
    effectiveTarget?.model,
    changesSummary.pendingItems.length,
    isReviewingResponse,
    runResponseReview,
  ]);

  // REVIEW AI OTOMATIS (debounced): dipicu 1,5 detik setelah antrean pending berhenti berubah,
  // sehingga aksi batch (terapkan/tolak beberapa file beruntun) hanya memicu SATU review.
  useEffect(() => {
    if (!config.autoReviewOnNewEdits) return;
    if (isMainStreaming) return;
    if (budgetExhausted) return;
    if (!canTestConnection || !effectiveTarget?.model) return;
    if (debouncedPendingItems.length === 0) return;

    const reviewKey = debouncedPendingItems
      .map((i) => `${i.edit.id}:${i.edit.path}:${i.edit.action}`)
      .join('|');
    if (reviewKey === lastAutoReviewKeyRef.current || isAnalyzing) return;
    lastAutoReviewKeyRef.current = reviewKey;
    void runAnalysis({ silent: true });
  }, [
    config.autoReviewOnNewEdits,
    isMainStreaming,
    budgetExhausted,
    canTestConnection,
    effectiveTarget?.model,
    debouncedPendingItems,
    isAnalyzing,
    runAnalysis,
  ]);

  // Opsional: analisis ulang otomatis (debounced) saat ada file gagal diterapkan
  useEffect(() => {
    if (!config.autoAnalyzeOnFailure) return;
    if (isMainStreaming || budgetExhausted) return;
    if (!canTestConnection || !effectiveTarget?.model) return;
    if (debouncedFailedItems.length === 0) {
      lastAutoFailureKeyRef.current = '';
      return;
    }
    const key = debouncedFailedItems
      .map((i) => `${i.edit.id}:${i.status}:${i.edit.failedPatchCount ?? 0}`)
      .join('|');
    if (key === lastAutoFailureKeyRef.current || isAnalyzing) return;
    lastAutoFailureKeyRef.current = key;
    void runAnalysis({ silent: true });
  }, [
    config.autoAnalyzeOnFailure,
    isMainStreaming,
    budgetExhausted,
    canTestConnection,
    effectiveTarget?.model,
    debouncedFailedItems,
    isAnalyzing,
    runAnalysis,
  ]);

  // ===== AUTO-PILOT 1: respons AI utama terpotong → otomatis "Lanjutkan" =====
  useEffect(() => {
    if (!config.autoPilot || isMainStreaming || budgetExhausted) return;
    const m = debouncedLastAssistant;
    if (!m || m.role !== 'assistant' || m.error || !m.truncated) return;
    if (autoContinuedMsgIdRef.current === m.id) return;
    if (autoPilotActionsUsed >= AUTO_PILOT_MAX_ACTIONS) {
      if (!autoPilotWarnedRef.current) {
        autoPilotWarnedRef.current = true;
        pushToast({
          type: 'info',
          title: 'Auto-Pilot mencapai batas aksi',
          detail: `Maksimal ${AUTO_PILOT_MAX_ACTIONS} aksi otomatis per sesi chat — lanjutkan manual bila perlu.`,
        });
      }
      return;
    }
    autoContinuedMsgIdRef.current = m.id;
    setAutoPilotActionsUsed((u) => u + 1);
    pushToast({
      type: 'info',
      title: 'Auto-Pilot: melanjutkan respons terpotong',
      detail: 'AI utama berhenti di tengah jawaban — tombol Lanjutkan ditekan otomatis.',
    });
    void onContinueMessage(m.id);
  }, [
    config.autoPilot,
    isMainStreaming,
    budgetExhausted,
    debouncedLastAssistant,
    autoPilotActionsUsed,
    onContinueMessage,
    pushToast,
  ]);

  // ===== AUTO-PILOT 2: patch gagal (blok <search> tidak cocok) → minta AI utama memperbaiki =====
  // Hanya SATU file per siklus; setelah streaming perbaikan selesai, efek mengevaluasi
  // sisa kegagalan lagi — antrean perbaikan berjalan sendiri hingga tuntas.
  useEffect(() => {
    if (!config.autoPilot || isMainStreaming || budgetExhausted) return;
    if (debouncedFailedItems.length === 0) {
      autoFixKeyRef.current = '';
      return;
    }
    if (autoPilotActionsUsed >= AUTO_PILOT_MAX_ACTIONS) return;
    const key = debouncedFailedItems
      .map((i) => `${i.edit.id}:${i.edit.failedPatchCount ?? 0}`)
      .join('|');
    if (key === autoFixKeyRef.current) return;
    autoFixKeyRef.current = key;
    const target = debouncedFailedItems[0];
    setAutoPilotActionsUsed((u) => u + 1);
    pushToast({
      type: 'info',
      title: `Auto-Pilot: memperbaiki ${target.edit.path}`,
      detail: 'Blok patch tidak cocok — AI utama diminta membuat ulang patch-nya.',
    });
    onRequestAiFixMultiplePatches(target.edit);
  }, [
    config.autoPilot,
    isMainStreaming,
    budgetExhausted,
    debouncedFailedItems,
    autoPilotActionsUsed,
    onRequestAiFixMultiplePatches,
    pushToast,
  ]);

  // ===== AUTO-PILOT 3: AI utama meminta file → popup ke user =====
  // TIDAK di-auto-approve: keputusan melampirkan file tetap milik user
  // (tombol "Oke, Baca/Lacak..." pada pesan chat sudah tersedia).
  const autoPilotPendingAction = useMemo(
    () =>
      debouncedLastAssistant
        ? detectPendingAiAction(debouncedLastAssistant, workspaceFiles)
        : null,
    [debouncedLastAssistant, workspaceFiles]
  );
  useEffect(() => {
    if (!config.autoPilot) return;
    if (!autoPilotPendingAction) return;
    if (autoPilotPendingAction.kind !== 'read_files' && autoPilotPendingAction.kind !== 'trace_files') {
      return;
    }
    const msgId = debouncedLastAssistant?.id;
    if (!msgId || fileAskNotifiedRef.current === msgId) return;
    fileAskNotifiedRef.current = msgId;
    pushToast({
      type: 'info',
      title: 'AI utama membutuhkan file untuk menyelesaikan tugas',
      detail:
        `${autoPilotPendingAction.headline} ${autoPilotPendingAction.targetFiles.join(', ')} — ` +
        `klik tombol "${autoPilotPendingAction.buttonLabel}" pada pesan chat.`,
    });
  }, [config.autoPilot, autoPilotPendingAction, debouncedLastAssistant, pushToast]);

  // ===== AUTO-PILOT 4: tugas selesai (tidak ada pending/gagal) → ide saran lanjutan =====
  // Sekali per siklus antrean; hasilnya tampil sebagai kartu ide di panel Asisten.
  useEffect(() => {
    if (!config.autoPilot || isMainStreaming || budgetExhausted) return;
    const s = changesSummary;
    // Ide lanjutan HANYA saat pekerjaan benar-benar selesai: tidak ada pending/gagal
    // DAN seluruh item berstatus applied (item yang ditolak user tidak dihitung selesai).
    if (
      s.total === 0 ||
      s.pendingItems.length > 0 ||
      s.failedItems.length > 0 ||
      s.appliedItems.length !== s.total
    ) {
      ideasDoneKeyRef.current = '';
      // Bersihkan ide siklus sebelumnya agar kartu ide lama tidak terlihat
      // selama tugas baru masih berjalan.
      setAutoPilotIdeas((prev) => (prev.length > 0 ? [] : prev));
      return;
    }
    const key = s.appliedItems.map((i) => i.edit.id).join('|');
    if (!key || key === ideasDoneKeyRef.current) return;
    ideasDoneKeyRef.current = key;
    void (async () => {
      try {
        const res = await runAssistantFollowUp({
          assistantConfig: config,
          activeConfig,
          providers,
          question:
            'Seluruh perubahan file pada tugas ini sudah selesai diterapkan. ' +
            'Beri TIGA ide pengembangan lanjutan yang paling bernilai untuk melengkapi aplikasi ini. ' +
            'Jawab HANYA tiga baris, masing-masing diawali "- ".',
          advice,
          digest: latestDigest,
          history: [],
          queueStats: {
            total: s.total,
            pending: s.pendingItems.length,
            failed: s.failedItems.length,
            applied: s.appliedItems.length,
            rejected: s.rejectedCount,
          },
        });
        if (res.totalTokens && res.totalTokens > 0) {
          setSessionTokens((prev) => prev + (res.totalTokens || 0));
        }
        const ideas = res.content
          .split('\n')
          .map((l) => l.replace(/^[-•*]\s*/, '').trim())
          .filter((l) => l.length > 8 && !/^PROMPT:/i.test(l))
          .slice(0, 3);
        if (ideas.length > 0) {
          setAutoPilotIdeas(ideas);
          pushToast({
            type: 'success',
            title: 'Auto-Pilot: tugas selesai',
            detail: `${ideas.length} ide lanjutan tersedia di panel Asisten.`,
          });
        }
      } catch {
        // Ide bersifat bonus — kegagalan diabaikan tanpa mengganggu user.
      }
    })();
  }, [
    config.autoPilot,
    config,
    activeConfig,
    providers,
    isMainStreaming,
    budgetExhausted,
    changesSummary,
    advice,
    latestDigest,
    pushToast,
  ]);

  // Batalkan semua request yang masih berjalan saat komponen di-unmount
  // agar tidak ada setState pada komponen mati.
  useEffect(
    () => () => {
      abortRef.current?.abort();
      archiveAbortRef.current?.abort();
      responseAbortRef.current?.abort();
      followUpAbortRef.current?.abort();
    },
    []
  );

  return {
    config,
    updateConfig,
    models,
    lintFindings,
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
    followUpMessages,
    isAskingFollowUp,
    followUpError,
    askFollowUp,
    stopFollowUp,
    clearFollowUps,
    autoPilotActionsUsed,
    autoPilotIdeas,
    clearAutoPilotIdeas,
    workPlan,
    planPromptStep,
    startPlanStep,
    dismissPlanPrompt,
    clearWorkPlan,
    sessionTokens,
    resetSessionTokens,
    maxSessionTokens,
    budgetExhausted,
    updateBudgetCap,
    effectiveTarget,
  };
}