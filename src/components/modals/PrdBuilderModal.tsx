/**
 * PrdBuilderModal — modal penyusun docs/PRD.md terstruktur dari preset Build
 * (Build APK, Build Web, dll.) maupun tombol PRD di kotak chat.
 *
 * Alur 2 langkah:
 * 1. Form input: Judul PRD + Prompt Build (terisi otomatis dari preset/draft) + tombol "Proses PRD".
 * 2. Pratinjau Markdown yang bisa disunting, opsi pin ringkasan ke Memori Proyek,
 *    serta aksi simpan saja / pakai di kotak chat / langsung mulai build.
 */
import { useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  FileText,
  Loader2,
  Play,
  Save,
  Sparkles,
  X,
} from 'lucide-react';
import type { OpenRouterConfig, WorkspaceFile } from '../../types';
import {
  PROMPT_PRESET_CATEGORIES,
  type PromptPreset,
} from '../../data/promptPresets';
import {
  buildBuildContextSummary,
  isBuildCategory,
  type BuildContext,
} from '../../data/buildCategories';
import {
  findPrdFile,
  generatePrdDocument,
  PRD_PATH,
} from '../../lib/prd';
import { enhanceUserPrompt } from '../../lib/promptEnhancer';

interface StackOption {
  id: string;
  label: string;
  note: string;
}

/** Saran stack per kategori Build — dipakai pada alur "Gunakan Preset Langsung". */
const STACK_SUGGESTIONS: Record<string, { label: string; recommended: string; options: StackOption[] }> = {
  apk: {
    label: 'Framework APK',
    recommended: 'flutter',
    options: [
      { id: 'flutter', label: 'Flutter (Dart)', note: 'UI konsisten Android & iOS, ekosistem besar, kurva belajar sedang.' },
      { id: 'kotlin', label: 'Kotlin Native', note: 'Performa terbaik untuk Android murni, kurva belajar lebih tinggi.' },
      { id: 'rn', label: 'React Native', note: 'Cocok jika sudah terbiasa JavaScript/React.' },
      { id: 'capacitor', label: 'Capacitor (Web-based)', note: 'Paling mudah bagi pemula web — membungkus aplikasi web jadi APK.' },
    ],
  },
  web: {
    label: 'Framework Web',
    recommended: 'react-vite',
    options: [
      { id: 'react-vite', label: 'React + Vite + Tailwind', note: 'Cepat & ringan, cocok untuk SPA dan dashboard.' },
      { id: 'next', label: 'Next.js', note: 'Pilih bila butuh SEO, SSR, atau routing berbasis file.' },
      { id: 'vue', label: 'Vue 3 + Vite', note: 'Sintaks ramah pemula, dokumentasi bagus.' },
      { id: 'svelte', label: 'SvelteKit', note: 'Sangat ringan dan sederhana, ekosistem lebih kecil.' },
    ],
  },
};

export interface SavePrdPayload {
  markdown: string;
  title: string;
  buildPrompt: string;
  pinToMemory: boolean;
  sendNow: boolean;
  insertPromptOnly: boolean;
}

export interface PrdBuilderModalProps {
  open: boolean;
  onClose: () => void;
  config: OpenRouterConfig;
  workspaceFiles: WorkspaceFile[];
  preset: PromptPreset | null;
  initialTitle?: string;
  initialPrompt?: string;
  /** Tugas yang sudah diketik user di kotak chat — prefill kolom "Tugas Anda" */
  initialTask?: string;
  /** Konteks build dari menu Build (APK/Web) — mengaktifkan mode "Add New PRD" */
  buildContext?: BuildContext | null;
  onSkipToPrompt: (prompt: string) => void;
  onSavePrd: (opts: SavePrdPayload) => void;
}

