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
const LOCAL_CHAT_CACHE_PREFIX = 'kodesync-chat-cache-v2::';
const LOCAL_CHAT_CLEARED_PREFIX = 'kodesync-chat-cleared-v1::';
const DRIVE_AUTOSAVE_PREF_KEY = 'kodesync-drive-autosave';

export interface ChatSessionOwner {
  id: string;
  username: string;
  role: 'admin' | 'user';
}

export function sanitizeOwnerSlug(username?: string | null): string {
  const clean = (username || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '_');
  return clean.slice(0, 32) || '';
}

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

export function repoKeyToDriveFilename(
  repoFullName: string,
  ownerUsername?: string | null
): string {
  const normalized = normalizeRepoKey(repoFullName);
  const slug = sanitizeOwnerSlug(ownerUsername);
  if (slug) {
    return `${slug}__${normalized.replace('/', '__')}.json`;
  }
  return `${normalized.replace('/', '__')}.json`;
}

export function inferRepoFromDriveFilename(
  name: string,
  appProperties?: Record<string, string>
): string {
  if (appProperties?.kodesyncRepo) {
    return normalizeRepoKey(appProperties.kodesyncRepo);
  }
  const clean = name.replace(/\.json$/i, '');
  const parts = clean.split('__');
  if (parts.length >= 3) {
    return normalizeRepoKey(`${parts[1]}/${parts.slice(2).join('__')}`);
  }
  if (parts.length === 2) {
    return normalizeRepoKey(`${parts[0]}/${parts[1]}`);
  }
  return clean || 'local/workspace';
}

