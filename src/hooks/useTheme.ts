/**
 * useTheme — mengelola mode terang/gelap dan persistensinya ke localStorage.
 *
 * Diekstrak dari App.tsx (Fase 2 modularisasi). Kelas `dark` pada elemen <html>
 * dipakai Tailwind untuk seluruh varian dark:, sehingga efek DOM tetap berada
 * di sini, bukan tersebar di komponen pemakai.
 *
 * Preferensi ini non-rahasia, karena itu boleh disimpan apa adanya di localStorage.
 */
import { useCallback, useEffect, useState } from 'react';

/** Kunci penyimpanan preferensi tema. Jangan diubah agar tema lama tetap terbaca. */
const THEME_STORAGE_KEY = 'kodesync-theme';

/** Membaca preferensi tersimpan; gagal berarti default terang. */
function readStoredTheme(): boolean {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) === 'dark';
  } catch {
    // Storage bisa diblokir (mode privat / iframe tanpa izin) — abaikan dengan aman.
    return false;
  }
}

export interface UseThemeResult {
  /** true bila mode gelap aktif. */
  darkMode: boolean;
  /** Bertukar antara mode terang dan gelap. Stabil antar-render. */
  toggleTheme: () => void;
  /** Mengatur tema secara eksplisit (mis. mengikuti preferensi OS). */
  setDarkMode: (value: boolean) => void;
}

export function useTheme(): UseThemeResult {
  const [darkMode, setDarkMode] = useState<boolean>(readStoredTheme);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem(THEME_STORAGE_KEY, darkMode ? 'dark' : 'light');
    } catch {
      // Abaikan jika storage tidak tersedia; kelas dark tetap berlaku sesi ini.
    }
  }, [darkMode]);

  const toggleTheme = useCallback((): void => {
    setDarkMode((prev) => !prev);
  }, []);

  return { darkMode, toggleTheme, setDarkMode };
}