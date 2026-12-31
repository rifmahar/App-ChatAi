/**
 * PromptPresetPanel — panel preset prompt siap pakai (Build APK, audit kode,
 * perbaikan bug, performa, dsb.).
 *
 * Mobile: bottom-sheet dengan backdrop. Desktop: popover di atas input chat.
 * Memilih kartu mengirim isi prompt ke onSelectPreset (mengisi input chat agar
 * pengguna bisa menyunting placeholder [ ... ] sebelum mengirim).
 */
import { useMemo, useState } from 'react';
import { FileText, Wand2, X } from 'lucide-react';
import {
  isPrdPreset,
  PROMPT_PRESETS,
  PROMPT_PRESET_CATEGORIES,
} from '../data/promptPresets';
import type { PromptPreset, PromptPresetCategory } from '../data/promptPresets';

interface PromptPresetPanelProps {
  open: boolean;
  onClose: () => void;
  /** Dipanggil dengan objek preset lengkap agar pemanggil dapat membuka modal PRD bila relevan */
  onSelectPreset: (preset: PromptPreset) => void;
  usePrdOnPreset: boolean;
  onToggleUsePrd: (val: boolean) => void;
}

export function PromptPresetPanel({
  open,
  onClose,
  onSelectPreset,
  usePrdOnPreset,
  onToggleUsePrd,
}: PromptPresetPanelProps) {
  // Hooks harus dipanggil sebelum early-return `if (!open)`
  const [activeCategory, setActiveCategory] = useState<'semua' | PromptPresetCategory>('semua');

  const visiblePresets = useMemo(
    () =>
      activeCategory === 'semua'
        ? PROMPT_PRESETS
        : PROMPT_PRESETS.filter((p) => p.category === activeCategory),
    [activeCategory]
  );

  if (!open) return null;

  return (
    <>
      {/* Backdrop hanya di mobile agar panel fokus seperti bottom sheet */}
      <div
        className="fixed inset-0 z-40 bg-slate-950/40 backdrop-blur-[1px] sm:hidden"
        onClick={onClose}
        aria-hidden="true"
      />

      <div
        role="dialog"
        aria-label="Preset prompt"
        className="fixed inset-x-2 bottom-2 z-50 flex max-h-[78vh] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900 sm:absolute sm:inset-x-auto sm:bottom-full sm:right-0 sm:mb-3 sm:max-h-[460px] sm:w-[560px]"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-sm">
              <Wand2 className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h3 className="truncate text-[13.5px] font-semibold text-slate-900 dark:text-white">
                Preset Prompt
              </h3>
              <p className="truncate text-[11.5px] text-slate-500 dark:text-slate-400">
                Template terstruktur — preset Build bisa membuka panduan PRD.md
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup panel preset"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Filter kategori: bisa digeser di layar kecil */}
        <div className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-slate-200 px-3 py-2 [scrollbar-width:none] dark:border-slate-800 [&::-webkit-scrollbar]:hidden">
          <button
            type="button"
            onClick={() => setActiveCategory('semua')}
            className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[11.5px] font-medium transition-colors ${
              activeCategory === 'semua'
                ? 'bg-indigo-600 text-white dark:bg-indigo-500'
                : 'bg-slate-100 text-slate-600 hover:text-slate-900 dark:bg-slate-800 dark:text-slate-400 dark:hover:text-indigo-200'
            }`}
          >
            Semua ({PROMPT_PRESETS.length})
          </button>
          {PROMPT_PRESET_CATEGORIES.map((cat) => {
            const count = PROMPT_PRESETS.filter((p) => p.category === cat.id).length;
            const active = activeCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setActiveCategory(cat.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-[11.5px] font-medium transition-colors ${
                  active
                    ? 'bg-indigo-600 text-white dark:bg-indigo-500'
                    : 'bg-slate-100 text-slate-600 hover:text-slate-900 dark:bg-slate-800 dark:text-slate-400 dark:hover:text-indigo-200'
                }`}
              >
                <cat.icon className="h-3.5 w-3.5" />
                {cat.label} ({count})
              </button>
            );
          })}
        </div>

        {/* Daftar preset: 1 kolom di mobile, 2 kolom di desktop */}
        <div className="grid flex-1 gap-2 overflow-y-auto p-3 sm:grid-cols-2">
          {visiblePresets.map((preset) => {
            const supportsPrd = isPrdPreset(preset);
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  onSelectPreset(preset);
                  onClose();
                }}
                className="group flex flex-col gap-1.5 rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-left transition-colors hover:border-indigo-300 hover:bg-indigo-50/70 dark:border-slate-800 dark:bg-slate-950/40 dark:hover:border-indigo-800 dark:hover:bg-indigo-950/40"
              >
                <span className="flex w-full items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2">
                    <preset.icon className="h-4 w-4 shrink-0 text-indigo-500 dark:text-indigo-400" />
                    <span className="truncate text-[12.5px] font-semibold text-slate-900 dark:text-white">
                      {preset.label}
                    </span>
                  </span>
                  {supportsPrd && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                      <FileText className="h-2.5 w-2.5" />
                      PRD
                    </span>
                  )}
                </span>
                <span className="text-[11.5px] leading-snug text-slate-500 dark:text-slate-400">
                  {preset.description}
                </span>
              </button>
            );
          })}
        </div>

        {/* Toggle PRD & keterangan */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-4 py-2 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
          <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={usePrdOnPreset}
              onChange={(e) => onToggleUsePrd(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 accent-indigo-600"
            />
            <span>Gunakan modal PRD saat memilih preset Build</span>
          </label>
          <span className="text-slate-400 dark:text-slate-500">
            Sunting bagian [ ... ] sebelum kirim
          </span>
        </div>
      </div>
    </>
  );
}