import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  RefreshCw,
  Server,
  ShieldCheck,
  Wand2,
  X,
} from 'lucide-react';
import type { ProviderSnippetDraft } from '../lib/providerSnippetImporter';
import {
  inferProviderProfileFromBaseUrl,
  parseProviderSnippet,
  summarizeSnippetDraft,
} from '../lib/providerSnippetImporter';
import type { AIProviderConfig, OpenRouterKeyInfo, OpenRouterModel } from '../types';
import { PROVIDER_PRESETS } from '../data/starterWorkspace';
import {
  formatTokenCount,
  normalizeBaseUrlClient,
  testProviderConnection,
} from '../lib/api';

interface ProviderModalProps {
  open: boolean;
  editingProvider: AIProviderConfig | null;
  configuredSecrets: string[];
  onClose: () => void;
  onSave: (provider: AIProviderConfig, setAsActive: boolean) => void;
}

export function ProviderModal(props: ProviderModalProps) {
  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('https://openrouter.ai/api/v1');
  const [apiKey, setApiKey] = useState('');
  const [clearSheetApiKey, setClearSheetApiKey] = useState(false);
  const [secretEnvName, setSecretEnvName] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [model, setModel] = useState('');
  const [models, setModels] = useState<OpenRouterModel[]>([]);
  const [keyInfo, setKeyInfo] = useState<OpenRouterKeyInfo | null>(null);
  const [modelSearch, setModelSearch] = useState('');
  const [freeOnly, setFreeOnly] = useState(false);
  const [setAsActive, setSetAsActive] = useState(true);
  const [isTesting, setIsTesting] = useState(false);
  const [testStatus, setTestStatus] = useState<'idle' | 'ok' | 'error'>('idle');
  const [testMessage, setTestMessage] = useState('');
  const [formError, setFormError] = useState('');

  // Impor cuplikan dokumentasi penyedia (cURL / SDK Python / fetch).
  const [snippetPanelOpen, setSnippetPanelOpen] = useState(true);
  const [snippetText, setSnippetText] = useState('');
  const [snippetResult, setSnippetResult] = useState<ProviderSnippetDraft | null>(null);
  const [snippetBusy, setSnippetBusy] = useState(false);
  const [applyTarget, setApplyTarget] = useState({
    url: true,
    name: true,
    secret: true,
    model: true,
  });

  useEffect(() => {
    if (!props.open) return;
    if (props.editingProvider) {
      setName(props.editingProvider.name);
      setBaseUrl(props.editingProvider.baseUrl);
      setApiKey(props.editingProvider.apiKey);
      setClearSheetApiKey(Boolean(props.editingProvider.clearSheetApiKey));
      setSecretEnvName(props.editingProvider.secretEnvName || '');
      setModel(props.editingProvider.model);
      setModels(props.editingProvider.models || []);
      setKeyInfo(props.editingProvider.keyInfo || null);
      setTestStatus(
        props.editingProvider.lastTestOk
          ? 'ok'
          : props.editingProvider.lastTestError
          ? 'error'
          : 'idle'
      );
      setTestMessage(props.editingProvider.lastTestError || '');
      setSetAsActive(true);
    } else {
      setName('');
      setBaseUrl('');
      setApiKey('');
      setClearSheetApiKey(false);
      setSecretEnvName('');
      setModel('');
      setModels([]);
      setKeyInfo(null);
      setTestStatus('idle');
      setTestMessage('');
      setSetAsActive(true);
    }
    setShowKey(false);
    setModelSearch('');
    setFreeOnly(false);
    setFormError('');
    setSnippetPanelOpen(true);
    setSnippetText('');
    setSnippetResult(null);
    setSnippetBusy(false);
    setApplyTarget({ url: true, name: true, secret: true, model: true });
  }, [props.open, props.editingProvider]);

  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    return models.filter((m) => {
      if (freeOnly) {
        const isFree =
          m.id.toLowerCase().includes(':free') ||
          (m.promptPrice === '0' && m.completionPrice === '0');
        if (!isFree) return false;
      }
      if (!q) return true;
      return m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q);
    });
  }, [models, modelSearch, freeOnly]);

  const hasFreeModels = useMemo(
    () =>
      models.some(
        (m) =>
          m.id.toLowerCase().includes(':free') ||
          (m.promptPrice === '0' && m.completionPrice === '0')
      ),
    [models]
  );

  /** Nama provider yang layak dibaca dari hostname, mis. api.weizerouter.com -> Weize Router. */
  const deriveProviderNameFromUrl = (rawUrl: string): string => {
    try {
      const host = new URL(rawUrl).hostname.replace(/^www\./, '');
      const label = host.split('.')[0].replace(/^api-/, '').replace(/[-_]+/g, ' ').trim();
      if (!label) return '';
      return label
        .split(' ')
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ');
    } catch {
      return '';
    }
  };

  // Nama Secret hasil impor hanya diterima bila cocok format *_API_KEY yang divalidasi form.
  const snippetSecretCandidate = useMemo(() => {
    const raw =
      snippetResult?.apiKeySource.kind === 'env' ? snippetResult.apiKeySource.name || '' : '';
    const upper = raw.trim().toUpperCase();
    if (!upper) return '';
    return /^[A-Z][A-Z0-9_]{2,60}$/.test(upper) ? upper : '';
  }, [snippetResult]);

  const handleAnalyzeSnippet = (): void => {
    setFormError('');
    setSnippetBusy(true);
    try {
      const result = parseProviderSnippet(snippetText);
      setSnippetResult(result);
      if (result.baseUrl) {
        setApplyTarget((prev) => ({ ...prev, url: true }));
      }
    } finally {
      setSnippetBusy(false);
    }
  };

  const handleDetectFromBaseUrl = (): void => {
    setFormError('');
    const guess = inferProviderProfileFromBaseUrl(baseUrl);
    if (!guess.ok || !guess.baseUrl) {
      setFormError(guess.notes[0] || 'Base URL belum dapat dideteksi. Periksa formatnya.');
      return;
    }
    setBaseUrl(guess.baseUrl);
    if (!name.trim()) setName(deriveProviderNameFromUrl(guess.baseUrl));
    setFormError('');
    setTestStatus('idle');
    setTestMessage('');
  };

  const handleApplySnippet = (): void => {
    if (!snippetResult) return;
    setFormError('');

    if (applyTarget.url && snippetResult.baseUrl) {
      setBaseUrl(snippetResult.baseUrl);
    }
    if (applyTarget.name && !name.trim() && snippetResult.baseUrl) {
      setName(deriveProviderNameFromUrl(snippetResult.baseUrl));
    }
    if (applyTarget.secret && snippetSecretCandidate) {
      setSecretEnvName(snippetSecretCandidate);
    }
    if (applyTarget.model && snippetResult.model) {
      setModel(snippetResult.model);
    }

    setTestStatus('idle');
    setTestMessage('');
  };

  if (!props.open) return null;

  const cleanSecretName = secretEnvName.trim().toUpperCase();
  const isSecretNameValid =
    !cleanSecretName ||
    (/^[A-Z][A-Z0-9_]{2,60}_API_KEY$/.test(cleanSecretName) &&
      cleanSecretName !== 'GEMINI_API_KEY');
  const isSecretConfigured =
    Boolean(cleanSecretName) && props.configuredSecrets.includes(cleanSecretName);
  const hasActiveSheetKey = Boolean(props.editingProvider?.hasSheetApiKey) && !clearSheetApiKey;
  const canTestConnection =
    Boolean(baseUrl.trim()) &&
    (Boolean(apiKey.trim()) || hasActiveSheetKey || isSecretConfigured);

  const handleApplyPreset = (presetId: string): void => {
    const preset = PROVIDER_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setName(preset.name);
    setBaseUrl(preset.baseUrl);
    if (preset.defaultModel) {
      setModel(preset.defaultModel);
    }
    if (preset.secretEnvName) {
      setSecretEnvName(preset.secretEnvName);
    }
    setTestStatus('idle');
    setTestMessage('');
    setFormError('');
    setSnippetResult(null);
    setSnippetText('');
  };

  const handleTestConnection = async (): Promise<void> => {
    setFormError('');
    const cleanUrl = normalizeBaseUrlClient(baseUrl);
    if (!cleanUrl) {
      setFormError('Isi Base URL terlebih dahulu.');
      return;
    }
    if (!cleanUrl.startsWith('https://')) {
      setFormError('Base URL harus diawali dengan https://');
      return;
    }
    if (!apiKey.trim() && !hasActiveSheetKey && !isSecretConfigured) {
      setFormError('Masukkan API Key atau simpan di Google Sheet global terlebih dahulu.');
      return;
    }

    setIsTesting(true);
    setTestStatus('idle');
    setTestMessage('');
    try {
      const result = await testProviderConnection(
        cleanUrl,
        apiKey.trim(),
        cleanSecretName || undefined,
        hasActiveSheetKey ? props.editingProvider?.id : undefined
      );
      setBaseUrl(cleanUrl);
      setKeyInfo(result.keyInfo);
      setModels(result.models);
      if (!model.trim() && result.models.length > 0) {
        setModel(result.models[0].id);
      }
      setTestStatus('ok');
      setTestMessage(
        result.models.length > 0
          ? `Terhubung! ${result.models.length} model dimuat ke dropdown.`
          : 'Koneksi berhasil, tetapi endpoint tidak mengembalikan daftar model (ketik ID model manual).'
      );
    } catch (err) {
      setTestStatus('error');
      setTestMessage(
        err instanceof Error ? err.message : 'Tes koneksi gagal. Periksa Base URL dan API Key.'
      );
    } finally {
      setIsTesting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent): void => {
    e.preventDefault();
    setFormError('');
    const trimmedName = name.trim();
    const cleanUrl = normalizeBaseUrlClient(baseUrl);
    if (!trimmedName) {
      setFormError('Nama provider wajib diisi.');
      return;
    }
    if (!cleanUrl || !cleanUrl.startsWith('https://')) {
      setFormError('Base URL wajib diisi dan harus menggunakan HTTPS (https://...).');
      return;
    }
    if (!isSecretNameValid) {
      setFormError(
        'Nama Secret harus huruf besar berakhiran _API_KEY (contoh: GROQ_API_KEY) dan tidak boleh GEMINI_API_KEY.'
      );
      return;
    }

    const saved: AIProviderConfig = {
      id:
        props.editingProvider?.id ||
        `prov-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: trimmedName,
      baseUrl: cleanUrl,
      apiKey: apiKey.trim(),
      hasSheetApiKey: apiKey.trim()
        ? props.editingProvider?.hasSheetApiKey
        : clearSheetApiKey
        ? false
        : props.editingProvider?.hasSheetApiKey,
      sheetApiKeyMask: clearSheetApiKey ? undefined : props.editingProvider?.sheetApiKeyMask,
      clearSheetApiKey: clearSheetApiKey && !apiKey.trim(),
      secretEnvName: cleanSecretName || undefined,
      model: model.trim() || models[0]?.id || '',
      models,
      keyInfo,
      lastTestOk: testStatus === 'ok' ? true : testStatus === 'error' ? false : props.editingProvider?.lastTestOk,
      lastTestError: testStatus === 'error' ? testMessage : undefined,
    };

    props.onSave(saved, setAsActive);
    props.onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={props.editingProvider ? 'Edit Provider AI' : 'Tambah Provider AI'}
    >
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 dark:bg-indigo-950 dark:text-indigo-400">
              <Server className="h-4 w-4" />
            </span>
            <div>
              <h3 className="font-display text-[15px] font-semibold text-slate-900 dark:text-white">
                {props.editingProvider ? 'Edit Provider Gateway' : 'Tambah Provider Gateway'}
              </h3>
              <p className="text-[11.5px] text-slate-500 dark:text-slate-400">
                Mendukung semua endpoint AI OpenAI-compatible (HTTPS).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={props.onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {/* Preset Cepat */}
          <div className="space-y-1.5">
            <span className="text-[12px] font-medium text-slate-600 dark:text-slate-400">
              Preset Gateway Cepat
            </span>
            <div className="flex flex-wrap gap-1.5">
              {PROVIDER_PRESETS.map((p) => {
                const matched =
                  Boolean(p.baseUrl) &&
                  normalizeBaseUrlClient(baseUrl) === normalizeBaseUrlClient(p.baseUrl);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleApplyPreset(p.id)}
                    title={p.description}
                    className={`rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                      matched
                        ? 'border-indigo-600 bg-indigo-600 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-400 hover:bg-indigo-50 hover:text-indigo-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:border-indigo-500 dark:hover:bg-indigo-950 dark:hover:text-indigo-200'
                    }`}
                  >
                    {p.name}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Impor Cuplikan Dokumentasi — mengisi Base URL, nama, Secret, dan model otomatis */}
          <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
            <button
              type="button"
              onClick={() => setSnippetPanelOpen((v) => !v)}
              className="flex w-full items-center justify-between gap-2 text-left"
            >
              <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-slate-700 dark:text-slate-200">
                <Wand2 className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                Impor Cuplikan Dokumentasi (cURL / Python / fetch)
              </span>
              <span className="text-[11px] text-slate-400">{snippetPanelOpen ? 'Sembunyikan' : 'Tampilkan'}</span>
            </button>

            {snippetPanelOpen && (
              <>
                <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  Tempel contoh dari dokumentasi penyedia. Teks hanya dibaca sebagai teks — tidak pernah dieksekusi,
                  dan API Key selalu dimasking agar tidak tersimpan di peramban.
                </p>
                <textarea
                  value={snippetText}
                  onChange={(e) => setSnippetText(e.target.value)}
                  rows={6}
                  spellCheck={false}
                  placeholder={'curl https://api.contoh.com/v1/chat/completions \\\n  -H "Authorization: Bearer $API_KEY" \\\n  -d \'{"model":"..."}\'\n\natau:\nclient = OpenAI(api_key=os.environ["WEIZE_API_KEY"], base_url="https://api.weizerouter.com/v1")'}
                  className="w-full resize-y rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[11.5px] leading-relaxed text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleAnalyzeSnippet}
                    disabled={snippetBusy || !snippetText.trim()}
                    className="rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-indigo-700 disabled:opacity-50 dark:hover:bg-indigo-500"
                  >
                    Analisis Cuplikan
                  </button>
                  <button
                    type="button"
                    onClick={handleDetectFromBaseUrl}
                    disabled={!baseUrl.trim()}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-[12px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-indigo-950"
                  >
                    Deteksi dari Base URL
                  </button>
                </div>

                {snippetResult && (
                  <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/80 p-3 dark:border-slate-800 dark:bg-slate-950">
                    <p className="text-[11.5px] font-medium text-slate-700 dark:text-slate-200">
                      {summarizeSnippetDraft(snippetResult)}
                    </p>

                    {snippetResult.endpoint && (
                      <p className="break-all font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        Endpoint: {snippetResult.endpoint}
                      </p>
                    )}

                    {snippetResult.warnings.map((warning, index) => (
                      <p
                        key={`${warning.field || 'warn'}-${index}`}
                        className={`flex items-start gap-1.5 text-[11px] leading-relaxed ${
                          warning.level === 'error'
                            ? 'text-rose-600 dark:text-rose-400'
                            : warning.level === 'warn'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                        <span>{warning.message}</span>
                      </p>
                    ))}

                    <div className="flex flex-wrap gap-3 pt-0.5">
                      {(
                        [
                          ['url', 'Base URL'],
                          ['name', 'Nama'],
                          ['secret', 'Secret'],
                          ['model', 'Model'],
                        ] as const
                      ).map(([key, label]) => {
                        const available =
                          key === 'url'
                            ? Boolean(snippetResult.baseUrl)
                            : key === 'name'
                            ? Boolean(snippetResult.baseUrl)
                            : key === 'secret'
                            ? Boolean(snippetSecretCandidate)
                            : Boolean(snippetResult.model);
                        return (
                          <label
                            key={key}
                            className={`flex items-center gap-1.5 text-[11.5px] ${
                              available
                                ? 'cursor-pointer text-slate-700 dark:text-slate-300'
                                : 'text-slate-400 dark:text-slate-600'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={applyTarget[key]}
                              disabled={!available}
                              onChange={(e) =>
                                setApplyTarget((prev) => ({ ...prev, [key]: e.target.checked }))
                              }
                              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                            />
                            {label}
                          </label>
                        );
                      })}
                    </div>

                    <button
                      type="button"
                      onClick={handleApplySnippet}
                      disabled={!snippetResult.ok}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-emerald-700 disabled:opacity-50 dark:hover:bg-emerald-500"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Terapkan ke Form
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Nama & Base URL */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
            <div className="space-y-1 sm:col-span-5">
              <label className="text-[12px] font-medium text-slate-700 dark:text-slate-300">
                Nama Provider
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="mis. Groq / OpenRouter"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[12.5px] text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div className="space-y-1 sm:col-span-7">
              <label className="inline-flex items-center gap-1 text-[12px] font-medium text-slate-700 dark:text-slate-300">
                <Globe className="h-3.5 w-3.5 text-slate-400" />
                Base URL (HTTPS)
              </label>
              <input
                type="text"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://api.groq.com/openai/v1"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[12px] text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          {/* Nama Secret Server (Hybrid Google Sheets + Secrets) */}
          <div className="space-y-1.5 rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-3.5 dark:border-indigo-900 dark:bg-indigo-950/40">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 text-[12px] font-medium text-slate-800 dark:text-indigo-100">
                <ShieldCheck className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                Nama Secret Server (Opsional · Disarankan)
              </label>
              {cleanSecretName && (
                <span
                  className={`rounded px-1.5 py-0.5 text-[10.5px] font-medium ${
                    !isSecretNameValid
                      ? 'bg-rose-50 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                      : isSecretConfigured
                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                      : 'bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                  }`}
                >
                  {!isSecretNameValid
                    ? 'Format harus *_API_KEY'
                    : isSecretConfigured
                    ? 'Tersedia di server'
                    : 'Belum diatur di Secrets'}
                </span>
              )}
            </div>
            <input
              type="text"
              value={secretEnvName}
              onChange={(e) => {
                setSecretEnvName(e.target.value.toUpperCase());
                setTestStatus('idle');
              }}
              placeholder="mis. OPENROUTER_API_KEY atau GROQ_API_KEY"
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-[12px] text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            {props.configuredSecrets.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Terdeteksi di server:
                </span>
                {props.configuredSecrets.map((secName) => (
                  <button
                    key={secName}
                    type="button"
                    onClick={() => setSecretEnvName(secName)}
                    className={`rounded border px-2 py-0.5 font-mono text-[10.5px] transition-colors ${
                      cleanSecretName === secName
                        ? 'border-indigo-600 bg-indigo-600 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-indigo-500 dark:hover:bg-indigo-950'
                    }`}
                  >
                    {secName}
                  </button>
                ))}
              </div>
            )}
            <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              Opsional sebagai cadangan jika Anda tidak mengisi kolom <strong>ApiKey</strong> di Google Sheet global.
            </p>
          </div>

          {/* API Key + Tes Koneksi */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1 text-[12px] font-medium text-slate-700 dark:text-slate-300">
                <KeyRound className="h-3.5 w-3.5 text-slate-400" />
                API Key (Disimpan ke kolom ApiKey Google Sheet)
              </label>
              {props.editingProvider?.hasSheetApiKey && !apiKey.trim() && (
                <button
                  type="button"
                  onClick={() => setClearSheetApiKey((v) => !v)}
                  className={`text-[11px] font-medium ${
                    clearSheetApiKey
                      ? 'text-indigo-600 hover:text-indigo-700 dark:text-indigo-400'
                      : 'text-rose-600 hover:text-rose-700 dark:text-rose-400'
                  }`}
                >
                  {clearSheetApiKey
                    ? 'Batalkan hapus key Sheet'
                    : `Hapus key Sheet (${props.editingProvider.sheetApiKeyMask || '••••'})`}
                </button>
              )}
            </div>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={apiKey}
                  onChange={(e) => {
                    setApiKey(e.target.value);
                    if (e.target.value.trim()) setClearSheetApiKey(false);
                    setTestStatus('idle');
                    setKeyInfo(null);
                  }}
                  placeholder={
                    hasActiveSheetKey
                      ? `Kosongkan untuk tetap pakai key Sheet (${props.editingProvider?.sheetApiKeyMask || '••••'})`
                      : isSecretConfigured
                      ? `Kosongkan untuk memakai Secret: ${cleanSecretName}`
                      : 'sk-...'
                  }
                  autoComplete="off"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-3 pr-9 font-mono text-[12.5px] text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-indigo-200"
                >
                  {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <button
                type="button"
                onClick={() => void handleTestConnection()}
                disabled={isTesting || !canTestConnection}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-[12.5px] font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-50 dark:hover:bg-indigo-500 whitespace-nowrap"
              >
                {isTesting ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : null}
                {isTesting ? 'Mengetes...' : 'Tes Koneksi'}
              </button>
            </div>
            <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              API Key tidak disimpan di browser storage — klik <strong>Simpan ke Sheet</strong> di tabel utama agar dienkripsi (<strong>AES-256-GCM + Salt</strong>) dan diberi hash integritas <strong>SHA-256 + Salt</strong> di Google Sheet global Anda.
            </p>

            {testStatus === 'ok' && (
              <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[12px] text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  {testMessage}
                  {keyInfo?.label ? ` (${keyInfo.label})` : ''}
                </span>
              </div>
            )}
            {testStatus === 'error' && (
              <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-200">
                {testMessage}
              </p>
            )}
          </div>

          {/* Dropdown Model per Provider */}
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-[12px] font-medium text-slate-700 dark:text-slate-300">
                Dropdown Model ({filteredModels.length} / {models.length})
              </label>
              {hasFreeModels && (
                <label className="flex cursor-pointer items-center gap-1.5 text-[11.5px] text-slate-600 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={freeOnly}
                    onChange={(e) => setFreeOnly(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  Hanya :free
                </label>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
              <input
                type="text"
                value={modelSearch}
                onChange={(e) => setModelSearch(e.target.value)}
                placeholder="Cari model..."
                disabled={models.length === 0}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[12px] text-slate-800 focus:border-indigo-500 focus:outline-none disabled:opacity-50 sm:col-span-5 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              />
              <select
                value={filteredModels.some((m) => m.id === model) ? model : ''}
                onChange={(e) => {
                  if (e.target.value) setModel(e.target.value);
                }}
                disabled={models.length === 0}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-[12px] text-slate-900 focus:border-indigo-500 focus:outline-none disabled:opacity-50 sm:col-span-7 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                <option value="">
                  {models.length === 0
                    ? '-- Klik Tes Koneksi untuk memuat model --'
                    : `-- Pilih model (${filteredModels.length}) --`}
                </option>
                {filteredModels.map((m) => {
                  const isFree =
                    m.id.toLowerCase().includes(':free') ||
                    (m.promptPrice === '0' && m.completionPrice === '0');
                  const parts: string[] = [];
                  if (isFree) parts.push('Gratis');
                  if (m.contextLength) parts.push(formatTokenCount(m.contextLength));
                  return (
                    <option key={m.id} value={m.id}>
                      {m.id}
                      {parts.length > 0 ? ` (${parts.join(' · ')})` : ''}
                    </option>
                  );
                })}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] text-slate-500 dark:text-slate-400">
                ID Model Default Provider
              </label>
              <input
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="mis. llama-3.3-70b-versatile atau google/gemini-2.5-flash"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-[12px] text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={setAsActive}
              onChange={(e) => setSetAsActive(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            Aktifkan provider ini sebagai provider utama setelah disimpan
          </label>

          {formError && (
            <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-200">
              {formError}
            </p>
          )}

          {/* Footer Buttons */}
          <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
            <button
              type="button"
              onClick={props.onClose}
              className="rounded-lg border border-slate-200 px-4 py-2 text-[12.5px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
            >
              Batal
            </button>
            <button
              type="submit"
              className="rounded-lg bg-indigo-600 px-4 py-2 text-[12.5px] font-medium text-white hover:bg-indigo-700 dark:hover:bg-indigo-500"
            >
              {props.editingProvider ? 'Simpan Perubahan' : 'Simpan Provider'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