export function PrdBuilderModal({
  open,
  onClose,
  config,
  workspaceFiles,
  preset,
  initialTitle = '',
  initialPrompt = '',
  initialTask = '',
  buildContext = null,
  onSkipToPrompt,
  onSavePrd,
}: PrdBuilderModalProps): ReactElement | null {
  const [step, setStep] = useState<'choice' | 'idea' | 'input' | 'preview' | 'direct'>('input');
  const [title, setTitle] = useState('');
  const [buildPrompt, setBuildPrompt] = useState('');
  // Mode "Add New PRD": ide produk ditulis user dengan kata-kata sendiri.
  const [productIdea, setProductIdea] = useState('');
  const [directStack, setDirectStack] = useState('');
  const [directTask, setDirectTask] = useState('');
  const [directEnhanced, setDirectEnhanced] = useState('');
  const [isEnhancing, setIsEnhancing] = useState(false);
  const [generatedMarkdown, setGeneratedMarkdown] = useState('');
  const [usedAi, setUsedAi] = useState(false);
  const [pinToMemory, setPinToMemory] = useState(true);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);

  const existingPrd = findPrdFile(workspaceFiles);
  const categoryLabel = preset
    ? PROMPT_PRESET_CATEGORIES.find((c) => c.id === preset.category)?.label
    : undefined;
  // Alur pilihan (Langsung vs PRD) hanya untuk preset kategori Build (APK/Web).
  const isBuildPreset = !!preset && isBuildCategory(preset.category);
  const stackMeta = preset ? STACK_SUGGESTIONS[preset.category] : undefined;

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      abortRef.current = null;
      setIsProcessing(false);
      return;
    }

    const defaultTitle =
      initialTitle.trim() || preset?.label || '';
    const defaultPrompt = preset?.prompt || initialPrompt || '';

    // Konteks build → mode "Add New PRD"; preset build lama → layar pilihan; sisanya → form biasa.
    setStep(isBuildPreset ? 'choice' : buildContext ? 'idea' : 'input');
    setTitle(defaultTitle);
    // Pada mode idea, buildPrompt menyimpan ringkasan konteks build (tampil abu-abu).
    setBuildPrompt(
      buildContext ? buildBuildContextSummary(buildContext) : defaultPrompt
    );
    setGeneratedMarkdown('');
    setUsedAi(false);
    setPinToMemory(true);
    setIsProcessing(false);
    setErrorMsg('');
    setDirectStack('');
    // Prefill tugas dari kotak chat agar user tidak mengetik dua kali.
    setDirectTask(initialTask.trim());
    setProductIdea(initialTask.trim());
    setDirectEnhanced('');
    setIsEnhancing(false);

    window.setTimeout(() => {
      titleInputRef.current?.focus();
    }, 30);
  }, [open, preset, initialTitle, initialPrompt, initialTask, buildContext]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  if (!open) return null;

  const handleClose = (): void => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setIsProcessing(false);
    setIsEnhancing(false);
    onClose();
  };

  const handleProcessPrd = async (): Promise<void> => {
    const cleanTitle = title.trim();
    // Mode idea: ide produk user digabung dengan ringkasan konteks build.
    const ideaText = step === 'idea' ? productIdea.trim() : '';
    const cleanPrompt = ideaText
      ? [ideaText, buildPrompt.trim()].filter(Boolean).join('\n\n')
      : buildPrompt.trim();

    if (!cleanTitle) {
      setErrorMsg('Isi Judul PRD terlebih dahulu agar dokumen lebih terarah.');
      titleInputRef.current?.focus();
      return;
    }
    if (!cleanPrompt) {
      setErrorMsg(
        step === 'idea'
          ? 'Isi Product Idea terlebih dahulu sebelum memproses PRD.'
          : 'Isi Prompt Build terlebih dahulu sebelum memproses PRD.'
      );
      return;
    }

    setErrorMsg('');
    setIsProcessing(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const result = await generatePrdDocument({
        config,
        title: cleanTitle,
        buildPrompt: cleanPrompt,
        presetLabel: preset?.label,
        categoryLabel,
        workspaceFiles,
        signal: controller.signal,
      });
      setGeneratedMarkdown(result.markdown);
      setUsedAi(result.usedAi);
      setStep('preview');
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setErrorMsg('Proses PRD dibatalkan.');
      } else {
        setErrorMsg('Gagal memproses PRD. Silakan coba lagi.');
      }
    } finally {
      setIsProcessing(false);
      abortRef.current = null;
    }
  };

  // Alur "Gunakan Preset Langsung": tugas user + pilihan stack digabung dengan
  // preset (di belakang layer) oleh prompt enhancer menjadi prompt siap kirim.
  const handleDirectEnhance = async (): Promise<void> => {
      const task = directTask.trim();
      if (!task) {
        setErrorMsg('Isi tugas aplikasi Anda terlebih dahulu sebelum meng-enhance prompt.');
        return;
      }
      setErrorMsg('');
      setIsEnhancing(true);
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const chosen = directStack
          ? stackMeta?.options.find((o) => o.id === directStack)
          : undefined;
        const composed = [
          `Tugas: ${task}`,
          chosen ? `Stack pilihan: ${chosen.label} — ${chosen.note}` : '',
        ]
          .filter(Boolean)
          .join('\n');
        const enhanced = await enhanceUserPrompt({
          config,
          currentInput: composed,
          selectedPresetPrompt: preset?.prompt,
          signal: controller.signal,
        });
        setDirectEnhanced(enhanced);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          setErrorMsg('Proses enhance dibatalkan.');
        } else {
          setErrorMsg('Gagal meng-enhance prompt. Silakan coba lagi.');
        }
      } finally {
        setIsEnhancing(false);
        abortRef.current = null;
      }
    };

  const handleFinish = (mode: 'save' | 'insert' | 'send'): void => {
    const md = generatedMarkdown.trim();
    if (!md) {
      setErrorMsg('Isi Markdown PRD tidak boleh kosong.');
      return;
    }
    onSavePrd({
      markdown: md,
      title: title.trim() || preset?.label || 'Build Aplikasi',
      buildPrompt: buildPrompt.trim(),
      pinToMemory,
      sendNow: mode === 'send',
      insertPromptOnly: mode === 'insert',
    });
    handleClose();
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/65 p-3 backdrop-blur-xs sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Gunakan PRD untuk Build"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-3">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
              <FileText className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="truncate text-[15px] font-semibold text-slate-900 dark:text-white">
                  {step === 'choice'
                    ? 'Preset Build'
                    : step === 'idea'
                      ? 'Add New PRD'
                      : step === 'direct'
                        ? 'Gunakan Preset Langsung'
                        : step === 'input'
                          ? 'Gunakan PRD'
                          : `Pratinjau ${PRD_PATH}`}
                </h3>
                {preset && (
                  <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                    {categoryLabel ? `${categoryLabel} · ` : ''}
                    {preset.label}
                  </span>
                )}
              </div>
              <p className="truncate text-[12px] text-slate-500 dark:text-slate-400">
                {step === 'choice'
                  ? 'Pilih cara menggunakan preset build ini.'
                  : step === 'idea'
                    ? 'Tuliskan ide produk Anda — konteks build otomatis digabung saat PRD dibuat.'
                    : step === 'direct'
                    ? 'Tugas + pilihan framework + preset akan di-enhance menjadi prompt siap kirim.'
                    : step === 'input'
                      ? `Susun ${PRD_PATH} sebagai panduan resmi AI sebelum mulai build.`
                      : 'Tinjau atau sunting isi PRD sebelum disimpan ke workspace.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Tutup modal PRD"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {existingPrd && (step === 'input' || step === 'idea') && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-[12px] leading-relaxed text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
              File <span className="font-mono font-semibold">{existingPrd.path}</span> sudah ada
              di workspace. Menyimpan hasil baru akan memperbarui{' '}
              <span className="font-mono font-semibold">{PRD_PATH}</span> sebagai acuan build terbaru.
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[12px] text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
              {errorMsg}
            </div>
          )}

          {step === 'choice' ? (
            <div className="space-y-3">
              <p className="text-[12.5px] leading-relaxed text-slate-600 dark:text-slate-300">
                Preset <strong>{preset?.label}</strong> siap dipakai. Pilih cara menggunakannya:
              </p>
              <button
                type="button"
                onClick={() => setStep('direct')}
                className="w-full rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-left transition-colors hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/50 dark:hover:bg-indigo-900/50"
              >
                <span className="block text-[13px] font-semibold text-indigo-700 dark:text-indigo-200">
                  Susun Prompt Cepat
                </span>
                <span className="mt-0.5 block text-[11.5px] text-indigo-600/80 dark:text-indigo-300/80">
                  Isi tugas + pilih saran framework, lalu enhance menjadi prompt siap kirim.
                </span>
              </button>
              <button
                type="button"
                onClick={() => setStep('input')}
                className="w-full rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-left transition-colors hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/50"
              >
                <span className="block text-[13px] font-semibold text-emerald-700 dark:text-emerald-200">
                  Gunakan Preset untuk Membuat PRD
                </span>
                <span className="mt-0.5 block text-[11.5px] text-emerald-600/80 dark:text-emerald-300/80">
                  Susun {PRD_PATH} lengkap sebagai panduan resmi AI sebelum build.
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!preset) return;
                  handleClose();
                  onSkipToPrompt(preset.prompt);
                }}
                className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-left transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800"
              >
                <span className="block text-[13px] font-semibold text-slate-700 dark:text-slate-200">
                  Masukkan Preset Apa Adanya
                </span>
                <span className="mt-0.5 block text-[11.5px] text-slate-500 dark:text-slate-400">
                  Tanpa diproses — preset langsung masuk kotak chat untuk Anda sunting sendiri.
                </span>
              </button>
            </div>
          ) : step === 'direct' ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200 bg-slate-100/70 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-800/40">
                <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  Preset aktif — di belakang layer (tidak perlu disunting)
                </span>
                <pre className="mt-1 max-h-24 overflow-y-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  {preset?.prompt}
                </pre>
              </div>

              {stackMeta && (
                <div className="space-y-1.5">
                  <span className="block text-[12.5px] font-semibold text-slate-800 dark:text-slate-100">
                    Saran {stackMeta.label}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {stackMeta.options.map((opt) => {
                      const active = directStack === opt.id;
                      const recommended = opt.id === stackMeta.recommended;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          title={opt.note}
                          onClick={() => setDirectStack(active ? '' : opt.id)}
                          className={`rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium transition-colors ${
                            active
                              ? 'border-indigo-500 bg-indigo-600 text-white'
                              : 'border-slate-200 bg-white text-slate-600 hover:border-indigo-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                          }`}
                        >
                          {opt.label}
                          {recommended && (
                            <span
                              className={`ml-1 text-[10px] font-semibold ${
                                active
                                  ? 'text-indigo-100'
                                  : 'text-emerald-600 dark:text-emerald-400'
                              }`}
                            >
                              · cocok
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  {directStack && (
                    <p className="text-[11.5px] leading-relaxed text-slate-500 dark:text-slate-400">
                      {stackMeta.options.find((o) => o.id === directStack)?.note}
                    </p>
                  )}
                </div>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="prd-direct-task"
                  className="block text-[12.5px] font-semibold text-slate-800 dark:text-slate-100"
                >
                  Tugas Anda
                </label>
                <textarea
                  id="prd-direct-task"
                  rows={4}
                  value={directTask}
                  onChange={(e) => setDirectTask(e.target.value)}
                  disabled={isEnhancing}
                  placeholder={
                    preset?.description ||
                    'Contoh: saya akan membuat aplikasi kasir offline dengan laporan harian...'
                  }
                  className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[13px] text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              {directEnhanced && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="prd-direct-enhanced"
                    className="block text-[12.5px] font-semibold text-slate-800 dark:text-slate-100"
                  >
                    Hasil Enhance (dapat disunting)
                  </label>
                  <textarea
                    id="prd-direct-enhanced"
                    rows={8}
                    value={directEnhanced}
                    onChange={(e) => setDirectEnhanced(e.target.value)}
                    className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-[12px] leading-relaxed text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              )}
            </div>
          ) : step === 'idea' ? (
            <>
              <div className="rounded-xl border border-slate-200 bg-slate-100/70 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-800/40">
                <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  Konteks build terpilih — otomatis digabung saat PRD dibuat
                </span>
                <pre className="mt-1 max-h-24 overflow-y-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  {buildPrompt}
                </pre>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="prd-idea-title-input"
                  className="block text-[12.5px] font-semibold text-slate-800 dark:text-slate-100"
                >
                  Judul PRD
                </label>
                <input
                  id="prd-idea-title-input"
                  ref={titleInputRef}
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  disabled={isProcessing}
                  placeholder="Contoh: Aplikasi Kasir UMKM Android / Dashboard Inventory Web"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[13.5px] text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="prd-product-idea"
                  className="block text-[13px] font-semibold text-slate-800 dark:text-slate-100"
                >
                  Product Idea
                </label>
                <textarea
                  id="prd-product-idea"
                  rows={6}
                  value={productIdea}
                  onChange={(e) => setProductIdea(e.target.value)}
                  disabled={isProcessing}
                  placeholder="Aplikasi kasir offline untuk UMKM dengan laporan harian..."
                  className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[13.5px] leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <p className="text-[11.5px] leading-relaxed text-slate-500 dark:text-slate-400">
                  Describe your product idea in detail. What problem does it solve? Who is it
                  for? What are the main features?
                </p>
              </div>
            </>
          ) : step === 'input' ? (
            <>
              <div className="space-y-1.5">
                <label
                  htmlFor="prd-title-input"
                  className="block text-[12.5px] font-semibold text-slate-800 dark:text-slate-100"
                >
                  Judul PRD
                </label>
                <input
                  id="prd-title-input"
                  ref={titleInputRef}
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  disabled={isProcessing}
                  placeholder="Contoh: Aplikasi Kasir UMKM Android / Dashboard Inventory Web"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[13.5px] text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="prd-prompt-input"
                    className="block text-[12.5px] font-semibold text-slate-800 dark:text-slate-100"
                  >
                    Input Prompt Build
                  </label>
                  <span className="text-[11px] text-slate-400 dark:text-slate-500">
                    Isi bagian [ ... ] bila ada
                  </span>
                </div>
                <textarea
                  id="prd-prompt-input"
                  rows={8}
                  value={buildPrompt}
                  onChange={(e) => setBuildPrompt(e.target.value)}
                  disabled={isProcessing}
                  placeholder="Jelaskan target aplikasi, fitur utama, stack, dan aturan build yang diinginkan..."
                  className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-[12.5px] leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <p className="text-[11.5px] leading-relaxed text-slate-500 dark:text-slate-400">
                Saat Anda menekan <strong>Proses PRD</strong>, aplikasi menyusun dokumen{' '}
                <span className="font-mono">{PRD_PATH}</span> lengkap dengan Tujuan, Non-Tujuan,
                Fitur Inti &amp; Acceptance Criteria, Arsitektur, dan Definition of Done.
              </p>
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950">
                <div className="flex items-center gap-2 text-[12px] font-medium text-slate-700 dark:text-slate-200">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>
                    {usedAi
                      ? 'Disusun menggunakan AI provider aktif'
                      : 'Disusun dari template PRD terstruktur (tanpa panggilan API)'}
                  </span>
                </div>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {generatedMarkdown.length.toLocaleString('id-ID')} karakter
                </span>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="prd-markdown-preview"
                  className="block text-[12.5px] font-semibold text-slate-800 dark:text-slate-100"
                >
                  Isi <span className="font-mono">{PRD_PATH}</span> (dapat disunting)
                </label>
                <textarea
                  id="prd-markdown-preview"
                  rows={12}
                  value={generatedMarkdown}
                  onChange={(e) => setGeneratedMarkdown(e.target.value)}
                  className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-[12px] leading-relaxed text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-[12.5px] text-slate-700 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={pinToMemory}
                  onChange={(e) => setPinToMemory(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-indigo-600"
                />
                <span>
                  <span className="font-semibold">Pin ringkasan ke Memori Proyek</span>
                  <span className="block text-[11.5px] text-slate-500 dark:text-slate-400">
                    Membuat ringkasan <span className="font-mono">[PRD TUJUAN]</span> selalu ikut
                    terbaca di pengaturan Context &amp; Memori tanpa membebani token.
                  </span>
                </span>
              </label>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/70 px-5 py-3 dark:border-slate-800 dark:bg-slate-950/60">
          {step === 'choice' ? (
            <>
              <span className="text-[11.5px] text-slate-500 dark:text-slate-400">
                Pilih salah satu alur di atas untuk melanjutkan.
              </span>
              <span />
            </>
          ) : step === 'direct' ? (
            <>
              <button
                type="button"
                onClick={() => setStep('choice')}
                disabled={isEnhancing}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[12px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Kembali
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleDirectEnhance()}
                  disabled={isEnhancing}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-[12px] font-medium text-indigo-700 transition-colors hover:bg-indigo-100 disabled:opacity-60 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-200"
                >
                  {isEnhancing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Meng-enhance...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Enhance Prompt</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const finalPrompt = directEnhanced.trim();
                    if (!finalPrompt) {
                      setErrorMsg('Tekan Enhance Prompt terlebih dahulu.');
                      return;
                    }
                    handleClose();
                    onSkipToPrompt(finalPrompt);
                  }}
                  disabled={isEnhancing}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-[12px] font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-60 dark:hover:bg-indigo-500"
                >
                  <span>Pakai di Chat</span>
                </button>
              </div>
            </>
          ) : step === 'idea' ? (
            <>
              <span className="text-[11.5px] text-slate-500 dark:text-slate-400">
                Product Idea + konteks build akan diproses menjadi {PRD_PATH}.
              </span>
              <div className="flex items-center gap-2">
                {isProcessing ? (
                  <button
                    type="button"
                    onClick={() => abortRef.current?.abort()}
                    className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-[12px] font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200"
                  >
                    Batalkan
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleClose}
                    className="rounded-lg px-3 py-2 text-[12px] font-medium text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    Tutup
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleProcessPrd()}
                  disabled={isProcessing}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-[12.5px] font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-60 dark:hover:bg-indigo-500"
                >
                  {isProcessing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Memproses PRD...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Proses PRD</span>
                    </>
                  )}
                </button>
              </div>
            </>
          ) : step === 'input' ? (
            <>
              <span className="text-[11.5px] text-slate-500 dark:text-slate-400">
                Tugas + preset akan diproses menjadi {PRD_PATH}.
              </span>

              <div className="flex items-center gap-2">
                {isProcessing ? (
                  <button
                    type="button"
                    onClick={() => abortRef.current?.abort()}
                    className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-[12px] font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200"
                  >
                    Batalkan
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleClose}
                    className="rounded-lg px-3 py-2 text-[12px] font-medium text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    Tutup
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleProcessPrd()}
                  disabled={isProcessing}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-[12.5px] font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-60 dark:hover:bg-indigo-500"
                >
                  {isProcessing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Memproses PRD...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Proses PRD</span>
                    </>
                  )}
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setStep(buildContext ? 'idea' : 'input')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[12px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Edit Ulang</span>
              </button>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleFinish('save')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[12px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>Simpan {PRD_PATH}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleFinish('insert')}
                  className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-[12px] font-medium text-indigo-700 hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-200 dark:hover:bg-indigo-900/60"
                >
                  Simpan &amp; Pakai di Chat
                </button>
                <button
                  type="button"
                  onClick={() => handleFinish('send')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-[12px] font-medium text-white hover:bg-indigo-700 dark:hover:bg-indigo-500"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>Simpan &amp; Mulai Build</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
