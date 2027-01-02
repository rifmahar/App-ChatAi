/**
 * App — orkestrator utama KodeSync Studio.
 *
 * Seluruh logika domain sudah dimodularisasi ke custom hooks di src/hooks/:
 * - useTheme, useToasts
 * - useAppAuth (sesi login & role Admin/User)
 * - useWorkspaceFiles (file proyek, lampiran, diff)
 * - useProvidersAndSheets (multi-provider AI & sinkronisasi Google Sheets)
 * - useChatStream (streaming chat, Sandbox <read_file>, Memori Lv.3, proposed edits)
 * - useGitHubSync (OAuth/PAT, repositori, branch, pull/push, draf commit AI)
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AIProviderConfig, ProposedFileEdit, SettingsTab } from './types';
import { isSensitivePath } from './lib/assistantLint';
import {
  buildOpenRouterPayload,
  computeContextUsage,
  generateSessionMemorySummary,
} from './lib/api';
import {
  isValidSecretEnvName,
  normalizeSecretEnvName,
  validateGatewayBaseUrl,
} from './lib/providerHelpers';
import {
  buildCompactPrdMemorySummary,
  buildPromptWithPrdReference,
  PRD_PATH,
} from './lib/prd';
import { collectProposedChanges, type RightPanelTab } from './lib/changesTracker';
import { sumSessionTokenUsage } from './lib/tokenUsage';
import type { SavePrdPayload } from './components/modals/PrdBuilderModal';
import { CURATED_OPENROUTER_MODELS } from './data/starterWorkspace';
import { useTheme } from './hooks/useTheme';
import { useToasts } from './hooks/useToasts';
import { useDebouncedValue } from './hooks/useDebouncedValue';
import { useAppAuth } from './hooks/useAppAuth';
import { useWorkspaceFiles } from './hooks/useWorkspaceFiles';
import { useProvidersAndSheets } from './hooks/useProvidersAndSheets';
import { useChatStream } from './hooks/useChatStream';
import { useGitHubSync } from './hooks/useGitHubSync';
import { useDriveChatSync } from './hooks/useDriveChatSync';
import { useAssistantAi } from './hooks/useAssistantAi';
import { deleteLocalCacheByKey } from './lib/googleDriveChat';
import type { AssistantAiPanelBinding } from './components/ChangesAssistantPanel';
import { TopBar } from './components/layout/TopBar';
import { ToastStack } from './components/common/ToastStack';
import { ConfirmSaveSheetModal } from './components/modals/ConfirmSaveSheetModal';
import { SensitiveApplyConfirmModal } from './components/modals/SensitiveApplyConfirmModal';
import { DriveConfirmModal } from './components/modals/DriveConfirmModal';
import { FileTreePanel } from './components/FileTreePanel';
import { ChatPanel } from './components/ChatPanel';
import { EditorAndDiffPanel } from './components/EditorAndDiffPanel';
import { SettingsModal } from './components/SettingsModal';
import type { EngineSubTab } from './components/settings/ProviderEngineTab';
import { ProviderModal } from './components/ProviderModal';
import { LoginPage } from './components/LoginPage';
import { NewBranchModal, NewRepoModal } from './components/GitHubModals';

// Wrapper memo: cabang UI yang propnya stabil tidak ikut me-render ulang
// setiap ketikan di kotak chat / setiap chunk streaming.
const MemoizedTopBar = memo(TopBar);
const MemoizedChatPanel = memo(ChatPanel);
const MemoizedEditorAndDiffPanel = memo(EditorAndDiffPanel);
const MemoizedToastStack = memo(ToastStack);
const MemoizedSettingsModal = memo(SettingsModal);

export default function App() {
  const { darkMode, toggleTheme } = useTheme();
  const { toasts, pushToast, dismissToast } = useToasts();

  // Navigasi layout & modal Pengaturan terpadu
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [rightTab, setRightTab] = useState<RightPanelTab>('editor');
  const [settingsOpen, setSettingsOpen] = useState(false);
  // GUARDRAIL: usulan edit pada file sensitif menunggu konfirmasi dua lapis di sini.
  const [sensitivePendingEdit, setSensitivePendingEdit] = useState<ProposedFileEdit | null>(null);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('openrouter');
  const [engineSubTab, setEngineSubTab] = useState<EngineSubTab>('coding');

  const openSettings = useCallback((tab: SettingsTab): void => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  }, []);

  const handleOpenAssistantEngineSettings = useCallback((): void => {
    setEngineSubTab('assistant');
    setSettingsTab('engine');
    setSettingsOpen(true);
  }, []);

  const handleOpenChangesFromSettings = useCallback((): void => {
    setSettingsOpen(false);
    setRightTab('changes');
    setEditorOpen(true);
  }, []);

  const openEditorTab = useCallback((tab: RightPanelTab): void => {
    setRightTab(tab);
    setEditorOpen(true);
  }, []);

  const closeMobileSidebar = useCallback((): void => {
    setSidebarOpen(false);
  }, []);

  const handleAfterLogout = useCallback((): void => {
    setSettingsOpen(false);
  }, []);

  const auth = useAppAuth({
    pushToast,
    onLoggedOut: handleAfterLogout,
  });

  const workspace = useWorkspaceFiles({
    pushToast,
    onOpenEditorTab: openEditorTab,
    onCloseMobileSidebar: closeMobileSidebar,
  });

  const provState = useProvidersAndSheets({
    appAuthenticated: auth.appAuthenticated,
    isAdmin: auth.isAdmin,
    settingsOpen,
    settingsTab,
    pushToast,
  });

  const activeModelContextLimit = useMemo(() => {
    const all = provState.models.length > 0 ? provState.models : CURATED_OPENROUTER_MODELS;
    return all.find((m) => m.id === provState.config.model)?.contextLength;
  }, [provState.models, provState.config.model]);

  const chat = useChatStream({
    config: provState.config,
    setConfig: provState.setConfig,
    files: workspace.files,
    attachedPaths: workspace.attachedPaths,
    activeProviderId: provState.activeProviderId,
    activeConfigHasAuth: provState.activeConfigHasAuth,
    modelContextLimit: activeModelContextLimit,
    setPreviewEdit: workspace.setPreviewEdit,
    applyEditToWorkspace: workspace.applyEditToWorkspace,
    openSettings,
    onOpenEditorTab: openEditorTab,
    onSelectDiffFile: workspace.handleSelectDiffFile,
    pushToast,
  });

  const proposedChangesSummary = useMemo(
    () => collectProposedChanges(chat.messages),
    [chat.messages]
  );

  const assistantAi = useAssistantAi({
    activeConfig: provState.config,
    providers: provState.providers,
    configuredSecrets: provState.configuredSecrets,
    changesSummary: proposedChangesSummary,
    messages: chat.messages,
    isMainStreaming: chat.isStreaming,
    workspaceFiles: workspace.files,
    pushToast,
    // AUTO-PILOT: aksi otomatis memakai handler chat utama yang sama dengan tombol manual.
    onContinueMessage: (messageId: string) => {
      void chat.handleContinueMessage(messageId);
    },
    onRequestAiFixMultiplePatches: (edit: ProposedFileEdit) => {
      chat.handleRequestAiFixMultiplePatches([edit]);
    },
    // WORK PLAN: tombol "Mulai Tahap N" mengisi kotak chat utama (menunggu klik user).
    onSendPromptToMainChat: (prompt: string) => {
      chat.setChatInput(prompt);
      pushToast({
        type: 'info',
        title: 'Prompt tahapan dimasukkan ke kotak chat',
        detail: 'Periksa lalu kirim ke AI koding utama.',
      });
    },
  });

  const assistantAiPanelBinding = useMemo<AssistantAiPanelBinding>(
    () => ({
      config: assistantAi.config,
      updateConfig: assistantAi.updateConfig,
      providers: provState.providers,
      configuredSecrets: provState.configuredSecrets,
      models: assistantAi.models,
      lintFindings: assistantAi.lintFindings,
      keyInfo: assistantAi.keyInfo,
      isLoadingModels: assistantAi.isLoadingModels,
      onLoadModels: () => {
        void assistantAi.loadModels();
      },
      isTesting: assistantAi.isTesting,
      testStatus: assistantAi.testStatus,
      testMessage: assistantAi.testMessage,
      canTestConnection: assistantAi.canTestConnection,
      onTestConnection: () => {
        void assistantAi.testConnection();
      },
      isAnalyzing: assistantAi.isAnalyzing,
      onRunAnalysis: () => {
        void assistantAi.runAnalysis();
      },
      onStopAnalysis: assistantAi.stopAnalysis,
      advice: assistantAi.advice,
      onClearAdvice: assistantAi.clearAdvice,
      error: assistantAi.error,
      latestDigest: assistantAi.latestDigest,
      responseReview: assistantAi.responseReview,
      isReviewingResponse: assistantAi.isReviewingResponse,
      responseReviewError: assistantAi.responseReviewError,
      onRunResponseReview: () => {
        void assistantAi.runResponseReview();
      },
      onStopResponseReview: assistantAi.stopResponseReview,
      archiveAudit: assistantAi.archiveAudit,
      isAuditingArchive: assistantAi.isAuditingArchive,
      archiveAuditError: assistantAi.archiveAuditError,
      onRunArchiveAudit: () => {
        void assistantAi.runArchiveAudit();
      },
      onClearArchiveAudit: assistantAi.clearArchiveAudit,
      sessionTokens: assistantAi.sessionTokens,
      maxSessionTokens: assistantAi.maxSessionTokens,
      budgetExhausted: assistantAi.budgetExhausted,
      updateBudgetCap: assistantAi.updateBudgetCap,
      onResetSessionTokens: assistantAi.resetSessionTokens,
      followUpMessages: assistantAi.followUpMessages,
      isAskingFollowUp: assistantAi.isAskingFollowUp,
      followUpError: assistantAi.followUpError,
      onAskFollowUp: (question: string, itemOrder?: number) => {
        void assistantAi.askFollowUp(question, itemOrder);
      },
      onStopFollowUp: assistantAi.stopFollowUp,
      onClearFollowUps: assistantAi.clearFollowUps,
      autoPilotActionsUsed: assistantAi.autoPilotActionsUsed,
      autoPilotIdeas: assistantAi.autoPilotIdeas,
      onClearAutoPilotIdeas: assistantAi.clearAutoPilotIdeas,
      workPlan: assistantAi.workPlan,
      planPromptStep: assistantAi.planPromptStep,
      onStartPlanStep: assistantAi.startPlanStep,
      onCompletePlanStep: assistantAi.completePlanStep,
      onDismissPlanPrompt: assistantAi.dismissPlanPrompt,
      onClearWorkPlan: assistantAi.clearWorkPlan,
      effectiveLabel: assistantAi.effectiveTarget?.label || 'Belum dikonfigurasi',
      effectiveModel: assistantAi.effectiveTarget?.model || '',
      onOpenEngineSettings: auth.isAdmin ? handleOpenAssistantEngineSettings : undefined,
    }),
    [
      assistantAi.config,
      assistantAi.updateConfig,
      provState.providers,
      provState.configuredSecrets,
      assistantAi.models,
      assistantAi.lintFindings,
      assistantAi.keyInfo,
      assistantAi.isLoadingModels,
      assistantAi.loadModels,
      assistantAi.isTesting,
      assistantAi.testStatus,
      assistantAi.testMessage,
      assistantAi.canTestConnection,
      assistantAi.testConnection,
      assistantAi.isAnalyzing,
      assistantAi.runAnalysis,
      assistantAi.stopAnalysis,
      assistantAi.advice,
      assistantAi.clearAdvice,
      assistantAi.error,
      assistantAi.latestDigest,
      assistantAi.responseReview,
      assistantAi.isReviewingResponse,
      assistantAi.responseReviewError,
      assistantAi.runResponseReview,
      assistantAi.stopResponseReview,
      assistantAi.archiveAudit,
      assistantAi.isAuditingArchive,
      assistantAi.archiveAuditError,
      assistantAi.runArchiveAudit,
      assistantAi.clearArchiveAudit,
      assistantAi.sessionTokens,
      assistantAi.maxSessionTokens,
      assistantAi.budgetExhausted,
      assistantAi.updateBudgetCap,
      assistantAi.resetSessionTokens,
      assistantAi.followUpMessages,
      assistantAi.isAskingFollowUp,
      assistantAi.followUpError,
      assistantAi.askFollowUp,
      assistantAi.stopFollowUp,
      assistantAi.clearFollowUps,
      assistantAi.autoPilotActionsUsed,
      assistantAi.autoPilotIdeas,
      assistantAi.clearAutoPilotIdeas,
      assistantAi.workPlan,
      assistantAi.planPromptStep,
      assistantAi.startPlanStep,
      assistantAi.completePlanStep,
      assistantAi.dismissPlanPrompt,
      assistantAi.clearWorkPlan,
      assistantAi.effectiveTarget,
      auth.isAdmin,
      handleOpenAssistantEngineSettings,
    ]
  );

  const handleAfterPull = useCallback((): void => {
    setRightTab('editor');
    setSettingsOpen(false);
  }, []);

  // Stabilkan callback agar komponen anak (ChatPanel, EditorAndDiffPanel, dll) tidak re-render tidak perlu.
  // Nilai chat/config terbaru dibaca lewat ref sehingga identitas callback tidak berubah tiap ketikan
  // (sebelumnya deps chat.messages + chat.chatInput memecah memoisasi SettingsModal & ChatPanel).
  const latestChatRef = useRef({
    config: provState.config,
    messages: chat.messages,
    chatInput: chat.chatInput,
  });
  useEffect(() => {
    latestChatRef.current = {
      config: provState.config,
      messages: chat.messages,
      chatInput: chat.chatInput,
    };
  }, [provState.config, chat.messages, chat.chatInput]);

  const handleAttachAllFiles = useCallback(() => {
    const { config, messages, chatInput } = latestChatRef.current;
    workspace.handleAttachAllFiles(config, messages, chatInput);
  }, [workspace.handleAttachAllFiles]);

  const handleActivateLightweightSandbox = useCallback(() => {
    workspace.handleActivateLightweightSandbox(() =>
      provState.setConfig((prev) => ({
        ...prev,
        autoIncludeWorkspaceContext: true,
        sandboxIndexMode: true,
      }))
    );
  }, [workspace.handleActivateLightweightSandbox, provState.setConfig]);

  // FOLLOW-UP: prompt hasil tanya-jawab asisten dimasukkan ke kotak chat utama.
  // Dikunci saat streaming lewat UI; di sini cukup mengisi input.
  const handleSendPromptToMainChat = useCallback(
    (prompt: string) => {
      chat.setChatInput(prompt);
      pushToast({
        type: 'info',
        title: 'Prompt dimasukkan ke kotak chat',
        detail: 'Periksa lalu kirim ke AI koding utama.',
      });
    },
    [chat.setChatInput, pushToast]
  );

  // UNDO ARSIP: kembalikan isi file ke baseContent (file baru dihapus lagi),
  // lalu tandai usulan sebagai belum diterapkan agar kembali muncul di antrean
  // (status gagal dengan pesan undo → tombol "Coba Lagi" tersedia).
  const handleUndoAppliedEdit = useCallback(
    (edit: ProposedFileEdit) => {
      workspace.undoAppliedEdit(edit);
      chat.syncProposedEditResult(edit.id, {
        ok: false,
        error: 'Dibatalkan (undo arsip) — file dikembalikan ke kondisi sebelumnya.',
        appliedPatches: 0,
        failedPatches: edit.action === 'patch' ? edit.patches?.length || 1 : 0,
        failedBlocks: [],
      });
      pushToast({
        type: 'info',
        title: `Perubahan pada ${edit.path} dibatalkan`,
        detail: 'File dikembalikan ke kondisi sebelum diterapkan. Usulan kembali ke antrean.',
      });
    },
    [workspace.undoAppliedEdit, chat.syncProposedEditResult, pushToast]
  );

  const handleApplyPreviewEdit = useCallback(
    (edit: Parameters<typeof workspace.applyEditToWorkspace>[0]) => {
      // GUARDRAIL dua lapis: file sensitif wajib melewati modal konfirmasi dulu.
      if (isSensitivePath(edit.path)) {
        setSensitivePendingEdit(edit);
        return;
      }
      const res = workspace.applyEditToWorkspace(edit);
      chat.syncProposedEditResult(edit.id, res);
      if (!res.ok) {
        pushToast({
          type: 'error',
          title: `Gagal menerapkan ke ${edit.path}`,
          detail: res.error || 'Blok patch tidak cocok dengan isi file.',
        });
        return;
      }
      workspace.setPreviewEdit(null);
      const isPartial = Boolean(res.failedPatches && res.failedPatches > 0);
      pushToast({
        type: isPartial ? 'error' : 'success',
        title: isPartial
          ? `Sebagian patch gagal di ${edit.path}`
          : `Perubahan diterapkan ke ${edit.path}`,
        detail: isPartial
          ? `${res.appliedPatches ?? 0} blok diterapkan, ${res.failedPatches} blok tidak cocok (${res.error || 'cek Diff'}).`
          : undefined,
      });
    },
    [workspace.applyEditToWorkspace, workspace.setPreviewEdit, chat.syncProposedEditResult, pushToast]
  );

  const handleSnapshotMemory = useCallback(() => {
    const summary = generateSessionMemorySummary(chat.messages, workspace.files);
    if (!summary) return;
    provState.setConfig((prev) => {
      const existing = (prev.projectMemory || '').trim();
      // Pisahkan blok PRD yang di-pin agar tidak tergeser keluar memori
      // saat ringkasan chat baru ditambahkan dan memori dipotong dari belakang.
      const prdMatch = existing.match(/\[PRD TUJUAN\][\s\S]*?(?=\n\n\[|$)/i);
      const prdBlock = prdMatch ? prdMatch[0].trim() : '';
      const withoutPrd = prdBlock ? existing.replace(prdMatch![0], '').trim() : existing;
      const merged = withoutPrd ? `${withoutPrd}\n${summary}` : summary;
      // Ringkasan chat hanya boleh memakai sisa budget setelah blok PRD terpin.
      const chatBudget = prdBlock
        ? Math.max(0, 4000 - prdBlock.length - 2)
        : 4000;
      const capped = chatBudget > 0 ? merged.slice(-chatBudget).trim() : '';
      return {
        ...prev,
        projectMemory: prdBlock ? `${prdBlock}\n\n${capped}`.trim() : capped,
      };
    });
    pushToast({
      type: 'success',
      title: 'Ringkasan chat disimpan ke Memori Proyek',
    });
  }, [chat.messages, workspace.files, provState.setConfig, pushToast]);

  const handleSavePrdDocument = useCallback(
    (opts: SavePrdPayload) => {
      const res = workspace.applyEditToWorkspace({
        id: 'prd-upsert',
        action: 'upsert',
        path: PRD_PATH,
        content: opts.markdown,
      });

      if (!res.ok) {
        pushToast({
          type: 'error',
          title: `Gagal menyimpan ${PRD_PATH}`,
          detail: res.error || 'Terjadi kendala saat memperbarui file PRD di workspace.',
        });
        return;
      }

      if (opts.pinToMemory) {
        const prdSummary = buildCompactPrdMemorySummary(opts.title, opts.markdown);
        provState.setConfig((prev) => {
          const existing = (prev.projectMemory || '').trim();
          const withoutOldPrd = existing
            .replace(/\[PRD TUJUAN\][\s\S]*?(?=\n\n\[|$)/i, '')
            .trim();
          // Pin PRD di awal memori, lalu pertahankan ringkasan chat TERBARU (tail)
          // dalam sisa budget — bukan slice(0, 4000) yang membuang ringkasan termbaru.
          const tailBudget = Math.max(0, 4000 - prdSummary.length - 2);
          const tail = tailBudget > 0 ? withoutOldPrd.slice(-tailBudget).trim() : '';
          const merged = tail ? `${prdSummary}\n\n${tail}` : prdSummary;
          return { ...prev, projectMemory: merged };
        });
      }

      const finalPrompt = buildPromptWithPrdReference(opts.title, opts.buildPrompt);

      if (opts.insertPromptOnly) {
        chat.setChatInput(finalPrompt);
        pushToast({
          type: 'success',
          title: `${PRD_PATH} disimpan`,
          detail:
            'Prompt build berbasis PRD sudah dimasukkan ke kotak chat. Pastikan tugas di kotak chat sama dengan tugas pada PRD, lalu tekan Enhance.',
        });
        return;
      }

      if (opts.sendNow) {
        pushToast({
          type: 'success',
          title: `${PRD_PATH} disimpan & build dimulai`,
          detail: opts.pinToMemory
            ? 'Ringkasan PRD juga dipin ke Memori Proyek.'
            : undefined,
        });
        void chat.handleSendMessage(finalPrompt);
        return;
      }

      pushToast({
        type: 'success',
        title: `${PRD_PATH} berhasil disimpan`,
        detail: opts.pinToMemory
          ? 'Ringkasan PRD juga dipin ke Memori Proyek.'
          : 'AI akan otomatis membaca file ini sebagai acuan.',
      });
    },
    [
      workspace.applyEditToWorkspace,
      provState.setConfig,
      chat.setChatInput,
      chat.handleSendMessage,
      pushToast,
    ]
  );

  const github = useGitHubSync({
    appAuthenticated: auth.appAuthenticated,
    config: provState.config,
    activeProviderId: provState.activeProviderId,
    activeConfigHasAuth: provState.activeConfigHasAuth,
    // D.14: ringkasan kerja Asisten menjadi konteks draf commit message.
    assistantReviewSummary: assistantAi.advice
      ? `${assistantAi.advice.workSummary}${
          assistantAi.advice.impactSummary ? ` — ${assistantAi.advice.impactSummary}` : ''
        }`
      : null,
    changes: workspace.changes,
    files: workspace.files,
    applyPulledWorkspace: workspace.applyPulledWorkspace,
    markWorkspacePushed: workspace.markWorkspacePushed,
    onAfterPull: handleAfterPull,
    pushToast,
  });

  const driveChat = useDriveChatSync({
    appAuthenticated: auth.appAuthenticated,
    appUser: auth.appUser,
    connectedRepo: github.connectedRepo,
    messages: chat.messages,
    isStreaming: chat.isStreaming,
    config: provState.config,
    setConfig: provState.setConfig,
    attachedPaths: workspace.attachedPaths,
    replaceMessages: chat.replaceMessages,
    pushToast,
  });

  // Callback stabil — prasyarat agar wrapper memo di atas efektif.
  const handleToggleSidebar = useCallback((): void => {
    setSidebarOpen((v) => !v);
  }, []);

  const handleOpenChangesPanel = useCallback((): void => {
    setRightTab('changes');
    setEditorOpen(true);
  }, []);

  const handleJumpToChatEdit = useCallback((msgId: string, editId: string): void => {
    const el =
      document.getElementById(`proposed-edit-${msgId}-${editId}`) ||
      document.getElementById(`proposed-edits-msg-${msgId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (window.innerWidth < 1024) setEditorOpen(false);
    }
  }, []);

  const handleToggleEditor = useCallback((): void => {
    setEditorOpen((open) => {
      if (!open && collectProposedChanges(latestChatRef.current.messages).unresolvedItems.length > 0) {
        setRightTab('changes');
      }
      return !open;
    });
  }, []);

  const handleCloseEditor = useCallback((): void => {
    setEditorOpen(false);
  }, []);

  const handleClearChatHistory = useCallback((): void => {
    driveChat.handleClearChatCache();
    chat.clearMessages();
    pushToast({
      type: 'info',
      title: 'Riwayat chat dihapus',
    });
  }, [chat.clearMessages, driveChat.handleClearChatCache, pushToast]);

  const handleOpenFilesDrawer = useCallback((): void => {
    setSidebarOpen((v) => !v);
  }, []);

  const handleLogout = useCallback((): void => {
    void auth.handleAppLogout();
  }, [auth.handleAppLogout]);

  const handleSelectModel = useCallback(
    (modelId: string): void => {
      provState.handleUpdateConfig({ model: modelId });
    },
    [provState.handleUpdateConfig]
  );

  const handleClearPreviewEdit = useCallback((): void => {
    workspace.setPreviewEdit(null);
  }, [workspace.setPreviewEdit]);

  const handleSignInDrive = useCallback((): void => {
    void driveChat.handleDriveSignIn();
  }, [driveChat.handleDriveSignIn]);

  const handleRestoreActiveDriveChat = useCallback((): void => {
    if (driveChat.activeDriveFile) {
      void driveChat.loadFromDriveFile(driveChat.activeDriveFile.fileId);
    }
  }, [driveChat.activeDriveFile, driveChat.loadFromDriveFile]);

  // Callback Pengaturan/GitHub yang sebelumnya inline — distabilkan agar MemoizedSettingsModal
  // benar-benar efektif (referensi prop tidak berubah selama mengetik di kotak chat).
  const handleCloseSettings = useCallback((): void => {
    setSettingsOpen(false);
  }, []);

  const handleOpenAddProvider = useCallback((): void => {
    if (!auth.isAdmin) return;
    provState.setEditingProvider(null);
    provState.setProviderModalOpen(true);
  }, [auth.isAdmin, provState.setEditingProvider, provState.setProviderModalOpen]);

  const handleOpenEditProvider = useCallback(
    (prov: NonNullable<typeof provState.editingProvider>): void => {
      if (!auth.isAdmin) return;
      provState.setEditingProvider(prov);
      provState.setProviderModalOpen(true);
    },
    [auth.isAdmin, provState.setEditingProvider, provState.setProviderModalOpen]
  );

  const handleTestProviderRow = useCallback(
    (id: string): void => {
      void provState.handleTestProviderRow(id);
    },
    [provState.handleTestProviderRow]
  );

  const handleRefreshSheetsStatus = useCallback((): void => {
    void provState.handleRefreshSheetsStatus();
  }, [provState.handleRefreshSheetsStatus]);

  const handleLoadSheet = useCallback((): void => {
    void provState.handleLoadSheet(false);
  }, [provState.handleLoadSheet]);

  const handleRequestSaveSheet = useCallback((): void => {
    void provState.handleRequestSaveSheet();
  }, [provState.handleRequestSaveSheet]);

  const handleSaveAssistantCustomToSheet = useCallback(
    (rawName: string): void => {
      if (!auth.isAdmin) return;
      const urlCheck = validateGatewayBaseUrl(assistantAi.config.customEndpoint);
      if (!urlCheck.ok) {
        pushToast({ type: 'error', title: 'Base URL tidak valid', detail: urlCheck.error });
        return;
      }
      const cleanSecret = normalizeSecretEnvName(assistantAi.config.secretEnvName || '');
      if (!isValidSecretEnvName(cleanSecret)) {
        pushToast({
          type: 'error',
          title: 'Nama Secret tidak valid',
          detail: 'Gunakan huruf besar berakhiran _API_KEY (contoh: GROQ_API_KEY).',
        });
        return;
      }
      const trimmedKey = assistantAi.config.apiKey.trim();
      const existing = provState.providers.find(
        (p) => p.baseUrl.replace(/\/+$/, '') === urlCheck.cleanUrl.replace(/\/+$/, '')
      );
      if (!trimmedKey && !cleanSecret && !existing?.hasSheetApiKey) {
        pushToast({
          type: 'error',
          title: 'API Key atau Secret belum diisi',
          detail: 'Isi API Key atau nama Secret server sebelum menyimpan ke Provider & Sheet.',
        });
        return;
      }

      let fallbackName = 'Asisten Kustom';
      try {
        const host = new URL(urlCheck.cleanUrl).hostname.replace(/^www\./i, '');
        if (host) fallbackName = `Asisten (${host})`;
      } catch {
        // biarkan fallbackName
      }

      const id = existing ? existing.id : `prov-assistant-${Date.now()}`;
      const savedProvider: AIProviderConfig = {
        id,
        name: rawName.trim() || existing?.name || fallbackName,
        baseUrl: urlCheck.cleanUrl,
        apiKey: trimmedKey,
        hasSheetApiKey: existing?.hasSheetApiKey,
        sheetApiKeyMask: existing?.sheetApiKeyMask,
        sheetKeyEncrypted: existing?.sheetKeyEncrypted,
        sheetKeyIntegrity: existing?.sheetKeyIntegrity,
        secretEnvName: cleanSecret || undefined,
        model: assistantAi.config.model.trim() || existing?.model || '',
        models: assistantAi.models.length > 0 ? assistantAi.models : existing?.models || [],
        keyInfo: assistantAi.keyInfo || existing?.keyInfo || null,
        lastTestOk: assistantAi.testStatus === 'ok' ? true : existing?.lastTestOk,
      };

      provState.handleSaveProvider(savedProvider, false);
      // Arahkan asisten ke profil tersimpan & bersihkan API Key kustom di memori
      assistantAi.updateConfig({
        providerSource: id,
        apiKey: '',
        customEndpoint: '',
        secretEnvName: undefined,
      });
    },
    [
      auth.isAdmin,
      assistantAi.config.customEndpoint,
      assistantAi.config.secretEnvName,
      assistantAi.config.apiKey,
      assistantAi.config.model,
      assistantAi.models,
      assistantAi.keyInfo,
      assistantAi.testStatus,
      assistantAi.updateConfig,
      provState.providers,
      provState.handleSaveProvider,
      pushToast,
    ]
  );

  const handleStartGitHubOAuth = useCallback((): void => {
    void github.handleStartGitHubOAuth();
  }, [github.handleStartGitHubOAuth]);

  const handleDisconnectGitHub = useCallback((): void => {
    void github.handleDisconnectGitHub();
  }, [github.handleDisconnectGitHub]);

  const handleOpenNewRepoModal = useCallback((): void => {
    github.setNewRepoModalOpen(true);
  }, [github.setNewRepoModalOpen]);

  const handleOpenNewBranchModal = useCallback((): void => {
    github.setNewBranchModalOpen(true);
  }, [github.setNewBranchModalOpen]);

  // Objek props riwayat Drive distabilkan agar tidak memecah memoisasi
  // SettingsModal/section anak hanya karena referensi objek literal berubah.
  const driveHistory = useMemo(
    () => ({
      driveMode: driveChat.driveMode,
      serverDriveStatus: driveChat.serverDriveStatus,
      isSavingFolderConfig: driveChat.isSavingFolderConfig,
      isAdmin: driveChat.isAdmin,
      sessionOwner: driveChat.sessionOwner,
      showAllUsersForAdmin: driveChat.showAllUsersForAdmin,
      onToggleShowAllUsers: driveChat.setShowAllUsersForAdmin,
      onSaveServerFolderId: driveChat.handleSaveServerFolderId,
      isCheckingAuth: driveChat.isCheckingAuth,
      needsAuth: driveChat.needsAuth,
      driveConnected: driveChat.driveConnected,
      driveUser: driveChat.driveUser,
      isSigningIn: driveChat.isSigningIn,
      authNotice: driveChat.authNotice,
      driveFiles: driveChat.driveFiles,
      isLoadingFiles: driveChat.isLoadingFiles,
      isSyncingDrive: driveChat.isSyncingDrive,
      driveError: driveChat.driveError,
      lastDriveSyncedAt: driveChat.lastDriveSyncedAt,
      autoSaveDrive: driveChat.autoSaveDrive,
      activeRepoKey: driveChat.activeRepoKey,
      activeFileName: driveChat.activeFileName,
      activeDriveFile: driveChat.activeDriveFile,
      currentMessageCount: chat.messages.length,
      onSignIn: () => void driveChat.handleDriveSignIn(),
      onLogout: () => void driveChat.handleDriveLogout(),
      onRefreshFiles: () => void driveChat.refreshDriveFiles(),
      onSaveToDrive: driveChat.requestSaveToDrive,
      onLoadFromDriveFile: (fileId: string) => void driveChat.loadFromDriveFile(fileId),
      onToggleAutoSave: driveChat.requestToggleAutoSaveDrive,
      onDeleteDriveFile: driveChat.requestDeleteDriveFile,
    }),
    [
      driveChat.driveMode,
      driveChat.serverDriveStatus,
      driveChat.isSavingFolderConfig,
      driveChat.isAdmin,
      driveChat.sessionOwner,
      driveChat.showAllUsersForAdmin,
      driveChat.setShowAllUsersForAdmin,
      driveChat.handleSaveServerFolderId,
      driveChat.isCheckingAuth,
      driveChat.needsAuth,
      driveChat.driveConnected,
      driveChat.driveUser,
      driveChat.isSigningIn,
      driveChat.authNotice,
      driveChat.driveFiles,
      driveChat.isLoadingFiles,
      driveChat.isSyncingDrive,
      driveChat.driveError,
      driveChat.lastDriveSyncedAt,
      driveChat.autoSaveDrive,
      driveChat.activeRepoKey,
      driveChat.activeFileName,
      driveChat.activeDriveFile,
      chat.messages.length,
      driveChat.handleDriveSignIn,
      driveChat.handleDriveLogout,
      driveChat.refreshDriveFiles,
      driveChat.requestSaveToDrive,
      driveChat.loadFromDriveFile,
      driveChat.requestToggleAutoSaveDrive,
      driveChat.requestDeleteDriveFile,
    ]
  );

  // Hitung pemakaian context token live (hingga 1.000.000 token).
  // Pesan & input di-debounce agar estimasi token yang berat tidak dihitung ulang
  // pada setiap ketikan maupun setiap chunk streaming — referensi objek contextUsage
  // jadi lebih stabil dan memo() di panel utama tetap efektif.
  const debouncedMessages = useDebouncedValue(chat.messages, 400);
  const debouncedChatInput = useDebouncedValue(chat.chatInput, 250);
  const debouncedChatImages = useDebouncedValue(chat.chatImages, 200);

  // Penghitung token sesi chat AI utama (masuk + keluar, akumulasi seluruh pesan).
  // Dihitung dari pesan yang sudah di-debounce agar badge TopBar tidak memicu
  // render ulang pada tiap chunk streaming.
  const [recentChatRefresh, setRecentChatRefresh] = useState(0);
  const sessionTokenUsage = useMemo(() => sumSessionTokenUsage(debouncedMessages), [debouncedMessages]);
  const contextUsage = useMemo(
    () =>
      computeContextUsage(
        provState.config,
        debouncedMessages,
        debouncedChatInput,
        workspace.files,
        workspace.attachedPaths,
        debouncedChatImages
      ),
    [
      provState.config,
      debouncedMessages,
      debouncedChatInput,
      workspace.files,
      workspace.attachedPaths,
      debouncedChatImages,
    ]
  );

  // Saat Pengaturan tertutup, bekukan referensi contextUsage agar SettingsModal (yang tetap
  // ter-mount) tidak ikut render ulang setiap ketikan di kotak chat.
  const contextUsageRef = useRef(contextUsage);
  useEffect(() => {
    if (settingsOpen) contextUsageRef.current = contextUsage;
  }, [settingsOpen, contextUsage]);
  const settingsContextUsage = settingsOpen ? contextUsage : contextUsageRef.current;

  // Live payload preview hanya dihitung saat tab Provider Engine dibuka agar mengetik tetap ringan.
  // Saat nonaktif kembalikan null (bukan objek literal baru) agar props SettingsModal tetap stabil.
  const livePayloadBuild = useMemo(
    () =>
      settingsOpen && settingsTab === 'engine'
        ? buildOpenRouterPayload(
            provState.config,
            chat.messages,
            chat.chatInput || 'Contoh pesan pengguna',
            workspace.files,
            workspace.attachedPaths,
            chat.chatImages
          )
        : null,
    [
      settingsOpen,
      settingsTab,
      provState.config,
      chat.messages,
      chat.chatInput,
      workspace.files,
      workspace.attachedPaths,
      chat.chatImages,
    ]
  );

  if (auth.appAuthChecking) {
    return (
      <div className="openrouter-canvas-bg flex h-screen items-center justify-center text-[13.5px] text-slate-500 dark:text-slate-400">
        Memeriksa sesi keamanan...
      </div>
    );
  }

  if (!auth.appAuthenticated) {
    return (
      <LoginPage
        storage={auth.appAuthStorage}
        defaultTab={auth.appAuthHasUsers ? 'login' : 'register'}
        darkMode={darkMode}
        isSubmitting={auth.isAppAuthSubmitting}
        error={auth.appAuthError}
        sheetError={auth.appAuthSheetError}
        statusError={auth.appAuthStatusError}
        onClearError={() => auth.setAppAuthError('')}
        onToggleTheme={toggleTheme}
        onLogin={(username, pw) => void auth.handleAppLogin(username, pw)}
        onRegister={(username, name, pw, confirm) =>
          void auth.handleAppRegister(username, name, pw, confirm)
        }
      />
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-white text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <MemoizedTopBar
        darkMode={darkMode}
        onToggleTheme={toggleTheme}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={handleToggleSidebar}
        editorOpen={editorOpen}
        onToggleEditor={handleToggleEditor}
        providerName={provState.config.providerName}
        modelName={provState.config.model}
        connectedRepo={github.connectedRepo}
        changeCount={workspace.changes.length}
        sessionTokenUsage={sessionTokenUsage}
        hasChatHistory={chat.messages.length > 0}
        isStreaming={chat.isStreaming}
        onClearChat={handleClearChatHistory}
        user={auth.appUser}
        onOpenSettings={openSettings}
        onLogout={handleLogout}
      />

      {/* Main Workspace: Chat utama lapang ala Gemini + panel samping on-demand.
          Saat pengaturan dibuka, area kerja digantikan halaman Pengaturan penuh (bukan modal). */}
      {!settingsOpen && (
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {sidebarOpen && (
          <>
            <div
              onClick={() => setSidebarOpen(false)}
              className="fixed inset-0 z-30 bg-slate-950/30 backdrop-blur-[1px] lg:hidden"
            />
            <div className="fixed inset-y-0 left-0 z-40 w-[268px] shrink-0 shadow-xl lg:static lg:z-auto lg:w-[260px] lg:shadow-none">
              <FileTreePanel
                files={workspace.files}
                changes={workspace.changes}
                activeFilePath={workspace.activeFilePath}
                attachedPaths={workspace.attachedPaths}
                onSelectFile={workspace.handleSelectFile}
                onToggleAttach={workspace.handleToggleAttach}
                onAttachAllFiles={handleAttachAllFiles}
                onClearAttachedFiles={workspace.handleClearAttachedFiles}
                onCreateFile={workspace.handleCreateFile}
                onDeleteFile={workspace.handleDeleteFile}
                githubUser={github.githubUser}
                connectedRepo={github.connectedRepo}
                isPulling={github.isPulling}
                onPull={() => void github.handlePull()}
                onNewChat={() => {
                  driveChat.handleClearChatCache();
                  chat.clearMessages();
                  setRecentChatRefresh((v) => v + 1);
                  if (window.innerWidth < 1024) setSidebarOpen(false);
                }}
                onCloseDrawer={() => setSidebarOpen(false)}
                onOpenGitHubSettings={() => openSettings('github')}
                currentUserUsername={auth.appUser?.username}
                chatUpdateTrigger={chat.messages.length + recentChatRefresh}
                onLoadChatHistory={(record) => {
                  chat.replaceMessages(record.messages);
                  pushToast({
                    type: 'success',
                    title: 'Riwayat chat dipulihkan',
                    detail: `${record.messages.length} pesan dari riwayat lokal.`,
                  });
                  if (window.innerWidth < 1024) setSidebarOpen(false);
                }}
                onDeleteChatHistory={(storageKey) => {
                  deleteLocalCacheByKey(storageKey);
                  setRecentChatRefresh((v) => v + 1);
                  pushToast({
                    type: 'info',
                    title: 'Riwayat chat dihapus dari lokal',
                  });
                }}
              />
            </div>
          </>
        )}

        <MemoizedChatPanel
          messages={chat.messages}
          inputValue={chat.chatInput}
          onInputChange={chat.setChatInput}
          attachedImages={chat.chatImages}
          onAttachedImagesChange={chat.setChatImages}
          onSendMessage={chat.handleSendMessage}
          onRetryMessage={chat.handleRetryMessage}
          onContinueMessage={chat.handleContinueMessage}
          onDismissTruncated={chat.handleDismissTruncated}
          onStopStreaming={chat.handleStopStreaming}
          onClearChat={handleClearChatHistory}
          isStreaming={chat.isStreaming}
          config={provState.config}
          configuredSecrets={provState.configuredSecrets}
          models={provState.models}
          contextUsage={contextUsage}
          totalWorkspaceFiles={workspace.totalWorkspaceFiles}
          workspaceFiles={workspace.files}
          attachedPaths={workspace.attachedPaths}
          onToggleAttach={workspace.handleToggleAttach}
          onClearAttachedFiles={workspace.handleClearAttachedFiles}
          onActivateLightweightSandbox={handleActivateLightweightSandbox}
          onSelectModel={handleSelectModel}
          sidebarOpen={sidebarOpen}
          onOpenFilesDrawer={handleOpenFilesDrawer}
          onOpenSettingsTab={openSettings}
          onPreviewProposedEdit={chat.handlePreviewProposedEdit}
          onApplyProposedEdit={chat.handleApplyProposedEdit}
          onApplyAllEdits={chat.handleApplyAllEdits}
          onRequestAiFixPatch={chat.handleRequestAiFixPatch}
          onRequestAiFixMultiplePatches={chat.handleRequestAiFixMultiplePatches}
          onOpenChangesPanel={handleOpenChangesPanel}
          onApprovePendingAction={chat.handleApprovePendingAction}
          driveConnected={driveChat.driveConnected}
          driveMode={driveChat.driveMode}
          driveOwnerLabel={auth.appUser ? `@${auth.appUser.username} · ${auth.appUser.role}` : undefined}
          isSigningInDrive={driveChat.isSigningIn}
          driveSavedRepoCount={driveChat.driveFiles.length}
          activeDriveRepoFile={driveChat.activeDriveFile}
          onSignInDrive={handleSignInDrive}
          onRestoreActiveDriveChat={handleRestoreActiveDriveChat}
          onSavePrdDocument={handleSavePrdDocument}
        />

        {editorOpen && (
          <>
            <div
              onClick={() => setEditorOpen(false)}
              className="fixed inset-0 z-30 bg-slate-950/30 backdrop-blur-[1px] lg:hidden"
            />
            <div className="fixed inset-y-0 right-0 z-40 w-full max-w-xl shrink-0 shadow-xl lg:static lg:z-auto lg:w-[44%] lg:max-w-[640px] lg:shadow-none">
              <MemoizedEditorAndDiffPanel
                activeTab={rightTab}
                onChangeTab={setRightTab}
                activeFile={workspace.activeFile}
                previewEdit={workspace.previewEdit}
                onClearPreviewEdit={handleClearPreviewEdit}
                onApplyPreviewEdit={handleApplyPreviewEdit}
                onRequestAiFixPatch={chat.handleRequestAiFixPatch}
                changesSummary={proposedChangesSummary}
                assistantAi={assistantAiPanelBinding}
                onApplyTrackedEdit={chat.handleApplyProposedEdit}
                onApplyBatchItems={chat.handleApplyBatchTrackedEdits}
                onRejectEdit={chat.handleRejectProposedEdit}
                onRestoreRejectedEdit={chat.handleRestoreRejectedEdit}
                onRequestAiFixMultiplePatches={chat.handleRequestAiFixMultiplePatches}
                onPreviewTrackedEdit={chat.handlePreviewProposedEdit}
                onApprovePendingAction={chat.handleApprovePendingAction}
                onJumpToChatEdit={handleJumpToChatEdit}
                onUndoAppliedEdit={handleUndoAppliedEdit}
                onSendPromptToMainChat={handleSendPromptToMainChat}
                isStreaming={chat.isStreaming}
                isAttached={
                  workspace.activeFilePath
                    ? workspace.attachedPaths.includes(workspace.activeFilePath)
                    : false
                }
                onToggleAttach={workspace.handleToggleAttach}
                onUpdateFileContent={workspace.handleUpdateFileContent}
                onRevertFile={workspace.handleRevertFile}
                onDeleteFile={workspace.handleDeleteFile}
                onClose={handleCloseEditor}
              />
            </div>
          </>
        )}
      </div>
      )}

      {/* Halaman Pengaturan penuh — menggantikan modal melayang; TopBar tetap terlihat */}
      <MemoizedSettingsModal
        open={settingsOpen}
        activeTab={settingsTab}
        onChangeTab={setSettingsTab}
        onClose={handleCloseSettings}
        providers={provState.providers}
        configuredSecrets={provState.configuredSecrets}
        activeProviderId={provState.activeProviderId}
        testingProviderId={provState.testingProviderId}
        onSelectProvider={provState.handleSelectProvider}
        onOpenAddProvider={handleOpenAddProvider}
        onOpenEditProvider={handleOpenEditProvider}
        onDeleteProvider={provState.handleDeleteProvider}
        onTestProviderRow={handleTestProviderRow}
        userRole={auth.isAdmin ? 'admin' : 'user'}
        globalSheetsStatus={provState.globalSheetsStatus}
        activeSheetMeta={provState.activeSheetMeta}
        sheetsError={provState.sheetsError}
        isSheetsBusy={provState.isSheetsBusy}
        isSavingSheetId={provState.isSavingSheetId}
        sheetsBusyAction={provState.sheetsBusyAction}
        onSaveSpreadsheetId={provState.handleSaveSpreadsheetId}
        onRefreshSheetsStatus={handleRefreshSheetsStatus}
        onLoadSheet={handleLoadSheet}
        onRequestSaveSheet={handleRequestSaveSheet}
        hasUnsavedSheetChanges={provState.hasUnsavedSheetChanges}
        config={provState.config}
        onUpdateConfig={provState.handleUpdateConfig}
        keyInfo={provState.keyInfo}
        isValidatingKey={provState.isValidatingKey}
        onValidateKey={provState.handleValidateKey}
        models={provState.models}
        isLoadingModels={provState.isLoadingModels}
        onLoadModels={provState.handleLoadModels}
        livePayloadPreview={
          livePayloadBuild && !livePayloadBuild.error ? livePayloadBuild.payload : null
        }
        livePayloadError={livePayloadBuild?.error ?? ''}
        engineSubTab={engineSubTab}
        onChangeEngineSubTab={setEngineSubTab}
        assistantAi={assistantAiPanelBinding}
        onOpenChangesPanel={handleOpenChangesFromSettings}
        onSaveAssistantCustomToSheet={handleSaveAssistantCustomToSheet}
        contextUsage={settingsContextUsage}
        totalWorkspaceFiles={workspace.totalWorkspaceFiles}
        attachedFileCount={workspace.attachedPaths.length}
        canSnapshotMemory={chat.messages.some((m) => m.role === 'user')}
        onSnapshotMemory={handleSnapshotMemory}
        onAttachAllFiles={handleAttachAllFiles}
        onClearAttachedFiles={workspace.handleClearAttachedFiles}
        githubUser={github.githubUser}
        githubAuthMode={github.githubAuthMode}
        githubAccounts={github.githubAccounts}
        oauthConfigured={github.oauthConfigured}
        oauthCallbackUrl={github.oauthCallbackUrl}
        isOAuthConnecting={github.isOAuthConnecting}
        repos={github.repos}
        selectedRepoFullName={github.selectedRepoFullName}
        branches={github.branches}
        selectedBranch={github.selectedBranch}
        connectedRepo={github.connectedRepo}
        recentCommits={github.recentCommits}
        changes={workspace.changes}
        isLoadingGh={github.isLoadingGh}
        isPulling={github.isPulling}
        isPushing={github.isPushing}
        isGeneratingCommitMsg={github.isGeneratingCommitMsg}
        commitMessage={github.commitMessage}
        onCommitMessageChange={github.setCommitMessage}
        onStartGitHubOAuth={handleStartGitHubOAuth}
        onConnectGitHub={github.handleConnectGitHub}
        onSwitchGitHubAccount={github.handleSwitchGitHubAccount}
        onRemoveGitHubAccount={github.handleRemoveGitHubAccount}
        onDisconnectGitHub={handleDisconnectGitHub}
        onSelectRepo={github.handleSelectRepo}
        onSelectBranch={github.handleSelectBranch}
        onRefreshRepos={github.handleRefreshRepos}
        onPull={github.handlePull}
        onPush={github.handlePush}
        onCheckRemoteStatus={github.handleCheckRemoteStatus}
        onGenerateCommitMessage={github.handleGenerateCommitMessage}
        onOpenNewRepoModal={handleOpenNewRepoModal}
        onOpenNewBranchModal={handleOpenNewBranchModal}
        onSelectDiffFile={workspace.handleSelectDiffFile}
        onRevertFile={workspace.handleRevertFile}
        driveHistory={driveHistory}
      />

      {/* Modal Tambah/Edit Provider Multi-Gateway (khusus Admin) */}
      {auth.isAdmin && (
        <ProviderModal
          open={provState.providerModalOpen}
          editingProvider={provState.editingProvider}
          configuredSecrets={provState.configuredSecrets}
          onClose={() => provState.setProviderModalOpen(false)}
          onSave={provState.handleSaveProvider}
        />
      )}

      {/* GUARDRAIL: konfirmasi dua lapis untuk file sensitif (server/.env/package.json/lockfile) */}
      <SensitiveApplyConfirmModal
        edit={sensitivePendingEdit}
        onCancel={() => setSensitivePendingEdit(null)}
        onConfirm={() => {
          if (!sensitivePendingEdit) return;
          const edit = sensitivePendingEdit;
          setSensitivePendingEdit(null);
          const res = workspace.applyEditToWorkspace(edit, { bypassSensitiveGuard: true });
          chat.syncProposedEditResult(edit.id, res);
          if (!res.ok) {
            pushToast({
              type: 'error',
              title: `Gagal menerapkan ke ${edit.path}`,
              detail: res.error || 'Blok patch tidak cocok dengan isi file.',
            });
          } else {
            workspace.setPreviewEdit(null);
            pushToast({
              type: 'success',
              title: `Perubahan sensitif diterapkan ke ${edit.path}`,
              detail: 'Diterapkan setelah konfirmasi eksplisit Anda.',
            });
          }
        }}
      />

      <ConfirmSaveSheetModal
        target={provState.confirmSaveSheet}
        onCancel={() => provState.setConfirmSaveSheet(null)}
        onConfirm={() => void provState.handleConfirmSaveSheet()}
      />

      <DriveConfirmModal
        action={driveChat.confirmAction}
        onCancel={() => driveChat.setConfirmAction(null)}
        onConfirm={() => void driveChat.handleConfirmAction()}
      />

      <NewRepoModal
        open={github.newRepoModalOpen}
        onClose={() => github.setNewRepoModalOpen(false)}
        onSubmit={github.handleCreateRepoSubmit}
      />
      <NewBranchModal
        open={github.newBranchModalOpen}
        baseBranch={github.connectedRepo?.branch || github.selectedBranch}
        onClose={() => github.setNewBranchModalOpen(false)}
        onSubmit={github.handleCreateBranchSubmit}
      />

      <MemoizedToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
