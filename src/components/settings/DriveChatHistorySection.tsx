import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  CheckCircle2,
  Cloud,
  Copy,
  Download,
  FileJson,
  FolderOpen,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import type { DriveChatFileEntry } from '../../types';
import { DRIVE_CHAT_FOLDER_NAME, type ChatSessionOwner } from '../../lib/googleDriveChat';
import type { DriveSyncMode } from '../../hooks/useDriveChatSync';
import type { ServerDriveChatStatus } from '../../lib/driveChatClient';
import { GoogleSignInButton } from '../common/GoogleSignInButton';

export interface DriveChatHistorySectionProps {
  driveMode: DriveSyncMode;
  serverDriveStatus: ServerDriveChatStatus;
  isSavingFolderConfig: boolean;
  isAdmin: boolean;
  sessionOwner: ChatSessionOwner | null;
  showAllUsersForAdmin: boolean;
  onToggleShowAllUsers: (val: boolean) => void;
  onSaveServerFolderId: (folderId: string) => Promise<boolean>;
  isCheckingAuth: boolean;
  needsAuth: boolean;
  driveConnected: boolean;
  driveUser: User | null;
  isSigningIn: boolean;
  authNotice: string | null;
  driveFiles: DriveChatFileEntry[];
  isLoadingFiles: boolean;
  isSyncingDrive: boolean;
  driveError: string | null;
  lastDriveSyncedAt: number | null;
  autoSaveDrive: boolean;
  activeRepoKey: string;
  activeFileName: string;
  activeDriveFile: DriveChatFileEntry | null;
  currentMessageCount: number;
  onSignIn: () => void;
  onLogout: () => void;
  onRefreshFiles: () => void;
  onSaveToDrive: () => void;
  onLoadFromDriveFile: (fileId: string) => void;
  onToggleAutoSave: () => void;
  onDeleteDriveFile: (file: DriveChatFileEntry) => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function DriveChatHistorySection(props: DriveChatHistorySectionProps) {
  const isServerMode = props.driveMode === 'server-sa' && props.serverDriveStatus.configured;
  const [folderInput, setFolderInput] = useState(props.serverDriveStatus.folderId || '');
  const [copiedEmail, setCopiedEmail] = useState(false);

  useEffect(() => {
    setFolderInput(props.serverDriveStatus.folderId || '');
  }, [props.serverDriveStatus.folderId]);

  const handleCopyEmail = async (): Promise<void> => {
    const email = props.serverDriveStatus.serviceAccountEmail;
    if (!email) return;
    try {
      await navigator.clipboard.writeText(email);
      setCopiedEmail(true);
      window.setTimeout(() => setCopiedEmail(false), 1800);
    } catch {
      // Abaikan jika clipboard tidak tersedia
    }
  };

  return (
    <div className="space-y-4 border-b border-slate-200 pb-5 dark:border-slate-800">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Cloud className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            <h3 className="font-display text-[15px] font-semibold text-slate-900 dark:text-white">
              Riwayat Chat JSON di Google Drive (per User &amp; Repo)
            </h3>
            {props.sessionOwner && (
              <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                @{props.sessionOwner.username} · {props.sessionOwner.role}
              </span>
            )}
          </div>
          <p className="mt-1 text-[12.5px] leading-relaxed text-slate-500 dark:text-slate-400">
            File <span className="font-mono">.json</span> otomatis ditandai dengan sesi akun login &amp; role Anda
            sehingga tidak tertukar antar pengguna. Saat login terverifikasi, aplikasi otomatis mengecek &amp; memuat riwayat yang cocok.
          </p>
        </div>
        {props.driveConnected && (
          <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11.5px] font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5" />
            {isServerMode ? 'Otomatis (Sesi Login)' : 'Terhubung'}
          </span>
        )}
      </div>

      {/* Konfigurasi Mode Otomatis Service Account (Khusus Admin) */}
      {props.isAdmin && (
        <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 dark:border-slate-800 dark:bg-slate-950/70">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-slate-800 dark:text-slate-100">
              <ShieldCheck className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              <span>Mode Otomatis Tanpa Sign in Google (Admin)</span>
            </div>
            <span
              className={`rounded-md px-2 py-0.5 text-[10.5px] font-semibold ${
                props.serverDriveStatus.configured
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                  : 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
              }`}
            >
              {props.serverDriveStatus.configured ? 'Aktif' : 'Belum Diatur'}
            </span>
          </div>
          <p className="text-[11.5px] leading-relaxed text-slate-500 dark:text-slate-400">
            Bagikan 1 folder Google Drive (disarankan <strong>Shared Drive</strong>) ke email Service Account
            sebagai Editor/Content Manager, lalu tempel URL atau ID folder di bawah agar semua user langsung
            sinkron tanpa popup login Google ulang. Simpan permanen di Secret{' '}
            <span className="font-mono">GOOGLE_DRIVE_CHAT_FOLDER_ID</span>.
          </p>

          {props.serverDriveStatus.serviceAccountEmail && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] dark:border-slate-700 dark:bg-slate-900">
              <span className="text-slate-500 dark:text-slate-400">Service Account:</span>
              <span className="min-w-0 flex-1 truncate font-mono text-slate-800 dark:text-slate-100">
                {props.serverDriveStatus.serviceAccountEmail}
              </span>
              <button
                type="button"
                onClick={() => void handleCopyEmail()}
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Copy className="h-3 w-3" />
                {copiedEmail ? 'Tersalin' : 'Salin'}
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={folderInput}
              onChange={(e) => setFolderInput(e.target.value)}
              placeholder="Tempel URL folder Google Drive atau ID folder..."
              className="min-w-[220px] flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-[12px] text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              onClick={() => void props.onSaveServerFolderId(folderInput)}
              disabled={props.isSavingFolderConfig}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {props.isSavingFolderConfig ? 'Memverifikasi...' : 'Simpan & Aktifkan'}
            </button>
            {props.serverDriveStatus.folderId && (
              <button
                type="button"
                onClick={() => {
                  setFolderInput('');
                  void props.onSaveServerFolderId('');
                }}
                disabled={props.isSavingFolderConfig}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Reset
              </button>
            )}
          </div>
        </div>
      )}

      {props.isCheckingAuth ? (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-[12.5px] text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
          Memeriksa status sesi Google Drive...
        </div>
      ) : !isServerMode && (props.needsAuth || !props.driveConnected) ? (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
          <div className="space-y-1">
            <div className="text-[13px] font-semibold text-slate-900 dark:text-white">
              Hubungkan Google Drive untuk Backup &amp; Sinkronisasi Chat
            </div>
            <p className="text-[12px] leading-relaxed text-slate-500 dark:text-slate-400">
              Mode otomatis server belum diatur. Anda tetap bisa menghubungkan Google Drive pribadi di bawah ini;
              setiap file JSON tetap ditandai dengan akun @{props.sessionOwner?.username || 'user'}.
            </p>
          </div>
          {props.authNotice && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
              {props.authNotice}
            </div>
          )}
          <GoogleSignInButton
            onClick={props.onSignIn}
            isSigningIn={props.isSigningIn}
          />
        </div>
      ) : (
        <div className="space-y-3.5">
          {/* Profil Akun / Status Sesi + Muat Ulang */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950">
            <div className="flex min-w-0 items-center gap-2.5">
              {!isServerMode && props.driveUser?.photoURL ? (
                <img
                  src={props.driveUser.photoURL}
                  alt={props.driveUser.displayName || 'Google User'}
                  className="h-7 w-7 rounded-full border border-slate-200 dark:border-slate-700"
                />
              ) : (
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-indigo-600 text-[11px] font-bold text-white">
                  {(isServerMode
                    ? props.sessionOwner?.username || 'S'
                    : props.driveUser?.email || 'G'
                  )
                    .slice(0, 1)
                    .toUpperCase()}
                </span>
              )}
              <div className="min-w-0">
                <div className="truncate text-[12.5px] font-semibold text-slate-900 dark:text-white">
                  {isServerMode
                    ? `Drive Otomatis · Sesi @${props.sessionOwner?.username || 'user'}`
                    : props.driveUser?.displayName || 'Akun Google Drive'}
                </div>
                <div className="truncate text-[11.5px] text-slate-500 dark:text-slate-400">
                  {isServerMode
                    ? 'Tidak perlu Sign in with Google ulang selama sesi login aktif'
                    : props.driveUser?.email}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={props.onRefreshFiles}
                disabled={props.isLoadingFiles}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-indigo-950"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${props.isLoadingFiles ? 'animate-spin' : ''}`} />
                Muat Ulang
              </button>
              {!isServerMode && (
                <button
                  type="button"
                  onClick={props.onLogout}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-rose-600 hover:bg-rose-50 dark:border-slate-700 dark:bg-slate-900 dark:text-rose-400 dark:hover:bg-rose-950"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Putuskan
                </button>
              )}
            </div>
          </div>

          {/* Target Repo Aktif & Kontrol Simpan */}
          <div className="space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5 dark:border-indigo-900/70 dark:bg-indigo-950/30">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[12px] font-medium text-slate-600 dark:text-slate-300">
                  <FolderOpen className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                  <span>Target Proyek Aktif:</span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-white">
                    {props.activeRepoKey}
                  </span>
                </div>
                <div className="mt-0.5 text-[11.5px] text-slate-500 dark:text-slate-400">
                  File JSON: <span className="font-mono">{props.activeFileName}</span> · Chat saat ini:{' '}
                  <strong className="text-slate-800 dark:text-slate-200">
                    {props.currentMessageCount} pesan
                  </strong>
                  {props.lastDriveSyncedAt && (
                    <span>
                      {' '}
                      · Sinkron{' '}
                      {new Date(props.lastDriveSyncedAt).toLocaleTimeString('id-ID', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  )}
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={props.autoSaveDrive}
                  onChange={props.onToggleAutoSave}
                  className="h-3.5 w-3.5 accent-indigo-600"
                />
                <span>Auto-Save Drive</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={props.onSaveToDrive}
                disabled={props.isSyncingDrive || props.currentMessageCount === 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-50 dark:hover:bg-indigo-500"
              >
                {props.isSyncingDrive ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <UploadCloud className="h-3.5 w-3.5" />
                )}
                {props.activeDriveFile ? 'Perbarui JSON di Drive' : 'Simpan JSON ke Drive'}
              </button>

              {props.activeDriveFile && (
                <button
                  type="button"
                  onClick={() => props.onLoadFromDriveFile(props.activeDriveFile!.fileId)}
                  disabled={props.isSyncingDrive}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-indigo-950"
                >
                  <Download className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                  Muat Chat dari Drive ({props.activeDriveFile.messageCount ?? '?'} pesan)
                </button>
              )}
            </div>
          </div>

          {props.driveError && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-200">
              {props.driveError}
            </div>
          )}

          {/* Daftar File JSON Tersimpan di Google Drive */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] font-semibold text-slate-700 dark:text-slate-300">
              <span>File JSON Tersimpan di Google Drive ({props.driveFiles.length})</span>
              {props.isAdmin && (
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11.5px] font-medium text-slate-600 dark:text-slate-400">
                  <input
                    type="checkbox"
                    checked={props.showAllUsersForAdmin}
                    onChange={(e) => props.onToggleShowAllUsers(e.target.checked)}
                    className="h-3.5 w-3.5 accent-indigo-600"
                  />
                  <span>Tampilkan semua user</span>
                </label>
              )}
            </div>

            {props.isLoadingFiles ? (
              <div className="space-y-1.5 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                <div className="h-8 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
                <div className="h-8 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
              </div>
            ) : props.driveFiles.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 px-3 py-4 text-center text-[12px] text-slate-400 dark:border-slate-800">
                Belum ada file JSON riwayat chat untuk akun @{props.sessionOwner?.username || 'user'} di folder{' '}
                &ldquo;{DRIVE_CHAT_FOLDER_NAME}&rdquo;. Mulai percakapan lalu klik Simpan JSON ke Drive.
              </div>
            ) : (
              <div className="max-h-48 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {props.driveFiles.map((file) => {
                  const isCurrentRepo =
                    file.repoFullName.toLowerCase() === props.activeRepoKey.toLowerCase();
                  return (
                    <div
                      key={file.fileId}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[12px] hover:bg-slate-50 dark:hover:bg-indigo-950/40"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <FileJson className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate font-mono font-semibold text-slate-800 dark:text-slate-100">
                              {file.repoFullName}
                            </span>
                            {isCurrentRepo && (
                              <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                                Aktif
                              </span>
                            )}
                            {file.ownerUsername && (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                @{file.ownerUsername}
                                {file.ownerRole ? ` · ${file.ownerRole}` : ''}
                              </span>
                            )}
                          </div>
                          <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {file.name} · {formatBytes(file.sizeBytes)}
                            {typeof file.messageCount === 'number'
                              ? ` · ${file.messageCount} pesan`
                              : ''}
                            {file.modifiedTime
                              ? ` · ${new Date(file.modifiedTime).toLocaleDateString('id-ID')}`
                              : ''}
                          </div>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => props.onLoadFromDriveFile(file.fileId)}
                          disabled={props.isSyncingDrive}
                          className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11.5px] font-medium text-indigo-600 hover:bg-indigo-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-indigo-300 dark:hover:bg-indigo-950"
                        >
                          Muat
                        </button>
                        <button
                          type="button"
                          onClick={() => props.onDeleteDriveFile(file)}
                          disabled={props.isSyncingDrive}
                          title={`Hapus ${file.name} dari Google Drive`}
                          className="rounded-md p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50 dark:hover:bg-rose-950 dark:hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
