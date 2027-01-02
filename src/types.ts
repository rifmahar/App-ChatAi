export interface WorkspaceFile {
  path: string;
  content: string;
  baseContent: string | null; // null berarti file baru (belum ada di remote/snapshot)
  sha?: string;
  deleted?: boolean;
}

export interface FileChangeSummary {
  path: string;
  status: 'added' | 'modified' | 'deleted';
  additions: number;
  deletions: number;
}

export interface PatchBlock {
  search: string;
  replace: string;
}

export interface FailedPatchBlockInfo {
  index: number;
  reason: string;
  search: string;
  replace: string;
}

export interface ProposedFileEdit {
  id: string;
  path: string;
  content: string;
  action: 'upsert' | 'patch' | 'delete';
  patches?: PatchBlock[];
  applied?: boolean;
  partialApplied?: boolean;
  appliedPatchCount?: number;
  failedPatchCount?: number;
  failedBlocks?: FailedPatchBlockInfo[];
  applyError?: string;
  /** True bila user menolak usulan setelah membaca rangkuman/dampak (tidak akan diproses). */
  rejected?: boolean;
}

export interface ChatImageAttachment {
  id: string;
  name: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
  dataUrl: string;
  width?: number;
  height?: number;
  sizeBytes?: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  reasoningContent?: string;
  sandboxReadFiles?: string[];
  savedMemoryNotes?: string[];
  createdAt: number;
  model?: string;
  attachedFiles?: string[];
  attachedImages?: ChatImageAttachment[];
  proposedEdits?: ProposedFileEdit[];
  rawPayloadPreview?: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
  error?: boolean;
  errorDetail?: string;
  truncated?: boolean;
  finishReason?: string;
  retryPrompt?: string;
}

export interface OpenRouterModel {
  id: string;
  name: string;
  contextLength?: number;
  promptPrice?: string;
  completionPrice?: string;
}

export interface OpenRouterKeyInfo {
  valid: boolean;
  label?: string;
  usage?: number;
  limit?: number | null;
  isFreeTier?: boolean;
}

export type SettingsTab = 'openrouter' | 'engine' | 'sheets' | 'github' | 'context';

export type ContextMemoryLevel = 1 | 2 | 3;

export interface ContextUsageInfo {
  systemTokens: number;
  memoryTokens: number;
  indexTokens: number;
  filesTokens: number;
  historyTokens: number;
  draftTokens: number;
  totalTokens: number;
  maxContextTokens: number;
  memoryLevel: ContextMemoryLevel;
  includedMessageCount: number;
  totalMessageCount: number;
  omittedMessageCount: number;
  percentUsed: number;
}

export interface AIProviderConfig {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string; // Hanya disimpan di memori React saat mengetik / menimpa sementara; tidak pernah ditulis ke localStorage
  hasSheetApiKey?: boolean; // Menandakan API Key tersimpan di kolom ApiKey Google Sheet global
  sheetApiKeyMask?: string; // Potongan aman (mis. ••••abcd) untuk ditampilkan di UI
  sheetKeyEncrypted?: boolean; // True jika terenkripsi AES-256-GCM + Salt di Sheet
  sheetKeyIntegrity?: 'verified' | 'mismatch' | 'plaintext' | 'decrypt_error' | 'none';
  clearSheetApiKey?: boolean; // Penanda hapus API Key di Sheet saat tombol Simpan ke Sheet ditekan
  secretEnvName?: string; // Opsional: nama variabel di Secrets server sebagai cadangan
  model: string;
  models: OpenRouterModel[];
  keyInfo: OpenRouterKeyInfo | null;
  lastTestOk?: boolean;
  lastTestError?: string;
}

export interface OpenRouterConfig {
  activeProviderId?: string;
  providerName?: string;
  hasSheetApiKey?: boolean;
  sheetApiKeyMask?: string;
  secretEnvName?: string;
  apiKey: string;
  endpoint: string;
  model: string;
  systemPrompt: string;
  temperature: number;
  maxTokens: number;
  maxContextTokens: number;
  contextMemoryLevel: ContextMemoryLevel;
  projectMemory: string;
  topP: number;
  stream: boolean;
  mode: 'builder' | 'raw';
  extraPayloadJson: string; // field tambahan di builder mode
  rawPayloadTemplate: string; // template JSON penuh di raw mode
  customHeadersJson: string; // JSON object opsional
  autoIncludeWorkspaceContext: boolean;
  sandboxIndexMode: boolean; // kirim indeks pohon file ringan + dukung baca file otomatis (<read_file>)
  serverTimeoutSec?: number; // batas waktu respons server dalam detik (180..600)
}

export type AssistantProviderSource = '__active__' | '__custom__' | string;

