/**
 * useAssistantAi — otak Asisten Koding Hybrid (reviewer independen) untuk panel
 * Perubahan & tab Provider Engine. Mengorkestrasi:
 * - Konfigurasi sumber model asisten (provider aktif / profil / endpoint kustom).
 * - Lint lokal 0-token atas antrean usulan (import rusak, duplikat export, dll).
 * - Digest otomatis jawaban AI utama (0 token) + Review AI (fallback lokal).
 * - Analisa antrean (advice), audit arsip perbaikan, tanya-jawab follow-up.
 * - Budget token sesi (dipersist), Auto-Pilot, dan Work Plan Tracker.
 * API Key asisten HANYA hidup di memori React — tidak pernah ditulis ke localStorage.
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
import type { PushToastFn } from './useToasts';
import {
  DEFAULT_ASSISTANT_AI_CONFIG,
  resolveAssistantTarget,
  runAssistantAiAnalysis,
  runAssistantArchiveAudit,
  runAssistantFollowUp,
  runAssistantResponseReview,
  type AssistantFollowUpTurn,
} from '../lib/assistantAdvisor';
import {
  buildLocalResponseReview,
  extractMainAiDigest,
  type MainAiDigest,
} from '../lib/assistantDigest';
import { runLocalAssistantLint, type LocalLintFinding } from '../lib/assistantLint';
import {
  activeStep,
  extractWorkPlanFromText,
  isPlanComplete,
  markStepActive,
  markStepDone,
  nextActionableStep,
  type WorkPlan,
} from '../lib/workPlan';
import { testProviderConnection } from '../lib/providerClient';
import { runGatewayConnectionTest } from '../lib/providerHelpers';

const CONFIG_STORAGE_KEY = 'kodesync.assistant.config.v1';
const BUDGET_STORAGE_KEY = 'kodesync.assistant.budget.v1';
const SESSION_TOKENS_KEY = 'kodesync.assistant.sessionTokens.v1';
const ACTIONS_STORAGE_KEY = 'kodesync.assistant.autoPilotActions.v1';
const IDEAS_STORAGE_KEY = 'kodesync.assistant.ideas.v1';
const WORKPLAN_STORAGE_KEY = 'kodesync.assistant.workplan.v1';
const FOLLOWUP_STORAGE_KEY = 'kodesync.assistant.followups.v1';
const REVIEW_CACHE_KEY = 'kodesync.assistant.responseReview.v1';
const ADVICE_CACHE_KEY = 'kodesync.assistant.advice.v1';

const DEFAULT_MAX_SESSION_TOKENS = 200_000;

export interface UseAssistantAiParams {
  activeConfig: OpenRouterConfig;
  providers: AIProviderConfig[];
  configuredSecrets: string[];
  changesSummary: ProposedChangesSummary;
  messages: ChatMessage[];
  isMainStreaming: boolean;
  workspaceFiles: WorkspaceFile[];
  pushToast: PushToastFn;
  /** AUTO-PILOT: lanjutkan respons utama yang terpotong. */
  onContinueMessage: (messageId: string) => void;
  /** AUTO-PILOT: minta AI utama memperbaiki patch yang gagal cocok. */
  onRequestAiFixMultiplePatches: (edit: ProposedFileEdit) => void;
  /** WORK PLAN: kirim prompt pemicu tahap ke kotak chat utama. */
  onSendPromptToMainChat: (prompt: string) => void;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Kuota penuh / private mode — biarkan state memori tetap berjalan.
  }
}

function loadPersistedAssistantConfig(): AssistantAiConfig {
  const stored = readJson<Partial<AssistantAiConfig>>(CONFIG_STORAGE_KEY, {});
  return {
    ...DEFAULT_ASSISTANT_AI_CONFIG,
    ...stored,
    providerSource:
      typeof stored.providerSource === 'string' && stored.providerSource
        ? stored.providerSource
        : DEFAULT_ASSISTANT_AI_CONFIG.providerSource,
    customEndpoint: typeof stored.customEndpoint === 'string' ? stored.customEndpoint : '',
    model: typeof stored.model === 'string' ? stored.model : '',
    apiKey: '',
  };
}

function persistAssistantConfig(config: AssistantAiConfig): void {
  const { apiKey: _apiKey, ...safe } = config;
  writeJson(CONFIG_STORAGE_KEY, safe);
}

function findLastAssistantMessage(messages: ChatMessage[]): ChatMessage | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === 'assistant' && m.content.trim()) return m;
  }
  return null;
}

/** Kunci persist baseline tahap berjalan (disimpan bersama WORKPLAN_STORAGE_KEY). */
const STEP_RUN_STORAGE_KEY = 'kodesync.assistant.stepRun';

/** Baseline tahap berjalan untuk deteksi "tahap selesai" 0-token. */
interface StepRunBaseline {
  planId: string;
  no: number;
  startedMsgId: string;
  editIds: string[];
}

