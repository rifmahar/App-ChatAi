/**
 * TopBar — bilah atas tunggal bergaya ringkas OpenRouter/Gemini.
 *
 * Diekstrak dari App.tsx (Fase 1 modularisasi). Komponen ini murni presentasional:
 * tidak memanggil API maupun menyimpan state lokal, seluruh perubahan dikembalikan
 * ke App lewat callback props.
 *
 * Tiga zona:
 *   1. Toggle drawer File/GitHub + brand mark
 *   2. Model aktif & repo tersambung (disembunyikan di bawah breakpoint md)
 *   3. Drawer Kode, tema, Pengaturan, dan Keluar
 */
import { useEffect, useState, type ReactElement } from 'react';
import {
  ChevronDown,
  Code2,
  GitBranch,
  LogOut,
  Moon,
  PanelLeft,
  Settings,
  Sun,
  Trash2,
} from 'lucide-react';
import type { ConnectedRepoState, SettingsTab } from '../../types';
import type { AppUser } from '../../lib/api';
import { formatCompactTokens, type SessionTokenUsage } from '../../lib/tokenUsage';

export interface TopBarProps {
  /** Mode gelap aktif; menentukan ikon yang ditampilkan. */
  darkMode: boolean;
  onToggleTheme: () => void;

  /** Drawer kiri (File Proyek & GitHub) sedang terbuka. */
  sidebarOpen: boolean;
  onToggleSidebar: () => void;

  /** Drawer kanan (Editor & Diff) sedang terbuka. */
  editorOpen: boolean;
  onToggleEditor: () => void;

  /** Nama provider aktif, ditampilkan sebagai badge indigo. */
  providerName?: string;
  /** ID model aktif pada provider tersebut. */
  modelName: string;

  /** Repo GitHub yang sedang disambungkan; null berarti belum ada. */
  connectedRepo: ConnectedRepoState | null;

  /** Jumlah berkas berubah di workspace, ditampilkan pada tombol Kode. */
  changeCount: number;

  /** Menandakan ada riwayat pesan chat yang bisa dihapus. */
  hasChatHistory?: boolean;
  /** True saat respons AI sedang berjalan (menonaktifkan hapus sementara). */
  isStreaming?: boolean;
  /** Menghapus seluruh riwayat chat sesi aktif. */
  onClearChat?: () => void;

  /** Akumulasi token sesi chat AI utama (masuk/keluar) — null/0 berarti belum ada. */
  sessionTokenUsage?: SessionTokenUsage | null;

  /** Akun yang sedang masuk, dipakai untuk label tooltip tombol Keluar. */
  user: AppUser | null;

  /** Membuka modal Pengaturan pada tab tertentu. */
  onOpenSettings: (tab: SettingsTab) => void;
  onLogout: () => void;
}