export interface AssistantAiConfig {
  /** '__active__' ikut provider chat utama, '__custom__' pakai endpoint bebas, atau ID profil AIProviderConfig. */
  providerSource: AssistantProviderSource;
  customEndpoint: string;
  /** Hanya disimpan di memori React; tidak pernah ditulis ke localStorage. */
  apiKey: string;
  secretEnvName?: string;
  /** Model hemat/cepat pilihan user (kosong = ikut model provider sumber). */
  model: string;
  /** False secara default untuk analisis ulang error; token hemat. */
  autoAnalyzeOnFailure: boolean;
  /** True secara default: review AI berjalan otomatis begitu AI utama selesai mengusulkan file baru. */
  autoReviewOnNewEdits: boolean;
  /** AUTO-PILOT: asisten boleh menjalankan aksi otomatis (lanjutkan respons terpotong,
   *  perbaiki patch gagal, notifikasi permintaan file, dan ide saran saat tugas selesai). */
  autoPilot?: boolean;
}

export type AssistantAlignmentStatus = 'on_track' | 'partial_drift' | 'hallucinating';
export type AssistantItemVerdict = 'approve' | 'review' | 'reject';

export interface AssistantAiItemAdvice {
  order: number;
  tip: string;
  risk: 'low' | 'medium' | 'high';
  verdict: AssistantItemVerdict;
}

export interface AssistantAiAdvice {
  /** Rangkuman singkat (sama dengan workSummary untuk kompatibilitas). */
  summary: string;
  workSummary: string;
  impactSummary: string;
  planProgressPct: number;
  planProgressNote: string;
  alignmentStatus: AssistantAlignmentStatus;
  hallucinationWarning: string;
  recommendedOrder: number[];
  nextFocusOrder: number | null;
  nextReason: string;
  nextAction: 'apply' | 'fix_ai' | 'fix_all' | 'apply_all';
  items: AssistantAiItemAdvice[];
  model: string;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  analyzedAt: number;
}

export interface AssistantArchiveAudit {
  summary: string;
  impactSummary: string;
  planProgressPct: number;
  planProgressNote: string;
  alignmentStatus: AssistantAlignmentStatus;
  hallucinationWarning: string;
  followUpSuggestions: string[];
  model: string;
  totalTokens?: number;
  analyzedAt: number;
}

export type AssistantResponseKind =
  | 'proposed_edits'
  | 'confirmation'
  | 'plan'
  | 'explanation'
  | 'error';

export type AssistantResponseVerdict = 'proceed' | 'caution' | 'clarify' | 'halt';

export interface AssistantResponseReview {
  sourceMessageId: string;
  mode: 'ai' | 'local';
  kind: AssistantResponseKind;
  summary: string;
  confirmationPrompt: string;
  verdict: AssistantResponseVerdict;
  recommendation: string;
  alignmentStatus: AssistantAlignmentStatus;
  hallucinationWarning: string;
  planProgressPct: number;
  planProgressNote: string;
  suggestedReply: string;
  keyPoints: string[];
  originalChars: number;
  digestChars: number;
  model: string;
  totalTokens?: number;
  analyzedAt: number;
}

export interface AssistantFollowUpMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
  /** Order item antrean yang sedang ditanya (opsional, untuk konteks). */
  itemOrder?: number;
  model?: string;
  totalTokens?: number;
}

export interface GitHubUser {
  login: string;
  name: string;
  avatarUrl: string;
  htmlUrl: string;
  scopes: string;
}

export interface GitHubSavedAccount extends GitHubUser {
  authMode: 'oauth' | 'pat';
  addedAt: number;
}

export interface GitHubRepo {
  id: number;
  name: string;
  fullName: string;
  owner: string;
  private: boolean;
  defaultBranch: string;
  description: string;
  updatedAt: string;
  htmlUrl: string;
}

export interface GitHubBranch {
  name: string;
  sha: string;
}

export interface GitHubCommit {
  sha: string;
  shortSha: string;
  message: string;
  author: string;
  date: string;
  htmlUrl: string;
}

export interface ConnectedRepoState {
  owner: string;
  repo: string;
  branch: string;
  commitSha: string;
  treeSha: string;
  lastSyncedAt: number;
  commitMessage: string;
  remoteHeadSha?: string;
  truncated?: boolean;
  skippedCount?: number;
}

export interface DiffLine {
  type: 'context' | 'add' | 'remove';
  content: string;
  oldLineNo: number | null;
  newLineNo: number | null;
}

export interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'info';
  title: string;
  detail?: string;
  linkUrl?: string;
  linkLabel?: string;
}

export interface DriveChatHistoryRecord {
  version: 1;
  app: string;
  repoFullName: string;
  branch: string;
  updatedAt: number;
  projectMemory: string;
  attachedPaths: string[];
  messageCount: number;
  ownerUserId?: string;
  ownerUsername?: string;
  ownerRole?: 'admin' | 'user';
  messages: ChatMessage[];
}

export interface DriveChatFileEntry {
  fileId: string;
  name: string;
  repoFullName: string;
  modifiedTime: string;
  sizeBytes: number;
  messageCount?: number;
  ownerUserId?: string;
  ownerUsername?: string;
  ownerRole?: 'admin' | 'user';
  source?: 'server-sa' | 'oauth';
}
