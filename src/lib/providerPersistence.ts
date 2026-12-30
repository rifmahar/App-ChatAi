/**
 * Sinkronisasi daftar AI Provider ke tab "Providers" Google Sheets global.
 *
 * Latar belakang:
 * Sebelumnya tambah/edit/hapus provider HANYA mengubah state React + localStorage,
 * sehingga data hilang saat reload karena tidak pernah ditulis ke Spreadsheet.
 * Modul ini menyediakan satu fungsi persist yang dipakai ulang oleh alur
 * simpan, edit, dan hapus provider.
 *
 * Prinsip keamanan:
 * - API Key TIDAK PERNAH masuk localStorage (lihat efek samping di App.tsx).
 * - Enkripsi AES-256-GCM + Salt dilakukan di sisi server (server/sheetsService.ts).
 * - Hanya admin yang boleh menulis (server juga menolak dengan requireAdminRole).
 */
import type { AIProviderConfig, ToastItem } from '../types';
import { saveGlobalProvidersToSheet, type SavedKeyMeta } from './googleSheets';

export interface SheetMetaSnapshot {
  spreadsheetId: string;
  title: string;
  tabName: string;
  rowCount: number;
}

export type PushToastFn = (toast: Omit<ToastItem, 'id'>) => void;

export interface ProviderPersistOptions {
  /** Hanya admin yang diizinkan menulis ke Spreadsheet (server enforce juga). */
  isAdmin: boolean;
  /** GOOGLE_SHEETS_SPREADSHEET_ID + Service Account sudah terkonfigurasi. */
  sheetsConfigured: boolean;
  setActiveSheetMeta: (meta: SheetMetaSnapshot) => void;
  setHasUnsavedSheetChanges: (value: boolean) => void;
  setSheetsError: (message: string) => void;
  pushToast: PushToastFn;
  /** Dipanggil setelah sukses agar mask/integritas key di UI ikut terbarui. */
  onKeyMetaUpdated?: (meta: Record<string, SavedKeyMeta>) => void;
}

export interface PersistResult {
  ok: boolean;
  /** true bila dilewati karena bukan admin / Sheets belum dikonfigurasi. */
  skipped?: boolean;
  error?: string;
  savedKeyMeta?: Record<string, SavedKeyMeta>;
}

export type ProviderPersister = (
  nextProviders: AIProviderConfig[],
  nextActiveId: string,
  successTitle: string
) => Promise<PersistResult>;

/**
 * Membuat persister dengan antrean tulis serial.
 *
 * @param getOptions Getter (dipanggil tiap kali tulis berjalan) supaya nilai
 *                   state terbaru terbaca, bukan closure basi dari render lama.
 */
export function createProviderPersister(
  getOptions: () => ProviderPersistOptions
): ProviderPersister {
  // Rantai promise sederhana: setiap tulisan menunggu tulisan sebelumnya selesai.
  let queue: Promise<unknown> = Promise.resolve();

  return function persist(
    nextProviders: AIProviderConfig[],
    nextActiveId: string,
    successTitle: string
  ): Promise<PersistResult> {
    const task = queue.then(async (): Promise<PersistResult> => {
      const opts = getOptions();

      if (!opts.isAdmin || !opts.sheetsConfigured) {
        // Tetap tandai "belum tersimpan" agar pengguna sadar ada perubahan lokal.
        opts.setHasUnsavedSheetChanges(true);
        return { ok: false, skipped: true };
      }

      try {
        const result = await saveGlobalProvidersToSheet(nextProviders, nextActiveId);

        opts.setActiveSheetMeta({
          spreadsheetId: result.spreadsheetId,
          title: result.title,
          tabName: result.tabName,
          rowCount: result.updatedRows,
        });
        opts.setSheetsError('');
        opts.setHasUnsavedSheetChanges(false);

        const metaKeys = Object.keys(result.savedKeyMeta || {});
        if (opts.onKeyMetaUpdated && metaKeys.length > 0) {
          opts.onKeyMetaUpdated(result.savedKeyMeta);
        }

        opts.pushToast({
          type: 'success',
          title: `${successTitle} · tersimpan ke Google Sheet`,
          detail: `Tab "${result.tabName}" diperbarui (${result.updatedRows} baris). API Key dienkripsi AES-256-GCM sebelum ditulis.`,
        });

        return { ok: true, savedKeyMeta: result.savedKeyMeta };
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Gagal menyimpan provider ke Google Sheets.';

        opts.setSheetsError(message);
        opts.setHasUnsavedSheetChanges(true);
        opts.pushToast({
          type: 'error',
          title: 'Tersimpan lokal — GAGAL menulis ke Google Sheet',
          detail: `${message} Perbaiki konfigurasi Secrets, lalu tekan "Simpan ke Sheet" secara manual.`,
        });

        return { ok: false, error: message };
      }
    });

    // Jangan biarkan satu kegagalan memutus antrean tulisan berikutnya.
    queue = task.catch(() => undefined);

    return task;
  };
}