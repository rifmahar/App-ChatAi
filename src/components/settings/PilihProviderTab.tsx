import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  KeyRound,
  RefreshCw,
  Server,
  Sliders,
} from 'lucide-react';
import type {
  AIProviderConfig,
  OpenRouterConfig,
  OpenRouterKeyInfo,
  OpenRouterModel,
} from '../../types';
import { CURATED_OPENROUTER_MODELS } from '../../data/starterWorkspace';
import { formatTokenCount } from '../../lib/api';
import type { GlobalSheetsStatus } from '../../lib/googleSheets';

interface PilihProviderTabProps {
  isAdmin: boolean;
  providers: AIProviderConfig[];
  configuredSecrets: string[];
  activeProviderId: string;
  testingProviderId: string | null;
  onSelectProvider: (providerId: string) => void;
  onTestProviderRow: (providerId: string) => void;
  globalSheetsStatus: GlobalSheetsStatus;
  isSheetsBusy: boolean;
  sheetsBusyAction: 'load' | 'save' | null;
  onLoadSheet: () => void;
  onOpenEngineTab?: () => void;
  config: OpenRouterConfig;
  onUpdateConfig: (patch: Partial<OpenRouterConfig>) => void;
  keyInfo: OpenRouterKeyInfo | null;
  models: OpenRouterModel[];
  isLoadingModels: boolean;
  onLoadModels: () => void;
}

export function PilihProviderTab({
  isAdmin,
  providers,
  configuredSecrets,
  activeProviderId,
  testingProviderId,
  onSelectProvider,
  onTestProviderRow,
  globalSheetsStatus,
  isSheetsBusy,
  sheetsBusyAction,
  onLoadSheet,
  onOpenEngineTab,
  config,
  onUpdateConfig,
  keyInfo,
  models,
  isLoadingModels,
  onLoadModels,
}: PilihProviderTabProps) {
  const [modelSearch, setModelSearch] = useState('');
  const [freeOnly, setFreeOnly] = useState(false);

  const availableModels = useMemo(() => {
    const base = models.length > 0 ? models : CURATED_OPENROUTER_MODELS;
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
  }, [models, modelSearch, freeOnly]);

  return (
    <div className="space-y-5">
      {/* Tabel Pilih Provider — Bersih & Aman untuk User maupun Admin */}
      <div className="space-y-3 border-b border-slate-200 pb-5 dark:border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5">
              <Server className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display text-[14px] font-semibold text-slate-900 dark:text-white">
                Pilih Provider AI
              </h3>
            </div>
            <p className="mt-0.5 text-[12px] text-slate-500 dark:text-slate-400">
              {isAdmin
                ? 'Centang provider aktif yang ingin dipakai di chat. Untuk menambah endpoint, mengisi API Key, atau mengatur payload, gunakan tab Provider Engine.'
                : 'Daftar provider dikelola oleh Admin. Cukup centang provider yang ingin Anda pakai untuk chat lalu pilih modelnya.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {globalSheetsStatus.configured && (
              <button
                type="button"
                onClick={onLoadSheet}
                disabled={isSheetsBusy}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] font-medium text-slate-700 transition-colors hover:border-indigo-400 hover:text-indigo-700 disabled:opacity-45 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-indigo-950 whitespace-nowrap"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${sheetsBusyAction === 'load' ? 'animate-spin' : ''}`}
                />
                Segarkan
              </button>
            )}
            {isAdmin && onOpenEngineTab && (
              <button
                type="button"
                onClick={onOpenEngineTab}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-indigo-700 dark:hover:bg-indigo-500 whitespace-nowrap"
              >
                <Sliders className="h-3.5 w-3.5" />
                Kelola Engine
              </button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="w-full min-w-[500px] border-collapse text-left text-[12px]">
            <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-950 dark:text-slate-400">
              <tr>
                <th className="w-12 px-3 py-2.5 text-center">Pakai</th>
                <th className="px-3 py-2.5">Provider &amp; Base URL</th>
                <th className="px-3 py-2.5">Status</th>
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
                      {rowReady ? (
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                          <CheckCircle2 className="h-3 w-3 shrink-0" />
                          Siap dipakai
                        </span>
                      ) : (
                        <span className="rounded bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:bg-amber-950 dark:text-amber-300">
                          Belum siap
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
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pilihan Model Provider Aktif */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <KeyRound className="h-4 w-4 text-slate-500" />
            <h3 className="font-display text-[14px] font-semibold text-slate-900 dark:text-white">
              Model Provider Aktif: {config.providerName || 'OpenRouter'}
            </h3>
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

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-[12.5px] font-medium text-slate-700 dark:text-slate-300">
              Pilih Model ({config.providerName || 'OpenRouter'}){' '}
              <span className="font-mono text-[11px] font-normal text-slate-400">
                (
                {models.length > 0
                  ? `${availableModels.length} / ${models.length} model live`
                  : `${availableModels.length} preset`}
                )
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
                onClick={onLoadModels}
                disabled={isLoadingModels}
                className="inline-flex items-center gap-1 text-[11.5px] font-medium text-indigo-600 hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300 whitespace-nowrap"
              >
                <RefreshCw
                  className={`h-3 w-3 ${isLoadingModels ? 'animate-spin' : ''}`}
                />
                {isLoadingModels ? 'Memuat...' : 'Muat Ulang Model'}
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
              value={availableModels.some((m) => m.id === config.model) ? config.model : ''}
              onChange={(e) => {
                if (e.target.value) onUpdateConfig({ model: e.target.value });
              }}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-[12px] text-slate-900 focus:border-indigo-500 focus:outline-none sm:col-span-7 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="">
                {isLoadingModels
                  ? 'Memuat daftar model...'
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
              value={config.model}
              onChange={(e) => onUpdateConfig({ model: e.target.value })}
              placeholder="mis. google/gemini-2.5-flash"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-[12.5px] text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