/**
 * BASELINE 0-TOKEN: seluruh ID usulan edit yang sudah ada di chat pada saat
 * sebuah tahap dimulai. Edit dengan ID di luar baseline = milik tahap berjalan,
 * sehingga penyelesaiannya bisa dideteksi tanpa memanggil AI sama sekali.
 */
function collectEditIds(messages: ChatMessage[]): string[] {
  const ids: string[] = [];
  for (const m of messages) {
    if (m.role !== 'assistant' || !m.proposedEdits) continue;
    for (const e of m.proposedEdits) ids.push(e.id);
  }
  return ids;
}

/** Edit yang muncul SETELAH baseline tahap dimulai (kandidat pekerjaan tahap ini). */
function findNewEdits(
  messages: ChatMessage[],
  knownIds: ReadonlySet<string>
): ProposedFileEdit[] {
  const out: ProposedFileEdit[] = [];
  for (const m of messages) {
    if (m.role !== 'assistant' || !m.proposedEdits) continue;
    for (const e of m.proposedEdits) if (!knownIds.has(e.id)) out.push(e);
  }
  return out;
}

/**
 * Pembangun prompt "Mulai Tahap N" — SATU-SATUNYA tempat teks prompt disusun,
 * selalu dari objek tahap yang berasal dari workPlan (sumber state tunggal),
 * sehingga nomor/judul tahap di popup, prompt chat, dan spinner identik.
 */
function buildStepStartPrompt(
  step: { no: number; title: string },
  advice: AssistantAiAdvice | null
): string {
  const lines: string[] = [];
  if (advice?.workSummary) {
    lines.push(`Ringkasan kerja dari asisten: ${advice.workSummary}`);
  }
  if (advice?.impactSummary) {
    lines.push(`Dampak perubahan: ${advice.impactSummary}`);
  }
  const adviceBlock = lines.length > 0 ? `\n\n${lines.join('\n')}` : '';
  return `Kerjakan Tahap ${step.no}: ${step.title}.\nFokus tuntas pada tahap ini sesuai rencana kerja sebelumnya — jangan mulai tahap lain sebelum tahap ini selesai.${adviceBlock}`;
}

