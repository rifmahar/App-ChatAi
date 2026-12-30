/**
 * googleDriveChat — penyimpanan dan pemulihan riwayat chat berbentuk JSON per repo GitHub
 * pada folder khusus di Google Drive (`KodeSync Studio - Chat History`), dilengkapi
 * cadangan lokal browser non-rahasia untuk pemulihan instan.
 */
import type {
  ChatMessage,
  DriveChatFileEntry,
  DriveChatHistoryRecord,
} from '../types';

export const DRIVE_CHAT_FOLDER_NAME = 'KodeSync Studio - Chat History';
const LOCAL_CHAT_CACHE_PREFIX = 'kodesync-chat-cache-v1::';
const DRIVE_AUTOSAVE_PREF_KEY = 'kodesync-drive-autosave';

export class DriveAuthExpiredError extends Error {
  constructor(message = 'Sesi Google Drive kedaluwarsa. Silakan hubungkan kembali.') {
    super(message);
    this.name = 'DriveAuthExpiredError';
  }
}

export function normalizeRepoKey(repoFullName?: string | null): string {
  const raw = (repoFullName || '').trim();
  if (!raw || !raw.includes('/')) return 'local/workspace';
  const [owner, repo] = raw.split('/', 2);
  const safeOwner = owner.replace(/[^A-Za-z0-9._-]/g, '_') || 'local';
  const safeRepo = repo.replace(/[^A-Za-z0-9._-]/g, '_') || 'workspace';
  return `${safeOwner}/${safeRepo}`;
}

export function repoKeyToDriveFilename(repoFullName: string): string {
  const normalized = normalizeRepoKey(repoFullName);
  return `${normalized.replace('/', '__')}.json`;
}

export function inferRepoFromDriveFilename(
  name: string,
  appProperties?: Record<string, string>
): string {
  if (appProperties?.kodesyncRepo) {
    return appProperties.kodesyncRepo;
  }
  const clean = name.replace(/\.json$/i, '');
  const sepIdx = clean.indexOf('__');
  if (sepIdx > 0) {
    return `${clean.slice(0, sepIdx)}/${clean.slice(sepIdx + 2)}`;
  }
  return clean || 'local/workspace';
}

function escapeDriveQueryLiteral(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export function sanitizeMessagesForStorage(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((msg) => {
    const { rawPayloadPreview: _omit, ...rest } = msg;
    return rest;
  });
}

export function buildDriveChatRecord(params: {
  repoFullName: string;
  branch?: string;
  projectMemory?: string;
  attachedPaths?: string[];
  messages: ChatMessage[];
  updatedAt?: number;
}): DriveChatHistoryRecord {
  const sanitized = sanitizeMessagesForStorage(params.messages);
  return {
    version: 1,
    app: 'KodeSync Studio',
    repoFullName: normalizeRepoKey(params.repoFullName),
    branch: (params.branch || 'main').trim() || 'main',
    updatedAt: params.updatedAt ?? Date.now(),
    projectMemory: params.projectMemory || '',
    attachedPaths: Array.isArray(params.attachedPaths) ? params.attachedPaths : [],
    messageCount: sanitized.length,
    messages: sanitized,
  };
}

async function driveFetchJson<T>(url: string, accessToken: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init?.headers || {}),
    },
  });

  if (res.status === 401) {
    throw new DriveAuthExpiredError();
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const text = await res.text();
  let parsed: unknown = {};
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`Respons Google Drive tidak valid (${res.status}).`);
    }
  }

  if (!res.ok) {
    const errObj = parsed as { error?: { message?: string } };
    throw new Error(errObj?.error?.message || `Permintaan Google Drive gagal (${res.status}).`);
  }

  return parsed as T;
}

export async function ensureChatHistoryFolder(accessToken: string): Promise<string> {
  const escaped = escapeDriveQueryLiteral(DRIVE_CHAT_FOLDER_NAME);
  const query = `name = '${escaped}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
    query
  )}&fields=${encodeURIComponent('files(id,name)')}&pageSize=5`;

  const existing = await driveFetchJson<{ files?: Array<{ id: string; name: string }> }>(
    url,
    accessToken
  );
  if (existing.files && existing.files.length > 0) {
    return existing.files[0].id;
  }

  const created = await driveFetchJson<{ id: string }>(
    'https://www.googleapis.com/drive/v3/files?fields=id',
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: DRIVE_CHAT_FOLDER_NAME,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    }
  );
  return created.id;
}

interface RawDriveFile {
  id: string;
  name: string;
  modifiedTime?: string;
  size?: string;
  appProperties?: Record<string, string>;
}

function mapRawDriveFile(file: RawDriveFile): DriveChatFileEntry {
  const parsedCount = file.appProperties?.messageCount
    ? Number(file.appProperties.messageCount)
    : undefined;
  return {
    fileId: file.id,
    name: file.name,
    repoFullName: inferRepoFromDriveFilename(file.name, file.appProperties),
    modifiedTime: file.modifiedTime || '',
    sizeBytes: Number(file.size || 0) || 0,
    messageCount: Number.isFinite(parsedCount) ? parsedCount : undefined,
  };
}

