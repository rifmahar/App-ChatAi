import React, { useMemo, useState } from 'react';
import {
  Brain,
  Check,
  CheckCircle2,
  Copy,
  DownloadCloud,
  ExternalLink,
  Eye,
  EyeOff,
  GitBranch,
  GitCommitHorizontal,
  KeyRound,
  Layers,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Server,
  ShieldCheck,
  Sliders,
  Sparkles,
  Table2,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import type {
  AIProviderConfig,
  ConnectedRepoState,
  ContextUsageInfo,
  FileChangeSummary,
  GitHubBranch,
  GitHubCommit,
  GitHubRepo,
  GitHubUser,
  OpenRouterConfig,
  OpenRouterKeyInfo,
  OpenRouterModel,
  SettingsTab,
} from '../types';
import {
  CONTEXT_MEMORY_LEVELS,
  CONTEXT_WINDOW_PRESETS,
  CURATED_OPENROUTER_MODELS,
  DEFAULT_RAW_PAYLOAD_TEMPLATE,
  PAYLOAD_PRESETS,
} from '../data/starterWorkspace';
import { formatTokenCount } from '../lib/api';
import type { GlobalSheetsStatus } from '../lib/googleSheets';

interface SettingsModalProps {
  open: boolean;
  activeTab: SettingsTab;
  onChangeTab: (tab: SettingsTab) => void;
  onClose: () => void;
  // Multi-Provider & OpenRouter Payload
  providers: AIProviderConfig[];
  configuredSecrets: string[];
  activeProviderId: string;
  testingProviderId: string | null;
  onSelectProvider: (providerId: string) => void;
  onOpenAddProvider: () => void;
  onOpenEditProvider: (provider: AIProviderConfig) => void;
  onDeleteProvider: (providerId: string) => void;
  onTestProviderRow: (providerId: string) => void;
  // Role aktif pengguna (Admin: kelola ID Sheet & Endpoint; User: pilih provider)
  userRole: 'admin' | 'user';
  // Global Google Sheets Database (1 Sheet global di server tanpa Sign-In Google)
  globalSheetsStatus: GlobalSheetsStatus;
  activeSheetMeta: { spreadsheetId: string; title: string; tabName: string; rowCount: number } | null;
  sheetsError: string;
  isSheetsBusy: boolean;
  isSavingSheetId: boolean;
  sheetsBusyAction: 'load' | 'save' | null;
  onSaveSpreadsheetId: (rawId: string) => Promise<void>;
  onRefreshSheetsStatus: () => void;
  onLoadSheet: () => void;
  onRequestSaveSheet: () => void;
  hasUnsavedSheetChanges?: boolean;
  config: OpenRouterConfig;
  onUpdateConfig: (patch: Partial<OpenRouterConfig>) => void;
  keyInfo: OpenRouterKeyInfo | null;
  isValidatingKey: boolean;
  onValidateKey: () => void;
  models: OpenRouterModel[];
  isLoadingModels: boolean;
  onLoadModels: () => void;
  livePayloadPreview: Record<string, unknown> | null;
  livePayloadError?: string;
  // Context & Workspace
  contextUsage: ContextUsageInfo;
  totalWorkspaceFiles: number;
  attachedFileCount: number;
  canSnapshotMemory: boolean;
  onSnapshotMemory: () => void;
  onAttachAllFiles: () => void;
  onClearAttachedFiles: () => void;
  // GitHub
  githubUser: GitHubUser | null;
  githubAuthMode: 'oauth' | 'pat' | null;
  oauthConfigured: boolean;
  oauthCallbackUrl: string;
  isOAuthConnecting: boolean;
  repos: GitHubRepo[];
  selectedRepoFullName: string;
  branches: GitHubBranch[];
  selectedBranch: string;
  connectedRepo: ConnectedRepoState | null;
  recentCommits: GitHubCommit[];
  changes: FileChangeSummary[];
  isLoadingGh: boolean;
  isPulling: boolean;
  isPushing: boolean;
  isGeneratingCommitMsg: boolean;
  commitMessage: string;
  onCommitMessageChange: (val: string) => void;
  onStartGitHubOAuth: () => void;
  onConnectGitHub: (token: string) => Promise<void>;
  onDisconnectGitHub: () => void;
  onSelectRepo: (fullName: string) => void;
  onSelectBranch: (branch: string) => void;
  onRefreshRepos: () => void;
  onPull: () => void;
  onPush: () => void;
  onCheckRemoteStatus: () => void;
  onGenerateCommitMessage: () => void;
  onOpenNewRepoModal: () => void;
  onOpenNewBranchModal: () => void;
  onSelectDiffFile: (path: string) => void;
  onRevertFile: (path: string) => void;
}

function validateJsonObjectText(text: string): string | null {
  if (!text.trim()) return null;
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return 'Harus berupa objek JSON ({ ... }).';
    }
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : 'Sintaks JSON tidak valid.';
  }
}