export function useAssistantAi(params: UseAssistantAiParams) {
  const {
    activeConfig,
    providers,
    configuredSecrets,
    changesSummary,
    messages,
    isMainStreaming,
    workspaceFiles,
  } = params;

  // Ref param terbaru — membuat semua callback stabil (identitas tidak berubah
  // tiap render) sehingga memoisasi panel/SettingsModal di App tetap efektif.
  const paramsRef = useRef(params);
  useEffect(() => {
    paramsRef.current = params;
  });

  // ---------- Konfigurasi asisten (apiKey tidak pernah dipersist) ----------
  const [config, setConfigState] = useState<AssistantAiConfig>(loadPersistedAssistantConfig);
  const configRef = useRef(config);
  configRef.current = config;

  const updateConfig = useCallback((patch: Partial<AssistantAiConfig>) => {
    setConfigState((prev) => {
      const next = { ...prev, ...patch };
      persistAssistantConfig(next);
      return next;
    });
  }, []);

  // ---------- Model, key info, tes koneksi ----------
  const [models, setModels] = useState<OpenRouterModel[]>([]);
  const [keyInfo, setKeyInfo] = useState<OpenRouterKeyInfo | null>(null);
  const [isLoadingModels, setIsLoadingModels] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testStatus, setTestStatus] = useState<'idle' | 'ok' | 'error'>('idle');
  const [testMessage, setTestMessage] = useState('');

  const effectiveTarget = useMemo(
    () => resolveAssistantTarget(config, activeConfig, providers),
    [config, activeConfig, providers]
  );

  const canTestConnection = useMemo(() => {
    if (!effectiveTarget.baseUrl) return false;
    if (effectiveTarget.apiKey) return true;
    if (
      effectiveTarget.secretEnvName &&
      configuredSecrets.includes(effectiveTarget.secretEnvName)
    ) {
      return true;
    }
    if (config.providerSource === '__active__' && activeConfig.hasSheetApiKey) return true;
    if (config.providerSource !== '__active__' && config.providerSource !== '__custom__') {
      const profile = providers.find((p) => p.id === config.providerSource);
      if (profile?.hasSheetApiKey) return true;
    }
    return false;
  }, [effectiveTarget, configuredSecrets, config.providerSource, activeConfig.hasSheetApiKey, providers]);

  // Saat ganti sumber provider, seed daftar model & key info dari profil tersimpan.
  const prevSourceRef = useRef(config.providerSource);
  useEffect(() => {
    const source = config.providerSource;
    const prev = prevSourceRef.current;
    prevSourceRef.current = source;
    if (source === prev) return;
    if (source !== '__active__' && source !== '__custom__') {
      const profile = providers.find((p) => p.id === source);
      if (profile) {
        setModels(profile.models || []);
        setKeyInfo(profile.keyInfo ?? null);
      }
    }
  }, [config.providerSource, providers]);

  const loadModels = useCallback(async () => {
    const p = paramsRef.current;
    const target = resolveAssistantTarget(configRef.current, p.activeConfig, p.providers);
    if (!target.baseUrl) {
      setTestStatus('error');
      setTestMessage('Base URL belum tersedia untuk memuat daftar model.');
      return;
    }
    setIsLoadingModels(true);
    try {
      const res = await testProviderConnection(
        target.baseUrl,
        target.apiKey,
        target.secretEnvName,
        target.providerId
      );
      setModels(res.models);
      setKeyInfo(res.keyInfo);
      setTestStatus('idle');
      setTestMessage(
        res.models.length > 0
          ? `${res.models.length} model dimuat.`
          : 'Endpoint tidak mengembalikan daftar model — ketik ID model manual.'
      );
    } catch (err) {
      setTestStatus('error');
      setTestMessage(err instanceof Error ? err.message : 'Gagal memuat daftar model.');
    } finally {
      setIsLoadingModels(false);
    }
  }, []);

  const testConnection = useCallback(async () => {
    const p = paramsRef.current;
    const target = resolveAssistantTarget(configRef.current, p.activeConfig, p.providers);
    if (!target.baseUrl) {
      setTestStatus('error');
      setTestMessage('Base URL belum tersedia — isi endpoint kustom atau pilih provider.');
      return;
    }
    setIsTesting(true);
    setTestStatus('idle');
    setTestMessage('');
    try {
      const res = await runGatewayConnectionTest({
        baseUrl: target.baseUrl,
        apiKey: target.apiKey,
        secretEnvName: target.secretEnvName,
        providerId: target.providerId,
        configuredSecrets: p.configuredSecrets,
        hasActiveSheetKey: p.activeConfig.hasSheetApiKey,
      });
      setTestStatus(res.ok ? 'ok' : 'error');
      setTestMessage(res.message);
      if (res.ok) {
        if (res.models.length > 0) setModels(res.models);
        if (res.keyInfo) setKeyInfo(res.keyInfo);
      }
    } finally {
      setIsTesting(false);
    }
  }, []);

  // ---------- Budget token sesi ----------
  const [maxSessionTokens, setMaxSessionTokens] = useState<number>(() =>
    readJson<number>(BUDGET_STORAGE_KEY, DEFAULT_MAX_SESSION_TOKENS)
  );
  const [sessionTokens, setSessionTokens] = useState<number>(() =>
    readJson<number>(SESSION_TOKENS_KEY, 0)
  );
  const budgetExhausted = sessionTokens >= maxSessionTokens;
  const budgetExhaustedRef = useRef(budgetExhausted);
  budgetExhaustedRef.current = budgetExhausted;

  const addTokens = useCallback((n: number | undefined) => {
    if (!n || n <= 0) return;
    setSessionTokens((prev) => {
      const next = prev + n;
      writeJson(SESSION_TOKENS_KEY, next);
      return next;
    });
  }, []);

  const updateBudgetCap = useCallback((n: number) => {
    const value = Math.max(1_000, Math.round(Number.isFinite(n) ? n : DEFAULT_MAX_SESSION_TOKENS));
    setMaxSessionTokens(value);
    writeJson(BUDGET_STORAGE_KEY, value);
  }, []);

  const resetSessionTokens = useCallback(() => {
    setSessionTokens(0);
    writeJson(SESSION_TOKENS_KEY, 0);
  }, []);

  // ---------- Lint lokal 0-token & digest jawaban utama ----------
  const lintFindings = useMemo<LocalLintFinding[]>(
    () => runLocalAssistantLint(changesSummary.items, workspaceFiles),
    [changesSummary, workspaceFiles]
  );

  const latestDigest = useMemo<MainAiDigest | null>(() => {
    const last = findLastAssistantMessage(messages);
    return last ? extractMainAiDigest(last, workspaceFiles) : null;
  }, [messages, workspaceFiles]);
  const digestRef = useRef(latestDigest);
  digestRef.current = latestDigest;

  // ---------- Analisa antrean (advice) ----------
  const [advice, setAdvice] = useState<AssistantAiAdvice | null>(() =>
    readJson<AssistantAiAdvice | null>(ADVICE_CACHE_KEY, null)
  );
  const [error, setError] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const adviceRef = useRef(advice);
  adviceRef.current = advice;
  const abortAnalysisRef = useRef<AbortController | null>(null);

  const runAnalysis = useCallback(async () => {
    const p = paramsRef.current;
    if (budgetExhaustedRef.current) {
      p.pushToast({
        type: 'error',
        title: 'Budget token sesi habis',
        detail: 'Naikkan batas atau reset penghitung token untuk menjalankan analisa AI.',
      });
      return;
    }
    if (p.changesSummary.total === 0) {
      p.pushToast({
        type: 'info',
        title: 'Belum ada usulan perubahan',
        detail: 'Analisa berjalan setelah AI utama mengusulkan file/patch.',
      });
      return;
    }
    abortAnalysisRef.current?.abort();
    const ac = new AbortController();
    abortAnalysisRef.current = ac;
    setIsAnalyzing(true);
    setError(null);
    try {
      const result = await runAssistantAiAnalysis({
        assistantConfig: configRef.current,
        activeConfig: p.activeConfig,
        providers: p.providers,
        summary: p.changesSummary,
        workspaceFiles: p.workspaceFiles,
        messages: p.messages,
        signal: ac.signal,
      });
      setAdvice(result);
      writeJson(ADVICE_CACHE_KEY, result);
      addTokens(result.totalTokens);
    } catch (err) {
      if (!ac.signal.aborted) {
        setError(err instanceof Error ? err.message : 'Analisa AI gagal. Coba lagi.');
      }
    } finally {
      if (abortAnalysisRef.current === ac) abortAnalysisRef.current = null;
      if (!ac.signal.aborted) setIsAnalyzing(false);
    }
  }, [addTokens]);

  const stopAnalysis = useCallback(() => {
    abortAnalysisRef.current?.abort();
    abortAnalysisRef.current = null;
    setIsAnalyzing(false);
  }, []);

  const clearAdvice = useCallback(() => {
    setAdvice(null);
    setError(null);
    try {
      localStorage.removeItem(ADVICE_CACHE_KEY);
    } catch {
      // abaikan
    }
  }, []);

  // ---------- Review respons AI utama ----------
  const [responseReview, setResponseReview] = useState<AssistantResponseReview | null>(() =>
    readJson<AssistantResponseReview | null>(REVIEW_CACHE_KEY, null)
  );
  const [isReviewingResponse, setIsReviewingResponse] = useState(false);
  const [responseReviewError, setResponseReviewError] = useState<string | null>(null);
  const abortReviewRef = useRef<AbortController | null>(null);

  const runResponseReview = useCallback(async () => {
    const p = paramsRef.current;
    const digest = digestRef.current;
    if (!digest) {
      setResponseReviewError('Belum ada jawaban AI utama untuk direview.');
      return;
    }
    if (budgetExhaustedRef.current) {
      p.pushToast({
        type: 'error',
        title: 'Budget token sesi habis',
        detail: 'Review AI dijeda. Naikkan batas atau reset penghitung token.',
      });
      return;
    }
    abortReviewRef.current?.abort();
    const ac = new AbortController();
    abortReviewRef.current = ac;
    setIsReviewingResponse(true);
    setResponseReviewError(null);
    try {
      let review: AssistantResponseReview;
      try {
        review = await runAssistantResponseReview({
          assistantConfig: configRef.current,
          activeConfig: p.activeConfig,
          providers: p.providers,
          digest,
          messages: p.messages,
          signal: ac.signal,
        });
      } catch (err) {
        if (ac.signal.aborted) return;
        // Fallback lokal 0-token agar panel tetap aktif walau API gagal.
        // Work Plan diteruskan supaya persentase progres memakai status tahapan
        // yang nyata (done/total), bukan heuristik 60/25/40.
        review = buildLocalResponseReview(digest, workPlanRef.current);
</parameter>
        setResponseReviewError(
          err instanceof Error ? err.message : 'Review AI gagal — menampilkan ringkasan lokal.'
        );
      }
      setResponseReview(review);
      writeJson(REVIEW_CACHE_KEY, review);
      // HITUNG BUDGET: review AI adalah pemanggil termalas (autoReviewOnNewEdits
      // default aktif) — tanpa baris ini pemakaian token review tidak pernah masuk
      // penghitung sesi, sehingga budgetExhausted terlambat terpicu dan indikator
      // token di panel Provider Engine menyesatkan. Fallback lokal 0-token aman
      // karena addTokens mengabaikan nilai kosong/nol.
      addTokens(review.totalTokens);
    } finally {
      if (abortReviewRef.current === ac) abortReviewRef.current = null;
      if (!ac.signal.aborted) setIsReviewingResponse(false);
    }
  }, [addTokens]);

  const stopResponseReview = useCallback(() => {
    abortReviewRef.current?.abort();
    abortReviewRef.current = null;
    setIsReviewingResponse(false);
  }, []);

  // ---------- Audit arsip perbaikan ----------
  const [archiveAudit, setArchiveAudit] = useState<AssistantArchiveAudit | null>(null);
  const [isAuditingArchive, setIsAuditingArchive] = useState(false);
  const [archiveAuditError, setArchiveAuditError] = useState<string | null>(null);
  const abortAuditRef = useRef<AbortController | null>(null);

  const runArchiveAudit = useCallback(async () => {
    const p = paramsRef.current;
    const appliedItems = p.changesSummary.items.filter((i) => i.status === 'applied');
    if (appliedItems.length === 0) {
      setArchiveAuditError('Arsip masih kosong — terapkan minimal satu perubahan dahulu.');
      return;
    }
    if (budgetExhaustedRef.current) {
      p.pushToast({
        type: 'error',
        title: 'Budget token sesi habis',
        detail: 'Audit arsip dijeda. Naikkan batas atau reset penghitung token.',
      });
      return;
    }
    abortAuditRef.current?.abort();
    const ac = new AbortController();
    abortAuditRef.current = ac;
    setIsAuditingArchive(true);
    setArchiveAuditError(null);
    try {
      const result = await runAssistantArchiveAudit({
        assistantConfig: configRef.current,
        activeConfig: p.activeConfig,
        providers: p.providers,
        appliedItems,
        summary: p.changesSummary,
        workspaceFiles: p.workspaceFiles,
        messages: p.messages,
        signal: ac.signal,
      });
      setArchiveAudit(result);
      addTokens(result.totalTokens);
    } catch (err) {
      if (!ac.signal.aborted) {
        setArchiveAuditError(err instanceof Error ? err.message : 'Audit arsip gagal. Coba lagi.');
      }
    } finally {
      if (abortAuditRef.current === ac) abortAuditRef.current = null;
      if (!ac.signal.aborted) setIsAuditingArchive(false);
    }
  }, [addTokens]);

  const clearArchiveAudit = useCallback(() => {
    setArchiveAudit(null);
    setArchiveAuditError(null);
  }, []);

  // ---------- Follow-up chat ----------
  const [followUpMessages, setFollowUpMessages] = useState<AssistantFollowUpMessage[]>(() =>
    readJson<AssistantFollowUpMessage[]>(FOLLOWUP_STORAGE_KEY, [])
  );
  const [isAskingFollowUp, setIsAskingFollowUp] = useState(false);
  const [followUpError, setFollowUpError] = useState<string | null>(null);
  const followUpRef = useRef(followUpMessages);
  followUpRef.current = followUpMessages;
  const abortFollowUpRef = useRef<AbortController | null>(null);

  const askFollowUp = useCallback(async (question: string, itemOrder?: number) => {
    const q = question.trim();
    if (!q) return;
    const p = paramsRef.current;
    const userMsg: AssistantFollowUpMessage = {
      id: `fu-${Date.now()}-u`,
      role: 'user',
      content: q,
      createdAt: Date.now(),
      itemOrder,
    };
    setFollowUpMessages((prev) => {
      const next = [...prev, userMsg];
      writeJson(FOLLOWUP_STORAGE_KEY, next);
      return next;
    });
    abortFollowUpRef.current?.abort();
    const ac = new AbortController();
    abortFollowUpRef.current = ac;
    setIsAskingFollowUp(true);
    setFollowUpError(null);
    try {
      const history: AssistantFollowUpTurn[] = followUpRef.current
        .slice(-6)
        .map((t) => ({ role: t.role, content: t.content }));
      const result = await runAssistantFollowUp({
        assistantConfig: configRef.current,
        activeConfig: p.activeConfig,
        providers: p.providers,
        question: q,
        itemOrder,
        advice: adviceRef.current,
        digest: digestRef.current,
        history,
        queueStats: {
          total: p.changesSummary.total,
          pending: p.changesSummary.pendingCount,
          failed: p.changesSummary.failedCount,
          applied: p.changesSummary.appliedCount,
          rejected: p.changesSummary.rejectedCount,
        },
        signal: ac.signal,
      });
      const aiMsg: AssistantFollowUpMessage = {
        id: `fu-${Date.now()}-a`,
        role: 'assistant',
        content: result.content,
        createdAt: Date.now(),
        itemOrder,
        model: result.model,
        totalTokens: result.totalTokens,
      };
      setFollowUpMessages((prev) => {
        const next = [...prev, aiMsg];
        writeJson(FOLLOWUP_STORAGE_KEY, next);
        return next;
      });
      addTokens(result.totalTokens);
    } catch (err) {
      if (!ac.signal.aborted) {
        setFollowUpError(err instanceof Error ? err.message : 'Follow-up gagal. Coba lagi.');
      }
    } finally {
      if (abortFollowUpRef.current === ac) abortFollowUpRef.current = null;
      if (!ac.signal.aborted) setIsAskingFollowUp(false);
    }
  }, [addTokens]);

  const stopFollowUp = useCallback(() => {
    abortFollowUpRef.current?.abort();
    abortFollowUpRef.current = null;
    setIsAskingFollowUp(false);
  }, []);

  const clearFollowUps = useCallback(() => {
    setFollowUpMessages([]);
    setFollowUpError(null);
    writeJson(FOLLOWUP_STORAGE_KEY, []);
  }, []);

  // ---------- Work Plan Tracker ----------
  const [workPlan, setWorkPlan] = useState<WorkPlan | null>(() =>
    readJson<WorkPlan | null>(WORKPLAN_STORAGE_KEY, null)
  );
  const workPlanRef = useRef(workPlan);
  workPlanRef.current = workPlan;

  // Baseline tahap berjalan — dipakai deteksi "tahap selesai" secara deterministik.
  // Dipersist bersama plan agar refresh halaman di tengah tahap tidak membuat
  // rencana kerja macet (baseline hilang = tidak ada acuan edit baru).
  const stepRunRef = useRef<StepRunBaseline | null>(() =>
    readJson<StepRunBaseline | null>(STEP_RUN_STORAGE_KEY, null)
  );

  const persistStepRun = useCallback((run: StepRunBaseline | null) => {
    if (run) writeJson(STEP_RUN_STORAGE_KEY, run);
    else {
      try {
        localStorage.removeItem(STEP_RUN_STORAGE_KEY);
      } catch {
        // abaikan
      }
    }
  }, []);

  // VALIDASI KONSISTENSI — SATU SUMBER STATE TUNGGAL:
  // `planPromptStep` TIDAK lagi state lepas; ia diturunkan dari status tahap di
  // workPlan (tahap pertama yang belum done = tahap ber-spinner `active`).
  // Dengan begitu popup "Mulai Tahap N", prompt chat, dan indikator loading
  // membaca objek tahap yang sama dan mustahil menampilkan nomor berbeda.
  // Aksi "Nanti" hanya menyimpan penanda dismiss per-plan — tidak mengubah plan.
  const [dismissedPrompt, setDismissedPrompt] = useState<{ planId: string; no: number } | null>(null);
  const planPromptStep = useMemo<number | null>(() => {
    if (!workPlan) return null;
    const next = nextActionableStep(workPlan);
    if (!next) return null;
    if (
      dismissedPrompt &&
      dismissedPrompt.planId === workPlan.sourceMessageId &&
      dismissedPrompt.no === next.no
    ) {
      return null;
    }
    return next.no;
  }, [workPlan, dismissedPrompt]);

  const persistWorkPlan = useCallback((plan: WorkPlan | null) => {
    if (plan) writeJson(WORKPLAN_STORAGE_KEY, plan);
    else {
      try {
        localStorage.removeItem(WORKPLAN_STORAGE_KEY);
      } catch {
        // abaikan
      }
    }
  }, []);

  // Deteksi rencana kerja baru dari jawaban AI utama (0 token) + popup "Mulai Tahap N".
  const lastPlanMsgRef = useRef<string>('');
  useEffect(() => {
    if (isMainStreaming) return;
    const last = findLastAssistantMessage(messages);
    if (!last || last.id === lastPlanMsgRef.current) return;
    lastPlanMsgRef.current = last.id;
    const plan = extractWorkPlanFromText(last.content, last.id);
    if (plan && (!workPlan || workPlan.sourceMessageId !== plan.sourceMessageId)) {
      setWorkPlan(plan);
      persistWorkPlan(plan);
      // Plan baru = baseline tahap lama tidak berlaku lagi.
      stepRunRef.current = null;
      persistStepRun(null);
      // Popup tidak perlu di-set manual — planPromptStep otomatis mengikuti
      // status tahap di plan (derived). Cukup reset penanda dismiss plan lama.
      setDismissedPrompt(null);
    }
  }, [messages, isMainStreaming, workPlan, persistWorkPlan]);

  const startPlanStep = useCallback(
    (stepNo: number) => {
      const p = paramsRef.current;
      // SATU SUMBER KEBENARAN: objek tahap SELALU diambil dari workPlan (state
      // tunggal), bukan dari argumen UI — popup, prompt chat, dan spinner
      // memakai objek tahap yang sama sehingga "Tahap N" dijamin identik.
      const plan = workPlanRef.current;
      const step = plan?.steps.find((s) => s.no === stepNo) ?? null;
      if (!step) return;
      // Sisipkan saran asisten ke prompt agar AI utama menerima konteks nyata.
      p.onSendPromptToMainChat(buildStepStartPrompt(step, adviceRef.current));
      setWorkPlan((prev) => {
        if (!prev) return prev;
        let next = prev;
        // Sinyal B: memulai Tahap N secara eksplisit berarti tahap aktif sebelumnya
        // (nomor lebih kecil) sudah tuntas — cegah popup melompat & plan macet.
        const running = activeStep(next);
        if (running && running.no < step.no && running.status !== 'done') {
          next = markStepDone(next, running.no);
        }
        next = markStepActive(next, step.no);
        persistWorkPlan(next);
        return next;
      });
      // Rekam baseline (0 token) untuk deteksi penyelesaian otomatis tahap ini.
      const lastMsg = findLastAssistantMessage(p.messages);
      const run: StepRunBaseline = {
        planId: plan.sourceMessageId,
        no: step.no,
        startedMsgId: lastMsg?.id || '',
        editIds: collectEditIds(p.messages),
      };
      stepRunRef.current = run;
      persistStepRun(run);
    },
    [persistWorkPlan, persistStepRun]
  );

  /**
   * Tandai tahap selesai (sinyal C — manual, maupun dipanggil otomatis oleh
   * efek deteksi baseline). Ini SATU-SATUNYA jalur menuju status 'done',
   * sehingga isPlanComplete() / ide lanjutan Auto-Pilot akhirnya bisa terpicu.
   */
  const completePlanStep = useCallback(
    (stepNo: number, opts?: { silent?: boolean }) => {
      const plan = workPlanRef.current;
      if (!plan) return;
      const step = plan.steps.find((s) => s.no === stepNo);
      if (!step || step.status === 'done') return;
      const next = markStepDone(plan, stepNo);
      setWorkPlan(next);
      persistWorkPlan(next);
      if (stepRunRef.current?.no === stepNo) {
        stepRunRef.current = null;
        persistStepRun(null);
      }
      if (opts?.silent) return;
      const following = nextActionableStep(next);
      paramsRef.current.pushToast({
        type: 'success',
        title: `Tahap ${step.no} selesai`,
        detail: following
          ? `Lanjut ke Tahap ${following.no}: ${following.title}.`
          : 'Seluruh rencana kerja tuntas — ide lanjutan Auto-Pilot siap.',
      });
    },
    [persistWorkPlan]
  );

  // Sinyal A (0 token): Tahap berjalan dianggap selesai bila respons baru AI
  // utama sudah ada DAN seluruh usulan edit yang muncul setelah baseline tahap
  // ini diterapkan bersih (bukan partial/rejected). Tahap tanpa usulan file
  // (refactor/dokumentasi) selesai begitu respons baru non-error masuk.
  useEffect(() => {
    if (isMainStreaming) return;
    const run = stepRunRef.current;
    const plan = workPlanRef.current;
    if (!run || !plan || run.planId !== plan.sourceMessageId) return;
    const step = plan.steps.find((s) => s.no === run.no);
    if (!step || step.status === 'done') {
      stepRunRef.current = null;
      return;
    }
    const last = findLastAssistantMessage(messages);
    if (!last || last.id === run.startedMsgId) return; // belum ada respons baru
    if (last.error) return; // respons gagal — tahap belum tuntas
    const newEdits = findNewEdits(messages, new Set(run.editIds));
    if (newEdits.length === 0) {
      completePlanStep(run.no, { silent: true });
      return;
    }
    const allApplied = newEdits.every(
      (e) => e.applied && !e.partialApplied && !e.rejected
    );
    if (allApplied) completePlanStep(run.no, { silent: true });
  }, [messages, isMainStreaming, completePlanStep]);

  const dismissPlanPrompt = useCallback(() => {
    // "Nanti" menyembunyikan popup untuk tahap berikutnya pada plan INI saja;
    // saat plan berganti (AI menyusun rencana baru) popup muncul kembali.
    const plan = workPlanRef.current;
    const next = plan ? nextActionableStep(plan) : null;
    if (plan && next) setDismissedPrompt({ planId: plan.sourceMessageId, no: next.no });
  }, []);

  const clearWorkPlan = useCallback(() => {
    setWorkPlan(null);
    setDismissedPrompt(null);
    stepRunRef.current = null;
    persistStepRun(null);
    persistWorkPlan(null);
  }, [persistWorkPlan, persistStepRun]);

  // ---------- Auto-Pilot ----------
  const [autoPilotActionsUsed, setAutoPilotActionsUsed] = useState<number>(() =>
    readJson<number>(ACTIONS_STORAGE_KEY, 0)
  );
  const [autoPilotIdeas, setAutoPilotIdeas] = useState<string[]>(() =>
    readJson<string[]>(IDEAS_STORAGE_KEY, [])
  );

  const bumpAutoPilotActions = useCallback(() => {
    setAutoPilotActionsUsed((prev) => {
      const next = prev + 1;
      writeJson(ACTIONS_STORAGE_KEY, next);
      return next;
    });
  }, []);

  const clearAutoPilotIdeas = useCallback(() => {
    setAutoPilotIdeas([]);
    writeJson(IDEAS_STORAGE_KEY, []);
  }, []);

  // AUTO-PILOT: lanjutkan respons terpotong & minta perbaikan patch gagal
  // (sekali per pesan/edit, hanya saat toggle aktif & budget tersisa).
  const autoPilotDoneRef = useRef<{ continueFor: string; fixFor: string }>({
    continueFor: '',
    fixFor: '',
  });
  useEffect(() => {
    if (!config.autoPilot || isMainStreaming || budgetExhausted) return;
    const p = paramsRef.current;
    const last = [...p.messages].reverse().find((m) => m.role === 'assistant');
    if (
      last &&
      (last.truncated || last.finishReason === 'length') &&
      autoPilotDoneRef.current.continueFor !== last.id
    ) {
      autoPilotDoneRef.current.continueFor = last.id;
      bumpAutoPilotActions();
      p.pushToast({
        type: 'info',
        title: 'Auto-Pilot: melanjutkan respons terpotong',
      });
      p.onContinueMessage(last.id);
      return;
    }
    const failed = p.changesSummary.failedItems[0];
    if (failed && autoPilotDoneRef.current.fixFor !== failed.edit.id) {
      autoPilotDoneRef.current.fixFor = failed.edit.id;
      bumpAutoPilotActions();
      p.pushToast({
        type: 'info',
        title: `Auto-Pilot: meminta perbaikan patch #${failed.order}`,
        detail: failed.edit.path,
      });
      p.onRequestAiFixMultiplePatches(failed.edit);
    }
  }, [messages, changesSummary, isMainStreaming, config.autoPilot, budgetExhausted, bumpAutoPilotActions]);

  // Ide pengembangan lanjutan saat rencana kerja selesai.
  useEffect(() => {
    if (!config.autoPilot || !workPlan || !isPlanComplete(workPlan)) return;
    if (autoPilotIdeas.length > 0) return;
    const ideas =
      archiveAudit && archiveAudit.followUpSuggestions.length > 0
        ? archiveAudit.followUpSuggestions.slice(0, 3)
        : [
            'Rapikan struktur kode & hilangkan duplikasi kecil.',
            'Tambahkan penanganan error pada alur yang baru dibuat.',
            'Perbarui docs/PRD.md sesuai fitur terbaru.',
          ];
    setAutoPilotIdeas(ideas);
    writeJson(IDEAS_STORAGE_KEY, ideas);
  }, [config.autoPilot, workPlan, autoPilotIdeas.length, archiveAudit]);

  // ---------- Automasi review & analisa ----------
  // Review otomatis saat AI utama selesai mengusulkan file baru (default aktif).
  const autoReviewedMsgRef = useRef<string>('');
  useEffect(() => {
    if (!config.autoReviewOnNewEdits || isMainStreaming || budgetExhausted) return;
    const last = [...messages]
      .reverse()
      .find((m) => m.role === 'assistant' && (m.proposedEdits?.length || 0) > 0);
    if (!last || last.id === autoReviewedMsgRef.current) return;
    autoReviewedMsgRef.current = last.id;
    void runResponseReview();
  }, [messages, isMainStreaming, config.autoReviewOnNewEdits, budgetExhausted, runResponseReview]);

  // Analisa ulang otomatis saat AI utama error (opsional, default mati — hemat token).
  const autoAnalyzedMsgRef = useRef<string>('');
  useEffect(() => {
    if (!config.autoAnalyzeOnFailure || isMainStreaming || budgetExhausted) return;
    const lastErr = [...messages].reverse().find((m) => m.role === 'assistant' && m.error);
    if (!lastErr || autoAnalyzedMsgRef.current === lastErr.id) return;
    autoAnalyzedMsgRef.current = lastErr.id;
    void runAnalysis();
  }, [messages, isMainStreaming, config.autoAnalyzeOnFailure, budgetExhausted, runAnalysis]);

  // Bersihkan semua abort controller saat hook unmount.
  useEffect(() => {
    return () => {
      abortAnalysisRef.current?.abort();
      abortReviewRef.current?.abort();
      abortAuditRef.current?.abort();
      abortFollowUpRef.current?.abort();
    };
  }, []);

  return {
    // Konfigurasi & koneksi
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
    // Analisa antrean
    isAnalyzing,
    runAnalysis,
    stopAnalysis,
    advice,
    clearAdvice,
    error,
    // Digest & review respons
    latestDigest,
    responseReview,
    isReviewingResponse,
    responseReviewError,
    runResponseReview,
    stopResponseReview,
    // Audit arsip
    archiveAudit,
    isAuditingArchive,
    archiveAuditError,
    runArchiveAudit,
    clearArchiveAudit,
    // Budget token
    sessionTokens,
    maxSessionTokens,
    budgetExhausted,
    updateBudgetCap,
    resetSessionTokens,
    // Follow-up
    followUpMessages,
    isAskingFollowUp,
    followUpError,
    askFollowUp,
    stopFollowUp,
    clearFollowUps,
    // Auto-pilot
    autoPilotActionsUsed,
    autoPilotIdeas,
    clearAutoPilotIdeas,
    // Work plan
    workPlan,
    planPromptStep,
    startPlanStep,
    completePlanStep,
    dismissPlanPrompt,
    clearWorkPlan,
    // Target efektif (untuk badge panel)
    effectiveTarget: { label: effectiveTarget.label, model: effectiveTarget.model },
  };
}