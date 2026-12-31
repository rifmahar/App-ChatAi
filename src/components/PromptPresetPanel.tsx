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
  FileText,
  Search,
  Wand2,
  X,
} from 'lucide-react';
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
  const [activeCategory, setActiveCategory] = useState<'semua' | PromptPresetCategory>('semua');
  const [searchQuery, setSearchQuery] = useState('');
  const [previewPreset, setPreviewPreset] = useState<PromptPreset | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setPreviewPreset(null);
      return;
    }
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 40);
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        if (previewPreset) {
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
  }, [open, onClose, previewPreset]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { semua: PROMPT_PRESETS.length };
    for (const cat of PROMPT_PRESET_CATEGORIES) {
      counts[cat.id] = PROMPT_PRESETS.filter((p) => p.category === cat.id).length;
    }
    return counts;
  }, []);

  const visiblePresets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return PROMPT_PRESETS.filter((preset) => {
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
  }, [activeCategory, searchQuery]);

  const activeCategoryMeta = useMemo(() => {
    if (activeCategory === 'semua') {
      return {
        label: 'Semua Preset',
        description: 'Kumpulan template terstruktur untuk Build APK, Web, Backend, Audit, dan Dokumentasi.',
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
    onSelectPreset(preset);
    onClose();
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
                {PROMPT_PRESETS.length} template terstruktur — preset bertanda PRD dapat memproses docs/PRD.md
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
          {PROMPT_PRESET_CATEGORIES.map((cat) => {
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

            {PROMPT_PRESET_CATEGORIES.map((cat) => {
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

          {/* Area Kanan: Pratinjau atau Grid Kartu */}
          <div className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
            {previewPreset ? (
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
                    <span>
                      {usePrdOnPreset && isPrdPreset(previewPreset)
                        ? 'Gunakan & Buka PRD'
                        : 'Gunakan Preset Ini'}
                    </span>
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
                    {isPrdPreset(previewPreset) && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                        <FileText className="h-3 w-3" />
                        Mendukung PRD
                      </span>
                    )}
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
                      Coba kata kunci lain seperti APK, web, database, keamanan, atau dokumentasi.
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
                      const supportsPrd = isPrdPreset(preset);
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
                              {supportsPrd && (
                                <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                                  <FileText className="h-2.5 w-2.5" />
                                  PRD
                                </span>
                              )}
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
          <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={usePrdOnPreset}
              onChange={(e) => onToggleUsePrd(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 accent-indigo-600"
            />
            <span>Gunakan modal PRD saat memilih preset Build</span>
          </label>
          <span className="text-[11.5px] text-slate-400 dark:text-slate-500">
            Menampilkan {visiblePresets.length} dari {PROMPT_PRESETS.length} preset · Sunting [ ... ] sebelum kirim
          </span>
        </div>
      </div>
    </div>
  );
}