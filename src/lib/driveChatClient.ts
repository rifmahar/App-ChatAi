/**
 * driveChatClient — klien API server untuk Google Drive Service Account
 * (/api/drive-chat/*). Memakai token sesi login aplikasi (X-App-Session) secara
 * otomatis melalui fetchJsonSafe tanpa popup Sign in with Google di browser.
 */
import type { DriveChatFileEntry, DriveChatHistoryRecord } from '../types';
import { fetchJsonSafe } from './httpClient';

export interface ServerDriveChatStatus {
  configured: boolean;
  folderId?: string;
  folderIdSource?: 'runtime' | 'env' | 'missing';
  folderName?: string;
  serviceAccountEmail?: string;
  missingEnv: string[];
}

export async function getServerDriveChatStatus(): Promise<ServerDriveChatStatus> {
  const { ok, data } = await fetchJsonSafe<ServerDriveChatStatus & { error?: string }>(
    '/api/drive-chat/status',
    undefined,
    'Gagal memeriksa status Google Drive otomatis.'
  );
  if (!ok) {
    return { configured: false, missingEnv: ['GOOGLE_DRIVE_CHAT_FOLDER_ID'] };
  }
  return data;
}

export async function updateServerDriveFolderId(
  folderId: string
): Promise<ServerDriveChatStatus> {
  const { ok, data } = await fetchJsonSafe<ServerDriveChatStatus & { error?: string }>(
    '/api/drive-chat/config',
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folderId }),
    },
    'Gagal menyimpan ID folder Google Drive.',
    0
  );
  if (!ok) {
    throw new Error(data.error || 'Gagal menyimpan ID folder Google Drive.');
  }
  return data;
}

export async function listServerDriveFiles(options?: {
  includeAll?: boolean;
}): Promise<DriveChatFileEntry[]> {
  const qs = options?.includeAll ? '?scope=all' : '';
  const { ok, data } = await fetchJsonSafe<{ files?: DriveChatFileEntry[]; error?: string }>(
    `/api/drive-chat/files${qs}`,
    undefined,
    'Gagal mengambil daftar file JSON riwayat chat dari Google Drive.'
  );
  if (!ok) {
    throw new Error(data.error || 'Gagal mengambil daftar file JSON riwayat chat.');
  }
  return Array.isArray(data.files) ? data.files : [];
}

export async function readServerDriveFile(fileId: string): Promise<DriveChatHistoryRecord> {
  const { ok, data } = await fetchJsonSafe<DriveChatHistoryRecord & { error?: string }>(
    `/api/drive-chat/files/${encodeURIComponent(fileId)}`,
    undefined,
    'Gagal membaca riwayat chat JSON dari Google Drive.'
  );
  if (!ok || !Array.isArray(data.messages)) {
    throw new Error(data.error || 'Format file JSON riwayat chat tidak valid.');
  }
  return data;
}

export async function upsertServerDriveFile(
  record: DriveChatHistoryRecord,
  existingFileId?: string
): Promise<DriveChatFileEntry> {
  const url = existingFileId
    ? `/api/drive-chat/files/${encodeURIComponent(existingFileId)}`
    : '/api/drive-chat/files';
  const method = existingFileId ? 'PATCH' : 'POST';

  const { ok, data } = await fetchJsonSafe<{ file?: DriveChatFileEntry; error?: string }>(
    url,
    {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repoFullName: record.repoFullName,
        branch: record.branch,
        projectMemory: record.projectMemory,
        attachedPaths: record.attachedPaths,
        messages: record.messages,
      }),
    },
    'Gagal menyimpan riwayat chat JSON ke Google Drive.',
    0
  );
  if (!ok || !data.file) {
    throw new Error(data.error || 'Gagal menyimpan riwayat chat JSON ke Google Drive.');
  }
  return data.file;
}

export async function deleteServerDriveFile(fileId: string): Promise<void> {
  const { ok, data } = await fetchJsonSafe<{ ok?: boolean; error?: string }>(
    `/api/drive-chat/files/${encodeURIComponent(fileId)}`,
    { method: 'DELETE' },
    'Gagal menghapus file JSON dari Google Drive.',
    0
  );
  if (!ok) {
    throw new Error(data.error || 'Gagal menghapus file JSON dari Google Drive.');
  }
}
