import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Code2,
  ExternalLink,
  GitBranch,
  LogOut,
  Moon,
  PanelLeft,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import type {
  AIProviderConfig,
  ChatMessage,
  ConnectedRepoState,
  GitHubBranch,
  GitHubCommit,
  GitHubRepo,
  GitHubUser,
  OpenRouterConfig,
  OpenRouterKeyInfo,
  OpenRouterModel,
  ProposedFileEdit,
  SettingsTab,
  ToastItem,
  WorkspaceFile,
} from './types';
import {
  DEFAULT_OPENROUTER_CONFIG,
  DEFAULT_PROVIDERS,
  INITIAL_STARTER_FILES,
} from './data/starterWorkspace';
import { getFileChanges } from './lib/diff';
import { extractMemoryNotes, extractProposedEdits, extractReadFileRequests } from './lib/fileParser';
import {
  appAuthGetStatus,
  appAuthLogin,
  appAuthLogout,
  appAuthRegister,
  buildChatEndpointFromBase,
  buildOpenRouterPayload,
  computeContextUsage,
  createCompactPayloadPreview,
  fetchConfiguredSecretNames,
  fetchOpenRouterModels,
  fetchProviderModels,
  formatTokenCount,
  generateSessionMemorySummary,
  ghCreateBranch,
  ghCreateRepo,
  ghGetOAuthStatus,
  ghGetOAuthUrl,
  ghGetStatus,
  ghGetUser,
  ghListBranches,
  ghListRepos,
  ghLogoutOAuth,
  ghPullRepo,
  ghPushRepo,
  isHeavyOrBoilerplateFile,
  normalizeBaseUrlClient,
  normalizeMemoryLevel,
  onAppAuthRequired,
  sendOpenRouterPayload,
  setAppSessionToken,
  testProviderConnection,
  type AppAuthStorage,
  type AppUser,
} from './lib/api';
import {
  getGlobalSheetMetadata,
  getGlobalSheetsStatus,
  loadGlobalProvidersFromSheet,
  saveGlobalProvidersToSheet,
  updateGlobalSpreadsheetId,
  type GlobalSheetsStatus,
} from './lib/googleSheets';
import { FileTreePanel } from './components/FileTreePanel';
import { ChatPanel } from './components/ChatPanel';
import { EditorAndDiffPanel } from './components/EditorAndDiffPanel';
import { SettingsModal } from './components/SettingsModal';
import { ProviderModal } from './components/ProviderModal';
import { LoginPage } from './components/LoginPage';
import { NewBranchModal, NewRepoModal } from './components/GitHubModals';

