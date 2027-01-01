import { useState } from 'react';
import {
  DownloadCloud,
  ExternalLink,
  RefreshCw,
  Save,
  Table2,
} from 'lucide-react';
import type { GlobalSheetsStatus } from '../../lib/googleSheets';
import {
  DriveChatHistorySection,
  type DriveChatHistorySectionProps,
} from './DriveChatHistorySection';

interface GoogleSheetsTabProps {
  globalSheetsStatus: GlobalSheetsStatus;
  activeSheetMeta: { spreadsheetId: string; title: string; tabName: string; rowCount: number } | null;
  sheetsError: string;
  isSheetsBusy: boolean;
  isSavingSheetId: boolean;
  sheetsBusyAction: 'load' | 'save' | null;
  hasUnsavedSheetChanges?: boolean;
  onSaveSpreadsheetId: (rawId: string) => Promise<void>;
  onRefreshSheetsStatus: () => void;
  onLoadSheet: () => void;
  onRequestSaveSheet: () => void;
  /** Riwayat chat Google Drive — dipindah dari halaman utama ke tab ini. */
  driveHistory: DriveChatHistorySectionProps;
}

export function GoogleSheetsTab({
  globalSheetsStatus,
  activeSheetMeta,
  sheetsError,
  isSheetsBusy,
  isSavingSheetId,
  sheetsBusyAction,
  hasUnsavedSheetChanges,
  onSaveSpreadsheetId,
  onRefreshSheetsStatus,
  onLoadSheet,
  onRequestSaveSheet,
  driveHistory,
}: GoogleSheetsTabProps) {
  const [sheetIdInput, setSheetIdInput] = useState('');

  return (
    <div className="space-y-4">
      <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5">
              <Table2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <h3 className="font-display text-[14px] font-semibold text-slate-900 dark:text-white">
                Database Google Sheets Global (Khusus Admin)
              </h3>
            </div>
            <p className="mt-1 text-[12px] leading-relaxed text-slate-500 dark:text-slate-400">
              Terhubung ke 1 Google Sheet global via server. Tab{' '}
              <span className="font-mono">Users</span> menyimpan akun &amp; role, sedangkan tab{' '}
              <span className="font-mono">Providers</span> menyimpan daftar endpoint{' '}
              (<span className="font-mono">ID, Name, BaseURL, Model, ApiKey, ApiKeyHash, SecretEnvName, Active</span>). Setiap API Key dienkripsi{' '}
              <strong>AES-256-GCM + Salt</strong> dan diverifikasi dengan hash{' '}
              <strong>SHA-256 + Salt</strong>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`rounded px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap ${
                globalSheetsStatus.configured
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                  : 'bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
              }`}
            >
              {globalSheetsStatus.configured ? 'Sheet Global Aktif' : 'Perlu Setup Secrets'}
            </span>
            <span
              className={`rounded px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap ${
                globalSheetsStatus.encryptionReady
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                  : 'bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
              }`}
            >
              {globalSheetsStatus.encryptionReady
                ? globalSheetsStatus.encryptionSource === 'env_key'
                  ? 'AES+SHA Aktif'
                  : 'AES+SHA (Admin PW)'
                : 'Kunci Enkripsi Belum Ada'}
            </span>
          </div>
        </div>

        {globalSheetsStatus.configured && !globalSheetsStatus.encryptionReady && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11.5px] leading-relaxed text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            Tambahkan <strong>SHEETS_ENCRYPTION_KEY</strong> (atau <strong>APP_ADMIN_PASSWORD</strong>) di{' '}
            <strong>Settings → Secrets</strong> agar server bisa mengenkripsi API Key (AES-256-GCM + Salt) dan memverifikasi hash{' '}
            <strong>SHA-256 + Salt</strong> sebelum menulis ke Sheet.
          </div>
        )}

        {/* Input ID / URL Google Sheet oleh Admin */}
        <div className="space-y-1.5">
          <label className="text-[11.5px] font-medium text-slate-700 dark:text-slate-300">
            ID atau URL Google Sheet Global (Admin)
          </label>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={sheetIdInput}
              onChange={(e) => setSheetIdInput(e.target.value)}
              placeholder={
                globalSheetsStatus.spreadsheetId
                  ? `Aktif: ${globalSheetsStatus.spreadsheetId}`
                  : 'Tempel ID atau URL Google Sheet...'
              }
              className="min-w-[220px] flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-[12px] text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              disabled={!sheetIdInput.trim() || isSavingSheetId}
              onClick={() => {
                const val = sheetIdInput.trim();
                void onSaveSpreadsheetId(val).then(() => setSheetIdInput(''));
              }}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-45 dark:hover:bg-indigo-500 whitespace-nowrap"
            >
              {isSavingSheetId ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              Simpan ID Sheet
            </button>
          </div>
        </div>

        {!globalSheetsStatus.configured ? (
          <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/80 p-3.5 text-[12px] leading-relaxed text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            <div className="font-semibold">
              Setup 1x di Settings → Secrets (tanpa perlu login Google lagi)
            </div>
            <ol className="list-decimal space-y-1 pl-4 text-[11.5px]">
              <li>
                Buat <strong>Service Account</strong> di Google Cloud Console, aktifkan{' '}
                <strong>Google Sheets API</strong>, lalu unduh kunci JSON-nya.
              </li>
              <li>
                Bagikan 1 Google Sheet global Anda ke email Service Account tersebut sebagai{' '}
                <strong>Editor</strong>.
              </li>
              <li>
                Tambahkan 3 Secrets berikut di <strong>Settings → Secrets</strong>:
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {[
                    'GOOGLE_SHEETS_SPREADSHEET_ID',
                    'GOOGLE_SERVICE_ACCOUNT_EMAIL',
                    'GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY',
                  ].map((keyName) => {
                    const missing = globalSheetsStatus.missingEnv.includes(keyName);
                    return (
                      <span
                        key={keyName}
                        className={`rounded border px-2 py-0.5 font-mono text-[10.5px] ${
                          missing
                            ? 'border-amber-300 bg-white text-amber-800 dark:border-amber-800 dark:bg-slate-950 dark:text-amber-300'
                            : 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300'
                        }`}
                      >
                        {missing ? '○ ' : '✓ '}
                        {keyName}
                      </span>
                    );
                  })}
                </div>
              </li>
            </ol>
            <button
              type="button"
              onClick={onRefreshSheetsStatus}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11.5px] font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-slate-950 dark:text-amber-200 dark:hover:bg-indigo-950"
            >
              <RefreshCw className="h-3 w-3" />
              Cek Status Secrets
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11.5px] dark:border-slate-800 dark:bg-slate-900">
              <div className="min-w-0 space-y-0.5">
                <div className="truncate font-mono text-slate-800 dark:text-slate-100">
                  ID: {globalSheetsStatus.spreadsheetId}
                </div>
                {globalSheetsStatus.serviceAccountEmail && (
                  <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                    Service Account:{' '}
                    <span className="font-mono">{globalSheetsStatus.serviceAccountEmail}</span>
                  </div>
                )}
              </div>
              {globalSheetsStatus.spreadsheetId && (
                <a
                  href={`https://docs.google.com/spreadsheets/d/${globalSheetsStatus.spreadsheetId}/edit`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11.5px] font-medium text-indigo-600 hover:bg-indigo-50 dark:border-slate-700 dark:bg-slate-950 dark:text-indigo-400 dark:hover:bg-indigo-950 whitespace-nowrap"
                >
                  Buka Sheet
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onLoadSheet}
                disabled={isSheetsBusy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[12px] font-medium text-slate-800 transition-colors hover:border-indigo-400 hover:text-indigo-700 disabled:opacity-45 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-indigo-500 dark:hover:bg-indigo-950 dark:hover:text-indigo-200 whitespace-nowrap"
              >
                {sheetsBusyAction === 'load' ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <DownloadCloud className="h-3.5 w-3.5" />
                )}
                Muat dari Sheet
              </button>
              <button
                type="button"
                onClick={onRequestSaveSheet}
                disabled={isSheetsBusy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-45 dark:hover:bg-indigo-500 whitespace-nowrap"
              >
                {sheetsBusyAction === 'save' ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                Simpan ke Sheet
              </button>
            </div>

            {hasUnsavedSheetChanges && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11.5px] leading-relaxed text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
                Ada perubahan provider / API Key yang{' '}
                <strong>belum tersimpan ke Google Sheet</strong>. Klik{' '}
                <strong>Simpan ke Sheet</strong> lalu <strong>Konfirmasi Simpan</strong> agar tercatat permanen di tab{' '}
                <span className="font-mono">Providers</span>.
              </div>
            )}

            {activeSheetMeta && (
              <div className="text-[11.5px] text-emerald-700 dark:text-emerald-300">
                Tersinkron: <strong>{activeSheetMeta.title}</strong> · Tab{' '}
                <span className="font-mono">{activeSheetMeta.tabName}</span> (
                {activeSheetMeta.rowCount} baris provider)
              </div>
            )}
          </div>
        )}

        {sheetsError && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11.5px] text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-200">
            {sheetsError}
          </div>
        )}
      </div>

      {/* Riwayat Chat Google Drive — dipindah dari halaman utama agar hero chat bersih */}
      <DriveChatHistorySection {...driveHistory} />
    </div>
  );
}