export function SettingsModal(props: SettingsModalProps) {
  const [showApiKey, setShowApiKey] = useState(false);
  const [copiedPayload, setCopiedPayload] = useState(false);
  const [modelSearch, setModelSearch] = useState('');
  const [freeOnly, setFreeOnly] = useState(false);
  const [tokenInput, setTokenInput] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [copiedCallback, setCopiedCallback] = useState(false);
  const [repoSearch, setRepoSearch] = useState('');
  const [sheetIdInput, setSheetIdInput] = useState('');
  const isAdmin = props.userRole === 'admin';

  const availableModels = useMemo(() => {
    const base = props.models.length > 0 ? props.models : CURATED_OPENROUTER_MODELS;
    const q = modelSearch.trim().toLowerCase();
    return base.filter((m) => {
      if (freeOnly) {
        const isFree =
          m.id.toLowerCase().includes(':free') ||
          (m.promptPrice === '0' && m.completionPrice === '0');
        if (!isFree) return false;
      }
      if (!q) return true;
      return m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q);
    });
  }, [props.models, modelSearch, freeOnly]);

  const filteredRepos = useMemo(() => {
    const q = repoSearch.trim().toLowerCase();
    if (!q) return props.repos;
    return props.repos.filter(
      (r) =>
        r.fullName.toLowerCase().includes(q) ||
        (r.description || '').toLowerCase().includes(q)
    );
  }, [props.repos, repoSearch]);

  const extraJsonError = useMemo(
    () => validateJsonObjectText(props.config.extraPayloadJson),
    [props.config.extraPayloadJson]
  );
  const rawJsonError = useMemo(
    () => validateJsonObjectText(props.config.rawPayloadTemplate),
    [props.config.rawPayloadTemplate]
  );
  const headersJsonError = useMemo(
    () => validateJsonObjectText(props.config.customHeadersJson),
    [props.config.customHeadersJson]
  );

  if (!props.open) return null;

  const remoteAhead =
    Boolean(props.connectedRepo?.remoteHeadSha) &&
    props.connectedRepo?.remoteHeadSha !== props.connectedRepo?.commitSha;

  const handleFormatJson = (
    field: 'extraPayloadJson' | 'rawPayloadTemplate' | 'customHeadersJson'
  ): void => {
    try {
      const parsed = JSON.parse(props.config[field]);
      props.onUpdateConfig({ [field]: JSON.stringify(parsed, null, 2) });
    } catch {
      // Abaikan bila JSON belum valid
    }
  };

  const handleCopyPreview = (): void => {
    if (!props.livePayloadPreview) return;
    navigator.clipboard
      ?.writeText(JSON.stringify(props.livePayloadPreview, null, 2))
      .then(() => {
        setCopiedPayload(true);
        setTimeout(() => setCopiedPayload(false), 1600);
      })
      .catch(() => {});
  };

  const handleConnectSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!tokenInput.trim()) return;
    await props.onConnectGitHub(tokenInput.trim());
    setTokenInput('');
  };

  const tabs: Array<{ id: SettingsTab; label: string; icon: React.ReactNode; meta?: string }> = [
    {
      id: 'openrouter',
      label: 'Provider & Payload',
      icon: <Sliders className="h-4 w-4 shrink-0" />,
      meta: `${props.providers.length} API`,
    },
    {
      id: 'github',
      label: 'GitHub & Sinkronisasi',
      icon: <GitBranch className="h-4 w-4 shrink-0" />,
      meta: props.connectedRepo
        ? `${props.changes.length} ubah`
        : props.githubUser
        ? `@${props.githubUser.login}`
        : 'Belum',
    },
    {
      id: 'context',
      label: 'Konteks & Chat',
      icon: <Layers className="h-4 w-4 shrink-0" />,
      meta: `Lv.${props.config.contextMemoryLevel || 2} · ${formatTokenCount(props.config.maxContextTokens)}`,
    },
  ];

  const cu = props.contextUsage;
  const maxCtx = Math.max(1, cu.maxContextTokens);
  const sysPct = ((cu.systemTokens + cu.memoryTokens + cu.indexTokens) / maxCtx) * 100;
  const filesPct = (cu.filesTokens / maxCtx) * 100;
  const histPct = (cu.historyTokens / maxCtx) * 100;
  const draftPct = (cu.draftTokens / maxCtx) * 100;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-3 sm:p-6 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Pengaturan Aplikasi"
    >
      <div className="flex h-full max-h-[86vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header Modal */}
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-display text-[16px] font-semibold text-slate-900 dark:text-white">
                Pengaturan Aplikasi
              </h2>
              <span
                className={`rounded px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide ${
                  isAdmin
                    ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300'
                    : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                }`}
              >
                {isAdmin ? 'Admin' : 'User'}
              </span>
            </div>
            <p className="text-[12px] text-slate-500 dark:text-slate-400">
              {isAdmin
                ? 'Kelola ID Google Sheet, endpoint provider, model, GitHub, dan kapasitas context chat.'
                : 'Pilih provider AI yang sudah disiapkan Admin, model, GitHub, dan kapasitas context chat.'}
            </p>
          </div>
          <button
            type="button"
            onClick={props.onClose}
            title="Tutup pengaturan"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body: Sidebar Nav + Content */}
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          {/* Menu Navigasi Kiri / Atas (mobile) */}
          <nav className="flex shrink-0 gap-1 overflow-x-auto border-b border-slate-200 bg-slate-50/70 p-2 md:w-60 md:flex-col md:overflow-x-visible md:border-b-0 md:border-r md:p-3 dark:border-slate-800 dark:bg-slate-950/60">
            {tabs.map((tab) => {
              const active = props.activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => props.onChangeTab(tab.id)}
                  className={`flex shrink-0 items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-[12.5px] font-medium transition-colors whitespace-nowrap md:w-full ${
                    active
                      ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200/80 dark:bg-indigo-950 dark:text-indigo-100 dark:ring-indigo-700'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <span className={active ? 'text-indigo-600 dark:text-indigo-300' : 'text-slate-400'}>
                      {tab.icon}
                    </span>
                    {tab.label}
                  </span>
                  {tab.meta && (
                    <span className="font-mono text-[11px] font-normal tabular-nums text-slate-400">
                      {tab.meta}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Konten Tab */}
          <div className="min-h-0 flex-1 overflow-y-auto p-5">
            {props.activeTab === 'openrouter' && (
              <div className="space-y-5">
                {/* Tabel Multi-Provider Gateway */}
                <div className="space-y-3 border-b border-slate-200 pb-5 dark:border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <Server className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                        <h3 className="font-display text-[14px] font-semibold text-slate-900 dark:text-white">
                          Daftar Provider AI (Multi-Provider)
                        </h3>
                      </div>
                      <p className="mt-0.5 text-[12px] text-slate-500 dark:text-slate-400">
                        {isAdmin
                          ? 'Centang provider aktif, lalu tambah/edit endpoint yang akan tersedia untuk akun User.'
                          : 'Daftar provider dikelola oleh Admin. Cukup centang provider yang ingin Anda pakai untuk chat.'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {!isAdmin && props.globalSheetsStatus.configured && (
                        <button
                          type="button"
                          onClick={props.onLoadSheet}
                          disabled={props.isSheetsBusy}
                          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] font-medium text-slate-700 transition-colors hover:border-indigo-400 hover:text-indigo-700 disabled:opacity-45 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-indigo-950 whitespace-nowrap"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${props.sheetsBusyAction === 'load' ? 'animate-spin' : ''}`}
                          />
                          Segarkan
                        </button>
                      )}
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={props.onOpenAddProvider}
                          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-indigo-700 dark:hover:bg-indigo-500 whitespace-nowrap"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Tambah Provider
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                    <table className="w-full min-w-[540px] border-collapse text-left text-[12px]">
                      <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-950 dark:text-slate-400">
                        <tr>
                          <th className="w-12 px-3 py-2.5 text-center">Pakai</th>
                          <th className="px-3 py-2.5">Provider &amp; Base URL</th>
                          <th className="px-3 py-2.5">{isAdmin ? 'API Key' : 'Status'}</th>
                          <th className="px-3 py-2.5">Model</th>
                          <th className="px-3 py-2.5 text-right">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 bg-white dark:divide-slate-800 dark:bg-slate-900">
                        {props.providers.map((prov) => {
                          const isActive = prov.id === props.activeProviderId;
                          const isRowTesting = props.testingProviderId === prov.id;
                          const hasInlineKey = Boolean(prov.apiKey.trim());
                          const hasSheetKey = Boolean(prov.hasSheetApiKey) && !prov.clearSheetApiKey;
                          const hasConfiguredSecret = Boolean(
                            prov.secretEnvName && props.configuredSecrets.includes(prov.secretEnvName)
                          );
                          const rowReady = hasInlineKey || hasSheetKey || hasConfiguredSecret;
                          return (
                            <tr
                              key={prov.id}
                              onClick={() => props.onSelectProvider(prov.id)}
                              className={`cursor-pointer transition-colors ${
                                isActive
                                  ? 'bg-indigo-50/70 dark:bg-indigo-950/60'
                                  : 'hover:bg-slate-50 dark:hover:bg-indigo-950/30'
                              }`}
                            >
                              <td className="px-3 py-2.5 text-center">
                                <input
                                  type="checkbox"
                                  checked={isActive}
                                  onChange={() => props.onSelectProvider(prov.id)}
                                  onClick={(e) => e.stopPropagation()}
                                  aria-label={`Pilih provider ${prov.name}`}
                                  className="h-4 w-4 cursor-pointer rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                                />
                              </td>
                              <td className="max-w-[230px] px-3 py-2.5">
                                <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                                  <span className="truncate">{prov.name}</span>
                                  {prov.lastTestOk && (
                                    <CheckCircle2
                                      className="h-3.5 w-3.5 shrink-0 text-emerald-500"
                                      aria-label="Koneksi terverifikasi"
                                    />
                                  )}
                                </div>
                                <div
                                  className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400"
                                  title={prov.baseUrl}
                                >
                                  {prov.baseUrl}
                                </div>
                              </td>
                              <td className="px-3 py-2.5 whitespace-nowrap">
                                {!isAdmin ? (
                                  rowReady ? (
                                    <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                                      <CheckCircle2 className="h-3 w-3 shrink-0" />
                                      Siap dipakai
                                    </span>
                                  ) : (
                                    <span className="rounded bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:bg-amber-950 dark:text-amber-300">
                                      Belum siap
                                    </span>
                                  )
                                ) : hasInlineKey ? (
                                  <span
                                    className="rounded bg-indigo-50 px-2 py-0.5 font-mono text-[11px] font-medium text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300"
                                    title="Key baru di memori — klik Simpan ke Sheet agar tersimpan permanen"
                                  >
                                    ••••{prov.apiKey.trim().slice(-4)} (baru)
                                  </span>
                                ) : hasSheetKey ? (
                                  prov.sheetKeyIntegrity === 'plaintext' ? (
                                    <span
                                      className="inline-flex items-center gap-1 rounded bg-amber-50 px-2 py-0.5 font-mono text-[10.5px] font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                                      title="Masih teks biasa di Sheet — klik Simpan ke Sheet untuk enkripsi AES-256-GCM + SHA-256+Salt"
                                    >
                                      Sheet {prov.sheetApiKeyMask || '••••'} (plain)
                                    </span>
                                  ) : (
                                    <span
                                      className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 font-mono text-[10.5px] font-medium text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
                                      title="Terenkripsi AES-256-GCM + Salt & terverifikasi hash SHA-256+Salt di Google Sheet global"
                                    >
                                      <ShieldCheck className="h-3 w-3 shrink-0" />
                                      AES+SHA {prov.sheetApiKeyMask || '••••'}
                                    </span>
                                  )
                                ) : prov.sheetKeyIntegrity === 'mismatch' ? (
                                  <span
                                    className="rounded bg-rose-50 px-2 py-0.5 text-[10.5px] font-medium text-rose-700 dark:bg-rose-950 dark:text-rose-300"
                                    title="Hash SHA-256+Salt tidak cocok — simpan ulang API Key"
                                  >
                                    Hash tidak cocok
                                  </span>
                                ) : prov.sheetKeyIntegrity === 'decrypt_error' ? (
                                  <span
                                    className="rounded bg-rose-50 px-2 py-0.5 text-[10.5px] font-medium text-rose-700 dark:bg-rose-950 dark:text-rose-300"
                                    title="Gagal dekripsi — periksa SHEETS_ENCRYPTION_KEY atau APP_ADMIN_PASSWORD"
                                  >
                                    Gagal dekripsi
                                  </span>
                                ) : hasConfiguredSecret ? (
                                  <span
                                    className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 font-mono text-[10.5px] font-medium text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
                                    title="Diambil otomatis dari Settings → Secrets di server"
                                  >
                                    <ShieldCheck className="h-3 w-3 shrink-0" />
                                    {prov.secretEnvName}
                                  </span>
                                ) : prov.clearSheetApiKey ? (
                                  <span className="rounded bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700 dark:bg-rose-950 dark:text-rose-300">
                                    Akan dihapus
                                  </span>
                                ) : (
                                  <span className="rounded bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:bg-amber-950 dark:text-amber-300">
                                    Belum diisi
                                  </span>
                                )}
                              </td>
                              <td className="max-w-[180px] px-3 py-2.5">
                                <div
                                  className="truncate font-mono text-[11.5px] text-slate-800 dark:text-slate-200"
                                  title={prov.model}
                                >
                                  {prov.model || '-'}
                                </div>
                                {prov.models.length > 0 && (
                                  <div className="text-[10.5px] text-slate-400">
                                    {prov.models.length} model siap
                                  </div>
                                )}
                              </td>
                              <td
                                className="px-3 py-2.5 text-right whitespace-nowrap"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={isRowTesting || !rowReady}
                                    onClick={() => props.onTestProviderRow(prov.id)}
                                    title="Tes koneksi dan muat dropdown model"
                                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:border-indigo-400 hover:text-indigo-700 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:border-indigo-500 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
                                  >
                                    <RefreshCw
                                      className={`h-3 w-3 ${isRowTesting ? 'animate-spin' : ''}`}
                                    />
                                    Tes
                                  </button>
                                  {isAdmin && (
                                    <button
                                      type="button"
                                      onClick={() => props.onOpenEditProvider(prov)}
                                      title="Edit provider"
                                      className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
                                    >
                                      <Pencil className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                  {isAdmin && props.providers.length > 1 && (
                                    <button
                                      type="button"
                                      onClick={() => props.onDeleteProvider(prov.id)}
                                      title="Hapus provider"
                                      className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950 dark:hover:text-rose-300"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Database Google Sheets Global — Khusus Admin */}
                  {isAdmin && (
                  <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <Table2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                          <h4 className="font-display text-[13.5px] font-semibold text-slate-900 dark:text-white">
                            Database Google Sheets Global (Otomatis · Tanpa Sign-In Google)
                          </h4>
                        </div>
                        <p className="mt-0.5 text-[11.5px] leading-relaxed text-slate-500 dark:text-slate-400">
                          Terhubung ke 1 Google Sheet global via server (kolom <span className="font-mono">ID, Name, BaseURL, Model, ApiKey, ApiKeyHash, SecretEnvName, Active</span>). Setiap API Key dienkripsi <strong>AES-256-GCM + Salt</strong> dan diverifikasi dengan hash <strong>SHA-256 + Salt</strong>.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap ${
                            props.globalSheetsStatus.configured
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                              : 'bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                          }`}
                        >
                          {props.globalSheetsStatus.configured
                            ? 'Sheet Global Aktif'
                            : 'Perlu Setup Secrets'}
                        </span>
                        <span
                          className={`rounded px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap ${
                            props.globalSheetsStatus.encryptionReady
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                              : 'bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                          }`}
                        >
                          {props.globalSheetsStatus.encryptionReady
                            ? props.globalSheetsStatus.encryptionSource === 'env_key'
                              ? 'AES+SHA Aktif'
                              : 'AES+SHA (Admin PW)'
                            : 'Kunci Enkripsi Belum Ada'}
                        </span>
                      </div>
                    </div>

                    {props.globalSheetsStatus.configured &&
                      !props.globalSheetsStatus.encryptionReady && (
                        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11.5px] leading-relaxed text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                          Tambahkan <strong>SHEETS_ENCRYPTION_KEY</strong> (atau <strong>APP_ADMIN_PASSWORD</strong>) di <strong>Settings → Secrets</strong> agar server bisa mengenkripsi API Key (AES-256-GCM + Salt) dan memverifikasi hash <strong>SHA-256 + Salt</strong> sebelum menulis ke Sheet.
                        </div>
                      )}

                    {/* Input ID / URL Google Sheet oleh Admin */}
                    <div className="space-y-1.5">
                      <label className="text-[11.5px] font-medium text-slate-700 dark:text-slate-300">
                        ID atau URL Google Sheet Global (Admin)
                      </label>
                      <div className="flex flex-wrap gap-2">
                        <input
                          type="text"
                          value={sheetIdInput}
                          onChange={(e) => setSheetIdInput(e.target.value)}
                          placeholder={
                            props.globalSheetsStatus.spreadsheetId
                              ? `Aktif: ${props.globalSheetsStatus.spreadsheetId}`
                              : 'Tempel ID atau URL Google Sheet...'
                          }
                          className="min-w-[220px] flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-[12px] text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          disabled={!sheetIdInput.trim() || props.isSavingSheetId}
                          onClick={() => {
                            const val = sheetIdInput.trim();
                            void props.onSaveSpreadsheetId(val).then(() => setSheetIdInput(''));
                          }}
                          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-45 dark:hover:bg-indigo-500 whitespace-nowrap"
                        >
                          {props.isSavingSheetId ? (
                            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Save className="h-3.5 w-3.5" />
                          )}
                          Simpan ID Sheet
                        </button>
                      </div>
                    </div>

                    {!props.globalSheetsStatus.configured ? (
                      <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/80 p-3.5 text-[12px] leading-relaxed text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                        <div className="font-semibold">
                          Setup 1x di Settings → Secrets (tanpa perlu login Google lagi)
                        </div>
                        <ol className="list-decimal space-y-1 pl-4 text-[11.5px]">
                          <li>
                            Buat <strong>Service Account</strong> di Google Cloud Console, aktifkan <strong>Google Sheets API</strong>, lalu unduh kunci JSON-nya.
                          </li>
                          <li>
                            Bagikan 1 Google Sheet global Anda ke email Service Account tersebut sebagai <strong>Editor</strong>.
                          </li>
                          <li>
                            Tambahkan 3 Secrets berikut di <strong>Settings → Secrets</strong>:
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {[
                                'GOOGLE_SHEETS_SPREADSHEET_ID',
                                'GOOGLE_SERVICE_ACCOUNT_EMAIL',
                                'GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY',
                              ].map((keyName) => {
                                const missing = props.globalSheetsStatus.missingEnv.includes(keyName);
                                return (
                                  <span
                                    key={keyName}
                                    className={`rounded border px-2 py-0.5 font-mono text-[10.5px] ${
                                      missing
                                        ? 'border-amber-300 bg-white text-amber-800 dark:border-amber-800 dark:bg-slate-950 dark:text-amber-300'
                                        : 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300'
                                    }`}
                                  >
                                    {missing ? '○ ' : '✓ '}
                                    {keyName}
                                  </span>
                                );
                              })}
                            </div>
                          </li>
                        </ol>
                        <button
                          type="button"
                          onClick={props.onRefreshSheetsStatus}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11.5px] font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-slate-950 dark:text-amber-200 dark:hover:bg-indigo-950"
                        >
                          <RefreshCw className="h-3 w-3" />
                          Cek Status Secrets
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11.5px] dark:border-slate-800 dark:bg-slate-900">
                          <div className="min-w-0 space-y-0.5">
                            <div className="truncate font-mono text-slate-800 dark:text-slate-100">
                              ID: {props.globalSheetsStatus.spreadsheetId}
                            </div>
                            {props.globalSheetsStatus.serviceAccountEmail && (
                              <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                                Service Account: <span className="font-mono">{props.globalSheetsStatus.serviceAccountEmail}</span>
                              </div>
                            )}
                          </div>
                          {props.globalSheetsStatus.spreadsheetId && (
                            <a
                              href={`https://docs.google.com/spreadsheets/d/${props.globalSheetsStatus.spreadsheetId}/edit`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11.5px] font-medium text-indigo-600 hover:bg-indigo-50 dark:border-slate-700 dark:bg-slate-950 dark:text-indigo-400 dark:hover:bg-indigo-950 whitespace-nowrap"
                            >
                              Buka Sheet
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={props.onLoadSheet}
                            disabled={props.isSheetsBusy}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[12px] font-medium text-slate-800 transition-colors hover:border-indigo-400 hover:text-indigo-700 disabled:opacity-45 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-indigo-500 dark:hover:bg-indigo-950 dark:hover:text-indigo-200 whitespace-nowrap"
                          >
                            {props.sheetsBusyAction === 'load' ? (
                              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <DownloadCloud className="h-3.5 w-3.5" />
                            )}
                            Muat dari Sheet
                          </button>
                          <button
                            type="button"
                            onClick={props.onRequestSaveSheet}
                            disabled={props.isSheetsBusy}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-45 dark:hover:bg-indigo-500 whitespace-nowrap"
                          >
                            {props.sheetsBusyAction === 'save' ? (
                              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Save className="h-3.5 w-3.5" />
                            )}
                            Simpan ke Sheet
                          </button>
                        </div>

                        {props.hasUnsavedSheetChanges && (
                          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11.5px] leading-relaxed text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
                            Ada perubahan provider / API Key yang <strong>belum tersimpan ke Google Sheet</strong>. Klik <strong>Simpan ke Sheet</strong> lalu <strong>Konfirmasi Simpan</strong> agar tercatat permanen di tab <span className="font-mono">Providers</span>.
                          </div>
                        )}

                        {props.activeSheetMeta && (
                          <div className="text-[11.5px] text-emerald-700 dark:text-emerald-300">
                            Tersinkron: <strong>{props.activeSheetMeta.title}</strong> · Tab{' '}
                            <span className="font-mono">{props.activeSheetMeta.tabName}</span> (
                            {props.activeSheetMeta.rowCount} baris provider)
                          </div>
                        )}
                      </div>
                    )}

                    {props.sheetsError && (
                      <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11.5px] text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-200">
                        {props.sheetsError}
                      </div>
                    )}
                  </div>
                  )}
                </div>

                {/* Pengaturan Cepat Provider Aktif (API Key hanya Admin; Dropdown Model untuk semua role) */}
                <div className="space-y-2.5 border-b border-slate-200 pb-5 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <KeyRound className="h-4 w-4 text-slate-500" />
                      <h3 className="font-display text-[14px] font-semibold text-slate-900 dark:text-white">
                        Provider Aktif: {props.config.providerName || 'OpenRouter'}
                      </h3>
                    </div>
                    {isAdmin && props.config.apiKey && (
                      <button
                        type="button"
                        onClick={() => props.onUpdateConfig({ apiKey: '' })}
                        className="text-[12px] font-medium text-rose-600 hover:text-rose-700 dark:text-rose-400"
                      >
                        Hapus Key
                      </button>
                    )}
                  </div>
                  {isAdmin && (
                    <>
                      <p className="text-[12.5px] leading-relaxed text-slate-500 dark:text-slate-400">
                        {props.config.hasSheetApiKey ? (
                          <>
                            API Key dimuat otomatis dari kolom <span className="font-mono">ApiKey</span> Google Sheet global{' '}
                            <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[11.5px] font-medium text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                              {props.config.sheetApiKeyMask || '••••'}
                            </span>
                            . Isi manual di bawah jika ingin menggantinya, lalu klik <strong>Simpan ke Sheet</strong>.
                          </>
                        ) : props.config.secretEnvName &&
                          props.configuredSecrets.includes(props.config.secretEnvName) ? (
                          <>
                            Menggunakan cadangan Secret server{' '}
                            <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[11.5px] font-medium text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                              {props.config.secretEnvName}
                            </span>
                            . Isi manual di bawah jika ingin menyimpannya ke Google Sheet.
                          </>
                        ) : (
                          <>
                            Masukkan API Key di sini lalu klik <strong>Simpan ke Sheet</strong> agar tersimpan terenkripsi di Google Sheet global Anda.
                          </>
                        )}
                      </p>
                      <div className="flex gap-2">
                        <div className="relative flex-1">
                          <input
                            type={showApiKey ? 'text' : 'password'}
                            value={props.config.apiKey}
                            onChange={(e) => props.onUpdateConfig({ apiKey: e.target.value })}
                            placeholder={
                              props.config.hasSheetApiKey
                                ? `Kosongkan untuk memakai key Sheet (${props.config.sheetApiKeyMask || '••••'})`
                                : props.config.secretEnvName &&
                                  props.configuredSecrets.includes(props.config.secretEnvName)
                                ? `Kosongkan untuk memakai Secret: ${props.config.secretEnvName}`
                                : 'sk-...'
                            }
                            autoComplete="off"
                            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-3 pr-9 font-mono text-[12.5px] text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                          <button
                            type="button"
                            onClick={() => setShowApiKey((v) => !v)}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-indigo-200"
                            title={showApiKey ? 'Sembunyikan' : 'Tampilkan'}
                          >
                            {showApiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={props.onValidateKey}
                          disabled={
                            (!props.config.apiKey.trim() &&
                              !props.config.hasSheetApiKey &&
                              !(
                                props.config.secretEnvName &&
                                props.configuredSecrets.includes(props.config.secretEnvName)
                              )) ||
                            props.isValidatingKey
                          }
                          title="Verifikasi koneksi dan muat daftar model teks provider aktif"
                          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-[12.5px] font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-50 dark:hover:bg-indigo-500 whitespace-nowrap"
                        >
                          {props.isValidatingKey ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : null}
                          {props.isValidatingKey ? 'Menghubungkan...' : 'Tes Koneksi'}
                        </button>
                      </div>
                    </>
                  )}
                  {props.keyInfo?.valid && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-emerald-700 dark:text-emerald-400">
                      <span className="font-medium">
                        Terverifikasi {props.config.providerName || 'Provider'}
                      </span>
                      {props.models.length > 0 && (
                        <span className="font-mono tabular-nums">
                          · {props.models.length} model siap dipilih
                        </span>
                      )}
                      {props.keyInfo.label && <span>· {props.keyInfo.label}</span>}
                      {typeof props.keyInfo.usage === 'number' && (
                        <span className="font-mono tabular-nums">
                          · Pemakaian: ${props.keyInfo.usage.toFixed(4)}
                        </span>
                      )}
                      {typeof props.keyInfo.limit === 'number' && (
                        <span className="font-mono tabular-nums">
                          · Batas: ${props.keyInfo.limit.toFixed(2)}
                        </span>
                      )}
                    </div>
                  )}

                  {/* Dropdown Pilih Model Provider Aktif (otomatis terisi saat Tes Koneksi) */}
                  <div className="space-y-2 pt-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="text-[12.5px] font-medium text-slate-700 dark:text-slate-300">
                        Pilih Model ({props.config.providerName || 'OpenRouter'}){' '}
                        <span className="font-mono text-[11px] font-normal text-slate-400">
                          ({props.models.length > 0 ? `${availableModels.length} / ${props.models.length} model live` : `${availableModels.length} preset`})
                        </span>
                      </label>
                      <div className="flex items-center gap-3">
                        <label className="flex cursor-pointer items-center gap-1.5 text-[11.5px] text-slate-600 dark:text-slate-300">
                          <input
                            type="checkbox"
                            checked={freeOnly}
                            onChange={(e) => setFreeOnly(e.target.checked)}
                            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                          />
                          Hanya :free
                        </label>
                        <button
                          type="button"
                          onClick={props.onLoadModels}
                          disabled={props.isLoadingModels}
                          className="inline-flex items-center gap-1 text-[11.5px] font-medium text-indigo-600 hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300 whitespace-nowrap"
                        >
                          <RefreshCw
                            className={`h-3 w-3 ${props.isLoadingModels ? 'animate-spin' : ''}`}
                          />
                          {props.isLoadingModels ? 'Memuat...' : 'Muat Ulang Model'}
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                      <input
                        type="text"
                        value={modelSearch}
                        onChange={(e) => setModelSearch(e.target.value)}
                        placeholder="Cari nama/ID model..."
                        className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[12px] text-slate-800 focus:border-indigo-500 focus:outline-none sm:col-span-5 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                      />
                      <select
                        value={
                          availableModels.some((m) => m.id === props.config.model)
                            ? props.config.model
                            : ''
                        }
                        onChange={(e) => {
                          if (e.target.value) props.onUpdateConfig({ model: e.target.value });
                        }}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-[12px] text-slate-900 focus:border-indigo-500 focus:outline-none sm:col-span-7 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        <option value="">
                          {props.isLoadingModels
                            ? 'Memuat daftar model dari OpenRouter...'
                            : `-- Pilih model dari dropdown (${availableModels.length}) --`}
                        </option>
                        {availableModels.map((m) => {
                          const isFree =
                            m.id.toLowerCase().includes(':free') ||
                            (m.promptPrice === '0' && m.completionPrice === '0');
                          const metaParts: string[] = [];
                          if (isFree) metaParts.push('Gratis');
                          if (m.contextLength) metaParts.push(formatTokenCount(m.contextLength));
                          const metaText = metaParts.length > 0 ? ` (${metaParts.join(' · ')})` : '';
                          return (
                            <option key={m.id} value={m.id}>
                              {m.id}
                              {metaText}
                            </option>
                          );
                        })}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[11px] text-slate-500 dark:text-slate-400">
                        ID Model Aktif (otomatis terisi dari dropdown atau ketik manual)
                      </label>
                      <input
                        type="text"
                        value={props.config.model}
                        onChange={(e) => props.onUpdateConfig({ model: e.target.value })}
                        placeholder="mis. google/gemini-2.5-flash"
                        className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-[12.5px] text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                  </div>
                </div>

                {/* Metode Payload */}
                <div className="space-y-3.5 border-b border-slate-200 pb-5 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold text-slate-900 dark:text-white">
                      Metode Payload
                    </span>
                    <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                      <button
                        type="button"
                        onClick={() => props.onUpdateConfig({ mode: 'builder' })}
                        className={`rounded-md px-3 py-1 text-[12px] font-medium transition-colors whitespace-nowrap ${
                          props.config.mode === 'builder'
                            ? 'bg-white text-slate-900 shadow-xs dark:bg-indigo-600 dark:text-white'
                            : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200'
                        }`}
                      >
                        Form Builder
                      </button>
                      <button
                        type="button"
                        onClick={() => props.onUpdateConfig({ mode: 'raw' })}
                        className={`rounded-md px-3 py-1 text-[12px] font-medium transition-colors whitespace-nowrap ${
                          props.config.mode === 'raw'
                            ? 'bg-white text-slate-900 shadow-xs dark:bg-indigo-600 dark:text-white'
                            : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200'
                        }`}
                      >
                        Raw JSON
                      </button>
                    </div>
                  </div>

                  {props.config.mode === 'builder' ? (
                    <div className="space-y-4 pt-1">
                      <div className="flex flex-wrap gap-1.5">
                        {PAYLOAD_PRESETS.map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() =>
                              props.onUpdateConfig({
                                temperature: preset.temperature,
                                topP: preset.topP,
                                maxTokens: preset.maxTokens,
                                extraPayloadJson: preset.extra,
                              })
                            }
                            title={preset.description}
                            className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[12px] font-medium text-slate-700 transition-colors hover:border-indigo-400 hover:bg-indigo-50 hover:text-indigo-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:border-indigo-500 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>

                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                        <div>
                          <div className="flex items-center justify-between text-[12px]">
                            <span className="text-slate-600 dark:text-slate-400">Temperature</span>
                            <span className="font-mono tabular-nums text-slate-900 dark:text-white">
                              {props.config.temperature}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={2}
                            step={0.05}
                            value={props.config.temperature}
                            onChange={(e) =>
                              props.onUpdateConfig({ temperature: parseFloat(e.target.value) })
                            }
                            className="mt-1.5 w-full accent-blue-600"
                          />
                        </div>
                        <div>
                          <div className="flex items-center justify-between text-[12px]">
                            <span className="text-slate-600 dark:text-slate-400">Top P</span>
                            <span className="font-mono tabular-nums text-slate-900 dark:text-white">
                              {props.config.topP}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0.05}
                            max={1}
                            step={0.05}
                            value={props.config.topP}
                            onChange={(e) =>
                              props.onUpdateConfig({ topP: parseFloat(e.target.value) })
                            }
                            className="mt-1.5 w-full accent-blue-600"
                          />
                        </div>
                        <div>
                          <label className="text-[12px] text-slate-600 dark:text-slate-400">
                            Max Output Tokens
                          </label>
                          <input
                            type="number"
                            min={128}
                            max={65536}
                            step={256}
                            value={props.config.maxTokens}
                            onChange={(e) =>
                              props.onUpdateConfig({ maxTokens: Number(e.target.value) || 8192 })
                            }
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-[12px] tabular-nums text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-5">
                        <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-slate-700 dark:text-slate-300">
                          <input
                            type="checkbox"
                            checked={props.config.stream}
                            onChange={(e) => props.onUpdateConfig({ stream: e.target.checked })}
                            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                          />
                          Streaming SSE
                        </label>
                        <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-slate-700 dark:text-slate-300">
                          <input
                            type="checkbox"
                            checked={props.config.autoIncludeWorkspaceContext}
                            onChange={(e) =>
                              props.onUpdateConfig({ autoIncludeWorkspaceContext: e.target.checked })
                            }
                            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                          />
                          Sertakan konteks workspace
                        </label>
                        <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-slate-700 dark:text-slate-300">
                          <input
                            type="checkbox"
                            checked={props.config.sandboxIndexMode !== false}
                            onChange={(e) =>
                              props.onUpdateConfig({ sandboxIndexMode: e.target.checked })
                            }
                            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                          />
                          Mode Sandbox (Indeks ringan + AI baca file otomatis)
                        </label>
                      </div>

                      <div className="space-y-1">
                        <label className="text-[12px] font-medium text-slate-700 dark:text-slate-300">
                          System Prompt
                        </label>
                        <textarea
                          rows={3}
                          value={props.config.systemPrompt}
                          onChange={(e) => props.onUpdateConfig({ systemPrompt: e.target.value })}
                          className="w-full resize-y rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[12.5px] leading-relaxed text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        />
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between">
                          <label className="text-[12px] font-medium text-slate-700 dark:text-slate-300">
                            Field Payload Tambahan (JSON)
                          </label>
                          <button
                            type="button"
                            onClick={() => handleFormatJson('extraPayloadJson')}
                            className="text-[11.5px] font-medium text-blue-600 hover:underline dark:text-blue-400"
                          >
                            Rapikan JSON
                          </button>
                        </div>
                        <textarea
                          rows={4}
                          spellCheck={false}
                          value={props.config.extraPayloadJson}
                          onChange={(e) =>
                            props.onUpdateConfig({ extraPayloadJson: e.target.value })
                          }
                          className="w-full resize-y rounded-lg border border-slate-200 bg-slate-950 p-3 font-mono text-[11.5px] leading-relaxed text-slate-100 focus:border-blue-500 focus:outline-none dark:border-slate-700"
                        />
                        {extraJsonError && (
                          <p className="text-[11.5px] text-rose-600 dark:text-rose-400">
                            {extraJsonError}
                          </p>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2 pt-1">
                      <div className="flex items-center justify-between">
                        <label className="text-[12px] font-medium text-slate-700 dark:text-slate-300">
                          Template Raw JSON Payload
                        </label>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => handleFormatJson('rawPayloadTemplate')}
                            className="text-[11.5px] font-medium text-blue-600 hover:underline dark:text-blue-400"
                          >
                            Rapikan
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              props.onUpdateConfig({
                                rawPayloadTemplate: DEFAULT_RAW_PAYLOAD_TEMPLATE,
                              })
                            }
                            className="text-[11.5px] font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                          >
                            Reset
                          </button>
                        </div>
                      </div>
                      <p className="text-[11.5px] leading-relaxed text-slate-500 dark:text-slate-400">
                        Placeholder:{' '}
                        <span className="font-mono text-slate-700 dark:text-slate-300">
                          {'{{SYSTEM_PROMPT}}'}
                        </span>
                        ,{' '}
                        <span className="font-mono text-slate-700 dark:text-slate-300">
                          {'{{USER_MESSAGE}}'}
                        </span>
                        ,{' '}
                        <span className="font-mono text-slate-700 dark:text-slate-300">
                          {'{{MODEL}}'}
                        </span>
                        ,{' '}
                        <span className="font-mono text-slate-700 dark:text-slate-300">
                          {'{{CHAT_HISTORY}}'}
                        </span>
                      </p>
                      <textarea
                        rows={11}
                        spellCheck={false}
                        value={props.config.rawPayloadTemplate}
                        onChange={(e) =>
                          props.onUpdateConfig({ rawPayloadTemplate: e.target.value })
                        }
                        className="w-full resize-y rounded-lg border border-slate-200 bg-slate-950 p-3 font-mono text-[11.5px] leading-relaxed text-slate-100 focus:border-blue-500 focus:outline-none dark:border-slate-700"
                      />
                      {rawJsonError && (
                        <p className="text-[11.5px] text-rose-600 dark:text-rose-400">
                          {rawJsonError}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Endpoint & Headers */}
                <div className="grid grid-cols-1 gap-4 border-b border-slate-200 pb-5 sm:grid-cols-2 dark:border-slate-800">
                  <div className="space-y-1">
                    <label className="text-[12px] font-medium text-slate-700 dark:text-slate-300">
                      Endpoint Chat Completions (Provider Aktif)
                    </label>
                    <input
                      type="text"
                      value={props.config.endpoint}
                      onChange={(e) => props.onUpdateConfig({ endpoint: e.target.value })}
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[12px] text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label className="text-[12px] font-medium text-slate-700 dark:text-slate-300">
                        Custom Headers (JSON)
                      </label>
                      <button
                        type="button"
                        onClick={() => handleFormatJson('customHeadersJson')}
                        className="text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400"
                      >
                        Rapikan
                      </button>
                    </div>
                    <textarea
                      rows={2}
                      spellCheck={false}
                      value={props.config.customHeadersJson}
                      onChange={(e) =>
                        props.onUpdateConfig({ customHeadersJson: e.target.value })
                      }
                      className="w-full resize-y rounded-lg border border-slate-200 bg-slate-950 p-2 font-mono text-[11.5px] text-slate-100 focus:border-blue-500 focus:outline-none dark:border-slate-700"
                    />
                    {headersJsonError && (
                      <p className="text-[11.5px] text-rose-600 dark:text-rose-400">
                        {headersJsonError}
                      </p>
                    )}
                  </div>
                </div>

                {/* Live Payload Inspector */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[12.5px] font-semibold text-slate-900 dark:text-white">
                      Pratinjau Payload Akhir
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyPreview}
                      disabled={!props.livePayloadPreview}
                      className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11.5px] font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-300 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
                    >
                      {copiedPayload ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedPayload ? 'Disalin' : 'Salin JSON'}
                    </button>
                  </div>
                  {props.livePayloadError ? (
                    <p className="rounded-lg bg-rose-50 p-3 text-[12px] text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                      {props.livePayloadError}
                    </p>
                  ) : (
                    <pre className="max-h-52 overflow-auto rounded-lg border border-slate-200 bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-200 dark:border-slate-800">
                      <code>{JSON.stringify(props.livePayloadPreview || {}, null, 2)}</code>
                    </pre>
                  )}
                </div>
              </div>
            )}

            {props.activeTab === 'github' && (
              <div className="space-y-5">
                {!props.githubUser ? (
                  <div className="max-w-lg space-y-5">
                    {/* Metode Utama: GitHub OAuth 2.0 Popup */}
                    <div className="space-y-3 border-b border-slate-200 pb-5 dark:border-slate-800">
                      <div>
                        <h3 className="font-display text-[15px] font-semibold text-slate-900 dark:text-white">
                          Login dengan GitHub (OAuth)
                        </h3>
                        <p className="mt-1 text-[13px] leading-relaxed text-slate-500 dark:text-slate-400">
                          Cara tercepat seperti Google AI Studio — cukup klik sekali dan setujui akses melalui jendela popup resmi GitHub tanpa membuat token manual.
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={props.onStartGitHubOAuth}
                        disabled={props.isOAuthConnecting || !props.oauthConfigured}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-[13px] font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-50 sm:w-auto dark:hover:bg-indigo-500"
                      >
                        {props.isOAuthConnecting ? (
                          <RefreshCw className="h-4 w-4 animate-spin" />
                        ) : (
                          <GitBranch className="h-4 w-4" />
                        )}
                        {props.isOAuthConnecting
                          ? 'Menunggu persetujuan GitHub...'
                          : 'Login dengan GitHub'}
                      </button>

                      {!props.oauthConfigured ? (
                        <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-[12px] leading-relaxed text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                          <div className="font-semibold">
                            Perlu setup 1x di GitHub OAuth App
                          </div>
                          <p>
                            Tambahkan <span className="font-mono font-medium">GITHUB_CLIENT_ID</span> dan{' '}
                            <span className="font-mono font-medium">GITHUB_CLIENT_SECRET</span> di{' '}
                            <strong>Settings → Secrets</strong>, lalu daftarkan callback URL berikut di GitHub Developer Settings:
                          </p>
                          <div className="flex items-center gap-2 rounded-lg border border-amber-200/80 bg-white px-2.5 py-1.5 dark:border-amber-900 dark:bg-slate-950">
                            <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-slate-800 dark:text-slate-200">
                              {props.oauthCallbackUrl}
                            </code>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard
                                  ?.writeText(props.oauthCallbackUrl)
                                  .then(() => {
                                    setCopiedCallback(true);
                                    setTimeout(() => setCopiedCallback(false), 1600);
                                  })
                                  .catch(() => {});
                              }}
                              className="inline-flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
                            >
                              {copiedCallback ? (
                                <Check className="h-3 w-3 text-emerald-500" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                              {copiedCallback ? 'Disalin' : 'Salin'}
                            </button>
                          </div>
                          <a
                            href="https://github.com/settings/developers"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-indigo-700 underline decoration-indigo-700/30 underline-offset-2 hover:text-indigo-800 dark:text-indigo-400 dark:hover:text-indigo-300"
                          >
                            Buka GitHub Developer Settings
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </div>
                      ) : (
                        <details className="text-[12px] text-slate-500 dark:text-slate-400">
                          <summary className="cursor-pointer font-medium text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-indigo-200">
                            Lihat Callback URL OAuth aktif
                          </summary>
                          <div className="mt-2 flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-800 dark:bg-slate-950">
                            <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-slate-700 dark:text-slate-300">
                              {props.oauthCallbackUrl}
                            </code>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard
                                  ?.writeText(props.oauthCallbackUrl)
                                  .then(() => {
                                    setCopiedCallback(true);
                                    setTimeout(() => setCopiedCallback(false), 1600);
                                  })
                                  .catch(() => {});
                              }}
                              className="inline-flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
                            >
                              {copiedCallback ? (
                                <Check className="h-3 w-3 text-emerald-500" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                              {copiedCallback ? 'Disalin' : 'Salin'}
                            </button>
                          </div>
                        </details>
                      )}
                    </div>

                    {/* Cadangan: Personal Access Token (PAT) */}
                    <div className="space-y-3">
                      <div>
                        <h4 className="font-display text-[13.5px] font-semibold text-slate-900 dark:text-white">
                          Cadangan: Personal Access Token (PAT)
                        </h4>
                        <p className="mt-0.5 text-[12.5px] leading-relaxed text-slate-500 dark:text-slate-400">
                          Alternatif jika Anda belum mengonfigurasi OAuth App — masukkan token dengan izin <span className="font-mono">repo</span>.
                        </p>
                      </div>
                      <form onSubmit={handleConnectSubmit} className="space-y-3">
                        <div className="space-y-1">
                          <label className="text-[12px] font-medium text-slate-700 dark:text-slate-300">
                            GitHub Personal Access Token
                          </label>
                          <div className="relative">
                            <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                            <input
                              type={showToken ? 'text' : 'password'}
                              value={tokenInput}
                              onChange={(e) => setTokenInput(e.target.value)}
                              placeholder="ghp_... atau github_pat_..."
                              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-14 font-mono text-[12.5px] text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                            />
                            <button
                              type="button"
                              onClick={() => setShowToken((v) => !v)}
                              className="absolute right-3 top-1/2 -translate-y-1/2 text-[11.5px] font-medium text-slate-500 hover:text-slate-800 dark:hover:text-indigo-200"
                            >
                              {showToken ? 'Tutup' : 'Lihat'}
                            </button>
                          </div>
                        </div>
                        <button
                          type="submit"
                          disabled={!tokenInput.trim() || props.isLoadingGh}
                          className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-[12.5px] font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:border-indigo-500 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
                        >
                          {props.isLoadingGh ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : null}
                          {props.isLoadingGh ? 'Memverifikasi...' : 'Hubungkan dengan Token'}
                        </button>
                      </form>
                      <p className="text-[12px] text-slate-500 dark:text-slate-400">
                        Token hanya disimpan sementara di memori sesi browser.{' '}
                        <a
                          href="https://github.com/settings/tokens/new?scopes=repo&description=KodeSync%20Studio"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-indigo-600 underline decoration-indigo-600/30 underline-offset-2 hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300"
                        >
                          Buat token baru di GitHub
                        </a>
                      </p>
                    </div>
                  </div>
                ) : (
                  <>
                    {/* Profil GitHub */}
                    <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
                      <div className="flex min-w-0 items-center gap-3">
                        <img
                          src={props.githubUser.avatarUrl}
                          alt={props.githubUser.login}
                          referrerPolicy="no-referrer"
                          className="h-9 w-9 shrink-0 rounded-full border border-slate-200 object-cover dark:border-slate-700"
                        />
                        <div className="min-w-0">
                          <div className="truncate text-[13.5px] font-semibold text-slate-900 dark:text-white">
                            {props.githubUser.name}
                          </div>
                          <div className="flex items-center gap-1.5 truncate text-[12px] text-slate-500 dark:text-slate-400">
                            <span className="font-mono">@{props.githubUser.login}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {props.githubAuthMode === 'oauth' ? 'GitHub OAuth' : 'Token Manual'}
                            </span>
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={props.onDisconnectGitHub}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-[12px] font-medium text-slate-600 hover:bg-rose-50 hover:text-rose-600 dark:border-slate-700 dark:text-slate-300 dark:hover:border-rose-700 dark:hover:bg-rose-950 dark:hover:text-rose-300"
                      >
                        <LogOut className="h-3.5 w-3.5" /> Putuskan
                      </button>
                    </div>

                    {/* Repo & Branch */}
                    <div className="grid grid-cols-1 gap-4 border-b border-slate-200 pb-5 sm:grid-cols-2 dark:border-slate-800">
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="text-[12px] font-semibold text-slate-700 dark:text-slate-300">
                            Repositori
                          </label>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={props.onRefreshRepos}
                              className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
                              title="Muat ulang daftar repo"
                            >
                              <RefreshCw
                                className={`h-3.5 w-3.5 ${props.isLoadingGh ? 'animate-spin' : ''}`}
                              />
                            </button>
                            <button
                              type="button"
                              onClick={props.onOpenNewRepoModal}
                              className="inline-flex items-center gap-1 text-[11.5px] font-medium text-blue-600 hover:underline dark:text-blue-400"
                            >
                              <Plus className="h-3 w-3" /> Baru
                            </button>
                          </div>
                        </div>
                        <input
                          type="text"
                          value={repoSearch}
                          onChange={(e) => setRepoSearch(e.target.value)}
                          placeholder="Filter repositori..."
                          className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-[12px] text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        />
                        <select
                          value={props.selectedRepoFullName}
                          onChange={(e) => props.onSelectRepo(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 font-mono text-[12px] text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        >
                          <option value="">-- Pilih repositori --</option>
                          {filteredRepos.map((repo) => (
                            <option key={repo.id} value={repo.fullName}>
                              {repo.fullName} {repo.private ? '(Privat)' : ''}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="text-[12px] font-semibold text-slate-700 dark:text-slate-300">
                            Branch & Pull
                          </label>
                          <button
                            type="button"
                            onClick={props.onOpenNewBranchModal}
                            disabled={!props.connectedRepo}
                            className="inline-flex items-center gap-1 text-[11.5px] font-medium text-blue-600 hover:underline disabled:opacity-40 dark:text-blue-400"
                          >
                            <Plus className="h-3 w-3" /> Branch Baru
                          </button>
                        </div>
                        <select
                          value={props.selectedBranch}
                          onChange={(e) => props.onSelectBranch(e.target.value)}
                          disabled={!props.selectedRepoFullName}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 font-mono text-[12px] text-slate-900 focus:border-blue-500 focus:outline-none disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        >
                          {props.branches.length === 0 ? (
                            <option value={props.selectedBranch || 'main'}>
                              {props.selectedBranch || 'main'}
                            </option>
                          ) : (
                            props.branches.map((b) => (
                              <option key={b.name} value={b.name}>
                                {b.name}
                              </option>
                            ))
                          )}
                        </select>
                        {(() => {
                          const needsPull =
                            Boolean(props.selectedRepoFullName) &&
                            (!props.connectedRepo ||
                              `${props.connectedRepo.owner}/${props.connectedRepo.repo}` !==
                                props.selectedRepoFullName);
                          return (
                            <>
                              <div className="flex gap-2">
                                <button
                                  type="button"
                                  onClick={props.onPull}
                                  disabled={!props.selectedRepoFullName || props.isPulling}
                                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-[12.5px] font-medium transition-colors disabled:opacity-50 whitespace-nowrap ${
                                    needsPull
                                      ? 'bg-indigo-600 text-white hover:bg-indigo-700 dark:hover:bg-indigo-500'
                                      : 'border border-slate-200 bg-white text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:border-indigo-500 dark:hover:bg-indigo-950 dark:hover:text-indigo-200'
                                  }`}
                                >
                                  {props.isPulling ? (
                                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <DownloadCloud className="h-3.5 w-3.5" />
                                  )}
                                  {props.isPulling ? 'Menarik...' : 'Pull dari GitHub'}
                                </button>
                                <button
                                  type="button"
                                  onClick={props.onCheckRemoteStatus}
                                  disabled={!props.selectedRepoFullName}
                                  title="Cek status commit remote"
                                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:border-indigo-500 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
                                >
                                  <RefreshCw className="h-3.5 w-3.5" />
                                </button>
                              </div>
                              {needsPull ? (
                                <p className="text-[11.5px] text-blue-600 dark:text-blue-400">
                                  Pilih branch lalu klik Pull dari GitHub untuk memuat file ke workspace.
                                </p>
                              ) : (
                                props.connectedRepo && (
                                  <div className="text-[11.5px] text-slate-500 dark:text-slate-400">
                                    Snapshot lokal:{' '}
                                    <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
                                      {props.connectedRepo.commitSha.slice(0, 7)}
                                    </span>
                                    {remoteAhead && (
                                      <span className="ml-2 font-medium text-amber-600 dark:text-amber-400">
                                        · Remote lebih baru ({props.connectedRepo.remoteHeadSha?.slice(0, 7)})
                                      </span>
                                    )}
                                  </div>
                                )
                              )}
                            </>
                          );
                        })()}
                      </div>
                    </div>

                    {/* Perubahan Lokal & Push */}
                    <div className="space-y-3 border-b border-slate-200 pb-5 dark:border-slate-800">
                      <h4 className="text-[13px] font-semibold text-slate-900 dark:text-white">
                        Perubahan Lokal ({props.changes.length})
                      </h4>
                      {props.changes.length === 0 ? (
                        <p className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center text-[12.5px] text-slate-400 dark:border-slate-800">
                          Semua file sudah tersinkron. Edit file atau terapkan usulan AI untuk mulai commit.
                        </p>
                      ) : (
                        <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-1.5 dark:border-slate-800">
                          {props.changes.map((ch) => (
                            <div
                              key={ch.path}
                              className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-[12px] hover:bg-slate-100 dark:hover:bg-indigo-950"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  props.onSelectDiffFile(ch.path);
                                  props.onClose();
                                }}
                                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                              >
                                <span
                                  className={`w-3.5 shrink-0 font-mono text-[11px] font-semibold ${
                                    ch.status === 'added'
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : ch.status === 'deleted'
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : 'text-amber-600 dark:text-amber-400'
                                  }`}
                                >
                                  {ch.status === 'added' ? 'A' : ch.status === 'deleted' ? 'D' : 'M'}
                                </span>
                                <span className="truncate font-mono text-slate-700 dark:text-slate-200">
                                  {ch.path}
                                </span>
                              </button>
                              <div className="flex shrink-0 items-center gap-2">
                                <span className="font-mono text-[11px] tabular-nums text-emerald-600 dark:text-emerald-400">
                                  +{ch.additions}
                                </span>
                                <span className="font-mono text-[11px] tabular-nums text-rose-600 dark:text-rose-400">
                                  -{ch.deletions}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => props.onRevertFile(ch.path)}
                                  title="Batalkan perubahan"
                                  className="rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-indigo-200"
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="text-[12px] font-medium text-slate-700 dark:text-slate-300">
                            Pesan Commit
                          </label>
                          <button
                            type="button"
                            onClick={props.onGenerateCommitMessage}
                            disabled={
                              props.changes.length === 0 ||
                              (!props.config.apiKey.trim() &&
                                !props.config.hasSheetApiKey &&
                                !(
                                  props.config.secretEnvName &&
                                  props.configuredSecrets.includes(props.config.secretEnvName)
                                )) ||
                              props.isGeneratingCommitMsg
                            }
                            className="inline-flex items-center gap-1 text-[11.5px] font-medium text-indigo-600 hover:text-indigo-700 disabled:opacity-40 dark:text-indigo-400 dark:hover:text-indigo-300"
                          >
                            <Sparkles className="h-3 w-3" />
                            {props.isGeneratingCommitMsg ? 'Menyusun...' : 'Buat draf AI'}
                          </button>
                        </div>
                        <textarea
                          rows={2}
                          value={props.commitMessage}
                          onChange={(e) => props.onCommitMessageChange(e.target.value)}
                          placeholder="Contoh: feat: perbarui halaman chatbox AI"
                          className="w-full resize-none rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[12.5px] text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          onClick={props.onPush}
                          disabled={
                            !props.connectedRepo ||
                            props.changes.length === 0 ||
                            !props.commitMessage.trim() ||
                            props.isPushing
                          }
                          className="inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-[12.5px] font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-50 dark:hover:bg-indigo-500"
                        >
                          {props.isPushing ? (
                            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <UploadCloud className="h-3.5 w-3.5" />
                          )}
                          {props.isPushing
                            ? 'Mengirim ke GitHub...'
                            : `Push ke ${props.connectedRepo?.branch || 'GitHub'}`}
                        </button>
                      </div>
                    </div>

                    {/* Riwayat Commit */}
                    {props.recentCommits.length > 0 && (
                      <div className="space-y-2">
                        <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-slate-700 dark:text-slate-300">
                          <GitCommitHorizontal className="h-4 w-4" /> Commit Terbaru
                        </div>
                        <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                          {props.recentCommits.slice(0, 6).map((c) => (
                            <a
                              key={c.sha}
                              href={c.htmlUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="group flex items-center justify-between gap-3 px-3 py-2 hover:bg-slate-50 dark:hover:bg-indigo-950"
                            >
                              <div className="min-w-0">
                                <div className="truncate text-[12.5px] font-medium text-slate-800 dark:text-slate-200">
                                  {c.message}
                                </div>
                                <div className="text-[11.5px] text-slate-500 dark:text-slate-400">
                                  <span className="font-mono tabular-nums">{c.shortSha}</span> ·{' '}
                                  {c.author}
                                </div>
                              </div>
                              <ExternalLink className="h-3.5 w-3.5 shrink-0 text-slate-400 opacity-0 group-hover:opacity-100" />
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {props.activeTab === 'context' && (
              <div className="space-y-6">
                {/* Context Memory Level 1 - 3 */}
                <div className="space-y-3 border-b border-slate-200 pb-5 dark:border-slate-800">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <Brain className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                        <h3 className="font-display text-[15px] font-semibold text-slate-900 dark:text-white">
                          Context Memory (Level 1 – 3)
                        </h3>
                      </div>
                      <p className="mt-1 text-[12.5px] leading-relaxed text-slate-500 dark:text-slate-400">
                        Atur seberapa kuat AI mengingat aturan proyek, jejak perubahan file, dan percakapan sebelumnya agar tidak cepat lupa.
                      </p>
                    </div>
                    <span className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 font-mono text-[11.5px] font-semibold text-indigo-700 dark:border-indigo-800 dark:bg-indigo-950 dark:text-indigo-300">
                      Aktif: Level {props.config.contextMemoryLevel || 2}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    {CONTEXT_MEMORY_LEVELS.map((item) => {
                      const active = (props.config.contextMemoryLevel || 2) === item.level;
                      return (
                        <button
                          key={item.level}
                          type="button"
                          onClick={() => props.onUpdateConfig({ contextMemoryLevel: item.level })}
                          className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition-colors ${
                            active
                              ? 'border-indigo-600 bg-indigo-50 dark:border-indigo-500 dark:bg-indigo-950'
                              : 'border-slate-200 bg-white hover:border-indigo-300 hover:bg-indigo-50 dark:border-slate-700 dark:bg-slate-950 dark:hover:border-indigo-500 dark:hover:bg-indigo-950'
                          }`}
                        >
                          <div className="flex w-full items-center justify-between gap-2">
                            <span
                              className={`text-[13px] font-semibold ${
                                active
                                  ? 'text-indigo-700 dark:text-indigo-200'
                                  : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              {item.title}
                            </span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                active
                                  ? 'bg-indigo-600 text-white'
                                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                              }`}
                            >
                              {item.badge}
                            </span>
                          </div>
                          <p className="mt-1.5 text-[11.5px] leading-relaxed text-slate-600 dark:text-slate-400">
                            {item.description}
                          </p>
                        </button>
                      );
                    })}
                  </div>

                  {/* Memori Proyek Persisten */}
                  <div className="space-y-1.5 pt-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="text-[12px] font-medium text-slate-700 dark:text-slate-300">
                        Catatan Memori Proyek Persisten (selalu diingat di semua chat &amp; setelah reload)
                      </label>
                      <div className="flex items-center gap-2">
                        {props.canSnapshotMemory && (
                          <button
                            type="button"
                            onClick={props.onSnapshotMemory}
                            className="rounded px-2 py-0.5 text-[11.5px] font-medium text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
                          >
                            + Rekam Ringkasan Chat
                          </button>
                        )}
                        {props.config.projectMemory.trim() && (
                          <button
                            type="button"
                            onClick={() => props.onUpdateConfig({ projectMemory: '' })}
                            className="rounded px-2 py-0.5 text-[11.5px] font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950 dark:hover:text-rose-200"
                          >
                            Kosongkan
                          </button>
                        )}
                      </div>
                    </div>
                    <textarea
                      rows={3}
                      value={props.config.projectMemory}
                      onChange={(e) => props.onUpdateConfig({ projectMemory: e.target.value })}
                      placeholder="Contoh:&#10;- Gunakan bahasa Indonesia & TypeScript strict&#10;- Warna harus kompatibel Win 7 Chrome 109 (tanpa oklch)&#10;(Level 3 otomatis menambahkan catatan penting dari percakapan ke sini)"
                      className="w-full resize-y rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[12px] leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div>
                  <h3 className="font-display text-[15px] font-semibold text-slate-900 dark:text-white">
                    Kapasitas Context Window Chat
                  </h3>
                  <p className="mt-1 text-[13px] leading-relaxed text-slate-500 dark:text-slate-400">
                    Riwayat percakapan tidak lagi dibatasi 16 pesan. Seluruh riwayat chat dan file kode yang dilampirkan akan dikirim ke model hingga batas token yang Anda pilih (maksimal 1.000.000 token, pastikan model OpenRouter yang dipakai mendukung panjang context tersebut).
                  </p>
                </div>

                {/* Preset & Slider 1M */}
                <div className="space-y-3 border-b border-slate-200 pb-5 dark:border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[12.5px] font-medium text-slate-700 dark:text-slate-300">
                      Batas Konteks Aktif
                    </span>
                    <span className="font-mono text-[14px] font-semibold tabular-nums text-indigo-600 dark:text-indigo-400">
                      {props.config.maxContextTokens.toLocaleString('id-ID')} token
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {CONTEXT_WINDOW_PRESETS.map((p) => {
                      const active = props.config.maxContextTokens === p.value;
                      return (
                        <button
                          key={p.value}
                          type="button"
                          onClick={() => props.onUpdateConfig({ maxContextTokens: p.value })}
                          className={`rounded-lg border px-3 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap ${
                            active
                              ? 'border-indigo-600 bg-indigo-600 text-white hover:bg-indigo-700 dark:hover:bg-indigo-500'
                              : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:border-indigo-500 dark:hover:bg-indigo-950 dark:hover:text-indigo-200'
                          }`}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                  </div>

                  <input
                    type="range"
                    min={16_000}
                    max={1_000_000}
                    step={8_000}
                    value={props.config.maxContextTokens}
                    onChange={(e) =>
                      props.onUpdateConfig({ maxContextTokens: Number(e.target.value) })
                    }
                    className="w-full accent-blue-600"
                  />
                  <div className="flex justify-between font-mono text-[11px] tabular-nums text-slate-400">
                    <span>16K</span>
                    <span>500K</span>
                    <span>1.000.000</span>
                  </div>
                </div>

                {/* Bar Pemakaian Token Saat Ini */}
                <div className="space-y-3 border-b border-slate-200 pb-5 dark:border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
                    <span className="font-semibold text-slate-900 dark:text-white">
                      Estimasi Pemakaian Saat Ini
                    </span>
                    <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
                      {formatTokenCount(cu.totalTokens)} / {formatTokenCount(cu.maxContextTokens)} ({cu.percentUsed.toFixed(1)}%)
                    </span>
                  </div>

                  <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div
                      style={{ width: `${Math.max(sysPct, cu.systemTokens > 0 ? 0.6 : 0)}%` }}
                      className="bg-slate-500"
                      title="System Prompt & Context Memory"
                    />
                    <div
                      style={{ width: `${filesPct}%` }}
                      className="bg-blue-600"
                      title="File Workspace"
                    />
                    <div
                      style={{ width: `${histPct}%` }}
                      className="bg-emerald-500"
                      title="Riwayat Chat"
                    />
                    <div
                      style={{ width: `${draftPct}%` }}
                      className="bg-amber-500"
                      title="Draf Pesan"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3 pt-1 text-[12px] sm:grid-cols-6">
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">System Prompt</div>
                      <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                        {cu.systemTokens.toLocaleString('id-ID')}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Context Memory</div>
                      <div className="font-mono font-semibold tabular-nums text-indigo-600 dark:text-indigo-400">
                        {cu.memoryTokens.toLocaleString('id-ID')}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Indeks Sandbox</div>
                      <div className="font-mono font-semibold tabular-nums text-indigo-600 dark:text-indigo-400">
                        {cu.indexTokens.toLocaleString('id-ID')}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">File Terlampir</div>
                      <div className="font-mono font-semibold tabular-nums text-blue-600 dark:text-blue-400">
                        {cu.filesTokens.toLocaleString('id-ID')}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Riwayat Chat</div>
                      <div className="font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                        {cu.historyTokens.toLocaleString('id-ID')}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Draf Pesan</div>
                      <div className="font-mono font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                        {cu.draftTokens.toLocaleString('id-ID')}
                      </div>
                    </div>
                  </div>

                  <p className="text-[12px] text-slate-500 dark:text-slate-400">
                    Pesan chat yang disertakan:{' '}
                    <span className="font-mono font-semibold tabular-nums text-slate-800 dark:text-slate-200">
                      {cu.includedMessageCount} / {cu.totalMessageCount}
                    </span>
                    {cu.omittedMessageCount > 0 && (
                      <span className="text-amber-600 dark:text-amber-400">
                        {' '}
                        ({cu.omittedMessageCount} pesan terlama dipangkas karena melebihi batas)
                      </span>
                    )}
                  </p>
                </div>

                {/* Manajemen Konteks File Workspace */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[13px] font-semibold text-slate-900 dark:text-white">
                        Mode Sandbox & Konteks File Workspace
                      </div>
                      <p className="text-[12px] text-slate-500 dark:text-slate-400">
                        Saat ini {props.attachedFileCount} dari {props.totalWorkspaceFiles} file dilampirkan penuh. Dengan Mode Sandbox aktif, semua {props.totalWorkspaceFiles} file tetap terindeks ringan agar payload hemat token.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={props.onAttachAllFiles}
                        className="rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-indigo-700 dark:hover:bg-indigo-500 whitespace-nowrap"
                      >
                        Lampirkan Kode
                      </button>
                      <button
                        type="button"
                        onClick={props.onClearAttachedFiles}
                        className="rounded-lg border border-slate-200 px-3 py-1.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:border-indigo-500 dark:hover:bg-indigo-950 dark:hover:text-indigo-200 whitespace-nowrap"
                      >
                        Lepas Semua
                      </button>
                    </div>
                  </div>
                  <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={props.config.sandboxIndexMode !== false}
                      onChange={(e) =>
                        props.onUpdateConfig({ sandboxIndexMode: e.target.checked })
                      }
                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    Aktifkan Mode Sandbox (kirim indeks semua file + biarkan AI membaca file seperlunya)
                  </label>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
