import { useMemo, useState } from 'react';
import {
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Table2,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AIProviderConfig,
  OpenRouterConfig,
  OpenRouterKeyInfo,
  OpenRouterModel,
} from '../../types';
import {
  DEFAULT_RAW_PAYLOAD_TEMPLATE,
  PAYLOAD_PRESETS,
  SERVER_TIMEOUT_PRESETS,
} from '../../data/starterWorkspace';
import type { AssistantAiPanelBinding } from '../ChangesAssistantPanel';
import { AssistantProviderEngineSection } from './AssistantProviderEngineSection';

export type EngineSubTab = 'coding' | 'assistant';

interface ProviderEngineTabProps {
  providers: AIProviderConfig[];
  configuredSecrets: string[];
  activeProviderId: string;
  testingProviderId: string | null;
  onSelectProvider: (providerId: string) => void;
  onOpenAddProvider: () => void;
  onOpenEditProvider: (provider: AIProviderConfig) => void;
  onDeleteProvider: (providerId: string) => void;
  onTestProviderRow: (providerId: string) => void;
  hasUnsavedSheetChanges?: boolean;
  globalSheetsStatus?: { configured: boolean; encryptionReady?: boolean };
  activeSheetMeta?: { title: string; tabName: string; rowCount: number } | null;
  isSheetsBusy?: boolean;
  sheetsBusyAction?: 'load' | 'save' | null;
  onLoadSheet?: () => void;
  onRequestSaveSheet?: () => void;
  onOpenSheetsTab: () => void;
  config: OpenRouterConfig;
  onUpdateConfig: (patch: Partial<OpenRouterConfig>) => void;
  keyInfo: OpenRouterKeyInfo | null;
  isValidatingKey: boolean;
  onValidateKey: () => void;
  models: OpenRouterModel[];
  livePayloadPreview: Record<string, unknown> | null;
  livePayloadError?: string;
  activeSubTab: EngineSubTab;
  onChangeSubTab: (tab: EngineSubTab) => void;
  assistantAi: AssistantAiPanelBinding;
  onOpenChangesPanel?: () => void;
  onSaveAssistantCustomToSheet?: (name: string) => void;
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

export function ProviderEngineTab({
  providers,
  configuredSecrets,
  activeProviderId,
  testingProviderId,
  onSelectProvider,
  onOpenAddProvider,
  onOpenEditProvider,
  onDeleteProvider,
  onTestProviderRow,
  hasUnsavedSheetChanges,
  globalSheetsStatus,
  activeSheetMeta,
  isSheetsBusy,
  sheetsBusyAction,
  onLoadSheet,
  onRequestSaveSheet,
  onOpenSheetsTab,
  config,
  onUpdateConfig,
  keyInfo,
  isValidatingKey,
  onValidateKey,
  models,
  livePayloadPreview,
  livePayloadError,
  activeSubTab,
  onChangeSubTab,
  assistantAi,
  onOpenChangesPanel,
  onSaveAssistantCustomToSheet,
}: ProviderEngineTabProps) {
  const [showApiKey, setShowApiKey] = useState(false);
  const [copiedPayload, setCopiedPayload] = useState(false);

  const extraJsonError = useMemo(
    () => validateJsonObjectText(config.extraPayloadJson),
    [config.extraPayloadJson]
  );
  const rawJsonError = useMemo(
    () => validateJsonObjectText(config.rawPayloadTemplate),
    [config.rawPayloadTemplate]
  );
  const headersJsonError = useMemo(
    () => validateJsonObjectText(config.customHeadersJson),
    [config.customHeadersJson]
  );

  const handleFormatJson = (
    field: 'extraPayloadJson' | 'rawPayloadTemplate' | 'customHeadersJson'
  ): void => {
    try {
      const parsed = JSON.parse(config[field]);
      onUpdateConfig({ [field]: JSON.stringify(parsed, null, 2) });
    } catch {
      // Abaikan bila JSON belum valid
    }
  };

  const handleCopyPreview = (): void => {
    if (!livePayloadPreview) return;
    navigator.clipboard
      ?.writeText(JSON.stringify(livePayloadPreview, null, 2))
      .then(() => {
        setCopiedPayload(true);
        setTimeout(() => setCopiedPayload(false), 1600);
      })
      .catch(() => {});
  };

  const shortAssistantModel = assistantAi.effectiveModel
    ? assistantAi.effectiveModel.split('/').pop() || assistantAi.effectiveModel
    : 'Default';

  return (
    <div className="space-y-5">
      {/* Sub-tab di dalam Provider Engine: Tab 1 Engine Koding, Tab 2 Asisten Koding */}
      <div
        role="tablist"
        aria-label="Tab Provider Engine"
        className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-100/80 p-1.5 dark:border-slate-800 dark:bg-slate-900"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeSubTab === 'coding'}
          onClick={() => onChangeSubTab('coding')}
          className={`inline-flex flex-1 min-w-[190px] items-center justify-center gap-2 rounded-lg px-3 py-2 text-[12.5px] font-semibold transition-colors whitespace-nowrap ${
            activeSubTab === 'coding'
              ? 'bg-white text-indigo-700 shadow-xs dark:bg-indigo-600 dark:text-white'
              : 'text-slate-600 hover:bg-white/60 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
          }`}
        >
          <Server className="h-4 w-4 shrink-0" />
          <span>Provider Engine Koding</span>
          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10.5px] font-medium tabular-nums text-slate-600 dark:bg-slate-950/50 dark:text-slate-200">
            {providers.length} API
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeSubTab === 'assistant'}
          onClick={() => onChangeSubTab('assistant')}
          className={`inline-flex flex-1 min-w-[190px] items-center justify-center gap-2 rounded-lg px-3 py-2 text-[12.5px] font-semibold transition-colors whitespace-nowrap ${
            activeSubTab === 'assistant'
              ? 'bg-white text-indigo-700 shadow-xs dark:bg-indigo-600 dark:text-white'
              : 'text-slate-600 hover:bg-white/60 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
          }`}
        >
          <Bot className="h-4 w-4 shrink-0" />
          <span>Provider Asisten Koding</span>
          <span className="max-w-[130px] truncate rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-slate-600 dark:bg-slate-950/50 dark:text-slate-200">
            {shortAssistantModel}
          </span>
        </button>
      </div>

