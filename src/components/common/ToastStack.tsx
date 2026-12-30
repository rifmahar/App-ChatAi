/**
 * ToastStack — daftar notifikasi pojok kanan bawah.
 *
 * Diekstrak dari App.tsx (Fase 1 modularisasi). Umur toast (5,5 detik) tetap
 * dikelola oleh hook useToasts di App; komponen ini hanya merender dan melaporkan
 * permintaan dismiss lewat callback.
 */
import type { ReactElement } from 'react';
import { ExternalLink, X } from 'lucide-react';
import type { ToastItem } from '../../types';

export interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps): ReactElement | null {
  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-4 right-4 z-[60] flex w-full max-w-sm flex-col gap-2 px-4 sm:px-0">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`flex items-start justify-between gap-3 rounded-xl border px-3.5 py-3 shadow-lg ${
            t.type === 'success'
              ? 'border-emerald-200 bg-white text-slate-900 dark:border-emerald-900/70 dark:bg-slate-900 dark:text-slate-100'
              : t.type === 'error'
              ? 'border-rose-200 bg-white text-slate-900 dark:border-rose-900/70 dark:bg-slate-900 dark:text-slate-100'
              : 'border-slate-200 bg-white text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100'
          }`}
        >
          <div className="min-w-0 text-[12.5px]">
            <div className="font-semibold">{t.title}</div>
            {t.detail && (
              <p className="mt-0.5 text-[12px] text-slate-500 dark:text-slate-400">
                {t.detail}
              </p>
            )}
            {t.linkUrl && (
              <a
                href={t.linkUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1 inline-flex items-center gap-1 text-[12px] font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                {t.linkLabel || 'Buka tautan'}
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}