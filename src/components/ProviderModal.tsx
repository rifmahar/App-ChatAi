import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Server,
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
import { normalizeBaseUrlClient } from '../lib/api';
import {
  isValidSecretEnvName,
  normalizeSecretEnvName,
  runGatewayConnectionTest,
} from '../lib/providerHelpers';
import { ProviderGatewayFields } from './settings/ProviderGatewayFields';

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
  const [model, setModel] = useState('');
  const [models, setModels] = useState<OpenRouterModel[]>([]);
  const [keyInfo, setKeyInfo] = useState<OpenRouterKeyInfo | null>(null);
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
    setFormError('');
    setSnippetPanelOpen(true);
    setSnippetText('');
    setSnippetResult(null);
    setSnippetBusy(false);
    setApplyTarget({ url: true, name: true, secret: true, model: true });
  }, [props.open, props.editingProvider]);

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

  const cleanSecretName = normalizeSecretEnvName(secretEnvName);
  const isSecretNameValid = isValidSecretEnvName(cleanSecretName);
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
    setIsTesting(true);
    setTestStatus('idle');
    setTestMessage('');
    try {
      const result = await runGatewayConnectionTest({
        baseUrl,
        apiKey,
        secretEnvName: cleanSecretName,
        providerId: props.editingProvider?.id,
        configuredSecrets: props.configuredSecrets,
        hasActiveSheetKey,
      });
      if (result.cleanUrl) setBaseUrl(result.cleanUrl);
      if (result.ok) {
        setKeyInfo(result.keyInfo);
        setModels(result.models);
        if (!model.trim() && result.models.length > 0) {
          setModel(result.models[0].id);
        }
        setTestStatus('ok');
        setTestMessage(result.message);
      } else {
        setTestStatus('error');
        setTestMessage(result.message);
      }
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

          {/* Nama, Base URL, Secret Server, API Key + Tes Koneksi, & Dropdown Model */}
          <ProviderGatewayFields
            nameField={
              <div className="space-y-1">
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
            }
            baseUrl={baseUrl}
            onChangeBaseUrl={setBaseUrl}
            secretEnvName={secretEnvName}
            onChangeSecretEnvName={(val) => {
              setSecretEnvName(val);
              setTestStatus('idle');
            }}
            configuredSecrets={props.configuredSecrets}
            secretHelperText={
              <>
                Opsional sebagai cadangan jika Anda tidak mengisi kolom <strong>ApiKey</strong> di Google Sheet global.
              </>
            }
            apiKey={apiKey}
            onChangeApiKey={(val) => {
              setApiKey(val);
              if (val.trim()) setClearSheetApiKey(false);
              setTestStatus('idle');
              setKeyInfo(null);
            }}
            apiKeyLabel="API Key (Disimpan ke kolom ApiKey Google Sheet)"
            apiKeyHeaderRight={
              props.editingProvider?.hasSheetApiKey && !apiKey.trim() ? (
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
              ) : undefined
            }
            apiKeyHelperText={
              <>
                API Key tidak disimpan di browser storage — klik <strong>Simpan ke Sheet</strong> di tabel utama agar dienkripsi (<strong>AES-256-GCM + Salt</strong>) dan diberi hash integritas <strong>SHA-256 + Salt</strong> di Google Sheet global Anda.
              </>
            }
            hasActiveSheetKey={hasActiveSheetKey}
            sheetApiKeyMask={props.editingProvider?.sheetApiKeyMask}
            isTesting={isTesting}
            canTestConnection={canTestConnection}
            onTestConnection={() => void handleTestConnection()}
            testStatus={testStatus}
            testMessage={testMessage}
            keyInfo={keyInfo}
            models={models}
            model={model}
            onChangeModel={setModel}
          />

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
