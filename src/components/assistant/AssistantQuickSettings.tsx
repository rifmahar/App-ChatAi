/**
 * AssistantQuickSettings — popover opsi cepat Asisten Koding
 * (auto-review, auto-analisa kegagalan, info provider kustom).
 */
import { KeyRound, X } from 'lucide-react';
import type { AssistantAiPanelBinding } from './assistantTypes';

interface AssistantQuickSettingsProps {
  assistantAi: AssistantAiPanelBinding;
  onClose: () => void;
}

export function AssistantQuickSettings({ assistantAi, onClose }: AssistantQuickSettingsProps) {
  const isCustomSource = assistantAi.config.providerSource === '__custom__';

  return (
    <div className="mt-2.5 space-y-2 rounded-lg border border-slate-200 bg-white p-2.5 text-[11.5px] dark:border-slate-800 dark:bg-slate-950">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-slate-800 dark:text-slate-100">
          Opsi Cepat Asisten AI
        </span>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-700 dark:text-slate-300">
        <input
          type="checkbox"
          checked={assistantAi.config.autoReviewOnNewEdits}
          onChange={(e) => assistantAi.updateConfig({ autoReviewOnNewEdits: e.target.checked })}
          className="h-3.5 w-3.5 rounded border-slate-300 accent-indigo-600"
        />
        <span>Otomatis analisa ringkasan tiap jawaban AI utama &amp; usulan file</span>
      </label>
      <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-700 dark:text-slate-300">
        <input
          type="checkbox"
          checked={assistantAi.config.autoAnalyzeOnFailure}
          onChange={(e) => assistantAi.updateConfig({ autoAnalyzeOnFailure: e.target.checked })}
          className="h-3.5 w-3.5 rounded border-slate-300 accent-indigo-600"
        />
        <span>Otomatis review ulang saat ada patch gagal diterapkan</span>
      </label>
      {/* BUDGET (C.11): batas token sesi untuk review AI berbayar */}
      <div className="space-y-1 rounded-md border border-slate-200 bg-slate-50/80 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-950">
        <label className="flex items-center justify-between gap-2 text-[11px] text-slate-700 dark:text-slate-300">
          <span>Batas token sesi (review AI)</span>
          <input
            type="number"
            min={1000}
            step={1000}
            value={assistantAi.maxSessionTokens}
            onChange={(e) => assistantAi.updateBudgetCap(Number(e.target.value))}
            className="w-24 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-right font-mono text-[11px] tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </label>
        <p className="text-[10px] leading-snug text-slate-500 dark:text-slate-400">
          Saat pemakaian mencapai batas, review otomatis dijeda (mode hemat) — review manual
          tetap bisa dijalankan setelah batas dinaikkan.
        </p>
      </div>
      {/* AUTO-PILOT: saklar utama on/off */}
      <div className="space-y-1 rounded-md border border-emerald-200 bg-emerald-50/70 px-2.5 py-2 dark:border-emerald-800 dark:bg-emerald-950/40">
        <label className="flex cursor-pointer items-center gap-2 text-[11px] font-semibold text-emerald-900 dark:text-emerald-100">
          <input
            type="checkbox"
            checked={assistantAi.config.autoPilot === true}
            onChange={(e) => assistantAi.updateConfig({ autoPilot: e.target.checked })}
            className="h-3.5 w-3.5 rounded border-slate-300 accent-emerald-600"
          />
          <span>Auto-Pilot: asisten menjalankan tugas otomatis</span>
        </label>
        <p className="text-[10px] leading-snug text-emerald-800/80 dark:text-emerald-200/80">
          Lanjutkan respons terpotong, perbaiki patch gagal, & beri ide saat tugas selesai.
          Permintaan file tetap dikonfirmasi ke Anda.
        </p>
        {assistantAi.config.autoPilot && (
          <p className="font-mono text-[10px] tabular-nums text-emerald-700 dark:text-emerald-300">
            Aksi otomatis terpakai: {assistantAi.autoPilotActionsUsed}
          </p>
        )}
      </div>
      {isCustomSource && (
        <div className="flex items-center gap-1.5 text-[10.5px] text-slate-500">
          <KeyRound className="h-3 w-3 shrink-0" />
          <span className="truncate">{assistantAi.effectiveLabel}</span>
        </div>
      )}
      {/* Muat daftar model secara eksplisit (3.8) — tidak lagi bergantung pada Tes Koneksi */}
      {assistantAi.canTestConnection && (
        <button
          type="button"
          disabled={assistantAi.isLoadingModels}
          onClick={assistantAi.onLoadModels}
          className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          {assistantAi.isLoadingModels ? 'Memuat model...' : 'Muat daftar model'}
        </button>
      )}
      {assistantAi.onOpenEngineSettings && (
        <button
          type="button"
          onClick={assistantAi.onOpenEngineSettings}
          className="w-full rounded-md border border-indigo-200 bg-indigo-50/70 px-2.5 py-1.5 text-[11px] font-semibold text-indigo-700 transition-colors hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-200"
        >
          Atur Provider, Secret &amp; Model di Pengaturan
        </button>
      )}
    </div>
  );
}