import type { ReactElement } from 'react';
import { DRIVE_CHAT_FOLDER_NAME } from '../../lib/googleDriveChat';
import type { DriveConfirmAction } from '../../hooks/useDriveChatSync';

export interface DriveConfirmModalProps {
  action: DriveConfirmAction | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export function DriveConfirmModal({
  action,
  onCancel,
  onConfirm,
}: DriveConfirmModalProps): ReactElement | null {
  if (!action) return null;

  let title = '';
  let description = '';
  let detailLabel = '';
  let confirmLabel = 'Konfirmasi';
  let isDanger = false;

  if (action.kind === 'enable-autosave') {
    title = 'Aktifkan Simpan Otomatis ke Google Drive?';
    description = `KodeSync Studio akan membuat dan memperbarui file JSON riwayat chat di folder "${DRIVE_CHAT_FOLDER_NAME}" secara otomatis setiap kali percakapan AI selesai.`;
    detailLabel = `Target aktif: ${action.fileName} (${action.repoFullName})`;
    confirmLabel = 'Aktifkan Auto-Save';
  } else if (action.kind === 'overwrite-file') {
    title = 'Perbarui File JSON di Google Drive?';
    description = `File riwayat chat "${action.fileName}" di folder "${DRIVE_CHAT_FOLDER_NAME}" akan diperbarui dengan ${action.messageCount} pesan terbaru.`;
    detailLabel = `Repositori: ${action.repoFullName}`;
    confirmLabel = 'Perbarui File';
  } else {
    title = 'Hapus File Riwayat Chat dari Google Drive?';
    description = `File "${action.file.name}" (${action.file.repoFullName}) akan dihapus permanen dari Google Drive Anda. Tindakan ini tidak dapat dibatalkan.`;
    detailLabel = `File ID: ${action.file.fileId}`;
    confirmLabel = 'Hapus Permanen';
    isDanger = true;
  }

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h3 className="font-display text-[15.5px] font-semibold text-slate-900 dark:text-white">
            {title}
          </h3>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-slate-600 dark:text-slate-300">
            {description}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[12px] text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
          <span className="font-mono break-all">{detailLabel}</span>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-slate-200 px-4 py-2 text-[12.5px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`rounded-lg px-4 py-2 text-[12.5px] font-medium text-white transition-colors ${
              isDanger
                ? 'bg-rose-600 hover:bg-rose-700 dark:hover:bg-rose-500'
                : 'bg-indigo-600 hover:bg-indigo-700 dark:hover:bg-indigo-500'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