export function isDriveFileMatchingUser(
  file: Pick<DriveChatFileEntry, 'name' | 'ownerUserId' | 'ownerUsername'>,
  owner?: ChatSessionOwner | null
): boolean {
  if (!owner) return true;
  if (file.ownerUserId && file.ownerUserId === owner.id) return true;
  if (file.ownerUsername && file.ownerUsername.toLowerCase() === owner.username.toLowerCase()) {
    return true;
  }
  const slug = sanitizeOwnerSlug(owner.username);
  if (!file.ownerUserId && !file.ownerUsername && slug) {
    return file.name.toLowerCase().startsWith(`${slug}__`);
  }
  // File legacy tanpa penanda user hanya cocok jika tidak ada user lain yang ditandai
  return !file.ownerUserId && !file.ownerUsername;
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
  owner?: ChatSessionOwner | null;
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
    ...(params.owner
      ? {
          ownerUserId: params.owner.id,
          ownerUsername: params.owner.username,
          ownerRole: params.owner.role,
        }
      : {}),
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
  const rawRole = file.appProperties?.kodesyncRole;
  const ownerRole: 'admin' | 'user' | undefined =
    rawRole === 'admin' || rawRole === 'user' ? rawRole : undefined;
  return {
    fileId: file.id,
    name: file.name,
    repoFullName: inferRepoFromDriveFilename(file.name, file.appProperties),
    modifiedTime: file.modifiedTime || '',
    sizeBytes: Number(file.size || 0) || 0,
    messageCount: Number.isFinite(parsedCount) ? parsedCount : undefined,
    ownerUserId: file.appProperties?.kodesyncUserId || undefined,
    ownerUsername: file.appProperties?.kodesyncUsername || undefined,
    ownerRole,
    source: 'oauth',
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
  const fileName = repoKeyToDriveFilename(record.repoFullName, record.ownerUsername);
  const appProperties: Record<string, string> = {
    kodesyncType: 'chat-history',
    kodesyncRepo: record.repoFullName,
    messageCount: String(record.messages.length),
  };
  if (record.ownerUserId) appProperties.kodesyncUserId = record.ownerUserId;
  if (record.ownerUsername) appProperties.kodesyncUsername = record.ownerUsername;
  if (record.ownerRole) appProperties.kodesyncRole = record.ownerRole;

  const metadata: Record<string, unknown> = {
    name: fileName,
    mimeType: 'application/json',
    appProperties,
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

function buildLocalCacheKey(repoFullName: string, ownerUsername?: string | null): string {
  const userSlug = sanitizeOwnerSlug(ownerUsername) || 'anon';
  return `${LOCAL_CHAT_CACHE_PREFIX}${userSlug}::${normalizeRepoKey(repoFullName)}`;
}

export function readLocalRepoChatCache(
  repoFullName: string,
  ownerUsername?: string | null
): DriveChatHistoryRecord | null {
  try {
    const key = buildLocalCacheKey(repoFullName, ownerUsername);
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
      ownerUserId: typeof parsed.ownerUserId === 'string' ? parsed.ownerUserId : undefined,
      ownerUsername: typeof parsed.ownerUsername === 'string' ? parsed.ownerUsername : undefined,
      ownerRole:
        parsed.ownerRole === 'admin' || parsed.ownerRole === 'user' ? parsed.ownerRole : undefined,
      messages: parsed.messages,
    };
  } catch {
    return null;
  }
}

export function writeLocalRepoChatCache(
  record: DriveChatHistoryRecord,
  ownerUsername?: string | null
): void {
  try {
    const key = buildLocalCacheKey(record.repoFullName, ownerUsername || record.ownerUsername);
    if (record.messages.length === 0) {
      window.localStorage.removeItem(key);
      return;
    }
    window.localStorage.setItem(key, JSON.stringify(record));
  } catch {
    // Abaikan jika kuota localStorage penuh atau diblokir browser
  }
}

function buildLocalClearedKey(repoFullName: string, ownerUsername?: string | null): string {
  const userSlug = sanitizeOwnerSlug(ownerUsername) || 'anon';
  return `${LOCAL_CHAT_CLEARED_PREFIX}${userSlug}::${normalizeRepoKey(repoFullName)}`;
}

export function clearLocalRepoChatCache(
  repoFullName: string,
  ownerUsername?: string | null
): void {
  try {
    const key = buildLocalCacheKey(repoFullName, ownerUsername);
    window.localStorage.removeItem(key);
  } catch {
    // Abaikan jika localStorage tidak tersedia
  }
}

export function readLocalChatClearedAt(
  repoFullName: string,
  ownerUsername?: string | null
): number | null {
  try {
    const key = buildLocalClearedKey(repoFullName, ownerUsername);
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function writeLocalChatClearedAt(
  repoFullName: string,
  ownerUsername: string | null | undefined,
  clearedAt: number | null
): void {
  try {
    const key = buildLocalClearedKey(repoFullName, ownerUsername);
    if (clearedAt && Number.isFinite(clearedAt) && clearedAt > 0) {
      window.localStorage.setItem(key, String(clearedAt));
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Abaikan jika localStorage tidak tersedia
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

export interface LocalChatCacheItem {
  storageKey: string;
  record: DriveChatHistoryRecord;
}

export function listLocalRepoChatCaches(_currentUserUsername?: string | null): LocalChatCacheItem[] {
  try {
    const results: LocalChatCacheItem[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith(LOCAL_CHAT_CACHE_PREFIX)) {
        const raw = window.localStorage.getItem(key);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw) as Partial<DriveChatHistoryRecord>;
          if (parsed && Array.isArray(parsed.messages) && parsed.messages.length > 0) {
            results.push({
              storageKey: key,
              record: {
                version: 1,
                app: 'KodeSync Studio',
                repoFullName: normalizeRepoKey(parsed.repoFullName || 'local/workspace'),
                branch: typeof parsed.branch === 'string' ? parsed.branch : 'main',
                updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
                projectMemory: typeof parsed.projectMemory === 'string' ? parsed.projectMemory : '',
                attachedPaths: Array.isArray(parsed.attachedPaths) ? parsed.attachedPaths : [],
                messageCount: parsed.messages.length,
                ownerUserId: typeof parsed.ownerUserId === 'string' ? parsed.ownerUserId : undefined,
                ownerUsername: typeof parsed.ownerUsername === 'string' ? parsed.ownerUsername : undefined,
                ownerRole: parsed.ownerRole === 'admin' || parsed.ownerRole === 'user' ? parsed.ownerRole : undefined,
                messages: parsed.messages,
              },
            });
          }
        } catch {
          // ignore
        }
      }
    }
    results.sort((a, b) => b.record.updatedAt - a.record.updatedAt);
    return results.slice(0, 3);
  } catch {
    return [];
  }
}

export function deleteLocalCacheByKey(storageKey: string): void {
  try {
    window.localStorage.removeItem(storageKey);
  } catch {
    // ignore
  }
}

