import React, { useMemo, useState } from 'react';
import {
  Brain,
  Check,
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
  Plus,
  RefreshCw,
  RotateCcw,
  Sliders,
  Sparkles,
  UploadCloud,
  X,
} from 'lucide-react';
import type {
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

interface SettingsModalProps {
  open: boolean;
  activeTab: SettingsTab;
  onChangeTab: (tab: SettingsTab) => void;
  onClose: () => void;
  // OpenRouter & Payload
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
      label: 'OpenRouter & Payload',
      icon: <Sliders className="h-4 w-4 shrink-0" />,
      meta: props.config.apiKey.trim() ? 'Siap' : 'Kosong',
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
            <h2 className="font-display text-[16px] font-semibold text-slate-900 dark:text-white">
              Pengaturan Aplikasi
            </h2>
            <p className="text-[12px] text-slate-500 dark:text-slate-400">
              API Key OpenRouter, payload JSON, GitHub pull/push, dan kapasitas context chat hingga 1 juta token.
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
                {/* API Key */}
                <div className="space-y-2.5 border-b border-slate-200 pb-5 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <KeyRound className="h-4 w-4 text-slate-500" />
                      <h3 className="font-display text-[14px] font-semibold text-slate-900 dark:text-white">
                        Custom API Key OpenRouter
                      </h3>
                    </div>
                    {props.config.apiKey && (
                      <button
                        type="button"
                        onClick={() => props.onUpdateConfig({ apiKey: '' })}
                        className="text-[12px] font-medium text-rose-600 hover:text-rose-700 dark:text-rose-400"
                      >
                        Hapus Key
                      </button>
                    )}
                  </div>
                  <p className="text-[12.5px] leading-relaxed text-slate-500 dark:text-slate-400">
                    API Key dikirim hanya melalui payload ke proxy <span className="font-mono">/api/openrouter/chat</span> dan tidak disimpan di server.
                  </p>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <input
                        type={showApiKey ? 'text' : 'password'}
                        value={props.config.apiKey}
                        onChange={(e) => props.onUpdateConfig({ apiKey: e.target.value })}
                        placeholder="sk-or-v1-..."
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
                      disabled={!props.config.apiKey.trim() || props.isValidatingKey}
                      title="Verifikasi API Key dan muat daftar model teks OpenRouter"
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-[12.5px] font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-50 dark:hover:bg-indigo-500 whitespace-nowrap"
                    >
                      {props.isValidatingKey ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : null}
                      {props.isValidatingKey ? 'Menghubungkan...' : 'Tes Koneksi'}
                    </button>
                  </div>
                  {props.keyInfo?.valid && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-emerald-700 dark:text-emerald-400">
                      <span className="font-medium">Terverifikasi OpenRouter</span>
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

                  {/* Dropdown Pilih Model OpenRouter (otomatis terisi saat Tes Koneksi) */}
                  <div className="space-y-2 pt-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="text-[12.5px] font-medium text-slate-700 dark:text-slate-300">
                        Pilih Model OpenRouter{' '}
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
                      Endpoint OpenRouter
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
                              !props.config.apiKey.trim() ||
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
