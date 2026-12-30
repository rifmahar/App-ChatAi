/**
 * ConfirmSaveSheetModal — konfirmasi sebelum menimpa tab "Providers" di Spreadsheet.
 *
 * Diekstrak dari App.tsx (Fase 1 modularisasi). Menampilkan ringkasan target tulis
 * (spreadsheet, jumlah baris lama → baru) supaya pengguna sadar bahwa operasi ini
 * mengganti isi tab, bukan menambah baris.
 *
 * Komponen ini tidak melakukan panggilan jaringan; eksekusi penyimpanan ditangani
 * App lewat onConfirm.
 */
import type { ReactElement } from 'react';

/** Ringkasan target penulisan yang disiapkan App dari getGlobalSheetMetadata(). */
export interface SheetSaveTarget {
  spreadsheetId: string;
  title: string;
  tabName: string;
  existingRowCount: number;
  newRowCount: number;
}

export interface ConfirmSaveSheetModalProps {
  /** null berarti modal tidak dirender. */
  target: SheetSaveTarget | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmSaveSheetModal({
  target,
  onCancel,
  onConfirm,
}: ConfirmSaveSheetModalProps): ReactElement | null {
  if (!target) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Konfirmasi Simpan ke Google Sheets"
    >
      <div className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h3 className="font-display text-[15.5px] font-semibold text-slate-900 dark:text-white">
            Konfirmasi Simpan ke Google Sheets
          </h3>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-slate-600 dark:text-slate-300">
            Isi tab <span className="font-mono font-semibold">{target.tabName}</span> pada
            spreadsheet <strong>{target.title}</strong> akan diganti dengan{' '}
            <strong>{target.newRowCount} baris provider</strong> terbaru.
          </p>
        </div>
        <div className="space-y-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[12px] text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
          <div>
            Spreadsheet ID:{' '}
            <span className="font-mono text-[11px]">{target.spreadsheetId}</span>
          </div>
          <div>
            Baris saat ini: <strong>{target.existingRowCount}</strong> → Baru:{' '}
            <strong>{target.newRowCount}</strong>
          </div>
          <div className="text-emerald-700 dark:text-emerald-300">
            Keamanan: API Key dienkripsi dengan <strong>AES-256-GCM + Salt</strong> acak per
            baris dan dilengkapi hash integritas <strong>SHA-256 + Salt</strong> di kolom{' '}
            <span className="font-mono">ApiKeyHash</span>.
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-slate-200 px-4 py-2 text-[12.5px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-[12.5px] font-medium text-white hover:bg-indigo-700 dark:hover:bg-indigo-500"
          >
            Konfirmasi Simpan
          </button>
        </div>
      </div>
    </div>
  );
}