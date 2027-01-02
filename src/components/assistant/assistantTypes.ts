/**
 * assistantTypes — kontrak data panel Asisten Koding.
 * Dipisah dari komponen agar hook, App, dan section Pengaturan bisa mengimpor
 * tipe ini tanpa menarik dependensi markup panel (memutus coupling komponen→komponen).
 */
import type {
  AIProviderConfig,
  AssistantAiAdvice,
  AssistantAiConfig,
  AssistantArchiveAudit,
  AssistantFollowUpMessage,
  AssistantResponseReview,
  OpenRouterKeyInfo,
  OpenRouterModel,
} from '../../types';
import type { MainAiDigest } from '../../lib/assistantDigest';
import type { LocalLintFinding } from '../../lib/assistantLint';

export interface AssistantAiPanelBinding {
  config: AssistantAiConfig;
  updateConfig: (patch: Partial<AssistantAiConfig>) => void;
  providers: AIProviderConfig[];
  configuredSecrets: string[];
  models: OpenRouterModel[];
  /** Hasil lint lokal 0-token atas antrean usulan (import rusak, duplikat export, dll). */
  lintFindings: LocalLintFinding[];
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
  /** Batas budget token sesi — review otomatis dijeda saat tercapai (mode hemat). */
  maxSessionTokens: number;
  /** True bila sessionTokens sudah mencapai maxSessionTokens. */
  budgetExhausted: boolean;
  /** Ubah batas budget token sesi (dipersist ke localStorage). */
  updateBudgetCap: (n: number) => void;
  /** Riwayat tanya-jawab follow-up pada laporan review aktif. */
  followUpMessages: AssistantFollowUpMessage[];
  isAskingFollowUp: boolean;
  followUpError: string | null;
  /** Ajukan pertanyaan follow-up ke Asisten (opsional fokus ke order item antrean). */
  onAskFollowUp: (question: string, itemOrder?: number) => void;
  onStopFollowUp: () => void;
  onClearFollowUps: () => void;
  /** AUTO-PILOT: jumlah aksi otomatis yang sudah dipakai sesi ini. */
  autoPilotActionsUsed: number;
  /** AUTO-PILOT: ide pengembangan lanjutan setelah tugas selesai. */
  autoPilotIdeas: string[];
  onClearAutoPilotIdeas: () => void;
  effectiveLabel: string;
  effectiveModel: string;
  onOpenEngineSettings?: () => void;
}