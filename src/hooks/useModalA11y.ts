/**
 * useModalA11y — prasyarat aksesibilitas untuk semua modal overlay:
 * 1. Escape menutup modal (capture phase, tidak tersandung handler lain).
 * 2. Focus trap: Tab/Shift+Tab berputar di dalam modal saja.
 * 3. Fokus awal otomatis ke elemen interaktif pertama (atau container).
 * 4. Fokus dikembalikan ke elemen pemicu saat modal ditutup.
 *
 * Pemakaian: const ref = useModalA11y(open, onClose); lalu
 * <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true">...
 */
import { useEffect, useRef } from 'react';

const FOCUSABLE_SEL =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function useModalA11y(open: boolean, onClose: () => void) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  // Simpan onClose di ref agar efek tidak berjalan ulang (dan mem-fokus ulang)
  // setiap render akibat identitas callback baru.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    // Tunggu satu frame agar konten modal selesai dirender sebelum memfokuskan.
    const raf = requestAnimationFrame(() => {
      const container = containerRef.current;
      const first = container?.querySelector<HTMLElement>(FOCUSABLE_SEL);
      (first ?? container)?.focus();
    });

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const container = containerRef.current;
      if (!container) return;
      const focusables = Array.from(
        container.querySelectorAll<HTMLElement>(FOCUSABLE_SEL)
      ).filter((el) => el.offsetParent !== null);
      if (focusables.length === 0) {
        e.preventDefault();
        container.focus();
        return;
      }
      const firstEl = focusables[0];
      const lastEl = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === firstEl || active === container)) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && active === lastEl) {
        e.preventDefault();
        firstEl.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKeyDown, true);
      previouslyFocused?.focus();
    };
  }, [open]);

  return containerRef;
}