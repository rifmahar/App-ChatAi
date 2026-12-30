import React, { useMemo, useState } from 'react';
import {
  Check,
  Cloud,
  Copy,
  Download,
  DownloadCloud,
  ExternalLink,
  FileJson,
  GitBranch,
  GitCommitHorizontal,
  KeyRound,
  LogOut,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  UploadCloud,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  ConnectedRepoState,
  FileChangeSummary,
  GitHubBranch,
  GitHubCommit,
  GitHubRepo,
  GitHubSavedAccount,
  GitHubUser,
  OpenRouterConfig,
} from '../../types';

interface GitHubSyncTabProps {
  githubUser: GitHubUser | null;
  githubAuthMode: 'oauth' | 'pat' | null;
  githubAccounts: GitHubSavedAccount[];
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
  config: OpenRouterConfig;
  configuredSecrets: string[];
  onStartGitHubOAuth: () => void;
  onConnectGitHub: (token: string) => Promise<void>;
  onSwitchGitHubAccount: (login: string) => Promise<void>;
  onRemoveGitHubAccount: (login: string) => Promise<void>;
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
  onCloseModal: () => void;
  driveConnected: boolean;
  driveHasActiveRepoFile: boolean;
  isSyncingDrive: boolean;
  autoSaveDrive: boolean;
  onOpenDriveSettings: () => void;
  onSaveChatToDrive: () => void;
  onLoadChatFromDrive: () => void;
}

