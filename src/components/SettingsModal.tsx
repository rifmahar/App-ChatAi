import React from 'react';
import {
  GitBranch,
  Layers,
  Server,
  Sliders,
  Table2,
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
  GitHubSavedAccount,
  GitHubUser,
  OpenRouterConfig,
  OpenRouterKeyInfo,
  OpenRouterModel,
  SettingsTab,
} from '../types';
import { formatTokenCount } from '../lib/api';
import type { GlobalSheetsStatus } from '../lib/googleSheets';
import { PilihProviderTab } from './settings/PilihProviderTab';
import { ProviderEngineTab } from './settings/ProviderEngineTab';
import { GoogleSheetsTab } from './settings/GoogleSheetsTab';
import { GitHubSyncTab } from './settings/GitHubSyncTab';
import { ContextMemoryTab } from './settings/ContextMemoryTab';
import type { DriveChatHistorySectionProps } from './settings/DriveChatHistorySection';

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
  // Google Drive JSON Chat History
  driveHistory: DriveChatHistorySectionProps;
}

export function SettingsModal(props: SettingsModalProps) {
  if (!props.open) return null;

  const isAdmin = props.userRole === 'admin';
  const effectiveTab: SettingsTab =
    !isAdmin && (props.activeTab === 'engine' || props.activeTab === 'sheets')
      ? 'openrouter'
      : props.activeTab;

  const tabs: Array<{ id: SettingsTab; label: string; icon: React.ReactNode; meta?: string }> = [
    {
      id: 'openrouter',
      label: 'Pilih Provider',
      icon: <Server className="h-4 w-4 shrink-0" />,
      meta: `${props.providers.length} API`,
    },
    ...(isAdmin
      ? [
          {
            id: 'engine' as const,
            label: 'Provider Engine',
            icon: <Sliders className="h-4 w-4 shrink-0" />,
            meta: props.config.providerName || 'Engine',
          },
          {
            id: 'sheets' as const,
            label: 'Google Sheets',
            icon: <Table2 className="h-4 w-4 shrink-0" />,
            meta: props.hasUnsavedSheetChanges
              ? 'Belum simpan'
              : props.globalSheetsStatus.configured
              ? 'Aktif'
              : 'Setup',
          },
        ]
      : []),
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
                ? 'Pilih provider, kelola Provider Engine & Google Sheets global, GitHub, serta kapasitas context chat.'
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
              const active = effectiveTab === tab.id;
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
            {effectiveTab === 'openrouter' && (
              <PilihProviderTab
                isAdmin={isAdmin}
                providers={props.providers}
                configuredSecrets={props.configuredSecrets}
                activeProviderId={props.activeProviderId}
                testingProviderId={props.testingProviderId}
                onSelectProvider={props.onSelectProvider}
                onTestProviderRow={props.onTestProviderRow}
                globalSheetsStatus={props.globalSheetsStatus}
                isSheetsBusy={props.isSheetsBusy}
                sheetsBusyAction={props.sheetsBusyAction}
                onLoadSheet={props.onLoadSheet}
                onOpenEngineTab={isAdmin ? () => props.onChangeTab('engine') : undefined}
                config={props.config}
                onUpdateConfig={props.onUpdateConfig}
                keyInfo={props.keyInfo}
                models={props.models}
                isLoadingModels={props.isLoadingModels}
                onLoadModels={props.onLoadModels}
              />
            )}

            {effectiveTab === 'engine' && isAdmin && (
              <ProviderEngineTab
                providers={props.providers}
                configuredSecrets={props.configuredSecrets}
                activeProviderId={props.activeProviderId}
                testingProviderId={props.testingProviderId}
                onSelectProvider={props.onSelectProvider}
                onOpenAddProvider={props.onOpenAddProvider}
                onOpenEditProvider={props.onOpenEditProvider}
                onDeleteProvider={props.onDeleteProvider}
                onTestProviderRow={props.onTestProviderRow}
                hasUnsavedSheetChanges={props.hasUnsavedSheetChanges}
                onOpenSheetsTab={() => props.onChangeTab('sheets')}
                config={props.config}
                onUpdateConfig={props.onUpdateConfig}
                keyInfo={props.keyInfo}
                isValidatingKey={props.isValidatingKey}
                onValidateKey={props.onValidateKey}
                models={props.models}
                livePayloadPreview={props.livePayloadPreview}
                livePayloadError={props.livePayloadError}
              />
            )}

            {effectiveTab === 'sheets' && isAdmin && (
              <GoogleSheetsTab
                globalSheetsStatus={props.globalSheetsStatus}
                activeSheetMeta={props.activeSheetMeta}
                sheetsError={props.sheetsError}
                isSheetsBusy={props.isSheetsBusy}
                isSavingSheetId={props.isSavingSheetId}
                sheetsBusyAction={props.sheetsBusyAction}
                hasUnsavedSheetChanges={props.hasUnsavedSheetChanges}
                onSaveSpreadsheetId={props.onSaveSpreadsheetId}
                onRefreshSheetsStatus={props.onRefreshSheetsStatus}
                onLoadSheet={props.onLoadSheet}
                onRequestSaveSheet={props.onRequestSaveSheet}
              />
            )}

            {effectiveTab === 'github' && (
              <GitHubSyncTab
                githubUser={props.githubUser}
                githubAuthMode={props.githubAuthMode}
                githubAccounts={props.githubAccounts}
                oauthConfigured={props.oauthConfigured}
                oauthCallbackUrl={props.oauthCallbackUrl}
                isOAuthConnecting={props.isOAuthConnecting}
                repos={props.repos}
                selectedRepoFullName={props.selectedRepoFullName}
                branches={props.branches}
                selectedBranch={props.selectedBranch}
                connectedRepo={props.connectedRepo}
                recentCommits={props.recentCommits}
                changes={props.changes}
                isLoadingGh={props.isLoadingGh}
                isPulling={props.isPulling}
                isPushing={props.isPushing}
                isGeneratingCommitMsg={props.isGeneratingCommitMsg}
                commitMessage={props.commitMessage}
                onCommitMessageChange={props.onCommitMessageChange}
                config={props.config}
                configuredSecrets={props.configuredSecrets}
                onStartGitHubOAuth={props.onStartGitHubOAuth}
                onConnectGitHub={props.onConnectGitHub}
                onSwitchGitHubAccount={props.onSwitchGitHubAccount}
                onRemoveGitHubAccount={props.onRemoveGitHubAccount}
                onDisconnectGitHub={props.onDisconnectGitHub}
                onSelectRepo={props.onSelectRepo}
                onSelectBranch={props.onSelectBranch}
                onRefreshRepos={props.onRefreshRepos}
                onPull={props.onPull}
                onPush={props.onPush}
                onCheckRemoteStatus={props.onCheckRemoteStatus}
                onGenerateCommitMessage={props.onGenerateCommitMessage}
                onOpenNewRepoModal={props.onOpenNewRepoModal}
                onOpenNewBranchModal={props.onOpenNewBranchModal}
                onSelectDiffFile={props.onSelectDiffFile}
                onRevertFile={props.onRevertFile}
                onCloseModal={props.onClose}
                driveConnected={props.driveHistory.driveConnected}
                driveHasActiveRepoFile={Boolean(props.driveHistory.activeDriveFile)}
                isSyncingDrive={props.driveHistory.isSyncingDrive}
                autoSaveDrive={props.driveHistory.autoSaveDrive}
                onOpenDriveSettings={() => props.onChangeTab('context')}
                onSaveChatToDrive={props.driveHistory.onSaveToDrive}
                onLoadChatFromDrive={() => {
                  if (props.driveHistory.activeDriveFile) {
                    props.driveHistory.onLoadFromDriveFile(
                      props.driveHistory.activeDriveFile.fileId
                    );
                  }
                }}
              />
            )}

            {effectiveTab === 'context' && (
              <ContextMemoryTab
                config={props.config}
                onUpdateConfig={props.onUpdateConfig}
                contextUsage={props.contextUsage}
                totalWorkspaceFiles={props.totalWorkspaceFiles}
                attachedFileCount={props.attachedFileCount}
                canSnapshotMemory={props.canSnapshotMemory}
                onSnapshotMemory={props.onSnapshotMemory}
                onAttachAllFiles={props.onAttachAllFiles}
                onClearAttachedFiles={props.onClearAttachedFiles}
                driveHistory={props.driveHistory}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