export default function App() {
  // Tema light / dark (disimpan sebagai preferensi UI non-rahasia)
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('kodesync-theme') === 'dark';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem('kodesync-theme', darkMode ? 'dark' : 'light');
    } catch {
      // Abaikan jika storage tidak tersedia
    }
  }, [darkMode]);

  // Layout navigasi & menu Pengaturan terpadu (default: tampilan chat simpel ala Gemini)
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [rightTab, setRightTab] = useState<'editor' | 'diff'>('editor');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('openrouter');

  const openSettings = (tab: SettingsTab): void => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  };

  // State Workspace File
  const [files, setFiles] = useState<WorkspaceFile[]>(INITIAL_STARTER_FILES);
  const [activeFilePath, setActiveFilePath] = useState<string | null>('src/app.ts');
  const [attachedPaths, setAttachedPaths] = useState<string[]>(['src/app.ts']);
  const [previewEdit, setPreviewEdit] = useState<ProposedFileEdit | null>(null);

  // State OpenRouter (preferensi non-rahasia disimpan lokal; API Key hanya di memori React)
  const [config, setConfig] = useState<OpenRouterConfig>(() => {
    try {
      const raw = localStorage.getItem('kodesync-openrouter-prefs');
      if (!raw) return DEFAULT_OPENROUTER_CONFIG;
      const parsed = JSON.parse(raw) as Partial<OpenRouterConfig>;
      return {
        ...DEFAULT_OPENROUTER_CONFIG,
        ...parsed,
        contextMemoryLevel: normalizeMemoryLevel(parsed.contextMemoryLevel),
        projectMemory: typeof parsed.projectMemory === 'string' ? parsed.projectMemory : '',
        apiKey: '',
        hasSheetApiKey: false,
        sheetApiKeyMask: undefined,
      };
    } catch {
      return DEFAULT_OPENROUTER_CONFIG;
    }
  });

  useEffect(() => {
    try {
      const {
        apiKey: _secretKey,
        hasSheetApiKey: _hasSheetKey,
        sheetApiKeyMask: _sheetMask,
        ...nonSecretPrefs
      } = config;
      localStorage.setItem('kodesync-openrouter-prefs', JSON.stringify(nonSecretPrefs));
    } catch {
      // Abaikan jika storage tidak tersedia
    }
  }, [config]);

  // State Multi-Provider (metadata non-rahasia disimpan lokal; API Key hanya di memori React)
  const [providers, setProviders] = useState<AIProviderConfig[]>(() => {
    try {
      const raw = localStorage.getItem('kodesync-providers');
      if (!raw) return DEFAULT_PROVIDERS;
      const parsed = JSON.parse(raw) as Array<Partial<AIProviderConfig>>;
      if (!Array.isArray(parsed) || parsed.length === 0) return DEFAULT_PROVIDERS;
      const restored = parsed
        .filter((p) => p && typeof p.id === 'string' && typeof p.baseUrl === 'string')
        .map((p) => ({
          id: String(p.id),
          name: typeof p.name === 'string' && p.name.trim() ? p.name.trim() : 'Custom Provider',
          baseUrl: normalizeBaseUrlClient(String(p.baseUrl)),
          apiKey: '',
          secretEnvName:
            typeof p.secretEnvName === 'string' && p.secretEnvName.trim()
              ? p.secretEnvName.trim().toUpperCase()
              : undefined,
          model: typeof p.model === 'string' ? p.model : '',
          models: [] as OpenRouterModel[],
          keyInfo: null,
        }));
      return restored.length > 0 ? restored : DEFAULT_PROVIDERS;
    } catch {
      return DEFAULT_PROVIDERS;
    }
  });

  useEffect(() => {
    try {
      const nonSecretProviders = providers.map(({ id, name, baseUrl, secretEnvName, model }) => ({
        id,
        name,
        baseUrl,
        secretEnvName,
        model,
      }));
      localStorage.setItem('kodesync-providers', JSON.stringify(nonSecretProviders));
    } catch {
      // Abaikan jika storage tidak tersedia
    }
  }, [providers]);

  // State Autentikasi Akun (tab Users Google Sheets; token sesi hanya di memori JS)
  const [appAuthChecking, setAppAuthChecking] = useState(true);
  const [appAuthenticated, setAppAuthenticated] = useState(false);
  const [appAuthStorage, setAppAuthStorage] = useState<AppAuthStorage>('local');
  const [appAuthHasUsers, setAppAuthHasUsers] = useState(true);
  const [appUser, setAppUser] = useState<AppUser | null>(null);
  const [appAuthError, setAppAuthError] = useState('');
  const [appAuthSheetError, setAppAuthSheetError] = useState('');
  const [appAuthStatusError, setAppAuthStatusError] = useState('');
  const [isAppAuthSubmitting, setIsAppAuthSubmitting] = useState(false);

  const [configuredSecrets, setConfiguredSecrets] = useState<string[]>([]);
  const refreshConfiguredSecrets = async (): Promise<void> => {
    const names = await fetchConfiguredSecretNames();
    setConfiguredSecrets(names);
  };

  // State Database Google Sheets Global (via Service Account di server)
  const [globalSheetsStatus, setGlobalSheetsStatus] = useState<GlobalSheetsStatus>({
    configured: false,
    missingEnv: [
      'GOOGLE_SHEETS_SPREADSHEET_ID',
      'GOOGLE_SERVICE_ACCOUNT_EMAIL',
      'GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY',
    ],
  });
  const [activeSheetMeta, setActiveSheetMeta] = useState<{
    spreadsheetId: string;
    title: string;
    tabName: string;
    rowCount: number;
  } | null>(null);
  const [sheetsError, setSheetsError] = useState('');
  const [isSheetsBusy, setIsSheetsBusy] = useState(false);
  const [isSavingSheetId, setIsSavingSheetId] = useState(false);
  const [sheetsBusyAction, setSheetsBusyAction] = useState<'load' | 'save' | null>(null);
  const [confirmSaveSheet, setConfirmSaveSheet] = useState<{
    spreadsheetId: string;
    title: string;
    tabName: string;
    existingRowCount: number;
    newRowCount: number;
  } | null>(null);
  const [hasUnsavedSheetChanges, setHasUnsavedSheetChanges] = useState(false);
  const hasAutoLoadedSheetRef = useRef(false);

  useEffect(() => {
    onAppAuthRequired(() => {
      setAppAuthenticated(false);
      setAppAuthError('Sesi login telah berakhir. Silakan masuk kembali.');
    });
    return () => onAppAuthRequired(null);
  }, []);

  useEffect(() => {
    let active = true;
    appAuthGetStatus()
      .then((status) => {
        if (!active) return;
        setAppAuthStorage(status.storage);
        setAppAuthHasUsers(status.hasUsers);
        setAppAuthSheetError(status.sheetError || '');
        setAppAuthStatusError('');
        setAppUser(status.user);
        setAppAuthenticated(status.authenticated);
      })
      .catch((err) => {
        if (!active) return;
        setAppAuthenticated(false);
        setAppAuthStatusError(
          err instanceof Error ? err.message : 'Gagal memeriksa status server.'
        );
      })
      .finally(() => {
        if (active) setAppAuthChecking(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (appAuthenticated && settingsOpen && settingsTab === 'openrouter') {
      void refreshConfiguredSecrets();
      void getGlobalSheetsStatus().then(setGlobalSheetsStatus).catch(() => {});
    }
  }, [appAuthenticated, settingsOpen, settingsTab]);

  const [providerModalOpen, setProviderModalOpen] = useState(false);
  const [editingProvider, setEditingProvider] = useState<AIProviderConfig | null>(null);
  const [testingProviderId, setTestingProviderId] = useState<string | null>(null);

  const [keyInfo, setKeyInfo] = useState<OpenRouterKeyInfo | null>(null);
  const [isValidatingKey, setIsValidatingKey] = useState(false);
  const [models, setModels] = useState<OpenRouterModel[]>([]);
  const [isLoadingModels, setIsLoadingModels] = useState(false);

  // State Chat
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  // State GitHub (OAuth cookie session atau PAT cadangan di memori React)
  const [githubToken, setGithubToken] = useState('');
  const [githubAuthMode, setGithubAuthMode] = useState<'oauth' | 'pat' | null>(null);
  const [oauthConfigured, setOauthConfigured] = useState(false);
  const [oauthCallbackUrl, setOauthCallbackUrl] = useState(
    () => `${window.location.origin}/auth/callback`
  );
  const [isOAuthConnecting, setIsOAuthConnecting] = useState(false);
  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const [githubUser, setGithubUser] = useState<GitHubUser | null>(null);
  const [repos, setRepos] = useState<GitHubRepo[]>([]);
  const [selectedRepoFullName, setSelectedRepoFullName] = useState('');
  const [branches, setBranches] = useState<GitHubBranch[]>([]);
  const [selectedBranch, setSelectedBranch] = useState('main');
  const [connectedRepo, setConnectedRepo] = useState<ConnectedRepoState | null>(null);
  const [recentCommits, setRecentCommits] = useState<GitHubCommit[]>([]);
  const [commitMessage, setCommitMessage] = useState('');
  const [isLoadingGh, setIsLoadingGh] = useState(false);
  const [isPulling, setIsPulling] = useState(false);
  const [isPushing, setIsPushing] = useState(false);
  const [isGeneratingCommitMsg, setIsGeneratingCommitMsg] = useState(false);
  const [newRepoModalOpen, setNewRepoModalOpen] = useState(false);
  const [newBranchModalOpen, setNewBranchModalOpen] = useState(false);

  const isGitHubAuthed = githubAuthMode === 'oauth' || Boolean(githubToken);

  // Notifikasi toast
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const pushToast = (toast: Omit<ToastItem, 'id'>): void => {
    const id = `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 5500);
  };

  const changes = useMemo(() => getFileChanges(files), [files]);
  const activeFile = useMemo(
    () => files.find((f) => f.path === activeFilePath && !f.deleted) || null,
    [files, activeFilePath]
  );
  const totalWorkspaceFiles = useMemo(
    () => files.filter((f) => !f.deleted).length,
    [files]
  );

  // Hitung pemakaian context token live (hingga 1.000.000 token)
  const contextUsage = useMemo(
    () => computeContextUsage(config, messages, chatInput, files, attachedPaths),
    [config, messages, chatInput, files, attachedPaths]
  );

  // Live payload preview hanya dihitung saat tab Pengaturan OpenRouter dibuka agar mengetik tetap ringan
  const livePayloadBuild = useMemo(
    () =>
      settingsOpen && settingsTab === 'openrouter'
        ? buildOpenRouterPayload(
            config,
            messages,
            chatInput || 'Contoh pesan pengguna',
            files,
            attachedPaths
          )
        : { payload: {}, customHeaders: {} },
    [settingsOpen, settingsTab, config, messages, chatInput, files, attachedPaths]
  );

  const activeProviderId = useMemo(() => {
    if (config.activeProviderId && providers.some((p) => p.id === config.activeProviderId)) {
      return config.activeProviderId;
    }
    return providers[0]?.id || 'prov-openrouter';
  }, [config.activeProviderId, providers]);

  const isSecretReady = (secretName?: string): boolean =>
    Boolean(secretName && configuredSecrets.includes(secretName));

  const activeConfigHasAuth =
    Boolean(config.apiKey.trim()) ||
    Boolean(config.hasSheetApiKey) ||
    isSecretReady(config.secretEnvName);

  const applyActiveProviderToConfig = (prov: AIProviderConfig): void => {
    setConfig((prev) => ({
      ...prev,
      activeProviderId: prov.id,
      providerName: prov.name,
      hasSheetApiKey: Boolean(prov.hasSheetApiKey) && !prov.clearSheetApiKey,
      sheetApiKeyMask: prov.clearSheetApiKey ? undefined : prov.sheetApiKeyMask,
      secretEnvName: prov.secretEnvName,
      apiKey: prov.apiKey,
      endpoint: buildChatEndpointFromBase(prov.baseUrl),
      model: prov.model || prev.model,
    }));
    setKeyInfo(prov.keyInfo || null);
    setModels(prov.models || []);
  };

  const handleSelectProvider = (providerId: string): void => {
    const target = providers.find((p) => p.id === providerId);
    if (!target) return;
    applyActiveProviderToConfig(target);
    pushToast({
      type: 'info',
      title: `Provider aktif: ${target.name}`,
      detail: target.model ? `Model: ${target.model}` : target.baseUrl,
    });
  };

  const handleSaveProvider = (saved: AIProviderConfig, setAsActive: boolean): void => {
    setProviders((prev) => {
      const idx = prev.findIndex((p) => p.id === saved.id);
      if (idx === -1) return [...prev, saved];
      const next = [...prev];
      next[idx] = saved;
      return next;
    });
    if (setAsActive || saved.id === activeProviderId) {
      applyActiveProviderToConfig(saved);
    }
    if (isAdmin && globalSheetsStatus.configured) {
      setHasUnsavedSheetChanges(true);
    }
    pushToast({
      type: 'success',
      title: `Provider ${saved.name} diperbarui`,
      detail:
        isAdmin && globalSheetsStatus.configured
          ? 'Klik "Simpan ke Sheet" di Pengaturan agar tersimpan ke tab Providers Google Sheet.'
          : saved.models.length > 0
          ? `${saved.models.length} model siap digunakan.`
          : saved.baseUrl,
    });
  };

  const handleDeleteProvider = (providerId: string): void => {
    if (providers.length <= 1) return;
    const target = providers.find((p) => p.id === providerId);
    const remaining = providers.filter((p) => p.id !== providerId);
    setProviders(remaining);
    if (activeProviderId === providerId && remaining[0]) {
      applyActiveProviderToConfig(remaining[0]);
    }
    if (isAdmin && globalSheetsStatus.configured) {
      setHasUnsavedSheetChanges(true);
    }
    if (target) {
      pushToast({
        type: 'info',
        title: `Provider ${target.name} dihapus`,
        detail:
          isAdmin && globalSheetsStatus.configured
            ? 'Klik "Simpan ke Sheet" untuk memperbarui tab Providers.'
            : undefined,
      });
    }
  };

  const handleTestProviderRow = async (providerId: string): Promise<void> => {
    const target = providers.find((p) => p.id === providerId);
    if (!target) return;
    const hasSheetKey = Boolean(target.hasSheetApiKey) && !target.clearSheetApiKey;
    if (!target.apiKey.trim() && !hasSheetKey && !isSecretReady(target.secretEnvName)) return;
    setTestingProviderId(providerId);
    try {
      const result = await testProviderConnection(
        target.baseUrl,
        target.apiKey.trim(),
        target.secretEnvName,
        hasSheetKey ? target.id : undefined
      );
      const nextModel = target.model.trim() || result.models[0]?.id || '';
      const updated: AIProviderConfig = {
        ...target,
        model: nextModel,
        models: result.models,
        keyInfo: result.keyInfo,
        lastTestOk: true,
        lastTestError: undefined,
      };
      setProviders((prev) => prev.map((p) => (p.id === providerId ? updated : p)));
      if (providerId === activeProviderId) {
        applyActiveProviderToConfig(updated);
      }
      pushToast({
        type: 'success',
        title: `Koneksi ${target.name} berhasil`,
        detail:
          result.models.length > 0
            ? `${result.models.length} model dimuat ke dropdown.`
            : 'Siap menerima chat.',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Periksa Base URL dan API Key.';
      setProviders((prev) =>
        prev.map((p) =>
          p.id === providerId ? { ...p, lastTestOk: false, lastTestError: msg } : p
        )
      );
      pushToast({
        type: 'error',
        title: `Tes koneksi ${target.name} gagal`,
        detail: msg,
      });
    } finally {
      setTestingProviderId(null);
    }
  };

  const handleUpdateConfig = (patch: Partial<OpenRouterConfig>): void => {
    setConfig((prev) => ({ ...prev, ...patch }));
    if (patch.apiKey !== undefined) {
      setKeyInfo(null);
    }
    if (
      patch.apiKey !== undefined ||
      patch.model !== undefined ||
      patch.endpoint !== undefined
    ) {
      if (isAdmin && globalSheetsStatus.configured) {
        setHasUnsavedSheetChanges(true);
      }
      setProviders((prev) =>
        prev.map((p) => {
          if (p.id !== activeProviderId) return p;
          return {
            ...p,
            apiKey: patch.apiKey !== undefined ? patch.apiKey : p.apiKey,
            model: patch.model !== undefined ? patch.model : p.model,
            baseUrl:
              patch.endpoint !== undefined ? normalizeBaseUrlClient(patch.endpoint) : p.baseUrl,
            keyInfo: patch.apiKey !== undefined ? null : p.keyInfo,
            lastTestOk: patch.apiKey !== undefined ? undefined : p.lastTestOk,
          };
        })
      );
    }
  };

  const handleValidateKey = async (): Promise<void> => {
    const trimmedKey = config.apiKey.trim();
    const secretName = config.secretEnvName;
    if (!trimmedKey && !config.hasSheetApiKey && !isSecretReady(secretName)) return;
    const activeProv = providers.find((p) => p.id === activeProviderId);
    const baseUrl = activeProv?.baseUrl || normalizeBaseUrlClient(config.endpoint);
    const provName = activeProv?.name || config.providerName || 'Provider';

    setIsValidatingKey(true);
    setIsLoadingModels(true);
    try {
      const result = await testProviderConnection(
        baseUrl,
        trimmedKey,
        secretName,
        config.hasSheetApiKey ? activeProviderId : undefined
      );
      const nextModel = config.model.trim() || result.models[0]?.id || '';
      setKeyInfo(result.keyInfo);
      if (result.models.length > 0) {
        setModels(result.models);
      }
      if (nextModel !== config.model) {
        setConfig((prev) => ({ ...prev, model: nextModel }));
      }
      setProviders((prev) =>
        prev.map((p) =>
          p.id === activeProviderId
            ? {
                ...p,
                apiKey: trimmedKey,
                model: nextModel,
                models: result.models.length > 0 ? result.models : p.models,
                keyInfo: result.keyInfo,
                lastTestOk: true,
                lastTestError: undefined,
              }
            : p
        )
      );
      pushToast({
        type: 'success',
        title: `Koneksi ${provName} berhasil`,
        detail:
          result.models.length > 0
            ? `${result.models.length} model teks dimuat ke dropdown.${result.keyInfo.label ? ` (${result.keyInfo.label})` : ''}`
            : result.keyInfo.label
            ? `Label: ${result.keyInfo.label}`
            : 'Siap menerima payload chat.',
      });
    } catch (err) {
      setKeyInfo(null);
      const msg = err instanceof Error ? err.message : 'Periksa kembali Base URL dan API Key Anda.';
      setProviders((prev) =>
        prev.map((p) =>
          p.id === activeProviderId ? { ...p, lastTestOk: false, lastTestError: msg } : p
        )
      );
      pushToast({
        type: 'error',
        title: `Tes koneksi ${provName} gagal`,
        detail: msg,
      });
    } finally {
      setIsValidatingKey(false);
      setIsLoadingModels(false);
    }
  };

  const handleLoadModels = async (): Promise<void> => {
    const activeProv = providers.find((p) => p.id === activeProviderId);
    const baseUrl = activeProv?.baseUrl || normalizeBaseUrlClient(config.endpoint);
    const provName = activeProv?.name || config.providerName || 'Provider';
    setIsLoadingModels(true);
    try {
      const loaded =
        baseUrl.includes('openrouter.ai') && !config.secretEnvName && !config.hasSheetApiKey
          ? await fetchOpenRouterModels(config.apiKey)
          : await fetchProviderModels(
              baseUrl,
              config.apiKey,
              config.secretEnvName,
              config.hasSheetApiKey ? activeProviderId : undefined
            );
      setModels(loaded);
      setProviders((prev) =>
        prev.map((p) => (p.id === activeProviderId ? { ...p, models: loaded } : p))
      );
      pushToast({
        type: 'success',
        title: `${loaded.length} model ${provName} dimuat`,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal memuat model',
        detail: err instanceof Error ? err.message : 'Coba lagi beberapa saat.',
      });
    } finally {
      setIsLoadingModels(false);
    }
  };

  useEffect(() => {
    const activeProv = providers.find((p) => p.id === activeProviderId);
    const isOpenRouter = (activeProv?.baseUrl || config.endpoint).includes('openrouter.ai');
    if (
      settingsOpen &&
      settingsTab === 'openrouter' &&
      models.length === 0 &&
      !isLoadingModels &&
      (isOpenRouter ||
        Boolean(config.apiKey.trim()) ||
        Boolean(config.hasSheetApiKey) ||
        isSecretReady(config.secretEnvName))
    ) {
      setIsLoadingModels(true);
      const req =
        isOpenRouter && !config.secretEnvName && !config.hasSheetApiKey
          ? fetchOpenRouterModels(config.apiKey)
          : fetchProviderModels(
              activeProv?.baseUrl || config.endpoint,
              config.apiKey,
              config.secretEnvName,
              config.hasSheetApiKey ? activeProviderId : undefined
            );
      req
        .then((loaded) => {
          if (loaded.length > 0) {
            setModels(loaded);
            setProviders((prev) =>
              prev.map((p) => (p.id === activeProviderId ? { ...p, models: loaded } : p))
            );
          }
        })
        .catch(() => {})
        .finally(() => {
          setIsLoadingModels(false);
        });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsOpen, settingsTab, activeProviderId]);

  // ---------------- File Operations ----------------

  const handleSelectFile = (path: string): void => {
    setActiveFilePath(path);
    setPreviewEdit(null);
    setRightTab('editor');
    setEditorOpen(true);
    if (window.innerWidth < 1024) {
      setSidebarOpen(false);
    }
  };

  const handleSelectDiffFile = (path: string): void => {
    setActiveFilePath(path);
    setPreviewEdit(null);
    setRightTab('diff');
    setEditorOpen(true);
  };

  const handleToggleAttach = (path: string): void => {
    setAttachedPaths((prev) =>
      prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path]
    );
  };

  const handleAttachAllFiles = (): void => {
    const activeFiles = files.filter((f) => !f.deleted);
    const smartFiles = activeFiles.filter((f) => !isHeavyOrBoilerplateFile(f.path, f.content));
    const chosen = smartFiles.length > 0 ? smartFiles : activeFiles;
    const chosenPaths = chosen.map((f) => f.path);
    const skippedCount = activeFiles.length - chosenPaths.length;

    setAttachedPaths(chosenPaths);

    const nextUsage = computeContextUsage(config, messages, chatInput, files, chosenPaths);
    if (nextUsage.totalTokens > 90_000) {
      pushToast({
        type: 'info',
        title: `${chosenPaths.length} file dilampirkan (~${formatTokenCount(nextUsage.totalTokens)} token)`,
        detail:
          'Payload cukup besar untuk model :free. Anda bisa beralih ke Mode Sandbox Ringan agar AI membaca file seperlunya saja.',
      });
    } else {
      pushToast({
        type: 'info',
        title: `${chosenPaths.length} file kode dilampirkan`,
        detail:
          skippedCount > 0
            ? `${skippedCount} file aset/boilerplate besar dilewati otomatis (tetap terindeks di Sandbox).`
            : undefined,
      });
    }
  };

  const handleActivateLightweightSandbox = (): void => {
    const activeTarget =
      activeFilePath && files.some((f) => f.path === activeFilePath && !f.deleted)
        ? [activeFilePath]
        : [];
    setAttachedPaths(activeTarget);
    setConfig((prev) => ({
      ...prev,
      autoIncludeWorkspaceContext: true,
      sandboxIndexMode: true,
    }));
    pushToast({
      type: 'success',
      title: 'Mode Sandbox Ringan aktif',
      detail:
        activeTarget.length > 0
          ? `Semua ${totalWorkspaceFiles} file tetap terindeks; hanya ${activeTarget[0]} yang dikirim penuh.`
          : `Semua ${totalWorkspaceFiles} file terindeks ringan — AI akan membaca isi file seperlunya.`,
    });
  };

  const handleClearAttachedFiles = (): void => {
    setAttachedPaths([]);
  };

  const handleCreateFile = (path: string): void => {
    if (files.some((f) => f.path === path && !f.deleted)) {
      setActiveFilePath(path);
      setRightTab('editor');
      return;
    }
    setFiles((prev) => {
      const existingIdx = prev.findIndex((f) => f.path === path);
      if (existingIdx !== -1) {
        const next = [...prev];
        next[existingIdx] = { ...next[existingIdx], content: '', deleted: false };
        return next;
      }
      return [...prev, { path, content: '', baseContent: null }];
    });
    setActiveFilePath(path);
    setAttachedPaths((prev) => (prev.includes(path) ? prev : [...prev, path]));
    setRightTab('editor');
    setEditorOpen(true);
  };

  const handleUpdateFileContent = (path: string, content: string): void => {
    setFiles((prev) => prev.map((f) => (f.path === path ? { ...f, content } : f)));
  };

  const handleDeleteFile = (path: string): void => {
    setFiles((prev) => {
      const target = prev.find((f) => f.path === path);
      if (!target) return prev;
      if (target.baseContent === null) {
        return prev.filter((f) => f.path !== path);
      }
      return prev.map((f) => (f.path === path ? { ...f, deleted: true } : f));
    });
    setAttachedPaths((prev) => prev.filter((p) => p !== path));
    if (activeFilePath === path) {
      setActiveFilePath(null);
    }
  };

  const handleRevertFile = (path: string): void => {
    setFiles((prev) => {
      const target = prev.find((f) => f.path === path);
      if (!target) return prev;
      if (target.baseContent === null) {
        return prev.filter((f) => f.path !== path);
      }
      return prev.map((f) =>
        f.path === path ? { ...f, content: f.baseContent ?? '', deleted: false } : f
      );
    });
    pushToast({ type: 'info', title: `Perubahan pada ${path} dibatalkan` });
  };

  const applyEditToWorkspace = (edit: ProposedFileEdit): void => {
    if (edit.action === 'delete') {
      handleDeleteFile(edit.path);
      return;
    }
    setFiles((prev) => {
      const idx = prev.findIndex((f) => f.path === edit.path);
      if (idx === -1) {
        return [...prev, { path: edit.path, content: edit.content, baseContent: null }];
      }
      const next = [...prev];
      next[idx] = { ...next[idx], content: edit.content, deleted: false };
      return next;
    });
    setActiveFilePath(edit.path);
  };

  const handleApplyProposedEdit = (messageId: string, edit: ProposedFileEdit): void => {
    applyEditToWorkspace(edit);
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId
          ? {
              ...m,
              proposedEdits: m.proposedEdits?.map((e) =>
                e.id === edit.id ? { ...e, applied: true } : e
              ),
            }
          : m
      )
    );
    if (previewEdit?.id === edit.id) {
      setPreviewEdit(null);
    }
    setRightTab('diff');
    pushToast({
      type: 'success',
      title: `Diterapkan ke ${edit.path}`,
      detail: 'Tinjau Diff lalu Push lewat Pengaturan GitHub saat siap.',
    });
  };

  const handleApplyAllEdits = (messageId: string, edits: ProposedFileEdit[]): void => {
    const pending = edits.filter((e) => !e.applied);
    for (const edit of pending) {
      applyEditToWorkspace(edit);
    }
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId
          ? {
              ...m,
              proposedEdits: m.proposedEdits?.map((e) => ({ ...e, applied: true })),
            }
          : m
      )
    );
    setPreviewEdit(null);
    pushToast({
      type: 'success',
      title: `${pending.length} file berhasil diterapkan`,
    });
  };

  const handlePreviewProposedEdit = (edit: ProposedFileEdit): void => {
    setActiveFilePath(edit.path);
    setPreviewEdit(edit);
    setRightTab('diff');
    setEditorOpen(true);
  };

  // ---------------- Chat Send via OpenRouter Payload ----------------

  const handleSendMessage = async (
    overrideText?: string,
    baseHistory?: ChatMessage[],
    overrideAttachedPaths?: string[]
  ): Promise<void> => {
    const text = (overrideText ?? chatInput).trim();
    if (!text || isStreaming) return;

    if (!activeConfigHasAuth) {
      openSettings('openrouter');
      pushToast({
        type: 'info',
        title: `API Key ${config.providerName || 'Provider'} diperlukan`,
        detail: 'Isi API Key di Pengaturan lalu klik Simpan ke Sheet, atau tambahkan di Google Sheet global.',
      });
      return;
    }

    const historySnapshot = baseHistory ?? [...messages];
    const effectiveAttached = overrideAttachedPaths ?? attachedPaths;

    const built = buildOpenRouterPayload(
      config,
      historySnapshot,
      text,
      files,
      effectiveAttached
    );
    if (built.error) {
      openSettings('openrouter');
      pushToast({ type: 'error', title: 'Payload tidak valid', detail: built.error });
      return;
    }

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: text,
      createdAt: Date.now(),
      attachedFiles: config.autoIncludeWorkspaceContext ? [...effectiveAttached] : [],
    };

    const assistantId = `a-${Date.now()}`;
    const assistantMsg: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      reasoningContent: '',
      createdAt: Date.now(),
      model: String(built.payload.model || config.model),
      rawPayloadPreview: createCompactPayloadPreview(built.payload),
      retryPrompt: text,
    };

    setMessages([...historySnapshot, userMsg, assistantMsg]);
    if (overrideText === undefined) {
      setChatInput('');
    }
    setIsStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    const validWorkspacePaths = new Set(files.filter((f) => !f.deleted).map((f) => f.path));
    const sandboxReadSet = new Set<string>();
    let workingAttached = [...effectiveAttached];
    let currentPromptText = text;
    let currentBuilt = built;

    try {
      const maxRounds = config.sandboxIndexMode !== false && config.mode === 'builder' ? 4 : 1;
      let finalResult = null as Awaited<ReturnType<typeof sendOpenRouterPayload>> | null;

      for (let round = 0; round < maxRounds; round++) {
        if (round > 0) {
          currentBuilt = buildOpenRouterPayload(
            config,
            historySnapshot,
            currentPromptText,
            files,
            workingAttached
          );
          if (currentBuilt.error) {
            throw new Error(currentBuilt.error);
          }
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    content: '',
                    reasoningContent: '',
                    sandboxReadFiles: Array.from(sandboxReadSet),
                    rawPayloadPreview: createCompactPayloadPreview(currentBuilt.payload),
                  }
                : m
            )
          );
        }

        const result = await sendOpenRouterPayload(
          config.apiKey.trim(),
          config.endpoint,
          currentBuilt.payload,
          currentBuilt.customHeaders,
          {
            signal: controller.signal,
            onReasoning: (delta) => {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? { ...m, reasoningContent: (m.reasoningContent || '') + delta }
                    : m
                )
              );
            },
            onChunk: (delta) => {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId ? { ...m, content: m.content + delta } : m
                )
              );
            },
          },
          config.secretEnvName,
          activeProviderId
        );

        const proposedSoFar = extractProposedEdits(result.content);
        const requestedPaths =
          config.sandboxIndexMode !== false && config.mode === 'builder'
            ? extractReadFileRequests(result.content, validWorkspacePaths).filter(
                (p) => !workingAttached.includes(p)
              )
            : [];

        if (
          requestedPaths.length > 0 &&
          proposedSoFar.length === 0 &&
          round < maxRounds - 1
        ) {
          const limitedPaths = requestedPaths.slice(0, 6);
          for (const p of limitedPaths) {
            sandboxReadSet.add(p);
            if (!workingAttached.includes(p)) {
              workingAttached = [...workingAttached, p];
            }
          }
          currentPromptText = `${text}\n\n[Sistem Sandbox: Isi file yang Anda minta (${limitedPaths.join(', ')}) telah dimuat ke bagian "Isi file terlampir" di atas. Lanjutkan menjawab permintaan pengguna secara lengkap tanpa mengulangi tag <read_file> untuk file yang sama.]`;
          continue;
        }

        finalResult = result;
        break;
      }

      if (finalResult) {
        const { cleanContent, notes } = extractMemoryNotes(finalResult.content);
        const proposedEdits = extractProposedEdits(cleanContent);
        let newlySavedNotes: string[] = [];
        if (notes.length > 0 && normalizeMemoryLevel(config.contextMemoryLevel) === 3) {
          const existingLines = (config.projectMemory || '')
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean);
          const existingLower = new Set(existingLines.map((l) => l.toLowerCase()));
          const additions = notes
            .map((n) => (n.startsWith('-') ? n : `- ${n}`))
            .filter((line) => !existingLower.has(line.toLowerCase()));
          if (additions.length > 0) {
            newlySavedNotes = additions.map((a) => a.replace(/^- /, ''));
            const combined = [...existingLines, ...additions].join('\n').slice(-4000);
            setConfig((prev) => ({ ...prev, projectMemory: combined }));
          }
        }

        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  content: cleanContent,
                  reasoningContent: finalResult.reasoning || m.reasoningContent,
                  sandboxReadFiles: sandboxReadSet.size > 0 ? Array.from(sandboxReadSet) : undefined,
                  savedMemoryNotes: newlySavedNotes.length > 0 ? newlySavedNotes : undefined,
                  model: finalResult.model || m.model,
                  usage: finalResult.usage,
                  proposedEdits,
                }
              : m
          )
        );
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId && !m.content.trim()
              ? {
                  ...m,
                  error: true,
                  content: 'Respons dihentikan sebelum model mengirimkan jawaban.',
                }
              : m
          )
        );
        pushToast({ type: 'info', title: 'Streaming dihentikan' });
      } else {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  error: true,
                  content:
                    err instanceof Error
                      ? err.message
                      : 'Terjadi kesalahan saat mengirim payload ke OpenRouter.',
                }
              : m
          )
        );
      }
    } finally {
      abortRef.current = null;
      setIsStreaming(false);
    }
  };

  const handleStopStreaming = (): void => {
    abortRef.current?.abort();
  };

  const handleRetryMessage = (errorMessageId: string): void => {
    if (isStreaming) return;
    const errIdx = messages.findIndex((m) => m.id === errorMessageId);
    if (errIdx === -1) return;

    const errMsg = messages[errIdx];
    const prevUserMsg =
      errIdx > 0 && messages[errIdx - 1].role === 'user' ? messages[errIdx - 1] : null;
    const promptText = (errMsg.retryPrompt || prevUserMsg?.content || '').trim();
    if (!promptText) return;

    const retryAttached = prevUserMsg?.attachedFiles ?? attachedPaths;
    const cleanedHistory = prevUserMsg
      ? [...messages.slice(0, errIdx - 1), ...messages.slice(errIdx + 1)]
      : [...messages.slice(0, errIdx), ...messages.slice(errIdx + 1)];

    void handleSendMessage(promptText, cleanedHistory, retryAttached);
  };

  // ---------------- GitHub OAuth & PAT Actions ----------------

  const stopOAuthPolling = (): void => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const loadOAuthSessionAccount = async (silent = false): Promise<void> => {
    setIsLoadingGh(true);
    try {
      const user = await ghGetUser('');
      const repoList = await ghListRepos('');
      setGithubToken('');
      setGithubAuthMode('oauth');
      setGithubUser(user);
      setRepos(repoList);
      if (!silent) {
        pushToast({
          type: 'success',
          title: `Login GitHub berhasil (@${user.login})`,
          detail: `${repoList.length} repositori siap di-pull.`,
        });
      }
    } catch (err) {
      if (!silent) {
        pushToast({
          type: 'error',
          title: 'Gagal memuat akun GitHub OAuth',
          detail: err instanceof Error ? err.message : 'Coba login kembali.',
        });
      }
    } finally {
      setIsLoadingGh(false);
    }
  };

  // Muat status Secrets, GitHub OAuth, dan Database Google Sheets Global setelah login berhasil
  useEffect(() => {
    if (!appAuthenticated) return;
    let active = true;
    void refreshConfiguredSecrets();

    ghGetOAuthStatus()
      .then((status) => {
        if (!active) return;
        setOauthConfigured(status.configured);
        if (status.callbackUrl) {
          setOauthCallbackUrl(status.callbackUrl);
        }
        if (status.connected) {
          void loadOAuthSessionAccount(true);
        }
      })
      .catch(() => {});

    getGlobalSheetsStatus()
      .then((status) => {
        if (!active) return;
        setGlobalSheetsStatus(status);
        if (status.configured && !hasAutoLoadedSheetRef.current) {
          hasAutoLoadedSheetRef.current = true;
          void handleLoadSheet(true);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appAuthenticated]);

  // Listener postMessage popup OAuth dengan validasi exact origin & source
  useEffect(() => {
    const handleMessage = (event: MessageEvent): void => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      const data = event.data as { type?: string; error?: string } | undefined;
      if (data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopOAuthPolling();
        popupRef.current = null;
        setIsOAuthConnecting(false);
        void loadOAuthSessionAccount(false);
      } else if (data?.type === 'OAUTH_AUTH_ERROR') {
        stopOAuthPolling();
        popupRef.current = null;
        setIsOAuthConnecting(false);
        pushToast({
          type: 'error',
          title: 'Login GitHub OAuth gagal',
          detail: data.error || 'Persetujuan dibatalkan atau state kedaluwarsa.',
        });
      }
    };
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopOAuthPolling();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleStartGitHubOAuth = async (): Promise<void> => {
    setIsOAuthConnecting(true);
    try {
      const authUrl = await ghGetOAuthUrl();
      // Buka langsung URL authorize provider GitHub (bukan route container)
      const popup = window.open(authUrl, 'oauth_popup', 'width=600,height=720');
      if (!popup) {
        setIsOAuthConnecting(false);
        pushToast({
          type: 'error',
          title: 'Popup diblokir browser',
          detail: 'Izinkan popup untuk situs ini agar dapat login GitHub OAuth.',
        });
        return;
      }

      popupRef.current = popup;
      stopOAuthPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopOAuthPolling();
        popupRef.current = null;
        setIsOAuthConnecting(false);
        // Cek ulang status jika header COOP memutuskan window.opener
        try {
          const status = await ghGetOAuthStatus();
          if (status.connected) {
            await loadOAuthSessionAccount(false);
          }
        } catch {
          // Abaikan error transien saat popup ditutup manual
        }
      }, 500);
    } catch (err) {
      setIsOAuthConnecting(false);
      pushToast({
        type: 'error',
        title: 'OAuth belum siap',
        detail: err instanceof Error ? err.message : 'Periksa konfigurasi GITHUB_CLIENT_ID.',
      });
    }
  };

  const handleConnectGitHub = async (token: string): Promise<void> => {
    setIsLoadingGh(true);
    try {
      const user = await ghGetUser(token);
      const repoList = await ghListRepos(token);
      setGithubToken(token);
      setGithubAuthMode('pat');
      setGithubUser(user);
      setRepos(repoList);
      pushToast({
        type: 'success',
        title: `Terhubung ke GitHub sebagai @${user.login}`,
        detail: `${repoList.length} repositori siap di-pull (Token Manual).`,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal menghubungkan GitHub',
        detail: err instanceof Error ? err.message : 'Pastikan token memiliki izin repo.',
      });
    } finally {
      setIsLoadingGh(false);
    }
  };

  const handleDisconnectGitHub = async (): Promise<void> => {
    if (githubAuthMode === 'oauth') {
      try {
        await ghLogoutOAuth();
      } catch {
        // Abaikan error logout jaringan
      }
    }
    setGithubToken('');
    setGithubAuthMode(null);
    setGithubUser(null);
    setRepos([]);
    setSelectedRepoFullName('');
    setBranches([]);
    setConnectedRepo(null);
    setRecentCommits([]);
    pushToast({ type: 'info', title: 'Koneksi GitHub diputus' });
  };

  const handleRefreshRepos = async (): Promise<void> => {
    if (!isGitHubAuthed) return;
    setIsLoadingGh(true);
    try {
      const list = await ghListRepos(githubToken);
      setRepos(list);
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal memuat ulang repositori',
        detail: err instanceof Error ? err.message : '',
      });
    } finally {
      setIsLoadingGh(false);
    }
  };

  const loadBranchesAndStatus = async (
    token: string,
    owner: string,
    repo: string,
    defaultBranch: string
  ): Promise<void> => {
    setIsLoadingGh(true);
    try {
      const branchList = await ghListBranches(token, owner, repo);
      setBranches(branchList);
      const targetBranch =
        branchList.find((b) => b.name === defaultBranch)?.name ||
        branchList[0]?.name ||
        defaultBranch;
      setSelectedBranch(targetBranch);
      const status = await ghGetStatus(token, owner, repo, targetBranch);
      setRecentCommits(status.commits);
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal membaca branch repositori',
        detail: err instanceof Error ? err.message : '',
      });
    } finally {
      setIsLoadingGh(false);
    }
  };

  const handleSelectRepo = (fullName: string): void => {
    setSelectedRepoFullName(fullName);
    setConnectedRepo(null);
    setRecentCommits([]);
    if (!fullName || !isGitHubAuthed) return;
    const repoObj = repos.find((r) => r.fullName === fullName);
    const [owner, repo] = fullName.split('/');
    loadBranchesAndStatus(githubToken, owner, repo, repoObj?.defaultBranch || 'main');
  };

  const handleSelectBranch = async (branch: string): Promise<void> => {
    setSelectedBranch(branch);
    if (!isGitHubAuthed || !selectedRepoFullName) return;
    const [owner, repo] = selectedRepoFullName.split('/');
    try {
      const status = await ghGetStatus(githubToken, owner, repo, branch);
      setRecentCommits(status.commits);
      setConnectedRepo((prev) =>
        prev && prev.owner === owner && prev.repo === repo && prev.branch === branch
          ? { ...prev, remoteHeadSha: status.headSha }
          : prev
      );
    } catch {
      // Abaikan bila branch baru kosong
    }
  };

  const handlePull = async (): Promise<void> => {
    if (!isGitHubAuthed || !selectedRepoFullName || !selectedBranch) return;
    const [owner, repo] = selectedRepoFullName.split('/');
    setIsPulling(true);
    try {
      const pulled = await ghPullRepo(githubToken, owner, repo, selectedBranch);
      const pulledFiles: WorkspaceFile[] = pulled.files.map((f) => ({
        path: f.path,
        content: f.content,
        baseContent: f.content,
        sha: f.sha,
      }));
      setFiles(pulledFiles);
      const defaultPick =
        pulledFiles.find((f) => f.path === 'src/App.tsx')?.path ||
        pulledFiles.find((f) => f.path === 'README.md')?.path ||
        pulledFiles[0]?.path ||
        null;
      setActiveFilePath(defaultPick);
      setAttachedPaths(defaultPick ? [defaultPick] : []);
      setPreviewEdit(null);
      setConnectedRepo({
        owner,
        repo,
        branch: pulled.branch,
        commitSha: pulled.commitSha,
        treeSha: pulled.treeSha,
        lastSyncedAt: Date.now(),
        commitMessage: pulled.commitMessage,
        remoteHeadSha: pulled.commitSha,
        truncated: pulled.truncated,
        skippedCount: pulled.skippedCount,
      });

      const status = await ghGetStatus(githubToken, owner, repo, pulled.branch);
      setRecentCommits(status.commits);

      setRightTab('editor');
      setSettingsOpen(false);
      pushToast({
        type: 'success',
        title: `Pull berhasil: ${pulled.files.length} file`,
        detail: `${owner}/${repo}@${pulled.branch} (${pulled.commitSha.slice(0, 7)})`,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Pull dari GitHub gagal',
        detail: err instanceof Error ? err.message : 'Periksa branch dan izin token.',
      });
    } finally {
      setIsPulling(false);
    }
  };

  const handleCheckRemoteStatus = async (): Promise<void> => {
    if (!isGitHubAuthed || !selectedRepoFullName || !selectedBranch) return;
    const [owner, repo] = selectedRepoFullName.split('/');
    try {
      const status = await ghGetStatus(githubToken, owner, repo, selectedBranch);
      setRecentCommits(status.commits);
      setConnectedRepo((prev) =>
        prev ? { ...prev, remoteHeadSha: status.headSha } : prev
      );
      const ahead =
        connectedRepo && status.headSha && status.headSha !== connectedRepo.commitSha;
      pushToast({
        type: ahead ? 'info' : 'success',
        title: ahead ? 'Ada commit baru di remote' : 'Branch sudah paling mutakhir',
        detail: `HEAD remote: ${status.headSha.slice(0, 7)}`,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal memeriksa remote',
        detail: err instanceof Error ? err.message : '',
      });
    }
  };

  const handlePush = async (): Promise<void> => {
    if (!isGitHubAuthed || !connectedRepo || changes.length === 0 || !commitMessage.trim()) return;
    setIsPushing(true);
    try {
      const pushChanges = changes.map((c) => {
        const fileObj = files.find((f) => f.path === c.path);
        return {
          path: c.path,
          action: c.status === 'deleted' ? ('delete' as const) : ('upsert' as const),
          content: c.status === 'deleted' ? undefined : fileObj?.content ?? '',
        };
      });

      const res = await ghPushRepo(githubToken, {
        owner: connectedRepo.owner,
        repo: connectedRepo.repo,
        branch: connectedRepo.branch,
        baseCommitSha: connectedRepo.commitSha,
        commitMessage: commitMessage.trim(),
        changes: pushChanges,
      });

      setFiles((prev) =>
        prev
          .filter((f) => !f.deleted)
          .map((f) => ({
            ...f,
            baseContent: f.content,
            sha: res.syncedFileShas[f.path] || f.sha,
          }))
      );
      setConnectedRepo((prev) =>
        prev
          ? {
              ...prev,
              commitSha: res.commitSha,
              remoteHeadSha: res.commitSha,
              treeSha: res.treeSha,
              commitMessage: commitMessage.trim(),
              lastSyncedAt: Date.now(),
            }
          : prev
      );
      setCommitMessage('');

      const status = await ghGetStatus(
        githubToken,
        connectedRepo.owner,
        connectedRepo.repo,
        connectedRepo.branch
      );
      setRecentCommits(status.commits);

      pushToast({
        type: 'success',
        title: `Push berhasil (${res.shortSha})`,
        detail: `${res.changedCount} file dikirim ke ${connectedRepo.branch}.`,
        linkUrl: res.commitUrl,
        linkLabel: 'Lihat commit',
      });
    } catch (err) {
      const status = (err as { status?: number } | null)?.status;
      const isConflict = status === 409;
      pushToast({
        type: 'error',
        title: isConflict ? 'Konflik dengan remote branch' : 'Push ke GitHub gagal',
        detail: isConflict
          ? 'Remote branch sudah punya commit baru — klik Pull untuk sinkronkan terlebih dahulu.'
          : err instanceof Error
          ? err.message
          : 'Terjadi kesalahan saat push.',
      });
    } finally {
      setIsPushing(false);
    }
  };

  const handleGenerateCommitMessage = async (): Promise<void> => {
    if (!activeConfigHasAuth || changes.length === 0) return;
    setIsGeneratingCommitMsg(true);
    try {
      const summaryLines = changes
        .map((c) => `${c.status.toUpperCase()} ${c.path} (+${c.additions} -${c.deletions})`)
        .join('\n');
      const payload = {
        model: config.model || 'google/gemini-2.5-flash',
        temperature: 0.2,
        max_tokens: 120,
        stream: false,
        messages: [
          {
            role: 'system',
            content:
              'Buat satu baris pesan commit Git bergaya Conventional Commits dalam bahasa Indonesia. Tanpa tanda kutip atau penjelasan tambahan.',
          },
          { role: 'user', content: `Ringkasan perubahan:\n${summaryLines}` },
        ],
      };
      const result = await sendOpenRouterPayload(
        config.apiKey.trim(),
        config.endpoint,
        payload,
        {},
        { onChunk: () => {} },
        config.secretEnvName,
        activeProviderId
      );
      const cleaned = result.content.replace(/^["'`]+|["'`]+$/g, '').split('\n')[0].trim();
      if (cleaned) setCommitMessage(cleaned);
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal membuat draf commit',
        detail: err instanceof Error ? err.message : '',
      });
    } finally {
      setIsGeneratingCommitMsg(false);
    }
  };

  const handleCreateRepoSubmit = async (data: {
    name: string;
    description: string;
    private: boolean;
  }): Promise<void> => {
    if (!isGitHubAuthed) return;
    try {
      const newRepo = await ghCreateRepo(githubToken, data);
      setRepos((prev) => [newRepo, ...prev]);
      setSelectedRepoFullName(newRepo.fullName);
      setSelectedBranch(newRepo.defaultBranch);
      await loadBranchesAndStatus(githubToken, newRepo.owner, newRepo.name, newRepo.defaultBranch);
      pushToast({
        type: 'success',
        title: `Repositori ${newRepo.fullName} dibuat`,
        detail: 'Klik Pull dari GitHub untuk memuat branch awalnya.',
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal membuat repositori',
        detail: err instanceof Error ? err.message : '',
      });
    }
  };

  const handleCreateBranchSubmit = async (branchName: string): Promise<void> => {
    if (!isGitHubAuthed || !connectedRepo) return;
    try {
      const created = await ghCreateBranch(
        githubToken,
        connectedRepo.owner,
        connectedRepo.repo,
        branchName,
        connectedRepo.commitSha
      );
      setBranches((prev) => [...prev, created]);
      setSelectedBranch(created.name);
      setConnectedRepo((prev) => (prev ? { ...prev, branch: created.name } : prev));
      pushToast({
        type: 'success',
        title: `Branch ${created.name} berhasil dibuat`,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal membuat branch',
        detail: err instanceof Error ? err.message : '',
      });
    }
  };

  // ---------------- Login Pribadi & Global Google Sheets Actions ----------------

  const handleAppLogin = async (username: string, password: string): Promise<void> => {
    setAppAuthError('');
    setIsAppAuthSubmitting(true);
    try {
      const res = await appAuthLogin(username, password);
      setAppSessionToken(res.token);
      setAppAuthStorage(res.storage);
      setAppUser(res.user);
      setAppAuthHasUsers(true);
      setAppAuthenticated(true);
    } catch (err) {
      setAppAuthError(err instanceof Error ? err.message : 'Login gagal.');
    } finally {
      setIsAppAuthSubmitting(false);
    }
  };

  const handleAppRegister = async (
    username: string,
    name: string,
    password: string,
    confirmPassword: string
  ): Promise<void> => {
    setAppAuthError('');
    setIsAppAuthSubmitting(true);
    try {
      const res = await appAuthRegister(username, name, password, confirmPassword);
      setAppSessionToken(res.token);
      setAppAuthStorage(res.storage);
      setAppUser(res.user);
      setAppAuthHasUsers(true);
      setAppAuthenticated(true);
      pushToast({
        type: 'success',
        title: `Akun @${res.user.username} terdaftar`,
        detail:
          res.storage === 'sheets'
            ? 'Tersimpan di tab Users Google Sheets.'
            : 'Aktif pada sesi preview lokal.',
      });
    } catch (err) {
      setAppAuthError(err instanceof Error ? err.message : 'Gagal mendaftarkan akun.');
    } finally {
      setIsAppAuthSubmitting(false);
    }
  };

  const handleAppLogout = async (): Promise<void> => {
    await appAuthLogout();
    hasAutoLoadedSheetRef.current = false;
    setAppAuthenticated(false);
    setAppUser(null);
    setSettingsOpen(false);
    setAppAuthError('');
    appAuthGetStatus()
      .then((s) => {
        setAppAuthStorage(s.storage);
        setAppAuthHasUsers(s.hasUsers);
        setAppAuthSheetError(s.sheetError || '');
        setAppAuthStatusError('');
      })
      .catch(() => {});
  };

  const isAdmin = appUser?.role === 'admin';

  const handleSaveSpreadsheetId = async (rawId: string): Promise<void> => {
    if (!isAdmin) return;
    setSheetsError('');
    setIsSavingSheetId(true);
    try {
      const nextStatus = await updateGlobalSpreadsheetId(rawId);
      setGlobalSheetsStatus(nextStatus);
      pushToast({
        type: 'success',
        title: 'ID Google Sheet disimpan',
        detail: nextStatus.configured
          ? `Terhubung ke ${nextStatus.spreadsheetId}. Memuat daftar provider...`
          : 'Lengkapi Secrets Service Account jika belum aktif.',
      });
      if (nextStatus.configured) {
        await handleLoadSheet(false);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan ID Google Sheet.';
      setSheetsError(msg);
      pushToast({ type: 'error', title: 'Gagal menyimpan ID Sheet', detail: msg });
    } finally {
      setIsSavingSheetId(false);
    }
  };

  const handleRefreshSheetsStatus = async (): Promise<void> => {
    setSheetsError('');
    try {
      const status = await getGlobalSheetsStatus();
      setGlobalSheetsStatus(status);
      if (status.configured) {
        pushToast({ type: 'success', title: 'Google Sheets global terdeteksi!' });
      }
    } catch (err) {
      setSheetsError(err instanceof Error ? err.message : 'Gagal memeriksa status Secrets.');
    }
  };

  const handleLoadSheet = async (silent = false): Promise<void> => {
    setSheetsError('');
    setIsSheetsBusy(true);
    setSheetsBusyAction('load');
    try {
      const loaded = await loadGlobalProvidersFromSheet();
      setActiveSheetMeta({
        spreadsheetId: loaded.metadata.spreadsheetId,
        title: loaded.metadata.title,
        tabName: loaded.metadata.tabName,
        rowCount: loaded.providers.length,
      });
      if (loaded.providers.length === 0) {
        if (!silent) {
          pushToast({
            type: 'info',
            title: 'Sheet global masih kosong',
            detail: `Tab "${loaded.metadata.tabName}" belum memiliki baris provider HTTPS.`,
          });
        }
        return;
      }

      // Pertahankan API Key in-memory untuk provider yang cocok berdasarkan ID atau Base URL
      const mergedProviders: AIProviderConfig[] = loaded.providers.map((row) => {
        const existing =
          providers.find((p) => p.id === row.id) ||
          providers.find(
            (p) =>
              normalizeBaseUrlClient(p.baseUrl) === normalizeBaseUrlClient(row.baseUrl)
          );
        return {
          id: row.id,
          name: row.name,
          baseUrl: row.baseUrl,
          apiKey: existing?.apiKey || '',
          hasSheetApiKey: row.hasSheetApiKey,
          sheetApiKeyMask: row.sheetApiKeyMask,
          sheetKeyEncrypted: row.sheetKeyEncrypted,
          sheetKeyIntegrity: row.sheetKeyIntegrity,
          clearSheetApiKey: false,
          secretEnvName: row.secretEnvName,
          model: row.model,
          models: existing?.models || [],
          keyInfo: existing?.keyInfo || null,
          lastTestOk: existing?.lastTestOk,
        };
      });

      setProviders(mergedProviders);
      setHasUnsavedSheetChanges(false);
      const nextActive =
        mergedProviders.find((p) => p.id === loaded.activeProviderId) || mergedProviders[0];
      if (nextActive) {
        applyActiveProviderToConfig(nextActive);
      }

      const keyCount = mergedProviders.filter((p) => p.hasSheetApiKey).length;
      const plainCount = mergedProviders.filter((p) => p.sheetKeyIntegrity === 'plaintext').length;
      const badCount = mergedProviders.filter(
        (p) => p.sheetKeyIntegrity === 'mismatch' || p.sheetKeyIntegrity === 'decrypt_error'
      ).length;
      pushToast({
        type: badCount > 0 ? 'error' : 'success',
        title: `${mergedProviders.length} provider dimuat dari Sheet global`,
        detail:
          badCount > 0
            ? `${badCount} API Key gagal verifikasi/dekripsi — periksa kunci Secrets atau simpan ulang.`
            : plainCount > 0
            ? `${plainCount} key masih teks biasa — klik "Simpan ke Sheet" untuk enkripsi AES+SHA.`
            : `Tab "${loaded.metadata.tabName}" · ${keyCount} API Key terverifikasi AES+SHA.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memuat dari Google Sheet global.';
      setSheetsError(msg);
      if (!silent) {
        pushToast({ type: 'error', title: 'Gagal memuat Sheet global', detail: msg });
      }
    } finally {
      setIsSheetsBusy(false);
      setSheetsBusyAction(null);
    }
  };

  const handleRequestSaveSheet = async (): Promise<void> => {
    setSheetsError('');
    setIsSheetsBusy(true);
    setSheetsBusyAction('save');
    try {
      const meta = await getGlobalSheetMetadata();
      setConfirmSaveSheet({
        spreadsheetId: meta.spreadsheetId,
        title: meta.title,
        tabName: meta.tabName,
        existingRowCount: meta.existingRowCount,
        newRowCount: providers.length,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memeriksa metadata Google Sheet.';
      setSheetsError(msg);
      pushToast({ type: 'error', title: 'Gagal memeriksa Sheet global', detail: msg });
    } finally {
      setIsSheetsBusy(false);
      setSheetsBusyAction(null);
    }
  };

  const handleConfirmSaveSheet = async (): Promise<void> => {
    const target = confirmSaveSheet;
    setConfirmSaveSheet(null);
    if (!target) return;

    setSheetsError('');
    setIsSheetsBusy(true);
    setSheetsBusyAction('save');
    try {
      const saved = await saveGlobalProvidersToSheet(providers, activeProviderId);
      setActiveSheetMeta({
        spreadsheetId: saved.spreadsheetId,
        title: saved.title,
        tabName: saved.tabName,
        rowCount: saved.updatedRows,
      });

      // Bersihkan input inline setelah tersimpan ke Sheet dan tampilkan badge ter-masking
      const updatedProviders = providers.map((p) => {
        const meta = saved.savedKeyMeta[p.id];
        if (!meta) return p;
        return {
          ...p,
          apiKey: '',
          hasSheetApiKey: meta.hasSheetApiKey,
          sheetApiKeyMask: meta.sheetApiKeyMask,
          sheetKeyEncrypted: meta.sheetKeyEncrypted,
          sheetKeyIntegrity: meta.sheetKeyIntegrity,
          clearSheetApiKey: false,
        };
      });
      setProviders(updatedProviders);
      setHasUnsavedSheetChanges(false);
      const activeMeta = saved.savedKeyMeta[activeProviderId];
      if (activeMeta) {
        setConfig((prev) => ({
          ...prev,
          apiKey: '',
          hasSheetApiKey: activeMeta.hasSheetApiKey,
          sheetApiKeyMask: activeMeta.sheetApiKeyMask,
        }));
      }

      pushToast({
        type: 'success',
        title: `${saved.updatedRows} provider disimpan ke Sheet global`,
        detail: `Tab "${saved.tabName}" diperbarui (AES-256-GCM + Salt & hash SHA-256+Salt).`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan ke Google Sheet global.';
      setSheetsError(msg);
      pushToast({ type: 'error', title: 'Gagal menyimpan Sheet global', detail: msg });
    } finally {
      setIsSheetsBusy(false);
      setSheetsBusyAction(null);
    }
  };

  if (appAuthChecking) {
    return (
      <div className="openrouter-canvas-bg flex h-screen items-center justify-center text-[13.5px] text-slate-500 dark:text-slate-400">
        Memeriksa sesi keamanan...
      </div>
    );
  }

  if (!appAuthenticated) {
    return (
      <LoginPage
        storage={appAuthStorage}
        defaultTab={appAuthHasUsers ? 'login' : 'register'}
        darkMode={darkMode}
        isSubmitting={isAppAuthSubmitting}
        error={appAuthError}
        sheetError={appAuthSheetError}
        statusError={appAuthStatusError}
        onClearError={() => setAppAuthError('')}
        onToggleTheme={() => setDarkMode((v) => !v)}
        onLogin={(username, pw) => void handleAppLogin(username, pw)}
        onRegister={(username, name, pw, confirm) =>
          void handleAppRegister(username, name, pw, confirm)
        }
      />
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-white text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Top Bar tunggal yang ringkas bergaya OpenRouter AI */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 dark:border-slate-800 dark:bg-slate-950">
        {/* Zone 1: Toggle sidebar + Brand mark */}
        <div className="flex shrink-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            title={sidebarOpen ? 'Tutup file & GitHub' : 'Buka file & GitHub'}
            className={`inline-flex h-9 w-9 items-center justify-center rounded-lg transition-colors ${
              sidebarOpen
                ? 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950 dark:text-indigo-300'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-indigo-950 dark:hover:text-indigo-200'
            }`}
          >
            <PanelLeft className="h-4 w-4" />
          </button>
          <div className="flex items-center gap-2 whitespace-nowrap">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-white">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-4 w-4"
                aria-hidden="true"
              >
                <path d="M5 12h6l4-6h4" />
                <path d="M11 12l4 6h4" />
                <circle cx="5" cy="12" r="1.5" />
                <circle cx="19" cy="6" r="1.5" />
                <circle cx="19" cy="18" r="1.5" />
              </svg>
            </span>
            <span className="font-display text-[15.5px] font-bold tracking-tight text-slate-900 dark:text-white">
              KodeSync Studio
            </span>
          </div>
        </div>

        {/* Zone 2: Model aktif & status repo ringkas */}
        <div className="hidden min-w-0 items-center gap-2.5 text-[12.5px] text-slate-500 md:flex dark:text-slate-400">
          <button
            type="button"
            onClick={() => openSettings('openrouter')}
            title="Ubah provider, model, atau payload AI"
            className="inline-flex min-w-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-200 dark:hover:bg-indigo-950 dark:hover:text-indigo-200 whitespace-nowrap"
          >
            {config.providerName && (
              <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                {config.providerName}
              </span>
            )}
            <span className="max-w-[200px] truncate font-mono text-[12px]">
              {config.model || 'Pilih model'}
            </span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          </button>
          {connectedRepo && (
            <>
              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                ·
              </span>
              <button
                type="button"
                onClick={() => openSettings('github')}
                className="inline-flex min-w-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-mono text-[12px] text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
              >
                <GitBranch className="h-3.5 w-3.5 shrink-0" />
                <span className="max-w-[180px] truncate">
                  {connectedRepo.repo}/{connectedRepo.branch}
                </span>
              </button>
            </>
          )}
        </div>

        {/* Zone 3: Drawer Kode + Tema + Pengaturan */}
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setEditorOpen((v) => !v)}
            title={editorOpen ? 'Tutup editor kode' : 'Buka editor kode & diff'}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              editorOpen
                ? 'bg-indigo-600 text-white hover:bg-indigo-700 dark:bg-indigo-600 dark:hover:bg-indigo-500'
                : 'border border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:border-indigo-500 dark:hover:bg-indigo-950 dark:hover:text-indigo-200'
            }`}
          >
            <Code2 className="h-3.5 w-3.5" />
            <span>Kode</span>
            {changes.length > 0 && (
              <span className="font-mono text-[11px] tabular-nums opacity-80">
                · {changes.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setDarkMode((v) => !v)}
            title={darkMode ? 'Mode Terang' : 'Mode Gelap'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
          >
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => openSettings('openrouter')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-indigo-700 dark:hover:bg-indigo-500 whitespace-nowrap shrink-0"
          >
            <Settings className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Pengaturan</span>
          </button>
          <button
            type="button"
            onClick={() => void handleAppLogout()}
            title={
              appUser
                ? `Keluar (@${appUser.username} · ${appUser.role === 'admin' ? 'Admin' : 'User'})`
                : 'Keluar'
            }
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:text-slate-400 dark:hover:bg-rose-950 dark:hover:text-rose-300"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main Workspace: Chat utama lapang ala Gemini + panel samping on-demand */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Left Drawer: Chat Baru, File Proyek & GitHub */}
        {sidebarOpen && (
          <>
            <div
              onClick={() => setSidebarOpen(false)}
              className="fixed inset-0 z-30 bg-slate-950/30 backdrop-blur-[1px] lg:hidden"
            />
            <div className="fixed inset-y-0 left-0 z-40 w-[268px] shrink-0 shadow-xl lg:static lg:z-auto lg:w-[260px] lg:shadow-none">
              <FileTreePanel
                files={files}
                changes={changes}
                activeFilePath={activeFilePath}
                attachedPaths={attachedPaths}
                onSelectFile={handleSelectFile}
                onToggleAttach={handleToggleAttach}
                onAttachAllFiles={handleAttachAllFiles}
                onClearAttachedFiles={handleClearAttachedFiles}
                onCreateFile={handleCreateFile}
                onDeleteFile={handleDeleteFile}
                githubUser={githubUser}
                connectedRepo={connectedRepo}
                isPulling={isPulling}
                onPull={() => void handlePull()}
                onNewChat={() => {
                  setMessages([]);
                  if (window.innerWidth < 1024) setSidebarOpen(false);
                }}
                onCloseDrawer={() => setSidebarOpen(false)}
                onOpenGitHubSettings={() => openSettings('github')}
              />
            </div>
          </>
        )}

        {/* Center Main View: Gemini-style Chat Canvas */}
        <ChatPanel
          messages={messages}
          inputValue={chatInput}
          onInputChange={setChatInput}
          onSendMessage={handleSendMessage}
          onRetryMessage={handleRetryMessage}
          onStopStreaming={handleStopStreaming}
          onClearChat={() => setMessages([])}
          isStreaming={isStreaming}
          config={config}
          configuredSecrets={configuredSecrets}
          models={models}
          contextUsage={contextUsage}
          totalWorkspaceFiles={totalWorkspaceFiles}
          attachedPaths={attachedPaths}
          onToggleAttach={handleToggleAttach}
          onClearAttachedFiles={handleClearAttachedFiles}
          onActivateLightweightSandbox={handleActivateLightweightSandbox}
          onSelectModel={(modelId) => handleUpdateConfig({ model: modelId })}
          onOpenFilesDrawer={() => setSidebarOpen(true)}
          onOpenSettingsTab={openSettings}
          onPreviewProposedEdit={handlePreviewProposedEdit}
          onApplyProposedEdit={handleApplyProposedEdit}
          onApplyAllEdits={handleApplyAllEdits}
        />

        {/* Right Drawer (on-demand): Editor & Diff */}
        {editorOpen && (
          <>
            <div
              onClick={() => setEditorOpen(false)}
              className="fixed inset-0 z-30 bg-slate-950/30 backdrop-blur-[1px] lg:hidden"
            />
            <div className="fixed inset-y-0 right-0 z-40 w-full max-w-xl shrink-0 shadow-xl lg:static lg:z-auto lg:w-[44%] lg:max-w-[640px] lg:shadow-none">
              <EditorAndDiffPanel
                activeTab={rightTab}
                onChangeTab={setRightTab}
                activeFile={activeFile}
                previewEdit={previewEdit}
                onClearPreviewEdit={() => setPreviewEdit(null)}
                onApplyPreviewEdit={(edit) => {
                  applyEditToWorkspace(edit);
                  setPreviewEdit(null);
                  pushToast({ type: 'success', title: `Perubahan diterapkan ke ${edit.path}` });
                }}
                isAttached={activeFilePath ? attachedPaths.includes(activeFilePath) : false}
                onToggleAttach={handleToggleAttach}
                onUpdateFileContent={handleUpdateFileContent}
                onRevertFile={handleRevertFile}
                onDeleteFile={handleDeleteFile}
                onClose={() => setEditorOpen(false)}
              />
            </div>
          </>
        )}
      </div>

      {/* Unified Application Settings Modal */}
      <SettingsModal
        open={settingsOpen}
        activeTab={settingsTab}
        onChangeTab={setSettingsTab}
        onClose={() => setSettingsOpen(false)}
        providers={providers}
        configuredSecrets={configuredSecrets}
        activeProviderId={activeProviderId}
        testingProviderId={testingProviderId}
        onSelectProvider={handleSelectProvider}
        onOpenAddProvider={() => {
          if (!isAdmin) return;
          setEditingProvider(null);
          setProviderModalOpen(true);
        }}
        onOpenEditProvider={(prov) => {
          if (!isAdmin) return;
          setEditingProvider(prov);
          setProviderModalOpen(true);
        }}
        onDeleteProvider={handleDeleteProvider}
        onTestProviderRow={(id) => void handleTestProviderRow(id)}
        userRole={isAdmin ? 'admin' : 'user'}
        globalSheetsStatus={globalSheetsStatus}
        activeSheetMeta={activeSheetMeta}
        sheetsError={sheetsError}
        isSheetsBusy={isSheetsBusy}
        isSavingSheetId={isSavingSheetId}
        sheetsBusyAction={sheetsBusyAction}
        onSaveSpreadsheetId={handleSaveSpreadsheetId}
        onRefreshSheetsStatus={() => void handleRefreshSheetsStatus()}
        onLoadSheet={() => void handleLoadSheet(false)}
        onRequestSaveSheet={() => void handleRequestSaveSheet()}
        hasUnsavedSheetChanges={hasUnsavedSheetChanges}
        config={config}
        onUpdateConfig={handleUpdateConfig}
        keyInfo={keyInfo}
        isValidatingKey={isValidatingKey}
        onValidateKey={handleValidateKey}
        models={models}
        isLoadingModels={isLoadingModels}
        onLoadModels={handleLoadModels}
        livePayloadPreview={livePayloadBuild.error ? null : livePayloadBuild.payload}
        livePayloadError={livePayloadBuild.error}
        contextUsage={contextUsage}
        totalWorkspaceFiles={totalWorkspaceFiles}
        attachedFileCount={attachedPaths.length}
        canSnapshotMemory={messages.some((m) => m.role === 'user')}
        onSnapshotMemory={() => {
          const summary = generateSessionMemorySummary(messages, files);
          if (!summary) return;
          setConfig((prev) => {
            const existing = (prev.projectMemory || '').trim();
            const merged = existing ? `${existing}\n${summary}` : summary;
            return { ...prev, projectMemory: merged.slice(-4000) };
          });
          pushToast({
            type: 'success',
            title: 'Ringkasan chat disimpan ke Memori Proyek',
          });
        }}
        onAttachAllFiles={handleAttachAllFiles}
        onClearAttachedFiles={handleClearAttachedFiles}
        githubUser={githubUser}
        githubAuthMode={githubAuthMode}
        oauthConfigured={oauthConfigured}
        oauthCallbackUrl={oauthCallbackUrl}
        isOAuthConnecting={isOAuthConnecting}
        repos={repos}
        selectedRepoFullName={selectedRepoFullName}
        branches={branches}
        selectedBranch={selectedBranch}
        connectedRepo={connectedRepo}
        recentCommits={recentCommits}
        changes={changes}
        isLoadingGh={isLoadingGh}
        isPulling={isPulling}
        isPushing={isPushing}
        isGeneratingCommitMsg={isGeneratingCommitMsg}
        commitMessage={commitMessage}
        onCommitMessageChange={setCommitMessage}
        onStartGitHubOAuth={() => void handleStartGitHubOAuth()}
        onConnectGitHub={handleConnectGitHub}
        onDisconnectGitHub={() => void handleDisconnectGitHub()}
        onSelectRepo={handleSelectRepo}
        onSelectBranch={handleSelectBranch}
        onRefreshRepos={handleRefreshRepos}
        onPull={handlePull}
        onPush={handlePush}
        onCheckRemoteStatus={handleCheckRemoteStatus}
        onGenerateCommitMessage={handleGenerateCommitMessage}
        onOpenNewRepoModal={() => setNewRepoModalOpen(true)}
        onOpenNewBranchModal={() => setNewBranchModalOpen(true)}
        onSelectDiffFile={handleSelectDiffFile}
        onRevertFile={handleRevertFile}
      />

      {/* Modal Tambah/Edit Provider Multi-Gateway (khusus Admin) */}
      {isAdmin && (
        <ProviderModal
          open={providerModalOpen}
          editingProvider={editingProvider}
          configuredSecrets={configuredSecrets}
          onClose={() => setProviderModalOpen(false)}
          onSave={handleSaveProvider}
        />
      )}

      {/* Modal Konfirmasi Simpan ke Google Sheets (Anti-overwrite tidak sengaja) */}
      {confirmSaveSheet && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Konfirmasi Simpan ke Google Sheets"
        >
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div>
              <h3 className="font-display text-[15.5px] font-semibold text-slate-900 dark:text-white">
                Konfirmasi Simpan ke Google Sheets
              </h3>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-slate-600 dark:text-slate-300">
                Isi tab <span className="font-mono font-semibold">{confirmSaveSheet.tabName}</span> pada spreadsheet{' '}
                <strong>{confirmSaveSheet.title}</strong> akan diganti dengan{' '}
                <strong>{confirmSaveSheet.newRowCount} baris provider</strong> terbaru.
              </p>
            </div>
            <div className="space-y-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[12px] text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
              <div>
                Spreadsheet ID:{' '}
                <span className="font-mono text-[11px]">{confirmSaveSheet.spreadsheetId}</span>
              </div>
              <div>
                Baris saat ini: <strong>{confirmSaveSheet.existingRowCount}</strong> → Baru:{' '}
                <strong>{confirmSaveSheet.newRowCount}</strong>
              </div>
              <div className="text-emerald-700 dark:text-emerald-300">
                Keamanan: API Key dienkripsi dengan <strong>AES-256-GCM + Salt</strong> acak per baris dan dilengkapi hash integritas <strong>SHA-256 + Salt</strong> di kolom <span className="font-mono">ApiKeyHash</span>.
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmSaveSheet(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-[12.5px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmSaveSheet()}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-[12.5px] font-medium text-white hover:bg-indigo-700 dark:hover:bg-indigo-500"
              >
                Konfirmasi Simpan
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modals GitHub */}
      <NewRepoModal
        open={newRepoModalOpen}
        onClose={() => setNewRepoModalOpen(false)}
        onSubmit={handleCreateRepoSubmit}
      />
      <NewBranchModal
        open={newBranchModalOpen}
        baseBranch={connectedRepo?.branch || selectedBranch}
        onClose={() => setNewBranchModalOpen(false)}
        onSubmit={handleCreateBranchSubmit}
      />

      {/* Toast Notifications */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-[60] flex w-full max-w-sm flex-col gap-2 px-4 sm:px-0">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`flex items-start justify-between gap-3 rounded-xl border px-3.5 py-3 shadow-lg ${
                t.type === 'success'
                  ? 'border-emerald-200 bg-white text-slate-900 dark:border-emerald-900/70 dark:bg-slate-900 dark:text-slate-100'
                  : t.type === 'error'
                  ? 'border-rose-200 bg-white text-slate-900 dark:border-rose-900/70 dark:bg-slate-900 dark:text-slate-100'
                  : 'border-slate-200 bg-white text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100'
              }`}
            >
              <div className="min-w-0 text-[12.5px]">
                <div className="font-semibold">{t.title}</div>
                {t.detail && (
                  <p className="mt-0.5 text-[12px] text-slate-500 dark:text-slate-400">
                    {t.detail}
                  </p>
                )}
                {t.linkUrl && (
                  <a
                    href={t.linkUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 inline-flex items-center gap-1 text-[12px] font-medium text-blue-600 hover:underline dark:text-blue-400"
                  >
                    {t.linkLabel || 'Buka tautan'}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
                className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
