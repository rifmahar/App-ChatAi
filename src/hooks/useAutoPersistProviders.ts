/**
 * Sinkronisasi otomatis daftar AI Provider ke tab "Providers" Google Sheets.
 *
 * Hook ini mengamati daftar provider dan menulisnya ke Spreadsheet secara otomatis
 * untuk akun Admin, sehingga penambahan/edit/hapus provider tidak hilang saat reload.
 *
 * Prinsip keamanan:
 * - Fingerprint hanya memakai PANJANG API Key dan flag clearSheetApiKey, bukan nilainya.
 * - Enkripsi AES-256-GCM + Salt dilakukan di sisi server (server/sheetsService.ts).
 * - Setelah sukses menulis, baseline fingerprint disinkronkan dengan state ter-masking
 *   agar pembersihan apiKey dari memori tidak memicu penulisan ganda.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AIProviderConfig } from '../types';
import type { SavedKeyMeta } from '../lib/googleSheets';
import {
  createProviderPersister,
  type PersistResult,
  type ProviderPersister,
  type PushToastFn,
  type SheetMetaSnapshot,
} from '../lib/providerPersistence';

export interface AutoPersistOptions {
  providers: AIProviderConfig[];
  activeProviderId: string;
  /** Hanya admin yang boleh menulis (server juga menolak lewat requireAdminRole). */
  isAdmin: boolean;
  /** GOOGLE_SHEETS_SPREADSHEET_ID + Service Account sudah terkonfigurasi. */
  sheetsConfigured: boolean;
  /** Saat true penulisan ditahan (mis. belum login atau sedang membaca Sheet). */
  paused?: boolean;
  /** Debounce dalam milidetik. Default 1200. */
  delayMs?: number;
  onSaved: (meta: SheetMetaSnapshot) => void;
  onError: (message: string) => void;
  /** Memetakan ke setHasUnsavedSheetChanges agar indikator UI tetap akurat. */
  onChangePending: (pending: boolean) => void;
  /** Dipanggil setelah tulis sukses agar mask key di UI ikut terbarui dan memori key dibersihkan. */
  onKeyMetaUpdated?: (meta: Record<string, SavedKeyMeta>) => void;
  pushToast: PushToastFn;
}

export interface AutoPersistControls {
  /** Tulis segera, melewati debounce. */
  flushNow: (successTitle?: string) => Promise<PersistResult>;
  /** Sinkronkan baseline tanpa menulis (dipakai setelah load/simpan manual dari Sheet). */
  syncBaseline: (nextProviders: AIProviderConfig[], nextActiveId: string) => void;
  /** true bila ada perubahan lokal yang belum berhasil ditulis ke Sheet. */
  isDirty: boolean;
}

/**
 * Sidik jari kondisi provider berdasarkan metadata non-rahasia.
 * Panjang key & flag clear dipakai sebagai proksi perubahan tanpa membocorkan isinya.
 */
export function buildProviderFingerprint(
  providers: AIProviderConfig[],
  activeProviderId: string
): string {
  const payload = providers.map((p) => ({
    id: p.id,
    name: p.name,
    baseUrl: p.baseUrl,
    secretEnvName: p.secretEnvName ?? '',
    model: p.model ?? '',
    keyLength: typeof p.apiKey === 'string' ? p.apiKey.length : 0,
    clearSheetApiKey: Boolean(p.clearSheetApiKey),
  }));
  return JSON.stringify({ activeProviderId, payload });
}

