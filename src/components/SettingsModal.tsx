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
import { ProviderEngineTab, type EngineSubTab } from './settings/ProviderEngineTab';
import type { AssistantAiPanelBinding } from './ChangesAssistantPanel';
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
  // Provider Engine sub-tab & Asisten Koding Hybrid
  engineSubTab: EngineSubTab;
  onChangeEngineSubTab: (tab: EngineSubTab) => void;
  assistantAi: AssistantAiPanelBinding;
  onOpenChangesPanel?: () => void;
  onSaveAssistantCustomToSheet?: (name: string) => void;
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

/**
 * Halaman Pengaturan penuh (bukan modal melayang).
 * Sub-menu ditampilkan sebagai tab horizontal di atas (sticky), ramah mobile,
 * dan konten dibatasi lebar maksimum agar tidak ada overflow.
 */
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
    <section
      aria-label="Pengaturan Aplikasi"
      className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden bg-slate-50/70 dark:bg-slate-950"
    >
      {/* Header + Navigasi Tab Atas (sticky) — sub menu pindah dari kiri ke atas */}
      <div className="sticky top-0 z-20 shrink-0 border-b border-slate-200 bg-white/95 backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/95">
        <div className="mx-auto flex w-full max-w-5xl items-start justify-between gap-3 px-3 pt-4 sm:px-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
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
            <p className="mt-0.5 hidden text-[12px] text-slate-500 sm:block dark:text-slate-400">
              {isAdmin
                ? 'Pilih provider, kelola Provider Engine & Google Sheets global, GitHub, serta kapasitas context chat.'
                : 'Pilih provider AI yang sudah disiapkan Admin, model, GitHub, dan kapasitas context chat.'}
            </p>
          </div>
          <button
            type="button"
            onClick={props.onClose}
            title="Tutup pengaturan"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tab sub-menu horizontal: bisa digeser di layar kecil, tanpa scrollbar terlihat */}
        <nav
          aria-label="Menu pengaturan"
          className="mx-auto mt-3 flex w-full max-w-5xl gap-1.5 overflow-x-auto px-3 pb-3 [scrollbar-width:none] sm:px-6 [&::-webkit-scrollbar]:hidden"
        >
          {tabs.map((tab) => {
            const active = effectiveTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => props.onChangeTab(tab.id)}
                aria-current={active ? 'page' : undefined}
                className={`flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-3.5 py-2 text-[12.5px] font-medium transition-colors ${
                  active
                    ? 'bg-indigo-600 text-white shadow-sm dark:bg-indigo-500'
                    : 'bg-white text-slate-600 ring-1 ring-slate-200/80 hover:text-slate-900 dark:bg-slate-900 dark:text-slate-400 dark:ring-slate-800 dark:hover:text-indigo-200'
                }`}
              >
                <span className={active ? 'text-white' : 'text-slate-400 dark:text-slate-500'}>
                  {tab.icon}
                </span>
                {tab.label}
                {tab.meta && (
                  <span className="hidden font-mono text-[10.5px] font-normal tabular-nums opacity-70 sm:inline">
                    {tab.meta}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Konten Tab: lebar terpusat, padding responsif, anti-overflow */}
      <div className="mx-auto w-full max-w-5xl flex-1 px-3 py-5 sm:px-6 sm:py-7">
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
            globalSheetsStatus={props.globalSheetsStatus}
            activeSheetMeta={props.activeSheetMeta}
            isSheetsBusy={props.isSheetsBusy}
            sheetsBusyAction={props.sheetsBusyAction}
            onLoadSheet={props.onLoadSheet}
            onRequestSaveSheet={props.onRequestSaveSheet}
            onOpenSheetsTab={() => props.onChangeTab('sheets')}
            config={props.config}
            onUpdateConfig={props.onUpdateConfig}
            keyInfo={props.keyInfo}
            isValidatingKey={props.isValidatingKey}
            onValidateKey={props.onValidateKey}
            models={props.models}
            livePayloadPreview={props.livePayloadPreview}
            livePayloadError={props.livePayloadError}
            activeSubTab={props.engineSubTab}
            onChangeSubTab={props.onChangeEngineSubTab}
            assistantAi={props.assistantAi}
            onOpenChangesPanel={props.onOpenChangesPanel}
            onSaveAssistantCustomToSheet={props.onSaveAssistantCustomToSheet}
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
            driveHistory={props.driveHistory}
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
    </section>
  );
}