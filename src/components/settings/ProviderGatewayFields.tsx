/**
 * ProviderGatewayFields — blok form bersama untuk Base URL, Nama Secret Server,
 * API Key + Tes Koneksi, dan Dropdown Model yang dipakai oleh modal Edit Provider
 * Gateway maupun tab Provider Asisten Koding.
 */
import { useMemo, useState, type ReactNode } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { OpenRouterKeyInfo, OpenRouterModel } from '../../types';
import { formatTokenCount } from '../../lib/api';
import {
  filterProviderModels,
  isFreeModel,
  isValidSecretEnvName,
  normalizeSecretEnvName,
} from '../../lib/providerHelpers';

export interface ProviderModelDropdownProps {
  models: OpenRouterModel[];
  model: string;
  onChangeModel: (val: string) => void;
  modelInputLabel?: string;
  modelPlaceholder?: string;
  emptySelectHint?: string;
}

export function ProviderModelDropdown({
  models,
  model,
  onChangeModel,
  modelInputLabel = 'ID Model Default Provider',
  modelPlaceholder = 'mis. llama-3.3-70b-versatile atau google/gemini-2.5-flash',
  emptySelectHint = '-- Klik Tes Koneksi untuk memuat model --',
}: ProviderModelDropdownProps) {
  const [modelSearch, setModelSearch] = useState('');
  const [freeOnly, setFreeOnly] = useState(false);

  const filteredModels = useMemo(
    () => filterProviderModels(models, modelSearch, freeOnly),
    [models, modelSearch, freeOnly]
  );

  const hasFreeModels = useMemo(() => models.some(isFreeModel), [models]);

  return (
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
            if (e.target.value) onChangeModel(e.target.value);
          }}
          disabled={models.length === 0}
          className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-[12px] text-slate-900 focus:border-indigo-500 focus:outline-none disabled:opacity-50 sm:col-span-7 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        >
          <option value="">
            {models.length === 0
              ? emptySelectHint
              : `-- Pilih model (${filteredModels.length}) --`}
          </option>
          {filteredModels.map((m) => {
            const parts: string[] = [];
            if (isFreeModel(m)) parts.push('Gratis');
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
          {modelInputLabel}
        </label>
        <input
          type="text"
          value={model}
          onChange={(e) => onChangeModel(e.target.value)}
          placeholder={modelPlaceholder}
          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-[12px] text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        />
      </div>
    </div>
  );
}

export interface ProviderGatewayFieldsProps {
  /** Opsional: slot kolom Nama Provider agar tampil sejajar dengan Base URL di ProviderModal. */
  nameField?: ReactNode;
  baseUrl: string;
  onChangeBaseUrl: (val: string) => void;
  secretEnvName: string;
  onChangeSecretEnvName: (val: string) => void;
  configuredSecrets: string[];
  secretHelperText?: ReactNode;
  apiKey: string;
  onChangeApiKey: (val: string) => void;
  apiKeyLabel?: string;
  apiKeyHeaderRight?: ReactNode;
  apiKeyHelperText?: ReactNode;
  hasActiveSheetKey?: boolean;
  sheetApiKeyMask?: string;
  isTesting: boolean;
  canTestConnection: boolean;
  onTestConnection: () => void;
  testStatus: 'idle' | 'ok' | 'error';
  testMessage: string;
  keyInfo: OpenRouterKeyInfo | null;
  models: OpenRouterModel[];
  model: string;
  onChangeModel: (val: string) => void;
  modelInputLabel?: string;
  modelPlaceholder?: string;
}

export function ProviderGatewayFields({
  nameField,
  baseUrl,
  onChangeBaseUrl,
  secretEnvName,
  onChangeSecretEnvName,
  configuredSecrets,
  secretHelperText,
  apiKey,
  onChangeApiKey,
  apiKeyLabel = 'API Key',
  apiKeyHeaderRight,
  apiKeyHelperText,
  hasActiveSheetKey = false,
  sheetApiKeyMask,
  isTesting,
  canTestConnection,
  onTestConnection,
  testStatus,
  testMessage,
  keyInfo,
  models,
  model,
  onChangeModel,
  modelInputLabel,
  modelPlaceholder,
}: ProviderGatewayFieldsProps) {
  const [showKey, setShowKey] = useState(false);

  const cleanSecretName = normalizeSecretEnvName(secretEnvName);
  const secretValid = isValidSecretEnvName(cleanSecretName);
  const isSecretConfigured =
    Boolean(cleanSecretName) && configuredSecrets.includes(cleanSecretName);

  return (
    <div className="space-y-4">
      {/* (Opsional Nama) & Base URL */}
      {nameField ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
          <div className="sm:col-span-5">{nameField}</div>
          <div className="space-y-1 sm:col-span-7">
            <label className="inline-flex items-center gap-1 text-[12px] font-medium text-slate-700 dark:text-slate-300">
              <Globe className="h-3.5 w-3.5 text-slate-400" />
              Base URL (HTTPS)
            </label>
            <input
              type="text"
              value={baseUrl}
              onChange={(e) => onChangeBaseUrl(e.target.value)}
              placeholder="https://api.groq.com/openai/v1"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[12px] text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
        </div>
      ) : (
        <div className="space-y-1">
          <label className="inline-flex items-center gap-1 text-[12px] font-medium text-slate-700 dark:text-slate-300">
            <Globe className="h-3.5 w-3.5 text-slate-400" />
            Base URL (HTTPS)
          </label>
          <input
            type="text"
            value={baseUrl}
            onChange={(e) => onChangeBaseUrl(e.target.value)}
            placeholder="https://api.groq.com/openai/v1"
            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[12px] text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
        </div>
      )}

      {/* Nama Secret Server */}
      <div className="space-y-1.5 rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-3.5 dark:border-indigo-900 dark:bg-indigo-950/40">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex items-center gap-1.5 text-[12px] font-medium text-slate-800 dark:text-indigo-100">
            <ShieldCheck className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
            Nama Secret Server (Opsional · Disarankan)
          </label>
          {cleanSecretName && (
            <span
              className={`rounded px-1.5 py-0.5 text-[10.5px] font-medium ${
                !secretValid
                  ? 'bg-rose-50 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                  : isSecretConfigured
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                  : 'bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
              }`}
            >
              {!secretValid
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
          onChange={(e) => onChangeSecretEnvName(e.target.value.toUpperCase())}
          placeholder="mis. OPENROUTER_API_KEY atau GROQ_API_KEY"
          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-[12px] text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
        />
        {configuredSecrets.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Terdeteksi di server:
            </span>
            {configuredSecrets.map((secName) => (
              <button
                key={secName}
                type="button"
                onClick={() => onChangeSecretEnvName(secName)}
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
        {secretHelperText && (
          <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            {secretHelperText}
          </p>
        )}
      </div>

      {/* API Key + Tes Koneksi */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex items-center gap-1 text-[12px] font-medium text-slate-700 dark:text-slate-300">
            <KeyRound className="h-3.5 w-3.5 text-slate-400" />
            {apiKeyLabel}
          </label>
          {apiKeyHeaderRight}
        </div>
        <div className="flex gap-2">
          <div className="relative flex-1">
            <input
              type={showKey ? 'text' : 'password'}
              value={apiKey}
              onChange={(e) => onChangeApiKey(e.target.value)}
              placeholder={
                hasActiveSheetKey
                  ? `Kosongkan untuk tetap pakai key Sheet (${sheetApiKeyMask || '••••'})`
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
            onClick={onTestConnection}
            disabled={isTesting || !canTestConnection}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-[12.5px] font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-50 dark:hover:bg-indigo-500 whitespace-nowrap"
          >
            {isTesting ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : null}
            {isTesting ? 'Mengetes...' : 'Tes Koneksi'}
          </button>
        </div>
        {apiKeyHelperText && (
          <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            {apiKeyHelperText}
          </p>
        )}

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

      {/* Dropdown Model */}
      <ProviderModelDropdown
        models={models}
        model={model}
        onChangeModel={onChangeModel}
        modelInputLabel={modelInputLabel}
        modelPlaceholder={modelPlaceholder}
      />
    </div>
  );
}