export function useAutoPersistProviders(options: AutoPersistOptions): AutoPersistControls {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const persisterRef = useRef<ProviderPersister | null>(null);
  if (!persisterRef.current) {
    persisterRef.current = createProviderPersister(() => {
      const current = optionsRef.current;
      return {
        isAdmin: current.isAdmin,
        sheetsConfigured: current.sheetsConfigured,
        setActiveSheetMeta: current.onSaved,
        setHasUnsavedSheetChanges: current.onChangePending,
        setSheetsError: current.onError,
        onKeyMetaUpdated: current.onKeyMetaUpdated,
        pushToast: current.pushToast,
      };
    });
  }

  const fingerprintRef = useRef<string>('');
  const initializedRef = useRef<boolean>(false);
  const timerRef = useRef<number | null>(null);
  const dirtyRef = useRef<boolean>(false);

  const fingerprint = buildProviderFingerprint(options.providers, options.activeProviderId);

  const cancelTimer = useCallback((): void => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => () => cancelTimer(), [cancelTimer]);

  const syncBaseline = useCallback(
    (nextProviders: AIProviderConfig[], nextActiveId: string): void => {
      cancelTimer();
      fingerprintRef.current = buildProviderFingerprint(nextProviders, nextActiveId);
      dirtyRef.current = false;
    },
    [cancelTimer]
  );

  const writeNow = useCallback(
    async (successTitle: string): Promise<PersistResult> => {
      const current = optionsRef.current;
      const persister = persisterRef.current;
      if (!persister) return { ok: false, error: 'Persister belum siap.' };

      cancelTimer();
      const snapshotProviders = current.providers;
      const snapshotActiveId = current.activeProviderId;
      // Simpan baseline lama dulu — fingerprint TIDAK boleh dianggap sinkron
      // sebelum tulis benar-benar sukses, otherwise efek tidak akan pernah
      // memicu tulis ulang untuk state yang sama (perubahan hilang diam-diam).
      const previousFingerprint = fingerprintRef.current;
      fingerprintRef.current = buildProviderFingerprint(snapshotProviders, snapshotActiveId);

      const result = await persister(snapshotProviders, snapshotActiveId, successTitle);

      if (result.ok && result.savedKeyMeta) {
        // Prediksi state sesudah apiKey di memori dibersihkan oleh onKeyMetaUpdated
        const postSaveProviders = snapshotProviders.map((p) =>
          result.savedKeyMeta?.[p.id]
            ? { ...p, apiKey: '', clearSheetApiKey: false }
            : p
        );
        fingerprintRef.current = buildProviderFingerprint(postSaveProviders, snapshotActiveId);
      }

      if (!result.ok && !result.skipped) {
        // Tulis gagal: rollback fingerprint ke baseline lama agar perubahan
        // berikutnya tetap terdeteksi sebagai "beda", tandai dirty, dan tampilkan
        // indikator "belum tersimpan" di UI. Tidak ada auto-retry di sini untuk
        // menghindari loop请求 saat kegagalan persisten (kuota/jaringan) —
        // pemulihan lewat perubahan state berikutnya atau flushNow() manual.
        fingerprintRef.current = previousFingerprint;
        dirtyRef.current = true;
        current.onChangePending(true);
      } else {
        // Sukses atau skipped (no-op): baseline sudah sinkron.
        dirtyRef.current = false;
      }
      return result;
    },
    [cancelTimer]
  );

  useEffect(() => {
    const current = optionsRef.current;

    if (!initializedRef.current) {
      initializedRef.current = true;
      fingerprintRef.current = fingerprint;
      return;
    }

    if (current.paused) {
      fingerprintRef.current = fingerprint;
      return;
    }

    if (fingerprint === fingerprintRef.current) return;

    if (!current.isAdmin) {
      fingerprintRef.current = fingerprint;
      return;
    }

    if (!current.sheetsConfigured) {
      dirtyRef.current = true;
      current.onChangePending(true);
      return;
    }

    cancelTimer();
    const delay = Math.max(0, current.delayMs ?? 1200);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void writeNow('Perubahan provider');
    }, delay);

    return cancelTimer;
  }, [fingerprint, options.paused, options.isAdmin, options.sheetsConfigured, cancelTimer, writeNow]);

  const flushNow = useCallback(
    (successTitle = 'Perubahan provider'): Promise<PersistResult> => writeNow(successTitle),
    [writeNow]
  );

  return { flushNow, syncBaseline, isDirty: dirtyRef.current };
}