/**
 * useToasts — antrean notifikasi ringan pojok kanan bawah.
 *
 * Diekstrak dari App.tsx (Fase 2 modularisasi). Tanggung jawab hook ini hanya
 * siklus hidup pesan: pembuatan id, pembatasan jumlah, auto-dismiss, dan pembersihan
 * timer. Render ditangani komponen ToastStack.
 *
 * Catatan desain:
 * - pushToast dibuat stabil dengan useCallback tanpa dependensi, sehingga boleh
 *   diteruskan ke hook lain (mis. useAutoPersistProviders) tanpa memicu efek ulang.
 * - Toast yang tergeser keluar daftar membiarkan timernya menyala sampai waktu;
 *   callback-nya then meng-filter id yang sudah tidak ada, jadi tetap aman dan
 *   updater state tetap murni (tidak memanggil efek samping di dalamnya).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ToastItem } from '../types';

/** Bentuk payload toast tanpa id; id dibuat otomatis oleh hook. */
export type PushToastFn = (toast: Omit<ToastItem, 'id'>) => void;

/** Jumlah maksimum toast terlihat sekaligus (toast tertua digeser keluar). */
const MAX_VISIBLE_TOASTS = 4;

/** Umur toast dalam milidetik sebelum ditutup otomatis. */
const AUTO_DISMISS_MS = 5500;

export interface UseToastsResult {
  toasts: ToastItem[];
  pushToast: PushToastFn;
  /** Menutup satu toast dan membatalkan timer auto-dismiss-nya. */
  dismissToast: (id: string) => void;
}

export function useToasts(): UseToastsResult {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());

  const dismissToast = useCallback((id: string): void => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback<PushToastFn>((toast) => {
    const id = `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    setToasts((prev) => [...prev.slice(-(MAX_VISIBLE_TOASTS - 1)), { ...toast, id }]);

    const timer = window.setTimeout(() => {
      timersRef.current.delete(id);
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, AUTO_DISMISS_MS);
    timersRef.current.set(id, timer);
  }, []);

  // Bersihkan seluruh timer saat komponen pemakai dilepas (logout, pindah layar).
  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, []);

  return { toasts, pushToast, dismissToast };
}