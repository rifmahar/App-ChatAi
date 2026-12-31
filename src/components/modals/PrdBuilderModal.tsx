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
  findPrdFile,
  generatePrdDocument,
  PRD_PATH,
} from '../../lib/prd';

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
  onSkipToPrompt,
  onSavePrd,
}: PrdBuilderModalProps): ReactElement | null {
  const [step, setStep] = useState<'input' | 'preview'>('input');
  const [title, setTitle] = useState('');
  const [buildPrompt, setBuildPrompt] = useState('');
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

    setStep('input');
    setTitle(defaultTitle);
    setBuildPrompt(defaultPrompt);
    setGeneratedMarkdown('');
    setUsedAi(false);
    setPinToMemory(true);
    setIsProcessing(false);
    setErrorMsg('');

    window.setTimeout(() => {
      titleInputRef.current?.focus();
    }, 30);
  }, [open, preset, initialTitle, initialPrompt]);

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
    onClose();
  };

  const handleProcessPrd = async (): Promise<void> => {
    const cleanTitle = title.trim();
    const cleanPrompt = buildPrompt.trim();

    if (!cleanTitle) {
      setErrorMsg('Isi Judul PRD terlebih dahulu agar dokumen lebih terarah.');
      titleInputRef.current?.focus();
      return;
    }
    if (!cleanPrompt) {
      setErrorMsg('Isi Prompt Build terlebih dahulu sebelum memproses PRD.');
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
                  {step === 'input' ? 'Gunakan PRD' : `Pratinjau ${PRD_PATH}`}
                </h3>
                {preset && (
                  <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                    {categoryLabel ? `${categoryLabel} · ` : ''}
                    {preset.label}
                  </span>
                )}
              </div>
              <p className="truncate text-[12px] text-slate-500 dark:text-slate-400">
                {step === 'input'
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
          {existingPrd && step === 'input' && (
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

          {step === 'input' ? (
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
          {step === 'input' ? (
            <>
              <button
                type="button"
                onClick={() => {
                  const raw = buildPrompt.trim() || preset?.prompt || '';
                  handleClose();
                  if (raw) onSkipToPrompt(raw);
                }}
                disabled={isProcessing}
                className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-[12px] font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Lewati &amp; Pakai Prompt Biasa
              </button>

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
                onClick={() => setStep('input')}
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
