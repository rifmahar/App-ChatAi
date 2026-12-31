/**
 * useProvidersAndSheets — mengelola Multi-Provider AI, pemilihan model, validasi
 * koneksi, Secrets terdeteksi, serta sinkronisasi dengan Database Google Sheets Global.
 *
 * Prinsip keamanan:
 * - API Key hanya disimpan di memori React saat aktif, TIDAK pernah di localStorage.
 * - Perubahan Admin otomatis disinkronkan lewat useAutoPersistProviders ke Google Sheet.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AIProviderConfig,
  OpenRouterConfig,
  OpenRouterKeyInfo,
  OpenRouterModel,
  SettingsTab,
} from '../types';
import {
  DEFAULT_OPENROUTER_CONFIG,
  DEFAULT_PROVIDERS,
} from '../data/starterWorkspace';
import {
  buildChatEndpointFromBase,
  fetchConfiguredSecretNames,
  fetchOpenRouterModels,
  fetchProviderModels,
  normalizeBaseUrlClient,
  normalizeMemoryLevel,
  normalizeServerTimeoutSec,
  testProviderConnection,
} from '../lib/api';
import {
  getGlobalSheetMetadata,
  getGlobalSheetsStatus,
  loadGlobalProvidersFromSheet,
  saveGlobalProvidersToSheet,
  updateGlobalSpreadsheetId,
  type GlobalSheetsStatus,
  type SavedKeyMeta,
} from '../lib/googleSheets';
import { useAutoPersistProviders } from './useAutoPersistProviders';
import type { SheetSaveTarget } from '../components/modals/ConfirmSaveSheetModal';
import type { PushToastFn } from './useToasts';

export interface UseProvidersAndSheetsOptions {
  appAuthenticated: boolean;
  isAdmin: boolean;
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  pushToast: PushToastFn;
}

export function useProvidersAndSheets({
  appAuthenticated,
  isAdmin,
  settingsOpen,
  settingsTab,
  pushToast,
}: UseProvidersAndSheetsOptions) {
  // State OpenRouter / Provider aktif (preferensi non-rahasia disimpan lokal; API Key hanya di memori React)
  const [config, setConfig] = useState<OpenRouterConfig>(() => {
    try {
      const raw = localStorage.getItem('kodesync-openrouter-prefs');
      if (!raw) return DEFAULT_OPENROUTER_CONFIG;
      const parsed = JSON.parse(raw) as Partial<OpenRouterConfig>;
      return {
        ...DEFAULT_OPENROUTER_CONFIG,
        ...parsed,
        contextMemoryLevel: normalizeMemoryLevel(parsed.contextMemoryLevel),
        serverTimeoutSec: normalizeServerTimeoutSec(parsed.serverTimeoutSec),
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
      // Kontrak keamanan (PRD §2): HANYA field non-rahasia yang boleh masuk localStorage.
      // Destructure di bawah adalah blacklist — bila field rahasia baru ditambahkan ke
      // OpenRouterConfig, wajib ikut di-strip di sini. Assertion DEV di bawah adalah
      // jaring pengaman terakhir agar kebocoran terlihat di console, bukan diam-diam.
      const {
        apiKey: _secretKey,
        hasSheetApiKey: _hasSheetKey,
        sheetApiKeyMask: _sheetMask,
        ...nonSecretPrefs
      } = config;
      const serialized = JSON.stringify(nonSecretPrefs);
      if (import.meta.env.DEV && /"apiKey"\s*:/.test(serialized)) {
        console.error(
          '[KodeSync][Keamanan] Field "apiKey" terdeteksi pada preferensi yang akan ' +
            'disimpan ke localStorage. Secret TIDAK boleh disimpan di sini — ' +
            'periksa stripping di efek persist "kodesync-openrouter-prefs".'
        );
      }
      localStorage.setItem('kodesync-openrouter-prefs', serialized);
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

  // Ref: akses nilai `providers` terbaru dari dalam callback yang di-memoize
  // (mencegah stale closure pada handleLoadSheet saat dipanggil dari effect/async lain).
  const providersRef = useRef(providers);
  useEffect(() => {
    providersRef.current = providers;
  }, [providers]);

  useEffect(() => {
    try {
      // Whitelist eksplisit (bukan blacklist): hanya metadata non-rahasia provider yang
      // diserialisasi. API Key, mask, dan metadata enkripsi Sheet tidak pernah menyentuh
      // localStorage. Assertion DEV di bawah menjaga whitelist tetap lengkap ke depan.
      const nonSecretProviders = providers.map(({ id, name, baseUrl, secretEnvName, model }) => ({
        id,
        name,
        baseUrl,
        secretEnvName,
        model,
      }));
      const serialized = JSON.stringify(nonSecretProviders);
      if (import.meta.env.DEV && /"apiKey"\s*:/.test(serialized)) {
        console.error(
          '[KodeSync][Keamanan] Field "apiKey" terdeteksi pada data provider yang akan ' +
            'disimpan ke localStorage. Whitelist di efek persist "kodesync-providers" tidak lengkap!'
        );
      }
      localStorage.setItem('kodesync-providers', serialized);
    } catch {
      // Abaikan jika storage tidak tersedia
    }
  }, [providers]);

  const [configuredSecrets, setConfiguredSecrets] = useState<string[]>([]);
  const refreshConfiguredSecrets = useCallback(async (): Promise<void> => {
    const names = await fetchConfiguredSecretNames();
    setConfiguredSecrets(names);
  }, []);

  // State Database Google Sheets Global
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
  const [confirmSaveSheet, setConfirmSaveSheet] = useState<SheetSaveTarget | null>(null);
  const [hasUnsavedSheetChanges, setHasUnsavedSheetChanges] = useState(false);
  const hasAutoLoadedSheetRef = useRef(false);

  const [providerModalOpen, setProviderModalOpen] = useState(false);
  const [editingProvider, setEditingProvider] = useState<AIProviderConfig | null>(null);
  const [testingProviderId, setTestingProviderId] = useState<string | null>(null);

  const [keyInfo, setKeyInfo] = useState<OpenRouterKeyInfo | null>(null);
  const [isValidatingKey, setIsValidatingKey] = useState(false);
  const [models, setModels] = useState<OpenRouterModel[]>([]);
  const [isLoadingModels, setIsLoadingModels] = useState(false);

  const activeProviderId = useMemo(() => {
    if (config.activeProviderId && providers.some((p) => p.id === config.activeProviderId)) {
      return config.activeProviderId;
    }
    return providers[0]?.id || 'prov-openrouter';
  }, [config.activeProviderId, providers]);

  const applySavedKeyMeta = useCallback(
    (savedKeyMeta: Record<string, SavedKeyMeta>): void => {
      setProviders((prev) =>
        prev.map((p) => {
          const meta = savedKeyMeta[p.id];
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
        })
      );
      const activeMeta = savedKeyMeta[activeProviderId];
      if (activeMeta) {
        setConfig((prev) => ({
          ...prev,
          apiKey: '',
          hasSheetApiKey: activeMeta.hasSheetApiKey,
          sheetApiKeyMask: activeMeta.sheetApiKeyMask,
        }));
      }
    },
    [activeProviderId]
  );

  const { syncBaseline } = useAutoPersistProviders({
    providers,
    activeProviderId,
    isAdmin,
    sheetsConfigured: globalSheetsStatus.configured,
    paused: !appAuthenticated || isSheetsBusy,
    delayMs: 1200,
    onSaved: setActiveSheetMeta,
    onError: setSheetsError,
    onChangePending: setHasUnsavedSheetChanges,
    onKeyMetaUpdated: applySavedKeyMeta,
    pushToast,
  });

  const isSecretReady = useCallback(
    (secretName?: string): boolean => Boolean(secretName && configuredSecrets.includes(secretName)),
    [configuredSecrets]
  );

  const activeConfigHasAuth =
    Boolean(config.apiKey.trim()) ||
    Boolean(config.hasSheetApiKey) ||
    isSecretReady(config.secretEnvName);

  const applyActiveProviderToConfig = useCallback((prov: AIProviderConfig): void => {
    let endpoint = '';
    try {
      endpoint = buildChatEndpointFromBase(prov.baseUrl);
    } catch (err) {
      pushToast({
        type: 'error',
        title: `Base URL "${prov.name}" belum lengkap`,
        detail:
          err instanceof Error
            ? err.message
            : 'Lengkapi Base URL provider sebelum menjadikannya provider aktif.',
      });
      return;
    }
    setConfig((prev) => ({
      ...prev,
      activeProviderId: prov.id,
      providerName: prov.name,
      hasSheetApiKey: Boolean(prov.hasSheetApiKey) && !prov.clearSheetApiKey,
      sheetApiKeyMask: prov.clearSheetApiKey ? undefined : prov.sheetApiKeyMask,
      secretEnvName: prov.secretEnvName,
      apiKey: prov.apiKey,
      endpoint,
      model: prov.model || prev.model,
    }));
    setKeyInfo(prov.keyInfo || null);
    setModels(prov.models || []);
  }, [pushToast]);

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
          ? 'Sedang menyinkronkan ke tab Providers Google Sheet...'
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
            ? 'Menyinkronkan perubahan ke tab Providers...'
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
    if (
      appAuthenticated &&
      settingsOpen &&
      (settingsTab === 'openrouter' || settingsTab === 'engine' || settingsTab === 'sheets')
    ) {
      void refreshConfiguredSecrets();
      void getGlobalSheetsStatus().then(setGlobalSheetsStatus).catch(() => {});
    }
  }, [appAuthenticated, settingsOpen, settingsTab, refreshConfiguredSecrets]);

  useEffect(() => {
    const activeProv = providers.find((p) => p.id === activeProviderId);
    const isOpenRouter = (activeProv?.baseUrl || config.endpoint).includes('openrouter.ai');
    if (
      settingsOpen &&
      (settingsTab === 'openrouter' || settingsTab === 'engine') &&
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

  const handleLoadSheet = useCallback(
    async (silent = false): Promise<void> => {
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

        const mergedProviders: AIProviderConfig[] = loaded.providers.map((row) => {
          // Baca via ref agar selalu melihat state terbaru (bukan snapshot saat useCallback dibuat).
          // Ini menjaga API Key in-memory yang mungkin sudah diisi user sebelum sheet selesai load.
          const existing =
            providersRef.current.find((p) => p.id === row.id) ||
            providersRef.current.find(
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

        const nextActive =
          mergedProviders.find((p) => p.id === loaded.activeProviderId) || mergedProviders[0];
        syncBaseline(mergedProviders, nextActive?.id || activeProviderId);
        setProviders(mergedProviders);
        setHasUnsavedSheetChanges(false);
        if (nextActive) {
          applyActiveProviderToConfig(nextActive);
        }

        const keyCount = mergedProviders.filter((p) => p.hasSheetApiKey).length;
        const plainCount = mergedProviders.filter(
          (p) => p.sheetKeyIntegrity === 'plaintext'
        ).length;
        const badCount = mergedProviders.filter(
          (p) =>
            p.sheetKeyIntegrity === 'mismatch' || p.sheetKeyIntegrity === 'decrypt_error'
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
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeProviderId, applyActiveProviderToConfig, pushToast, syncBaseline]
  );

  const handleLoadSheetRef = useRef(handleLoadSheet);
  handleLoadSheetRef.current = handleLoadSheet;

  // Muat status Secrets & Database Google Sheets Global setelah login berhasil
  useEffect(() => {
    if (!appAuthenticated) {
      hasAutoLoadedSheetRef.current = false;
      return;
    }
    let active = true;
    void refreshConfiguredSecrets();

    getGlobalSheetsStatus()
      .then((status) => {
        if (!active) return;
        setGlobalSheetsStatus((prev) =>
          prev.configured === status.configured &&
          prev.spreadsheetId === status.spreadsheetId &&
          prev.missingEnv.join(',') === status.missingEnv.join(',')
            ? prev
            : status
        );
        if (status.configured && !hasAutoLoadedSheetRef.current) {
          hasAutoLoadedSheetRef.current = true;
          void handleLoadSheetRef.current(true);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [appAuthenticated, refreshConfiguredSecrets]);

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

      const postSaveProviders = providers.map((p) => {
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
      syncBaseline(postSaveProviders, activeProviderId);
      applySavedKeyMeta(saved.savedKeyMeta);
      setHasUnsavedSheetChanges(false);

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

  const resetAutoLoadFlag = useCallback((): void => {
    hasAutoLoadedSheetRef.current = false;
  }, []);

  return {
    config,
    setConfig,
    providers,
    configuredSecrets,
    activeProviderId,
    activeConfigHasAuth,
    globalSheetsStatus,
    activeSheetMeta,
    sheetsError,
    isSheetsBusy,
    isSavingSheetId,
    sheetsBusyAction,
    confirmSaveSheet,
    setConfirmSaveSheet,
    hasUnsavedSheetChanges,
    providerModalOpen,
    setProviderModalOpen,
    editingProvider,
    setEditingProvider,
    testingProviderId,
    keyInfo,
    isValidatingKey,
    models,
    isLoadingModels,
    handleSelectProvider,
    handleSaveProvider,
    handleDeleteProvider,
    handleTestProviderRow,
    handleUpdateConfig,
    handleValidateKey,
    handleLoadModels,
    handleSaveSpreadsheetId,
    handleRefreshSheetsStatus,
    handleLoadSheet,
    handleRequestSaveSheet,
    handleConfirmSaveSheet,
    resetAutoLoadFlag,
  };
}