export function GitHubSyncTab({
  githubUser,
  githubAuthMode,
  githubAccounts,
  oauthConfigured,
  oauthCallbackUrl,
  isOAuthConnecting,
  repos,
  selectedRepoFullName,
  branches,
  selectedBranch,
  connectedRepo,
  recentCommits,
  changes,
  isLoadingGh,
  isPulling,
  isPushing,
  isGeneratingCommitMsg,
  commitMessage,
  onCommitMessageChange,
  config,
  configuredSecrets,
  onStartGitHubOAuth,
  onConnectGitHub,
  onSwitchGitHubAccount,
  onRemoveGitHubAccount,
  onDisconnectGitHub,
  onSelectRepo,
  onSelectBranch,
  onRefreshRepos,
  onPull,
  onPush,
  onCheckRemoteStatus,
  onGenerateCommitMessage,
  onOpenNewRepoModal,
  onOpenNewBranchModal,
  onSelectDiffFile,
  onRevertFile,
  onCloseModal,
  driveConnected,
  driveHasActiveRepoFile,
  isSyncingDrive,
  autoSaveDrive,
  onOpenDriveSettings,
  onSaveChatToDrive,
  onLoadChatFromDrive,
}: GitHubSyncTabProps) {
  const [tokenInput, setTokenInput] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [showAddAccount, setShowAddAccount] = useState(false);
  const [copiedCallback, setCopiedCallback] = useState(false);
  const [repoSearch, setRepoSearch] = useState('');

  const filteredRepos = useMemo(() => {
    const q = repoSearch.trim().toLowerCase();
    if (!q) return repos;
    return repos.filter(
      (r) =>
        r.fullName.toLowerCase().includes(q) ||
        (r.description || '').toLowerCase().includes(q)
    );
  }, [repos, repoSearch]);

  const remoteAhead =
    Boolean(connectedRepo?.remoteHeadSha) &&
    connectedRepo?.remoteHeadSha !== connectedRepo?.commitSha;

  const handleConnectSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!tokenInput.trim()) return;
    await onConnectGitHub(tokenInput.trim());
    setTokenInput('');
    setShowAddAccount(false);
  };

  return (
    <div className="space-y-5">
      {!githubUser ? (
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
              onClick={onStartGitHubOAuth}
              disabled={isOAuthConnecting || !oauthConfigured}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-[13px] font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-50 sm:w-auto dark:hover:bg-indigo-500"
            >
              {isOAuthConnecting ? (
                <RefreshCw className="h-4 w-4 animate-spin" />
              ) : (
                <GitBranch className="h-4 w-4" />
              )}
              {isOAuthConnecting ? 'Menunggu persetujuan GitHub...' : 'Login dengan GitHub'}
            </button>

            {!oauthConfigured ? (
              <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-[12px] leading-relaxed text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                <div className="font-semibold">Perlu setup 1x di GitHub OAuth App</div>
                <p>
                  Tambahkan <span className="font-mono font-medium">GITHUB_CLIENT_ID</span> dan{' '}
                  <span className="font-mono font-medium">GITHUB_CLIENT_SECRET</span> di{' '}
                  <strong>Settings → Secrets</strong>, lalu daftarkan callback URL berikut di GitHub Developer Settings:
                </p>
                <div className="flex items-center gap-2 rounded-lg border border-amber-200/80 bg-white px-2.5 py-1.5 dark:border-amber-900 dark:bg-slate-950">
                  <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-slate-800 dark:text-slate-200">
                    {oauthCallbackUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard
                        ?.writeText(oauthCallbackUrl)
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
                    {oauthCallbackUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard
                        ?.writeText(oauthCallbackUrl)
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
                disabled={!tokenInput.trim() || isLoadingGh}
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-[12.5px] font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:border-indigo-500 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
              >
                {isLoadingGh ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : null}
                {isLoadingGh ? 'Memverifikasi...' : 'Hubungkan dengan Token'}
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
          {/* Profil GitHub & Pengalih Multi-Akun */}
          <div className="space-y-3 border-b border-slate-200 pb-4 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <img
                  src={githubUser.avatarUrl}
                  alt={githubUser.login}
                  referrerPolicy="no-referrer"
                  className="h-9 w-9 shrink-0 rounded-full border border-slate-200 object-cover dark:border-slate-700"
                />
                <div className="min-w-0">
                  <div className="truncate text-[13.5px] font-semibold text-slate-900 dark:text-white">
                    {githubUser.name}
                  </div>
                  <div className="flex items-center gap-1.5 truncate text-[12px] text-slate-500 dark:text-slate-400">
                    <span className="font-mono">@{githubUser.login}</span>
                    <span aria-hidden="true">·</span>
                    <span>{githubAuthMode === 'oauth' ? 'GitHub OAuth' : 'Token PAT'}</span>
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddAccount((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-[12px] font-medium text-indigo-700 transition-colors hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950 dark:text-indigo-200 dark:hover:border-indigo-500"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  {showAddAccount ? 'Tutup Form' : '+ Tambah Akun'}
                </button>
                <button
                  type="button"
                  onClick={onDisconnectGitHub}
                  title="Putuskan semua akun GitHub dari sesi ini"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-[12px] font-medium text-slate-600 hover:bg-rose-50 hover:text-rose-600 dark:border-slate-700 dark:text-slate-300 dark:hover:border-rose-700 dark:hover:bg-rose-950 dark:hover:text-rose-300"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  {githubAccounts.length > 1 ? 'Putuskan Semua' : 'Putuskan'}
                </button>
              </div>
            </div>

            {/* Pengalih Multi-Akun Sekali Klik */}
            {githubAccounts.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11.5px] font-medium text-slate-500 dark:text-slate-400">
                  Akun Terhubung ({githubAccounts.length}) — klik akun untuk langsung beralih:
                </div>
                <div className="flex flex-wrap gap-2">
                  {githubAccounts.map((acc) => {
                    const isActive =
                      acc.login.toLowerCase() === githubUser.login.toLowerCase();
                    return (
                      <div
                        key={acc.login}
                        className={`inline-flex items-center gap-1.5 rounded-xl border p-1 pr-1.5 text-[12px] transition-colors ${
                          isActive
                            ? 'border-indigo-600 bg-indigo-50 text-indigo-900 dark:border-indigo-500 dark:bg-indigo-950 dark:text-indigo-100'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300 dark:hover:border-indigo-500'
                        }`}
                      >
                        <button
                          type="button"
                          disabled={isLoadingGh || isActive}
                          onClick={() => void onSwitchGitHubAccount(acc.login)}
                          className="flex items-center gap-2 rounded-lg px-1.5 py-0.5 text-left disabled:cursor-default"
                        >
                          {acc.avatarUrl ? (
                            <img
                              src={acc.avatarUrl}
                              alt={acc.login}
                              referrerPolicy="no-referrer"
                              className="h-5 w-5 rounded-full object-cover"
                            />
                          ) : (
                            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-slate-200 font-mono text-[10px] font-semibold dark:bg-slate-800">
                              {acc.login.slice(0, 2).toUpperCase()}
                            </span>
                          )}
                          <span className="font-mono font-medium">@{acc.login}</span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                              acc.authMode === 'oauth'
                                ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900 dark:text-indigo-200'
                                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {acc.authMode === 'oauth' ? 'OAuth' : 'PAT'}
                          </span>
                          {isActive && (
                            <Check className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={isLoadingGh}
                          onClick={() => void onRemoveGitHubAccount(acc.login)}
                          title={`Hapus akun @${acc.login}`}
                          className="inline-flex h-5 w-5 items-center justify-center rounded-md text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40 dark:hover:bg-rose-950 dark:hover:text-rose-300"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Form Tambah Akun GitHub Lain (OAuth & PAT) */}
            {showAddAccount && (
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 dark:border-slate-800 dark:bg-slate-950/70">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[12.5px] font-semibold text-slate-900 dark:text-white">
                      Tambahkan Akun GitHub Lain ke Pengalih Cepat
                    </div>
                    <p className="text-[11.5px] text-slate-500 dark:text-slate-400">
                      Jika via OAuth masih otomatis masuk ke akun yang sama, keluar dulu di{' '}
                      <a
                        href="https://github.com/logout"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-indigo-600 underline dark:text-indigo-400"
                      >
                        github.com
                      </a>{' '}
                      atau tambahkan lewat Token PAT di bawah.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onStartGitHubOAuth}
                    disabled={isOAuthConnecting || !oauthConfigured}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-50 dark:hover:bg-indigo-500"
                  >
                    {isOAuthConnecting ? (
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <GitBranch className="h-3.5 w-3.5" />
                    )}
                    {isOAuthConnecting ? 'Menghubungkan...' : 'Login OAuth Akun Lain'}
                  </button>
                </div>

                <form
                  onSubmit={handleConnectSubmit}
                  className="flex flex-col gap-2 border-t border-slate-200 pt-3 sm:flex-row sm:items-center dark:border-slate-800"
                >
                  <div className="relative flex-1">
                    <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type={showToken ? 'text' : 'password'}
                      value={tokenInput}
                      onChange={(e) => setTokenInput(e.target.value)}
                      placeholder="Tempel PAT akun lain (ghp_... atau github_pat_...)"
                      className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-12 font-mono text-[12px] text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => setShowToken((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-medium text-slate-500 hover:text-slate-800 dark:hover:text-indigo-200"
                    >
                      {showToken ? 'Tutup' : 'Lihat'}
                    </button>
                  </div>
                  <button
                    type="submit"
                    disabled={!tokenInput.trim() || isLoadingGh}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[12px] font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:border-indigo-500 dark:hover:bg-indigo-950"
                  >
                    {isLoadingGh ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : null}
                    Tambah via PAT
                  </button>
                </form>
              </div>
            )}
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
                    onClick={onRefreshRepos}
                    className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
                    title="Muat ulang daftar repo"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isLoadingGh ? 'animate-spin' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={onOpenNewRepoModal}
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
                value={selectedRepoFullName}
                onChange={(e) => onSelectRepo(e.target.value)}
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
                  Branch &amp; Pull
                </label>
                <button
                  type="button"
                  onClick={onOpenNewBranchModal}
                  disabled={!connectedRepo}
                  className="inline-flex items-center gap-1 text-[11.5px] font-medium text-blue-600 hover:underline disabled:opacity-40 dark:text-blue-400"
                >
                  <Plus className="h-3 w-3" /> Branch Baru
                </button>
              </div>
              <select
                value={selectedBranch}
                onChange={(e) => onSelectBranch(e.target.value)}
                disabled={!selectedRepoFullName}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 font-mono text-[12px] text-slate-900 focus:border-blue-500 focus:outline-none disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {branches.length === 0 ? (
                  <option value={selectedBranch || 'main'}>{selectedBranch || 'main'}</option>
                ) : (
                  branches.map((b) => (
                    <option key={b.name} value={b.name}>
                      {b.name}
                    </option>
                  ))
                )}
              </select>
              {(() => {
                const needsPull =
                  Boolean(selectedRepoFullName) &&
                  (!connectedRepo ||
                    `${connectedRepo.owner}/${connectedRepo.repo}` !== selectedRepoFullName);
                return (
                  <>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={onPull}
                        disabled={!selectedRepoFullName || isPulling}
                        className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-[12.5px] font-medium transition-colors disabled:opacity-50 whitespace-nowrap ${
                          needsPull
                            ? 'bg-indigo-600 text-white hover:bg-indigo-700 dark:hover:bg-indigo-500'
                            : 'border border-slate-200 bg-white text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:border-indigo-500 dark:hover:bg-indigo-950 dark:hover:text-indigo-200'
                        }`}
                      >
                        {isPulling ? (
                          <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <DownloadCloud className="h-3.5 w-3.5" />
                        )}
                        {isPulling ? 'Menarik...' : 'Pull dari GitHub'}
                      </button>
                      <button
                        type="button"
                        onClick={onCheckRemoteStatus}
                        disabled={!selectedRepoFullName}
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
                      connectedRepo && (
                        <div className="space-y-2">
                          <div className="text-[11.5px] text-slate-500 dark:text-slate-400">
                            Snapshot lokal:{' '}
                            <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
                              {connectedRepo.commitSha.slice(0, 7)}
                            </span>
                            {remoteAhead && (
                              <span className="ml-2 font-medium text-amber-600 dark:text-amber-400">
                                · Remote lebih baru ({connectedRepo.remoteHeadSha?.slice(0, 7)})
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11.5px] dark:border-slate-800 dark:bg-slate-900">
                            <div className="flex min-w-0 items-center gap-2 text-slate-600 dark:text-slate-300">
                              {driveConnected ? (
                                <FileJson className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
                              ) : (
                                <Cloud className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                              )}
                              <span className="truncate">
                                {driveConnected
                                  ? autoSaveDrive
                                    ? 'Chat JSON Google Drive: Auto-Save aktif'
                                    : driveHasActiveRepoFile
                                    ? 'Chat JSON tersedia di Google Drive'
                                    : 'Google Drive terhubung (belum tersimpan)'
                                  : 'Riwayat chat JSON Google Drive belum terhubung'}
                              </span>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              {driveConnected ? (
                                <>
                                  {driveHasActiveRepoFile && (
                                    <button
                                      type="button"
                                      onClick={onLoadChatFromDrive}
                                      disabled={isSyncingDrive}
                                      className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-indigo-950"
                                    >
                                      <Download className="h-3 w-3" />
                                      Muat Chat
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={onSaveChatToDrive}
                                    disabled={isSyncingDrive}
                                    className="inline-flex items-center gap-1 rounded bg-indigo-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                                  >
                                    <UploadCloud className="h-3 w-3" />
                                    Simpan Chat
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  onClick={onOpenDriveSettings}
                                  className="rounded border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-medium text-indigo-700 hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950 dark:text-indigo-300"
                                >
                                  Hubungkan Drive
                                </button>
                              )}
                            </div>
                          </div>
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
              Perubahan Lokal ({changes.length})
            </h4>
            {changes.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center text-[12.5px] text-slate-400 dark:border-slate-800">
                Semua file sudah tersinkron. Edit file atau terapkan usulan AI untuk mulai commit.
              </p>
            ) : (
              <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-1.5 dark:border-slate-800">
                {changes.map((ch) => (
                  <div
                    key={ch.path}
                    className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-[12px] hover:bg-slate-100 dark:hover:bg-indigo-950"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectDiffFile(ch.path);
                        onCloseModal();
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
                        onClick={() => onRevertFile(ch.path)}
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
                  onClick={onGenerateCommitMessage}
                  disabled={
                    changes.length === 0 ||
                    (!config.apiKey.trim() &&
                      !config.hasSheetApiKey &&
                      !(
                        config.secretEnvName &&
                        configuredSecrets.includes(config.secretEnvName)
                      )) ||
                    isGeneratingCommitMsg
                  }
                  className="inline-flex items-center gap-1 text-[11.5px] font-medium text-indigo-600 hover:text-indigo-700 disabled:opacity-40 dark:text-indigo-400 dark:hover:text-indigo-300"
                >
                  <Sparkles className="h-3 w-3" />
                  {isGeneratingCommitMsg ? 'Menyusun...' : 'Buat draf AI'}
                </button>
              </div>
              <textarea
                rows={2}
                value={commitMessage}
                onChange={(e) => onCommitMessageChange(e.target.value)}
                placeholder="Contoh: feat: perbarui halaman chatbox AI"
                className="w-full resize-none rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[12.5px] text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={onPush}
                disabled={
                  !connectedRepo || changes.length === 0 || !commitMessage.trim() || isPushing
                }
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-[12.5px] font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-50 dark:hover:bg-indigo-500"
              >
                {isPushing ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <UploadCloud className="h-3.5 w-3.5" />
                )}
                {isPushing
                  ? 'Mengirim ke GitHub...'
                  : `Push ke ${connectedRepo?.branch || 'GitHub'}`}
              </button>
            </div>
          </div>

          {/* Riwayat Commit */}
          {recentCommits.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-slate-700 dark:text-slate-300">
                <GitCommitHorizontal className="h-4 w-4" /> Commit Terbaru
              </div>
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {recentCommits.slice(0, 6).map((c) => (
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
                        <span className="font-mono tabular-nums">{c.shortSha}</span> · {c.author}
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
  );
}