export function TopBar({
  darkMode,
  onToggleTheme,
  sidebarOpen,
  onToggleSidebar,
  editorOpen,
  onToggleEditor,
  providerName,
  modelName,
  connectedRepo,
  changeCount,
  sessionTokenUsage,
  hasChatHistory = false,
  isStreaming = false,
  onClearChat,
  user,
  onOpenSettings,
  onLogout,
}: TopBarProps): ReactElement {
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    if (!confirmClear) return;
    const timer = window.setTimeout(() => setConfirmClear(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmClear]);

  useEffect(() => {
    if (!hasChatHistory || isStreaming) {
      setConfirmClear(false);
    }
  }, [hasChatHistory, isStreaming]);

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 dark:border-slate-800 dark:bg-slate-950">
      {/* Zone 1: Toggle sidebar + Brand mark */}
      <div className="flex shrink-0 items-center gap-2.5">
        <button
          type="button"
          onClick={onToggleSidebar}
          title={sidebarOpen ? 'Tutup file & GitHub' : 'Buka file & GitHub'}
          className={`inline-flex h-9 w-9 items-center justify-center rounded-lg transition-colors ${
            sidebarOpen
              ? 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950 dark:text-indigo-300'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-indigo-950 dark:hover:text-indigo-200'
          }`}
        >
          <PanelLeft className="h-4 w-4" />
        </button>
        <div className="flex items-center gap-2 whitespace-nowrap">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-4 w-4"
              aria-hidden="true"
            >
              <path d="M5 12h6l4-6h4" />
              <path d="M11 12l4 6h4" />
              <circle cx="5" cy="12" r="1.5" />
              <circle cx="19" cy="6" r="1.5" />
              <circle cx="19" cy="18" r="1.5" />
            </svg>
          </span>
          <span className="font-display text-[15.5px] font-bold tracking-tight text-slate-900 dark:text-white">
            KodeSync Studio
          </span>
        </div>
      </div>

      {/* Zone 2: Model aktif & status repo ringkas */}
      <div className="hidden min-w-0 items-center gap-2.5 text-[12.5px] text-slate-500 md:flex dark:text-slate-400">
        <button
          type="button"
          onClick={() => onOpenSettings('openrouter')}
          title="Ubah provider, model, atau payload AI"
          className="inline-flex min-w-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-200 dark:hover:bg-indigo-950 dark:hover:text-indigo-200 whitespace-nowrap"
        >
          {sessionTokenUsage && sessionTokenUsage.totalTokens > 0 && (
            <span
              title={
                'Pemakaian token sesi chat ini (akumulasi):\n' +
                `↑ Masuk : ${sessionTokenUsage.promptTokens.toLocaleString('id-ID')} token\n` +
                `↓ Keluar: ${sessionTokenUsage.completionTokens.toLocaleString('id-ID')} token\n` +
                `Σ Total : ${sessionTokenUsage.totalTokens.toLocaleString('id-ID')} token`
              }
              className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
            >
              <span className="text-emerald-600 dark:text-emerald-400">
                ↑{formatCompactTokens(sessionTokenUsage.promptTokens)}
              </span>
              <span className="text-indigo-600 dark:text-indigo-400">
                ↓{formatCompactTokens(sessionTokenUsage.completionTokens)}
              </span>
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                Σ{formatCompactTokens(sessionTokenUsage.totalTokens)}
              </span>
            </span>
          )}
          {providerName && (
            <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
              {providerName}
            </span>
          )}
          <span className="max-w-[200px] truncate font-mono text-[12px]">
            {modelName || 'Pilih model'}
          </span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        </button>
        {connectedRepo && (
          <>
            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
              ·
            </span>
            <button
              type="button"
              onClick={() => onOpenSettings('github')}
              className="inline-flex min-w-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-mono text-[12px] text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
            >
              <GitBranch className="h-3.5 w-3.5 shrink-0" />
              <span className="max-w-[180px] truncate">
                {connectedRepo.repo}/{connectedRepo.branch}
              </span>
            </button>
          </>
        )}
      </div>

      {/* Zone 3: Hapus Riwayat + Drawer Kode + Tema + Pengaturan */}
      <div className="flex shrink-0 items-center gap-2">
        {hasChatHistory && onClearChat && (
          confirmClear ? (
            <div className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-1.5 py-1 dark:border-rose-800 dark:bg-rose-950/70">
              <button
                type="button"
                onClick={() => {
                  setConfirmClear(false);
                  onClearChat();
                }}
                className="rounded px-2 py-0.5 text-[11.5px] font-semibold text-white bg-rose-600 transition-colors hover:bg-rose-700 whitespace-nowrap"
              >
                Yakin hapus?
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="rounded px-1.5 py-0.5 text-[11.5px] font-medium text-rose-700 hover:bg-rose-100 dark:text-rose-200 dark:hover:bg-rose-900/60 whitespace-nowrap"
              >
                Batal
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={isStreaming}
              onClick={() => setConfirmClear(true)}
              title={
                isStreaming
                  ? 'Hentikan proses AI terlebih dahulu untuk menghapus riwayat'
                  : 'Hapus seluruh riwayat chat sesi ini'
              }
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[12px] font-medium text-slate-600 transition-colors hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-45 dark:border-slate-700 dark:text-slate-300 dark:hover:border-rose-800 dark:hover:bg-rose-950/70 dark:hover:text-rose-300 whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">Hapus Riwayat</span>
            </button>
          )
        )}
        <button
          type="button"
          onClick={onToggleEditor}
          title={editorOpen ? 'Tutup editor kode' : 'Buka editor kode & diff'}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
            editorOpen
              ? 'bg-indigo-600 text-white hover:bg-indigo-700 dark:bg-indigo-600 dark:hover:bg-indigo-500'
              : 'border border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:border-indigo-500 dark:hover:bg-indigo-950 dark:hover:text-indigo-200'
          }`}
        >
          <Code2 className="h-3.5 w-3.5" />
          <span>Kode</span>
          {changeCount > 0 && (
            <span className="font-mono text-[11px] tabular-nums opacity-80">
              · {changeCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={onToggleTheme}
          title={darkMode ? 'Mode Terang' : 'Mode Gelap'}
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
        >
          {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>
        <button
          type="button"
          onClick={() => onOpenSettings('openrouter')}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-indigo-700 dark:hover:bg-indigo-500 whitespace-nowrap shrink-0"
        >
          <Settings className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Pengaturan</span>
        </button>
        <button
          type="button"
          onClick={onLogout}
          title={
            user
              ? `Keluar (@${user.username} · ${user.role === 'admin' ? 'Admin' : 'User'})`
              : 'Keluar'
          }
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:text-slate-400 dark:hover:bg-rose-950 dark:hover:text-rose-300"
        >
          <LogOut className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
}