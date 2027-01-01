/**
 * PromptPresetPanel — modal katalog preset prompt siap pakai yang luas & nyaman dipindai.
 *
 * Desktop: modal tengah besar dengan sidebar kategori kiri + grid kartu 2-3 kolom + pratinjau prompt.
 * Mobile: modal penuh dengan tab kategori geser horizontal + daftar kartu 1 kolom.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  Loader2,
  Search,
  Wand2,
  X,
} from 'lucide-react';
import {
  PROMPT_PRESETS,
  PROMPT_PRESET_CATEGORIES,
} from '../data/promptPresets';
import { enhanceUserPrompt } from '../lib/promptEnhancer';
import type { OpenRouterConfig } from '../types';
import { isBuildCategory } from '../data/buildCategories';
import type { PromptPreset, PromptPresetCategory } from '../data/promptPresets';

interface PromptPresetPanelProps {
  open: boolean;
  onClose: () => void;
  /** Config provider aktif — dipakai untuk enhance sisipan di belakang layar */
  config: OpenRouterConfig;
  /** Dipanggil saat preset dipakai; finalPrompt berisi hasil enhance (alur sisipkan) */
  onSelectPreset: (preset: PromptPreset, finalPrompt?: string) => void;
}

export function PromptPresetPanel({
  open,
  onClose,
  config,
  onSelectPreset,
}: PromptPresetPanelProps) {
  const [activeCategory, setActiveCategory] = useState<'semua' | PromptPresetCategory>('semua');
  const [searchQuery, setSearchQuery] = useState('');
  const [previewPreset, setPreviewPreset] = useState<PromptPreset | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Alur pemakaian preset: pilih "Gunakan Langsung" atau "Sisipkan dengan
  // Tambahan Perintah" (di-enhance di belakang layar sebelum masuk kotak chat).
  const [pendingPreset, setPendingPreset] = useState<PromptPreset | null>(null);
  const [insertStep, setInsertStep] = useState<'choice' | 'input'>('choice');
  const [extraCommand, setExtraCommand] = useState('');
  const [isEnhancing, setIsEnhancing] = useState(false);
  const [enhanceError, setEnhanceError] = useState('');
  const enhanceAbortRef = useRef<AbortController | null>(null);

  const resetPendingPreset = (): void => {
    enhanceAbortRef.current?.abort();
    enhanceAbortRef.current = null;
    setPendingPreset(null);
    setInsertStep('choice');
    setExtraCommand('');
    setIsEnhancing(false);
    setEnhanceError('');
  };

  useEffect(() => {
    if (!open) {
      setPreviewPreset(null);
      resetPendingPreset();
      return;
    }
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 40);
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        if (pendingPreset) {
          resetPendingPreset();
        } else if (previewPreset) {
          setPreviewPreset(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose, previewPreset, pendingPreset]);

  // Preset panel khusus preset non-build — kategori Build (APK/Web) dipisah ke BuildModal.
  const nonBuildPresets = useMemo(
    () => PROMPT_PRESETS.filter((p) => !isBuildCategory(p.category)),
    []
  );
  const visibleCategories = useMemo(
    () => PROMPT_PRESET_CATEGORIES.filter((c) => !isBuildCategory(c.id)),
    []
  );

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { semua: nonBuildPresets.length };
    for (const cat of visibleCategories) {
      counts[cat.id] = nonBuildPresets.filter((p) => p.category === cat.id).length;
    }
    return counts;
  }, [nonBuildPresets, visibleCategories]);

  const visiblePresets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return nonBuildPresets.filter((preset) => {
      if (activeCategory !== 'semua' && preset.category !== activeCategory) {
        return false;
      }
      if (!q) return true;
      return (
        preset.label.toLowerCase().includes(q) ||
        preset.description.toLowerCase().includes(q) ||
        preset.prompt.toLowerCase().includes(q)
      );
    });
  }, [nonBuildPresets, activeCategory, searchQuery]);

  const activeCategoryMeta = useMemo(() => {
    if (activeCategory === 'semua') {
      return {
        label: 'Semua Preset',
        description: 'Kumpulan template aturan & standar untuk Backend & API, Audit, dan Dokumentasi.',
      };
    }
    const found = PROMPT_PRESET_CATEGORIES.find((c) => c.id === activeCategory);
    return {
      label: found?.label || 'Preset',
      description: found?.description || '',
    };
  }, [activeCategory]);

  if (!open) return null;

  const handleChoosePreset = (preset: PromptPreset): void => {
    // Jangan langsung memakai preset — tampilkan pilihan: langsung atau sisipkan.
    setPreviewPreset(null);
    setPendingPreset(preset);
    setInsertStep('choice');
    setExtraCommand('');
    setEnhanceError('');
  };

  const handleUseDirect = (): void => {
    if (!pendingPreset) return;
    onSelectPreset(pendingPreset);
    resetPendingPreset();
    onClose();
  };

  // Alur sisipkan: preset (sebagai template) + perintah tambahan pengguna
  // di-enhance di belakang layar, hasil akhirnya masuk ke kotak input utama.
  const handleConfirmInsert = async (): Promise<void> => {
    if (!pendingPreset) return;
    const extra = extraCommand.trim();
    if (!extra) {
      setEnhanceError('Tulis fokus/perintah tambahan terlebih dahulu.');
      return;
    }
    setEnhanceError('');
    setIsEnhancing(true);
    const controller = new AbortController();
    enhanceAbortRef.current = controller;
    try {
      const enhanced = await enhanceUserPrompt({
        config,
        currentInput: extra,
        selectedPresetPrompt: pendingPreset.prompt,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const finalPrompt =
        enhanced ||
        `${pendingPreset.prompt}\n\n## Fokus Tambahan dari Pengguna:\n${extra}`;
      onSelectPreset(pendingPreset, finalPrompt);
      resetPendingPreset();
      onClose();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setEnhanceError(
        'Gagal meng-enhance prompt. Periksa koneksi provider, atau gunakan "Gunakan Langsung".'
      );
    } finally {
      if (enhanceAbortRef.current === controller) {
        enhanceAbortRef.current = null;
      }
      setIsEnhancing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-5 lg:p-8"
      role="dialog"
      aria-modal="true"
      aria-label="Katalog Preset Prompt"
    >
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-slate-950/60"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Modal Utama Besar & Lapang */}
      <div className="relative z-10 flex h-[90vh] max-h-[780px] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex shrink-0 flex-col gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
              <Wand2 className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-[16px] font-semibold tracking-tight text-slate-900 dark:text-white">
                Preset Prompt
              </h2>
              <p className="truncate text-[12px] text-slate-500 dark:text-slate-400">
                {nonBuildPresets.length} template aturan & standar prompt — build APK/Web ada di menu Build
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex-1 sm:w-64 sm:flex-initial">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  if (previewPreset) setPreviewPreset(null);
                }}
                placeholder="Cari preset (mis. APK, API, SEO)..."
                aria-label="Cari preset prompt"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-8 text-[12.5px] text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Hapus pencarian"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup modal preset"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Filter Kategori Horizontal (Mobile / Tablet) */}
        <div className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-slate-200 bg-slate-50 px-4 py-2.5 [scrollbar-width:none] dark:border-slate-800 dark:bg-slate-950 md:hidden [&::-webkit-scrollbar]:hidden">
          <button
            type="button"
            onClick={() => {
              setActiveCategory('semua');
              setPreviewPreset(null);
            }}
            className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors ${
              activeCategory === 'semua'
                ? 'bg-indigo-600 text-white'
                : 'border border-slate-200 bg-white text-slate-600 hover:text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
            }`}
          >
            Semua ({categoryCounts.semua})
          </button>
          {visibleCategories.map((cat) => {
            const active = activeCategory === cat.id;
            const Icon = cat.icon;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  setActiveCategory(cat.id);
                  setPreviewPreset(null);
                }}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors ${
                  active
                    ? 'bg-indigo-600 text-white'
                    : 'border border-slate-200 bg-white text-slate-600 hover:text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{cat.label}</span>
                <span className="opacity-75">({categoryCounts[cat.id] || 0})</span>
              </button>
            );
          })}
        </div>

        {/* Body 2-Kolom di Desktop */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Sidebar Kategori Desktop */}
          <aside className="hidden w-[232px] shrink-0 flex-col gap-1 overflow-y-auto border-r border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950 md:flex">
            <div className="px-2.5 pb-1.5 pt-1 text-[10.5px] font-semibold tracking-wider text-slate-400 uppercase dark:text-slate-500">
              Kategori
            </div>
            <button
              type="button"
              onClick={() => {
                setActiveCategory('semua');
                setPreviewPreset(null);
              }}
              className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-[13px] font-medium transition-colors ${
                activeCategory === 'semua'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-700 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <span className="inline-flex items-center gap-2.5">
                <Wand2 className="h-4 w-4 shrink-0" />
                <span>Semua Preset</span>
              </span>
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  activeCategory === 'semua'
                    ? 'text-indigo-100'
                    : 'text-slate-400 dark:text-slate-500'
                }`}
              >
                {categoryCounts.semua}
              </span>
            </button>

            {visibleCategories.map((cat) => {
              const active = activeCategory === cat.id;
              const Icon = cat.icon;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setActiveCategory(cat.id);
                    setPreviewPreset(null);
                  }}
                  className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-[13px] font-medium transition-colors ${
                    active
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="inline-flex min-w-0 items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{cat.label}</span>
                  </span>
                  <span
                    className={`shrink-0 font-mono text-[11px] tabular-nums ${
                      active
                        ? 'text-indigo-100'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {categoryCounts[cat.id] || 0}
                  </span>
                </button>
              );
            })}
          </aside>

          {/* Area Kanan: Pilihan Pemakaian / Pratinjau / Grid Kartu */}
          <div className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
            {pendingPreset ? (
              <div className="mx-auto flex h-full max-w-xl flex-col gap-4">
                <button
                  type="button"
                  onClick={resetPendingPreset}
                  disabled={isEnhancing}
                  className="inline-flex self-start items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Kembali ke Daftar</span>
                </button>

                <div className="rounded-2xl border border-indigo-200 bg-indigo-50 p-4 dark:border-indigo-800 dark:bg-indigo-950/50">
                  <div className="flex items-center gap-3">
                    <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
                      <pendingPreset.icon className="h-5 w-5" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-[14.5px] font-semibold text-slate-900 dark:text-white">
                        {pendingPreset.label}
                      </h3>
                      <p className="mt-0.5 text-[12px] text-slate-600 dark:text-slate-300">
                        Pilih cara menggunakan preset ini.
                      </p>
                    </div>
                  </div>
                </div>

                {insertStep === 'choice' ? (
                  <div className="space-y-3">
                    <button
                      type="button"
                      onClick={handleUseDirect}
                      className="w-full rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-left transition-colors hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/50"
                    >
                      <span className="block text-[13px] font-semibold text-emerald-700 dark:text-emerald-200">
                        Gunakan Langsung
                      </span>
                      <span className="mt-0.5 block text-[11.5px] text-emerald-600/80 dark:text-emerald-300/80">
                        Masukkan preset apa adanya ke kotak chat utama.
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setInsertStep('input')}
                      className="w-full rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-left transition-colors hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/50 dark:hover:bg-indigo-900/50"
                    >
                      <span className="block text-[13px] font-semibold text-indigo-700 dark:text-indigo-200">
                        Sisipkan dengan Tambahan Perintah
                      </span>
                      <span className="mt-0.5 block text-[11.5px] text-indigo-600/80 dark:text-indigo-300/80">
                        Tambahkan fokus spesifik (mis. audit khusus menu XXX), lalu di-enhance otomatis.
                      </span>
                    </button>
                  </div>
                ) : (
                  <div className="flex min-h-0 flex-1 flex-col gap-3">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="preset-extra-command"
                        className="block text-[12.5px] font-semibold text-slate-800 dark:text-slate-100"
                      >
                        Perintah Tambahan
                      </label>
                      <textarea
                        id="preset-extra-command"
                        rows={4}
                        value={extraCommand}
                        onChange={(e) => setExtraCommand(e.target.value)}
                        disabled={isEnhancing}
                        placeholder="Contoh: fokus hanya pada bagian menu transaksi, cari kebocoran state dan race condition..."
                        className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[13px] text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                      <p className="text-[11.5px] leading-relaxed text-slate-500 dark:text-slate-400">
                        Preset + perintah tambahan akan digabung dan di-enhance di belakang layar sebelum masuk kotak chat.
                      </p>
                    </div>

                    {enhanceError && (
                      <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300">
                        {enhanceError}
                      </p>
                    )}

                    <div className="mt-auto flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setInsertStep('choice')}
                        disabled={isEnhancing}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[12px] font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        Kembali
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleConfirmInsert()}
                        disabled={isEnhancing}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-[12px] font-semibold text-white transition-colors hover:bg-indigo-700 disabled:opacity-60 dark:hover:bg-indigo-500"
                      >
                        {isEnhancing ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            <span>Meng-enhance...</span>
                          </>
                        ) : (
                          <>
                            <Wand2 className="h-3.5 w-3.5" />
                            <span>Sisipkan &amp; Enhance</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : previewPreset ? (
              <div className="flex h-full flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setPreviewPreset(null)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>Kembali ke Daftar</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleChoosePreset(previewPreset)}
                    className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-[12.5px] font-semibold text-white transition-colors hover:bg-indigo-700 dark:hover:bg-indigo-500"
                  >
                    <span>Gunakan Preset Ini</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950 dark:text-indigo-400">
                        <previewPreset.icon className="h-5 w-5" />
                      </span>
                      <div>
                        <h3 className="text-[15px] font-semibold text-slate-900 dark:text-white">
                          {previewPreset.label}
                        </h3>
                        <p className="mt-0.5 text-[12.5px] text-slate-500 dark:text-slate-400">
                          {previewPreset.description}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="min-h-0 flex-1 overflow-auto rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950">
                  <pre className="whitespace-pre-wrap font-mono text-[12px] leading-relaxed text-slate-700 dark:text-slate-200">
                    {previewPreset.prompt}
                  </pre>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Judul kategori aktif */}
                <div className="flex flex-wrap items-end justify-between gap-2 pb-1">
                  <div>
                    <h3 className="font-display text-[15px] font-semibold text-slate-900 dark:text-white">
                      {searchQuery.trim()
                        ? `Hasil pencarian "${searchQuery.trim()}"`
                        : activeCategoryMeta.label}
                    </h3>
                    {!searchQuery.trim() && activeCategoryMeta.description && (
                      <p className="mt-0.5 text-[12.5px] text-slate-500 dark:text-slate-400">
                        {activeCategoryMeta.description}
                      </p>
                    )}
                  </div>
                  <span className="font-mono text-[11.5px] text-slate-400 dark:text-slate-500">
                    {visiblePresets.length} preset
                  </span>
                </div>

                {visiblePresets.length === 0 ? (
                  <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-6 py-14 text-center dark:border-slate-700 dark:bg-slate-950">
                    <Search className="mb-3 h-7 w-7 text-slate-400" />
                    <p className="text-[13.5px] font-medium text-slate-800 dark:text-slate-200">
                      Tidak ada preset yang cocok dengan &ldquo;{searchQuery.trim()}&rdquo;
                    </p>
                    <p className="mt-1 text-[12px] text-slate-500 dark:text-slate-400">
                      Coba kata kunci lain seperti API, database, keamanan, atau dokumentasi.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setActiveCategory('semua');
                      }}
                      className="mt-4 rounded-xl bg-indigo-600 px-4 py-2 text-[12px] font-medium text-white hover:bg-indigo-700 dark:hover:bg-indigo-500"
                    >
                      Reset Pencarian
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
                    {visiblePresets.map((preset) => {
                      const Icon = preset.icon;
                      return (
                        <div
                          key={preset.id}
                          className="group flex h-full flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 transition-colors hover:border-indigo-400 hover:bg-indigo-50 dark:border-slate-800 dark:bg-slate-950 dark:hover:border-indigo-600 dark:hover:bg-indigo-950"
                        >
                          <button
                            type="button"
                            onClick={() => handleChoosePreset(preset)}
                            className="flex flex-1 flex-col items-start text-left"
                          >
                            <div className="mb-3 flex w-full items-center justify-between gap-2">
                              <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 transition-colors group-hover:bg-indigo-600 group-hover:text-white dark:bg-indigo-950 dark:text-indigo-400 dark:group-hover:bg-indigo-500 dark:group-hover:text-white">
                                <Icon className="h-4.5 w-4.5" />
                              </span>
                            </div>
                            <h4 className="text-[13.5px] font-semibold leading-snug text-slate-900 group-hover:text-indigo-700 dark:text-white dark:group-hover:text-indigo-200">
                              {preset.label}
                            </h4>
                            <p className="mt-1.5 text-[12px] leading-relaxed text-slate-500 dark:text-slate-400">
                              {preset.description}
                            </p>
                          </button>

                          <div className="mt-3.5 flex items-center justify-between border-t border-slate-100 pt-2.5 dark:border-slate-800">
                            <button
                              type="button"
                              onClick={() => setPreviewPreset(preset)}
                              className="inline-flex items-center gap-1 text-[11.5px] font-medium text-slate-500 transition-colors hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-300"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              <span>Lihat isi</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleChoosePreset(preset)}
                              className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-indigo-600 transition-colors hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-200"
                            >
                              <span>Pakai</span>
                              <ArrowRight className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 text-[12px] text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
          <span className="font-medium text-slate-700 dark:text-slate-300">
            Preset berisi aturan &amp; standar — isi tugas Anda sendiri di kotak chat
          </span>
          <span className="text-[11.5px] text-slate-400 dark:text-slate-500">
            Menampilkan {visiblePresets.length} dari {nonBuildPresets.length} preset · Sunting [ ... ] sebelum kirim
          </span>
        </div>
      </div>
    </div>
  );
}