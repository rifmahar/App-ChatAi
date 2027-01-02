/**
 * SensitiveApplyConfirmModal — konfirmasi dua lapis (guardrail) sebelum usulan
 * edit AI pada file sensitif (server/**, .env*, package.json, lockfile)
 * diterapkan ke workspace.
 */
import { AlertTriangle, ShieldAlert } from 'lucide-react';
import type { ProposedFileEdit } from '../../types';
import { useModalA11y } from '../../hooks/useModalA11y';

interface SensitiveApplyConfirmModalProps {
  edit: ProposedFileEdit | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export function SensitiveApplyConfirmModal({
  edit,
  onCancel,
  onConfirm,
}: SensitiveApplyConfirmModalProps) {
  // Aksesibilitas: Escape menutup, Tab terjebak di dalam modal, fokus awal
  // otomatis, dan fokus kembali ke tombol pemicu saat modal ditutup.
  const containerRef = useModalA11y(Boolean(edit), onCancel);
  if (!edit) return null;

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/60 p-4 outline-none backdrop-blur-xs"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="sensitive-apply-title"
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-amber-300 bg-white shadow-2xl dark:border-amber-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-start gap-3 border-b border-amber-200 bg-amber-50 px-5 py-4 dark:border-amber-900 dark:bg-amber-950/60">
          <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300">
            <ShieldAlert className="h-5 w-5" />
          </span>
          <div>
            <h3
              id="sensitive-apply-title"
              className="font-display text-[15px] font-semibold text-slate-900 dark:text-white"
            >
              File sensitif terdeteksi
            </h3>
            <p className="mt-0.5 text-[12px] leading-snug text-slate-600 dark:text-slate-300">
              AI mengusulkan perubahan pada file yang memengaruhi keamanan atau dependensi aplikasi.
            </p>
          </div>
        </div>

        <div className="space-y-3 px-5 py-4 text-[12.5px]">
          <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-950">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span className="truncate font-mono text-slate-900 dark:text-slate-100">
              {edit.path}
            </span>
            <span className="ml-auto rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-amber-800 dark:bg-amber-900 dark:text-amber-200">
              {edit.action}
            </span>
          </div>
          <p className="leading-relaxed text-slate-600 dark:text-slate-300">
            Periksa tab Diff dengan teliti. Perubahan pada file ini dapat memengaruhi server,
            secret, atau dependensi proyek. Lanjutkan hanya jika Anda memahami isinya.
          </p>
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-slate-200 px-3.5 py-1.5 text-[12px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="rounded-lg bg-amber-600 px-3.5 py-1.5 text-[12px] font-semibold text-white hover:bg-amber-700"
          >
            Saya paham, terapkan
          </button>
        </div>
      </div>
    </div>
  );
}