export async function listDriveChatFiles(accessToken: string): Promise<DriveChatFileEntry[]> {
  const folderId = await ensureChatHistoryFolder(accessToken);
  const query = `'${escapeDriveQueryLiteral(
    folderId
  )}' in parents and trashed = false and mimeType = 'application/json'`;
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
    query
  )}&fields=${encodeURIComponent(
    'files(id,name,modifiedTime,size,appProperties)'
  )}&orderBy=${encodeURIComponent('modifiedTime desc')}&pageSize=100`;

  const data = await driveFetchJson<{ files?: RawDriveFile[] }>(url, accessToken);
  return (data.files || []).map(mapRawDriveFile);
}

export async function readDriveChatHistory(
  accessToken: string,
  fileId: string
): Promise<DriveChatHistoryRecord> {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`;
  const data = await driveFetchJson<Partial<DriveChatHistoryRecord>>(url, accessToken);

  if (!data || !Array.isArray(data.messages)) {
    throw new Error('Format file JSON riwayat chat tidak dikenali.');
  }

  return {
    version: 1,
    app: typeof data.app === 'string' ? data.app : 'KodeSync Studio',
    repoFullName: normalizeRepoKey(data.repoFullName),
    branch: typeof data.branch === 'string' ? data.branch : 'main',
    updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : Date.now(),
    projectMemory: typeof data.projectMemory === 'string' ? data.projectMemory : '',
    attachedPaths: Array.isArray(data.attachedPaths) ? data.attachedPaths : [],
    messageCount: data.messages.length,
    messages: data.messages,
  };
}

export async function upsertDriveChatHistory(
  accessToken: string,
  record: DriveChatHistoryRecord,
  existingFileId?: string
): Promise<DriveChatFileEntry> {
  const folderId = existingFileId ? null : await ensureChatHistoryFolder(accessToken);
  const fileName = repoKeyToDriveFilename(record.repoFullName);
  const metadata: Record<string, unknown> = {
    name: fileName,
    mimeType: 'application/json',
    appProperties: {
      kodesyncType: 'chat-history',
      kodesyncRepo: record.repoFullName,
      messageCount: String(record.messages.length),
    },
  };
  if (folderId) {
    metadata.parents = [folderId];
  }

  const boundary = `kodesync_drive_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 8)}`;
  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(record)}\r\n` +
    `--${boundary}--`;

  const uploadUrl = existingFileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
        existingFileId
      )}?uploadType=multipart&fields=${encodeURIComponent(
        'id,name,modifiedTime,size,appProperties'
      )}`
    : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=${encodeURIComponent(
        'id,name,modifiedTime,size,appProperties'
      )}`;

  const saved = await driveFetchJson<RawDriveFile>(uploadUrl, accessToken, {
    method: existingFileId ? 'PATCH' : 'POST',
    headers: {
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  return mapRawDriveFile(saved);
}

export async function deleteDriveChatFile(
  accessToken: string,
  fileId: string
): Promise<void> {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`;
  await driveFetchJson<void>(url, accessToken, { method: 'DELETE' });
}

export function readLocalRepoChatCache(repoFullName: string): DriveChatHistoryRecord | null {
  try {
    const key = `${LOCAL_CHAT_CACHE_PREFIX}${normalizeRepoKey(repoFullName)}`;
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DriveChatHistoryRecord>;
    if (!parsed || !Array.isArray(parsed.messages)) return null;
    return {
      version: 1,
      app: 'KodeSync Studio',
      repoFullName: normalizeRepoKey(parsed.repoFullName || repoFullName),
      branch: typeof parsed.branch === 'string' ? parsed.branch : 'main',
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
      projectMemory: typeof parsed.projectMemory === 'string' ? parsed.projectMemory : '',
      attachedPaths: Array.isArray(parsed.attachedPaths) ? parsed.attachedPaths : [],
      messageCount: parsed.messages.length,
      messages: parsed.messages,
    };
  } catch {
    return null;
  }
}

export function writeLocalRepoChatCache(record: DriveChatHistoryRecord): void {
  try {
    const key = `${LOCAL_CHAT_CACHE_PREFIX}${normalizeRepoKey(record.repoFullName)}`;
    if (record.messages.length === 0) {
      window.localStorage.removeItem(key);
      return;
    }
    window.localStorage.setItem(key, JSON.stringify(record));
  } catch {
    // Abaikan jika kuota localStorage penuh atau diblokir browser
  }
}

export function readDriveAutoSavePref(): boolean {
  try {
    return window.localStorage.getItem(DRIVE_AUTOSAVE_PREF_KEY) === 'true';
  } catch {
    return false;
  }
}

export function writeDriveAutoSavePref(enabled: boolean): void {
  try {
    if (enabled) {
      window.localStorage.setItem(DRIVE_AUTOSAVE_PREF_KEY, 'true');
    } else {
      window.localStorage.removeItem(DRIVE_AUTOSAVE_PREF_KEY);
    }
  } catch {
    // Abaikan error storage
  }
}
