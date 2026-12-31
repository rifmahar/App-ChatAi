import { useEffect, useRef, useState } from 'react';

/**
 * useDebouncedValue — mengembalikan nilai yang baru diperbarui `delayMs` setelah
 * update terakhir. Dipakai untuk nilai turunan yang mahal dihitung (mis. estimasi
 * context token) agar tidak ikut berubah pada setiap ketikan / chunk streaming.
 */
export function useDebouncedValue<T>(value: T, delayMs = 300): T {
  const [debounced, setDebounced] = useState<T>(value);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    timerRef.current = setTimeout(() => setDebounced(value), delayMs);
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, [value, delayMs]);

  return debounced;
}