      {activeSubTab === 'assistant' ? (
        <AssistantProviderEngineSection
          assistantAi={assistantAi}
          onOpenChangesPanel={onOpenChangesPanel}
          sheetsConfigured={Boolean(globalSheetsStatus?.configured)}
          onSaveCustomToSheet={onSaveAssistantCustomToSheet}
        />
      ) : (
        <div className="space-y-5">
      {/* Tabel Manajemen Provider — Khusus Admin */}
      <div className="space-y-3 border-b border-slate-200 pb-5 dark:border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5">
              <Server className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display text-[14px] font-semibold text-slate-900 dark:text-white">
                Provider Engine (Khusus Admin)
              </h3>
            </div>
            <p className="mt-0.5 text-[12px] text-slate-500 dark:text-slate-400">
              Tambah, edit, hapus endpoint AI, kelola API Key terenkripsi, serta atur parameter payload yang dipakai oleh akun User.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenAddProvider}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-indigo-700 dark:hover:bg-indigo-500 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              Tambah Provider
            </button>
          </div>
        </div>

        {/* Status & Kontrol Sinkronisasi Google Sheet */}
        <div
          className={`flex flex-wrap items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 text-[12px] ${
            !globalSheetsStatus?.configured
              ? 'border-amber-200 bg-amber-50/80 text-amber-900 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-200'
              : hasUnsavedSheetChanges
              ? 'border-amber-200 bg-amber-50/80 text-amber-900 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-200'
              : 'border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200'
          }`}
        >
          <div className="flex min-w-0 items-center gap-2">
            <Table2 className="h-4 w-4 shrink-0" />
            <div className="min-w-0">
              {!globalSheetsStatus?.configured ? (
                <span>
                  <strong>Google Sheet belum dikonfigurasi.</strong> Hubungkan di tab Google Sheets agar provider &amp; API Key tersimpan otomatis.
                </span>
              ) : hasUnsavedSheetChanges ? (
                <span>
                  <strong>Perubahan belum tersimpan ke Google Sheet.</strong> Klik Simpan ke Sheet untuk menyinkronkan dengan enkripsi AES-256-GCM.
                </span>
              ) : (
                <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <strong>Tersinkron ke Google Sheet</strong>
                  {activeSheetMeta && (
                    <span className="truncate font-mono text-[11px] opacity-80">
                      · {activeSheetMeta.title} / {activeSheetMeta.tabName} ({activeSheetMeta.rowCount} baris)
                    </span>
                  )}
                </span>
              )}
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {globalSheetsStatus?.configured && onLoadSheet && (
              <button
                type="button"
                disabled={Boolean(isSheetsBusy)}
                onClick={onLoadSheet}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11.5px] font-medium text-slate-700 transition-colors hover:border-indigo-400 hover:text-indigo-700 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-indigo-500"
              >
                <Download className={`h-3 w-3 ${isSheetsBusy && sheetsBusyAction === 'load' ? 'animate-pulse' : ''}`} />
                {isSheetsBusy && sheetsBusyAction === 'load' ? 'Memuat...' : 'Muat'}
              </button>
            )}
            {globalSheetsStatus?.configured && onRequestSaveSheet && (
              <button
                type="button"
                disabled={Boolean(isSheetsBusy)}
                onClick={onRequestSaveSheet}
                className="inline-flex items-center gap-1 rounded-md bg-indigo-600 px-2.5 py-1 text-[11.5px] font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-50 dark:hover:bg-indigo-500"
              >
                <Upload className={`h-3 w-3 ${isSheetsBusy && sheetsBusyAction === 'save' ? 'animate-pulse' : ''}`} />
                {isSheetsBusy && sheetsBusyAction === 'save' ? 'Menyimpan...' : 'Simpan ke Sheet'}
              </button>
            )}
            <button
              type="button"
              onClick={onOpenSheetsTab}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11.5px] font-medium text-slate-700 transition-colors hover:border-indigo-400 hover:text-indigo-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-indigo-500"
            >
              <Table2 className="h-3 w-3" />
              Atur Sheet
            </button>
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="w-full min-w-[540px] border-collapse text-left text-[12px]">
            <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-950 dark:text-slate-400">
              <tr>
                <th className="w-12 px-3 py-2.5 text-center">Pakai</th>
                <th className="px-3 py-2.5">Provider &amp; Base URL</th>
                <th className="px-3 py-2.5">API Key</th>
                <th className="px-3 py-2.5">Model</th>
                <th className="px-3 py-2.5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white dark:divide-slate-800 dark:bg-slate-900">
              {providers.map((prov) => {
                const isActive = prov.id === activeProviderId;
                const isRowTesting = testingProviderId === prov.id;
                const hasInlineKey = Boolean(prov.apiKey.trim());
                const hasSheetKey = Boolean(prov.hasSheetApiKey) && !prov.clearSheetApiKey;
                const hasConfiguredSecret = Boolean(
                  prov.secretEnvName && configuredSecrets.includes(prov.secretEnvName)
                );
                const rowReady = hasInlineKey || hasSheetKey || hasConfiguredSecret;
                return (
                  <tr
                    key={prov.id}
                    onClick={() => onSelectProvider(prov.id)}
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
                        onChange={() => onSelectProvider(prov.id)}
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
                      {hasInlineKey ? (
                        <span
                          className="rounded bg-indigo-50 px-2 py-0.5 font-mono text-[11px] font-medium text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300"
                          title="Key baru di memori — simpan di tab Google Sheets agar permanen"
                        >
                          ••••{prov.apiKey.trim().slice(-4)} (baru)
                        </span>
                      ) : hasSheetKey ? (
                        prov.sheetKeyIntegrity === 'plaintext' ? (
                          <span
                            className="inline-flex items-center gap-1 rounded bg-amber-50 px-2 py-0.5 font-mono text-[10.5px] font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                            title="Masih teks biasa di Sheet — simpan ulang untuk enkripsi AES-256-GCM + SHA-256+Salt"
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
                          onClick={() => onTestProviderRow(prov.id)}
                          title="Tes koneksi dan muat dropdown model"
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:border-indigo-400 hover:text-indigo-700 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:border-indigo-500 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
                        >
                          <RefreshCw
                            className={`h-3 w-3 ${isRowTesting ? 'animate-spin' : ''}`}
                          />
                          Tes
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenEditProvider(prov)}
                          title="Edit provider"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        {providers.length > 1 && (
                          <button
                            type="button"
                            onClick={() => onDeleteProvider(prov.id)}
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
      </div>

      {/* API Key & Koneksi Provider Aktif */}
      <div className="space-y-2.5 border-b border-slate-200 pb-5 dark:border-slate-800">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <KeyRound className="h-4 w-4 text-slate-500" />
            <h3 className="font-display text-[14px] font-semibold text-slate-900 dark:text-white">
              API Key Engine: {config.providerName || 'OpenRouter'}
            </h3>
          </div>
          {config.apiKey && (
            <button
              type="button"
              onClick={() => onUpdateConfig({ apiKey: '' })}
              className="text-[12px] font-medium text-rose-600 hover:text-rose-700 dark:text-rose-400"
            >
              Hapus Key
            </button>
          )}
        </div>
        <p className="text-[12.5px] leading-relaxed text-slate-500 dark:text-slate-400">
          {config.hasSheetApiKey ? (
            <>
              API Key dimuat otomatis dari kolom <span className="font-mono">ApiKey</span> Google Sheet global{' '}
              <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[11.5px] font-medium text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                {config.sheetApiKeyMask || '••••'}
              </span>
              . Isi manual di bawah jika ingin menggantinya, lalu simpan melalui tab <strong>Google Sheets</strong>.
            </>
          ) : config.secretEnvName && configuredSecrets.includes(config.secretEnvName) ? (
            <>
              Menggunakan cadangan Secret server{' '}
              <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[11.5px] font-medium text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                {config.secretEnvName}
              </span>
              . Isi manual di bawah jika ingin menyimpannya ke Google Sheet.
            </>
          ) : (
            <>
              Masukkan API Key di sini lalu simpan melalui tab <strong>Google Sheets</strong> agar tersimpan terenkripsi di database global Anda.
            </>
          )}
        </p>
        <div className="flex gap-2">
          <div className="relative flex-1">
            <input
              type={showApiKey ? 'text' : 'password'}
              value={config.apiKey}
              onChange={(e) => onUpdateConfig({ apiKey: e.target.value })}
              placeholder={
                config.hasSheetApiKey
                  ? `Kosongkan untuk memakai key Sheet (${config.sheetApiKeyMask || '••••'})`
                  : config.secretEnvName && configuredSecrets.includes(config.secretEnvName)
                  ? `Kosongkan untuk memakai Secret: ${config.secretEnvName}`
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
            onClick={onValidateKey}
            disabled={
              (!config.apiKey.trim() &&
                !config.hasSheetApiKey &&
                !(config.secretEnvName && configuredSecrets.includes(config.secretEnvName))) ||
              isValidatingKey
            }
            title="Verifikasi koneksi dan muat daftar model teks provider aktif"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-[12.5px] font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-50 dark:hover:bg-indigo-500 whitespace-nowrap"
          >
            {isValidatingKey ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : null}
            {isValidatingKey ? 'Menghubungkan...' : 'Tes Koneksi'}
          </button>
        </div>

        {keyInfo?.valid && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-emerald-700 dark:text-emerald-400">
            <span className="font-medium">
              Terverifikasi {config.providerName || 'Provider'}
            </span>
            {models.length > 0 && (
              <span className="font-mono tabular-nums">
                · {models.length} model siap dipilih
              </span>
            )}
            {keyInfo.label && <span>· {keyInfo.label}</span>}
            {typeof keyInfo.usage === 'number' && (
              <span className="font-mono tabular-nums">
                · Pemakaian: ${keyInfo.usage.toFixed(4)}
              </span>
            )}
            {typeof keyInfo.limit === 'number' && (
              <span className="font-mono tabular-nums">
                · Batas: ${keyInfo.limit.toFixed(2)}
              </span>
            )}
          </div>
        )}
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
              onClick={() => onUpdateConfig({ mode: 'builder' })}
              className={`rounded-md px-3 py-1 text-[12px] font-medium transition-colors whitespace-nowrap ${
                config.mode === 'builder'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-indigo-600 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200'
              }`}
            >
              Form Builder
            </button>
            <button
              type="button"
              onClick={() => onUpdateConfig({ mode: 'raw' })}
              className={`rounded-md px-3 py-1 text-[12px] font-medium transition-colors whitespace-nowrap ${
                config.mode === 'raw'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-indigo-600 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200'
              }`}
            >
              Raw JSON
            </button>
          </div>
        </div>

        {config.mode === 'builder' ? (
          <div className="space-y-4 pt-1">
            <div className="flex flex-wrap gap-1.5">
              {PAYLOAD_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() =>
                    onUpdateConfig({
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
                    {config.temperature}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={config.temperature}
                  onChange={(e) =>
                    onUpdateConfig({ temperature: parseFloat(e.target.value) })
                  }
                  className="mt-1.5 w-full accent-blue-600"
                />
              </div>
              <div>
                <div className="flex items-center justify-between text-[12px]">
                  <span className="text-slate-600 dark:text-slate-400">Top P</span>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-white">
                    {config.topP}
                  </span>
                </div>
                <input
                  type="range"
                  min={0.05}
                  max={1}
                  step={0.05}
                  value={config.topP}
                  onChange={(e) =>
                    onUpdateConfig({ topP: parseFloat(e.target.value) })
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
                  max={128000}
                  step={256}
                  value={config.maxTokens}
                  onChange={(e) =>
                    onUpdateConfig({ maxTokens: Number(e.target.value) || 16384 })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-[12px] tabular-nums text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[12.5px] font-medium text-slate-800 dark:text-slate-200">
                    Batas Waktu Respons Server (Timeout)
                  </span>
                  <p className="text-[11.5px] text-slate-500 dark:text-slate-400">
                    Berlaku untuk request AI panjang (mis. 180 – 600 detik). Respons yang terpotong tetap bisa disambung dengan tombol &ldquo;Lanjutkan Respons&rdquo;.
                  </p>
                </div>
                <span className="font-mono text-[13px] font-semibold tabular-nums text-indigo-600 dark:text-indigo-400">
                  {config.serverTimeoutSec || 300} detik
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {SERVER_TIMEOUT_PRESETS.map((preset) => {
                  const active = (config.serverTimeoutSec || 300) === preset.value;
                  return (
                    <button
                      key={preset.value}
                      type="button"
                      onClick={() => onUpdateConfig({ serverTimeoutSec: preset.value })}
                      className={`rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'border-indigo-600 bg-indigo-600 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-400 hover:text-indigo-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-indigo-500 dark:hover:bg-indigo-950'
                      }`}
                    >
                      {preset.label} ({preset.hint})
                    </button>
                  );
                })}
              </div>
              <input
                type="range"
                min={60}
                max={600}
                step={30}
                value={config.serverTimeoutSec || 300}
                onChange={(e) =>
                  onUpdateConfig({ serverTimeoutSec: Number(e.target.value) || 300 })
                }
                className="w-full accent-indigo-600"
              />
            </div>

            <div className="flex flex-wrap gap-5">
              <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={config.stream}
                  onChange={(e) => onUpdateConfig({ stream: e.target.checked })}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                Streaming SSE
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={config.autoIncludeWorkspaceContext}
                  onChange={(e) =>
                    onUpdateConfig({ autoIncludeWorkspaceContext: e.target.checked })
                  }
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                Sertakan konteks workspace
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={config.sandboxIndexMode !== false}
                  onChange={(e) =>
                    onUpdateConfig({ sandboxIndexMode: e.target.checked })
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
                value={config.systemPrompt}
                onChange={(e) => onUpdateConfig({ systemPrompt: e.target.value })}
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
                value={config.extraPayloadJson}
                onChange={(e) => onUpdateConfig({ extraPayloadJson: e.target.value })}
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
                    onUpdateConfig({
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
              value={config.rawPayloadTemplate}
              onChange={(e) => onUpdateConfig({ rawPayloadTemplate: e.target.value })}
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
            value={config.endpoint}
            onChange={(e) => onUpdateConfig({ endpoint: e.target.value })}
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
            value={config.customHeadersJson}
            onChange={(e) => onUpdateConfig({ customHeadersJson: e.target.value })}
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
            disabled={!livePayloadPreview}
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
        {livePayloadError ? (
          <p className="rounded-lg bg-rose-50 p-3 text-[12px] text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
            {livePayloadError}
          </p>
        ) : (
          <pre className="max-h-52 overflow-auto rounded-lg border border-slate-200 bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-200 dark:border-slate-800">
            <code>{JSON.stringify(livePayloadPreview || {}, null, 2)}</code>
          </pre>
        )}
      </div>
        </div>
      )}
    </div>
  );
}
