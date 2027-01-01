/**
 * BuildModal — pintu mandiri alur Build.
 *
 * Langkah 1: pilih pintu — Build APK, Build Web, atau PRD.md (next project).
 * Langkah 2 (APK/Web): konfigurasi Frontend Stack (Framework + CSS/UI Kit)
 *            dan Design Skill (kartu live-preview).
 * Kelanjutan:
 * - "Lanjut ke PRD" → modal Add New PRD dengan konteks build.
 * - "Tulis Ide di Chat" → ringkasan konteks disisipkan ke kotak chat utama;
 *   user mengetik ide sendiri di sana (dibantu chip saran) lalu menekan Enhance.
 *
 * Catatan: preset build TIDAK lagi dipilih manual — kualitas teknis dijaga
 * lewat Frontend Stack + Design Skill + prompt hasil Enhance.
 */
import { useEffect, useMemo, useState } from 'react';
import type { ReactElement } from 'react';
import { ArrowLeft, Check, FileText, Layers, Palette, Rocket, X } from 'lucide-react';
import {
  BUILD_TYPES,
  DESIGN_SKILLS,
  FRONTEND_STACKS,
  STANDALONE_PRD_DOOR,
  buildBuildContextSummary,
  type BuildCategoryId,
  type BuildContext,
} from '../../data/buildCategories';

interface BuildModalProps {
  open: boolean;
  onClose: () => void;
  /** Sisipkan ringkasan konteks build ke kotak chat utama (ide ditulis user di chat). */
  onContinueToChat: (summary: string) => void;
  /** Lanjut ke modal Add New PRD dengan konteks build terpilih. */
  onContinueToPrd: (ctx: BuildContext) => void;
  /** Buka PRD.md mandiri (next project, tanpa konteks build). */
  onOpenStandalonePrd: () => void;
}

