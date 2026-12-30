/**
 * ApkPromptPanel — panel preset prompt Build APK.
 *
 * Mobile: bottom-sheet layar penuh-lebar. Desktop: popover di atas input chat.
 * Memilih kartu akan mengirim isi prompt ke callback onSelectPreset (biasanya
 * mengisi input chat agar pengguna bisa menyunting sebelum mengirim).
 */
import { Rocket, X } from 'lucide-react';
import { APK_PROMPT_PRESETS } from '../data/apkPromptPresets';

interface ApkPromptPanelProps {
  open: boolean;
  onClose: () => void;
  /** Dipanggil dengan isi prompt preset; biasanya mengisi input chat */
  onSelectPreset: (prompt: string) => void;
}

export function ApkPromptPanel({ open, onClose, onSelectPreset }: ApkPromptPanelProps) {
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
        aria-label="Preset prompt Build APK"
        className="fixed inset-x-2 bottom-2 z-50 flex max-h-[78vh] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900 sm:absolute sm:inset-x-auto sm:bottom-full sm:right-0 sm:mb-3 sm:max-h-[420px] sm:w-[560px]"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-sm">
              <Rocket className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h3 className="truncate text-[13.5px] font-semibold text-slate-900 dark:text-white">
                Preset Build APK
              </h3>
              <p className="truncate text-[11.5px] text-slate-500 dark:text-slate-400">
                Pilih template — prompt terstruktur masuk ke kotak ketik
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

        {/* Daftar preset: 1 kolom di mobile, 2 kolom di desktop */}
        <div className="grid flex-1 gap-2 overflow-y-auto p-3 sm:grid-cols-2">
          {APK_PROMPT_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => {
                onSelectPreset(preset.prompt);
                onClose();
              }}
              className="group flex flex-col gap-1.5 rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-left transition-colors hover:border-indigo-300 hover:bg-indigo-50/70 dark:border-slate-800 dark:bg-slate-950/40 dark:hover:border-indigo-800 dark:hover:bg-indigo-950/40"
            >
              <span className="flex items-center gap-2">
                <preset.icon className="h-4 w-4 shrink-0 text-indigo-500 dark:text-indigo-400" />
                <span className="text-[12.5px] font-semibold text-slate-900 dark:text-white">
                  {preset.label}
                </span>
              </span>
              <span className="text-[11.5px] leading-snug text-slate-500 dark:text-slate-400">
                {preset.description}
              </span>
            </button>
          ))}
        </div>

        {/* Keterangan singkat */}
        <div className="shrink-0 border-t border-slate-200 px-4 py-2 text-[11px] text-slate-400 dark:border-slate-800 dark:text-slate-500">
          Prompt masuk ke kotak ketik — sunting dulu bila perlu, lalu kirim seperti biasa.
        </div>
      </div>
    </>
  );
}