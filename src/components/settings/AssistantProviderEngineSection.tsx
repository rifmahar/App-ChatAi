/**
 * AssistantProviderEngineSection — Tab 2 di dalam menu Provider Engine
 * yang memakai helper & blok form bersama (ProviderGatewayFields / ProviderModelDropdown)
 * seperti modal Edit Provider Gateway: Base URL, Nama Secret Server, API Key,
 * Tes Koneksi, dan Dropdown Model yang dapat dicari + filter :free.
 */
import { useMemo, useState } from 'react';
import { Bot, CheckCircle2, RefreshCw, Save, ShieldCheck, Sparkles } from 'lucide-react';
import type { AssistantAiPanelBinding } from '../ChangesAssistantPanel';
import {
  ProviderGatewayFields,
  ProviderModelDropdown,
} from './ProviderGatewayFields';

interface AssistantProviderEngineSectionProps {
  assistantAi: AssistantAiPanelBinding;
  onOpenChangesPanel?: () => void;
  sheetsConfigured?: boolean;
  onSaveCustomToSheet?: (name: string) => void;
}

export function AssistantProviderEngineSection({
  assistantAi,
  onOpenChangesPanel,
  sheetsConfigured,
  onSaveCustomToSheet,
}: AssistantProviderEngineSectionProps) {
  const isCustomSource = assistantAi.config.providerSource === '__custom__';
  const effectiveModelLabel = assistantAi.effectiveModel || 'Ikut model provider';
  const [profileName, setProfileName] = useState('');

  const defaultProfileName = useMemo(() => {
    const raw = assistantAi.config.customEndpoint.trim();
    if (!raw) return 'Asisten Kustom';
    try {
      const host = new URL(raw).hostname.replace(/^www\./i, '');
      return host ? `Asisten (${host})` : 'Asisten Kustom';
    } catch {
      return 'Asisten Kustom';
    }
  }, [assistantAi.config.customEndpoint]);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-white">
              <Bot className="h-4 w-4" />
            </span>
            <h3 className="font-display text-[14.5px] font-semibold text-slate-900 dark:text-white">
              Provider Asisten Koding (Hybrid)
            </h3>
            <span className="rounded bg-indigo-50 px-2 py-0.5 text-[10.5px] font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
              Hemat Token
            </span>
          </div>
          <p className="mt-1 max-w-2xl text-[12px] leading-relaxed text-slate-500 dark:text-slate-400">
            Atur endpoint dan model khusus yang lebih murah atau cepat untuk menganalisis urutan
            perbaikan, ketergantungan impor antar-file, dan risiko perubahan di tab{' '}
            <strong>Perubahan</strong>. Pelacakan daftar &amp; progres tetap berjalan lokal (0 token).
          </p>
        </div>

        {onOpenChangesPanel && (
          <button
            type="button"
            onClick={onOpenChangesPanel}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-[12px] font-medium text-indigo-700 transition-colors hover:bg-indigo-50 dark:border-indigo-800 dark:bg-slate-900 dark:text-indigo-200 dark:hover:bg-indigo-950 whitespace-nowrap"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Buka Panel Perubahan
          </button>
        )}
      </div>

      {/* Ringkasan Konfigurasi Aktif */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Sumber Aktif
          </div>
          <div className="mt-1 truncate text-[13px] font-semibold text-slate-900 dark:text-white">
            {assistantAi.effectiveLabel}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Model Asisten
          </div>
          <div
            className="mt-1 truncate font-mono text-[12.5px] font-semibold text-indigo-700 dark:text-indigo-300"
            title={effectiveModelLabel}
          >
            {effectiveModelLabel}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Token Sesi Asisten
          </div>
          <div className="mt-1 font-mono text-[13px] font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
            {assistantAi.sessionTokens.toLocaleString('id-ID')} tok
          </div>
        </div>
      </div>

      {/* Form Pengaturan — memakai helper bersama ProviderGatewayFields */}
      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5 dark:border-slate-800 dark:bg-slate-900">
        <div>
          <label className="mb-1.5 block text-[12px] font-semibold text-slate-800 dark:text-slate-100">
            Sumber Provider Asisten
          </label>
          <select
            value={assistantAi.config.providerSource}
            onChange={(e) => assistantAi.updateConfig({ providerSource: e.target.value })}
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-[12.5px] text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          >
            <option value="__active__">Ikut provider engine koding utama</option>
            {assistantAi.providers.map((p) => (
              <option key={p.id} value={p.id}>
                Provider tersimpan: {p.name} ({p.model || 'model default'})
              </option>
            ))}
            <option value="__custom__">Endpoint kustom (Base URL, Secret, API Key sendiri)</option>
          </select>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Pilih profil provider dari tab <strong>Provider Engine Koding</strong> untuk memakai
            kredensialnya, atau pilih <strong>Endpoint kustom</strong> untuk mengisi Base URL,
            Secret, API Key, Tes Koneksi, dan model sendiri.
          </p>
        </div>

        {isCustomSource ? (
          <div className="space-y-4">
            <ProviderGatewayFields
              baseUrl={assistantAi.config.customEndpoint}
              onChangeBaseUrl={(val) => assistantAi.updateConfig({ customEndpoint: val })}
              secretEnvName={assistantAi.config.secretEnvName || ''}
              onChangeSecretEnvName={(val) =>
                assistantAi.updateConfig({ secretEnvName: val.trim() ? val : undefined })
              }
              configuredSecrets={assistantAi.configuredSecrets}
              secretHelperText="Opsional: gunakan Secret yang sudah diatur di server agar API Key tidak perlu diisi ulang."
              apiKey={assistantAi.config.apiKey}
              onChangeApiKey={(val) => assistantAi.updateConfig({ apiKey: val })}
              apiKeyLabel="API Key Asisten (hanya di memori sesi)"
              apiKeyHelperText="Demi keamanan, API Key kustom hanya disimpan di memori sesi aktif (tidak ditulis ke browser/localStorage). Simpan ke Provider & Google Sheet atau gunakan Secret server agar permanen saat Ctrl+F5."
              isTesting={assistantAi.isTesting}
              canTestConnection={assistantAi.canTestConnection}
              onTestConnection={assistantAi.onTestConnection}
              testStatus={assistantAi.testStatus}
              testMessage={assistantAi.testMessage}
              keyInfo={assistantAi.keyInfo}
              models={assistantAi.models}
              model={assistantAi.config.model}
              onChangeModel={(val) => assistantAi.updateConfig({ model: val })}
              modelInputLabel="ID Model Asisten Koding"
              modelPlaceholder="mis. google/gemini-2.0-flash-001 atau llama-3.1-8b-instant"
            />

            {assistantAi.config.customEndpoint.trim() && onSaveCustomToSheet && (
              <div className="flex flex-col gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 sm:flex-row sm:items-end sm:justify-between dark:border-emerald-900 dark:bg-emerald-950/40">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold text-emerald-900 dark:text-emerald-200">
                    <ShieldCheck className="h-4 w-4 shrink-0" />
                    <span>Simpan permanen ke Provider &amp; Google Sheet</span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-emerald-800/90 dark:text-emerald-300/90">
                    {sheetsConfigured
                      ? 'Endpoint & API Key akan dienkripsi (AES-256-GCM + SHA-256+Salt) lalu disinkronkan ke tab Providers Google Sheet agar tidak perlu input ulang setelah Ctrl+F5.'
                      : 'Endpoint & kredensial akan ditambahkan ke daftar Provider Engine. Hubungkan Google Sheet di tab Google Sheets agar ikut tersinkron permanen.'}
                  </p>
                  <input
                    type="text"
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
                    placeholder={`Nama profil (opsional, mis. ${defaultProfileName})`}
                    className="w-full rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-[12px] text-slate-900 focus:border-emerald-500 focus:outline-none dark:border-emerald-800 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <button
                  type="button"
                  disabled={
                    !assistantAi.config.apiKey.trim() &&
                    !(
                      assistantAi.config.secretEnvName &&
                      assistantAi.configuredSecrets.includes(assistantAi.config.secretEnvName)
                    )
                  }
                  onClick={() => {
                    onSaveCustomToSheet(profileName.trim() || defaultProfileName);
                    setProfileName('');
                  }}
                  className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-[12px] font-medium text-white transition-colors hover:bg-emerald-700 disabled:opacity-50 dark:hover:bg-emerald-500 whitespace-nowrap"
                >
                  <Save className="h-3.5 w-3.5" />
                  Simpan ke Provider &amp; Google Sheet
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="text-[12px] text-slate-600 dark:text-slate-300">
                Menggunakan kredensial dari <strong>{assistantAi.effectiveLabel}</strong>. Klik{' '}
                <strong>Tes Koneksi</strong> untuk memuat daftar model ke dropdown.
              </div>
              <button
                type="button"
                disabled={assistantAi.isTesting || !assistantAi.canTestConnection}
                onClick={assistantAi.onTestConnection}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-50 dark:hover:bg-indigo-500 whitespace-nowrap"
              >
                {assistantAi.isTesting ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : null}
                {assistantAi.isTesting ? 'Mengetes...' : 'Tes Koneksi'}
              </button>
            </div>

            {assistantAi.testStatus === 'ok' && (
              <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[12px] text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  {assistantAi.testMessage}
                  {assistantAi.keyInfo?.label ? ` (${assistantAi.keyInfo.label})` : ''}
                </span>
              </div>
            )}
            {assistantAi.testStatus === 'error' && (
              <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-200">
                {assistantAi.testMessage}
              </p>
            )}

            <ProviderModelDropdown
              models={assistantAi.models}
              model={assistantAi.config.model}
              onChangeModel={(val) => assistantAi.updateConfig({ model: val })}
              modelInputLabel="ID Model Asisten Koding (kosong = ikut model provider)"
              modelPlaceholder="mis. google/gemini-2.0-flash-001 atau openai/gpt-4o-mini"
            />
          </div>
        )}

        <div className="space-y-2">
          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-indigo-200 bg-indigo-50/50 p-3 text-[12px] text-slate-800 dark:border-indigo-900 dark:bg-indigo-950/40 dark:text-slate-200">
            <input
              type="checkbox"
              checked={assistantAi.config.autoReviewOnNewEdits}
              onChange={(e) =>
                assistantAi.updateConfig({ autoReviewOnNewEdits: e.target.checked })
              }
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 accent-indigo-600"
            />
            <div>
              <div className="font-semibold">
                Otomatis analisa ringkasan tiap jawaban AI utama &amp; usulan file (disarankan)
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Begitu AI utama selesai menjawab (baik usulan kode, rencana, maupun konfirmasi
                sebelum menulis kode), sistem memadatkan inti jawabannya agar hemat token lalu
                Asisten AI menampilkan rangkuman, dampak, progres (%), dan peringatan bila AI
                melenceng atau halu.
              </p>
            </div>
          </label>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-[12px] text-slate-800 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-200">
            <input
              type="checkbox"
              checked={assistantAi.config.autoAnalyzeOnFailure}
              onChange={(e) =>
                assistantAi.updateConfig({ autoAnalyzeOnFailure: e.target.checked })
              }
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 accent-indigo-600"
            />
            <div>
              <div className="font-semibold">
                Otomatis review ulang saat ada file gagal diterapkan
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Opsional untuk menyusun ulang saran perbaikan secara otomatis jika ada blok patch
                yang tidak cocok.
              </p>
            </div>
          </label>
        </div>

        {assistantAi.error && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-300">
            {assistantAi.error}
          </div>
        )}
      </div>
    </div>
  );
}