export function BuildModal({
  open,
  onClose,
  onContinueToChat,
  onContinueToPrd,
  onOpenStandalonePrd,
}: BuildModalProps): ReactElement | null {
  const [activeType, setActiveType] = useState<BuildCategoryId | null>(null);
  const [frameworkId, setFrameworkId] = useState('');
  const [stylingId, setStylingId] = useState('');
  const [skillId, setSkillId] = useState('');

  useEffect(() => {
    if (!open) {
      setActiveType(null);
      setFrameworkId('');
      setStylingId('');
      setSkillId('');
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  const stackMeta = activeType ? FRONTEND_STACKS[activeType] : null;

  const currentContext = useMemo<BuildContext | null>(
    () =>
      activeType
        ? { type: activeType, frameworkId, stylingId, skillId }
        : null,
    [activeType, frameworkId, stylingId, skillId]
  );

  if (!open) return null;

  const activeMeta = BUILD_TYPES.find((t) => t.id === activeType);
  const selectedCount = [frameworkId, stylingId, skillId].filter(Boolean).length;

  const handleBack = (): void => {
    setActiveType(null);
    setFrameworkId('');
    setStylingId('');
    setSkillId('');
  };

  const handleContinueToChat = (): void => {
    if (!currentContext) return;
    onContinueToChat(buildBuildContextSummary(currentContext));
    onClose();
  };

  const handleContinueToPrd = (): void => {
    if (!currentContext) return;
    onContinueToPrd(currentContext);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-xs sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Build Aplikasi"
    >
      <div className="absolute inset-0" onClick={onClose} aria-hidden="true" />

      <div className="relative z-10 flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-3">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-600 text-white shadow-sm">
              {activeType ? <Layers className="h-4 w-4" /> : <Rocket className="h-4 w-4" />}
            </span>
            <div className="min-w-0">
              <h3 className="text-[15px] font-semibold text-slate-900 dark:text-white">
                {activeType ? activeMeta?.label : 'Build Aplikasi'}
              </h3>
              <p className="truncate text-[12px] text-slate-500 dark:text-slate-400">
                {!activeType
                  ? 'Pilih jenis aplikasi yang akan Anda bangun.'
                  : 'Konfigurasi stack & gaya desain — lalu tulis ide build Anda sendiri.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal Build"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {!activeType ? (
            <div className="grid gap-3 sm:grid-cols-3">
              {BUILD_TYPES.map((type) => (
                <button
                  key={type.id}
                  type="button"
                  onClick={() => setActiveType(type.id)}
                  className="group flex flex-col items-start rounded-2xl border border-slate-200 bg-white p-4 text-left transition-all hover:border-rose-400 hover:bg-rose-50/50 hover:shadow-xs dark:border-slate-800 dark:bg-slate-950 dark:hover:border-rose-500 dark:hover:bg-rose-950/30"
                >
                  <span className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-rose-50 text-rose-600 transition-colors group-hover:bg-rose-600 group-hover:text-white dark:bg-rose-950/60 dark:text-rose-400">
                    {type.icon}
                  </span>
                  <span className="text-[14px] font-semibold text-slate-900 group-hover:text-rose-700 dark:text-white dark:group-hover:text-rose-300">
                    {type.label}
                  </span>
                  <span className="mt-1 text-[12px] leading-relaxed text-slate-500 dark:text-slate-400">
                    {type.description}
                  </span>
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenStandalonePrd();
                }}
                className="group flex flex-col items-start rounded-2xl border border-slate-200 bg-white p-4 text-left transition-all hover:border-sky-400 hover:bg-sky-50/50 hover:shadow-xs dark:border-slate-800 dark:bg-slate-950 dark:hover:border-sky-500 dark:hover:bg-sky-950/30"
              >
                <span className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 text-sky-600 transition-colors group-hover:bg-sky-600 group-hover:text-white dark:bg-sky-950/60 dark:text-sky-400">
                  <FileText className="h-5 w-5" />
                </span>
                <span className="text-[14px] font-semibold text-slate-900 group-hover:text-sky-700 dark:text-white dark:group-hover:text-sky-300">
                  {STANDALONE_PRD_DOOR.label}
                </span>
                <span className="mt-1 text-[12px] leading-relaxed text-slate-500 dark:text-slate-400">
                  {STANDALONE_PRD_DOOR.description}
                </span>
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={handleBack}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Ganti Jenis Build</span>
              </button>

              {/* Frontend Stack — satu tombol/section, dua seksi pilihan */}
              {stackMeta && (
                <section className="rounded-2xl border border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-2.5 dark:border-slate-800">
                    <Layers className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                    <span className="text-[13px] font-semibold text-slate-900 dark:text-white">
                      Frontend Stack
                    </span>
                    <span className="text-[11px] text-slate-400 dark:text-slate-500">
                      {selectedCount > 0 ? `${selectedCount} dipilih` : 'opsional — boleh dilewati'}
                    </span>
                  </div>
                  <div className="grid gap-4 p-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <span className="block text-[11.5px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                        Framework
                      </span>
                      {stackMeta.frameworks.map((opt) => {
                        const active = frameworkId === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            title={opt.note}
                            onClick={() => setFrameworkId(active ? '' : opt.id)}
                            className={`flex w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[12px] font-medium transition-colors ${
                              active
                                ? 'border-indigo-500 bg-indigo-600 text-white'
                                : 'border-slate-200 bg-white text-slate-600 hover:border-indigo-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                            }`}
                          >
                            {active && <Check className="h-3 w-3 shrink-0" />}
                            <span className="truncate">{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                    <div className="space-y-1.5">
                      <span className="block text-[11.5px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                        {stackMeta.stylingLabel}
                      </span>
                      {stackMeta.styling.map((opt) => {
                        const active = stylingId === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            title={opt.note}
                            onClick={() => setStylingId(active ? '' : opt.id)}
                            className={`flex w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[12px] font-medium transition-colors ${
                              active
                                ? 'border-indigo-500 bg-indigo-600 text-white'
                                : 'border-slate-200 bg-white text-slate-600 hover:border-indigo-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                            }`}
                          >
                            {active && <Check className="h-3 w-3 shrink-0" />}
                            <span className="truncate">{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </section>
              )}

              {/* Design Skill — kartu live-preview CSS */}
              <section className="rounded-2xl border border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-2.5 dark:border-slate-800">
                  <Palette className="h-4 w-4 text-violet-600 dark:text-violet-400" />
                  <span className="text-[13px] font-semibold text-slate-900 dark:text-white">
                    Design Skill
                  </span>
                  <span className="text-[11px] text-slate-400 dark:text-slate-500">
                    pilih satu gaya — pratinjau live di setiap kartu
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-4">
                  {DESIGN_SKILLS.map((skill) => {
                    const active = skillId === skill.id;
                    return (
                      <button
                        key={skill.id}
                        type="button"
                        onClick={() => setSkillId(active ? '' : skill.id)}
                        className={`group flex flex-col items-stretch gap-2 rounded-xl border p-2 text-left transition-all ${
                          active
                            ? 'border-violet-500 bg-violet-50 ring-1 ring-violet-500 dark:bg-violet-950/40'
                            : 'border-slate-200 bg-white hover:border-violet-400 dark:border-slate-700 dark:bg-slate-950'
                        }`}
                      >
                        {/* Mini-preview: mock UI kecil yang ditata sesuai gaya */}
                        <span className={`flex h-14 flex-col justify-between p-1.5 ${skill.previewClass}`}>
                          <span className="block h-1.5 w-3/5 rounded-full bg-slate-400/60" />
                          <span className="block h-1 w-4/5 rounded-full bg-slate-400/40" />
                          <span className="block h-3 w-8 rounded bg-slate-500/50" />
                        </span>
                        <span className="text-[11.5px] font-semibold leading-tight text-slate-900 dark:text-white">
                          {skill.label}
                        </span>
                        <span className="text-[10px] leading-snug text-slate-500 dark:text-slate-400">
                          {skill.tagline}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              <p className="text-[11.5px] leading-relaxed text-slate-500 dark:text-slate-400">
                Selanjutnya Anda mengetik ide build dengan kata-kata sendiri. Pilihan di atas otomatis
                menjadi konteks (lampiran) yang dikombinasikan saat prompt di-enhance atau PRD di-generate.
              </p>
            </>
          )}
        </div>

        {/* Footer — hanya di langkah konfigurasi */}
        {activeType && (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
            <button
              type="button"
              onClick={handleContinueToPrd}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-[12px] font-medium text-emerald-700 transition-colors hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200 dark:hover:bg-emerald-900/50"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Lanjut ke PRD</span>
            </button>
            <button
              type="button"
              onClick={handleContinueToChat}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-[12px] font-semibold text-white transition-colors hover:bg-indigo-700 dark:hover:bg-indigo-500"
            >
              <Rocket className="h-3.5 w-3.5" />
              <span>Next — Tulis Ide di Chat</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}