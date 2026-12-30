/**
 * Sinkronisasi otomatis daftar AI Provider ke tab "Providers" Google Sheets.
 *
 * Latar belakang:
 * handleSaveProvider / handleDeleteProvider di App.tsx sebelumnya HANYA mengubah
 * state React + localStorage lalu menandai hasUnsavedSheetChanges, tanpa pernah
 * memanggil saveGlobalProvidersToSheet(). Akibatnya provider hilang saat reload.
 *
 * Hook ini mengamati daftar provider dan menulisnya ke Spreadsheet secara otomatis,
 * sehingga pengguna tidak perlu lagi menekan "Simpan ke Sheet" dua kali.
 *
 * Prinsip keamanan:
 * - Fingerprint hanya memakai PANJANG API Key, bukan nilainya, sehingga tidak ada
 *   rahasia yang tersimpan di memori persisten maupun log.
 * - Enkripsi AES-256-GCM + Salt tetap dilakukan server (server/sheetsService.ts).
 * - Penulisan diantre secara serial agar tidak saling menimpa pada tab yang sama.
 */
import { useCallback, useEffect, useRef } from 'react';
import type { AIProviderConfig } from '../types';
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
  /** Saat true penulisan ditahan (mis. sedang hidrasi/membaca dari Sheet). */
  paused?: boolean;
  /** Debounce dalam milidetik. Default 900. */
  delayMs?: number;
  onSaved: (meta: SheetMetaSnapshot) => void;
  onError: (message: string) => void;
  /** Memetakan ke setHasUnsavedSheetChanges agar indikator UI tetap akurat. */
  onChangePending: (pending: boolean) => void;
  pushToast: PushToastFn;
}

export interface AutoPersistControls {
  /** Tulis segera, melewati debounce. Berguna sebelum unload atau setelah form ditutup. */
  flushNow: (successTitle?: string) => Promise<PersistResult>;
  /** true bila ada perubahan lokal yang belum berhasil ditulis ke Sheet. */
  isDirty: boolean;
}

/**
 * Sidik jari kondisi provider berdasarkan metadata non-rahasia.
 * Panjang key dipakai sebagai proksi perubahan key tanpa membocorkan isinya.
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
  }));
  return JSON.stringify({ activeProviderId, payload });
}

export function useAutoPersistProviders(options: AutoPersistOptions): AutoPersistControls {
  // Selalu pegang referensi opsi terbaru agar tidak terjebak closure basi.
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

  const writeNow = useCallback(
    async (successTitle: string): Promise<PersistResult> => {
      const current = optionsRef.current;
      const persister = persisterRef.current;
      if (!persister) return { ok: false, error: 'Persister belum siap.' };

      cancelTimer();
      // Tandai sidik jari lebih dulu supaya perubahan yang sama tidak diantrikan dua kali.
      fingerprintRef.current = buildProviderFingerprint(
        current.providers,
        current.activeProviderId
      );

      const result = await persister(
        current.providers,
        current.activeProviderId,
        successTitle
      );

      dirtyRef.current = !result.ok && !result.skipped;
      return result;
    },
    [cancelTimer]
  );

  useEffect(() => {
    const current = optionsRef.current;

    // Render pertama: rekam baseline tanpa menulis apa pun.
    if (!initializedRef.current) {
      initializedRef.current = true;
      fingerprintRef.current = fingerprint;
      return;
    }

    // Sedang ditahan (hidrasi dari Sheet / proses baca berjalan): serap perubahan
    // apa adanya agar tidak terjadi tulisan balik yang redundan.
    if (current.paused) {
      fingerprintRef.current = fingerprint;
      return;
    }

    if (fingerprint === fingerprintRef.current) return;

    const writable = current.isAdmin && current.sheetsConfigured;
    if (!writable) {
      // Bukan admin / Sheets belum siap: tandai belum tersimpan agar sadar secara UI.
      dirtyRef.current = true;
      current.onChangePending(true);
      return;
    }

    cancelTimer();
    const delay = Math.max(0, current.delayMs ?? 900);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void writeNow('Perubahan provider disimpan');
    }, delay);

    return cancelTimer;
  }, [fingerprint, options.paused, options.isAdmin, options.sheetsConfigured, cancelTimer, writeNow]);

  const flushNow = useCallback(
    (successTitle = 'Perubahan provider'): Promise<PersistResult> => writeNow(`${successTitle} disimpan`),
    [writeNow]
  );

  return { flushNow, isDirty: dirtyRef.current };
}