/**
 * driveChatService — akses Google Drive sisi server menggunakan Service Account
 * yang sama dengan Google Sheets (GOOGLE_SERVICE_ACCOUNT_EMAIL & PRIVATE_KEY).
 *
 * Seluruh file JSON riwayat chat disimpan dalam 1 folder Drive (disarankan Shared Drive
 * atau folder yang dibagikan ke email Service Account sebagai Editor/Content Manager)
 * dan ditandai kepemilikannya dengan sesi akun login aplikasi (user.id, username, role).
 */
import crypto from 'node:crypto';
import type { PublicAppUser } from './appAuth.ts';

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DRIVE_FOLDER_ID_REGEX = /^[A-Za-z0-9_-]{10,120}$/;
const DRIVE_FILE_ID_REGEX = /^[A-Za-z0-9_-]{10,120}$/;

export const DRIVE_CHAT_FOLDER_LABEL = 'KodeSync Studio - Chat History';

interface CachedDriveToken {
  accessToken: string;
  expiresAt: number;
  email: string;
}

const globalDriveStore = globalThis as typeof globalThis & {
  __kodesyncDriveToken?: CachedDriveToken | null;
  __kodesyncDriveFolderIdOverride?: string | null;
};

export interface DriveChatServiceStatus {
  configured: boolean;
  folderId?: string;
  folderIdSource?: 'runtime' | 'env' | 'missing';
  serviceAccountEmail?: string;
  missingEnv: string[];
}

export interface ServerDriveFileEntry {
  fileId: string;
  name: string;
  repoFullName: string;
  modifiedTime: string;
  sizeBytes: number;
  messageCount?: number;
  ownerUserId?: string;
  ownerUsername?: string;
  ownerRole?: 'admin' | 'user';
  source: 'server-sa';
}

export interface ServerDriveChatRecord {
  version: 1;
  app: string;
  repoFullName: string;
  branch: string;
  updatedAt: number;
  projectMemory: string;
  attachedPaths: string[];
  messageCount: number;
  ownerUserId: string;
  ownerUsername: string;
  ownerRole: 'admin' | 'user';
  messages: unknown[];
}

function normalizePrivateKey(raw: string): string {
  return raw
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/\\n/g, '\n');
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/g, '');
}

function escapeDriveQueryLiteral(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export function extractDriveFolderIdServer(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;
  const urlMatch = trimmed.match(/\/folders\/([A-Za-z0-9_-]{10,120})/i);
  if (urlMatch?.[1]) return urlMatch[1];
  const idParamMatch = trimmed.match(/[?&]id=([A-Za-z0-9_-]{10,120})/i);
  if (idParamMatch?.[1]) return idParamMatch[1];
  if (DRIVE_FOLDER_ID_REGEX.test(trimmed)) return trimmed;
  return null;
}

export function isValidDriveFileId(rawId: string): boolean {
  return DRIVE_FILE_ID_REGEX.test((rawId || '').trim());
}

export function normalizeRepoKeyServer(repoFullName?: unknown): string {
  const raw = typeof repoFullName === 'string' ? repoFullName.trim() : '';
  if (!raw || !raw.includes('/')) return 'local/workspace';
  const [owner, repo] = raw.split('/', 2);
  const safeOwner = owner.replace(/[^A-Za-z0-9._-]/g, '_') || 'local';
  const safeRepo = repo.replace(/[^A-Za-z0-9._-]/g, '_') || 'workspace';
  return `${safeOwner}/${safeRepo}`;
}

export function sanitizeUserSlugServer(username?: string): string {
  const clean = (username || 'user').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '_');
  return clean.slice(0, 32) || 'user';
}

export function buildServerDriveFilename(username: string, repoFullName: string): string {
  const userSlug = sanitizeUserSlugServer(username);
  const normalized = normalizeRepoKeyServer(repoFullName);
  return `${userSlug}__${normalized.replace('/', '__')}.json`;
}

export function setRuntimeDriveFolderId(
  rawInput: string
): { ok: true; folderId: string | null } | { ok: false; error: string } {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    globalDriveStore.__kodesyncDriveFolderIdOverride = null;
    return {
      ok: true,
      folderId: extractDriveFolderIdServer(process.env['GOOGLE_DRIVE_CHAT_FOLDER_ID'] || ''),
    };
  }
  const parsed = extractDriveFolderIdServer(trimmed);
  if (!parsed) {
    return {
      ok: false,
      error:
        'ID atau URL folder Google Drive tidak valid. Tempel URL folder Drive lengkap atau ID foldernya (10–120 karakter).',
    };
  }
  globalDriveStore.__kodesyncDriveFolderIdOverride = parsed;
  return { ok: true, folderId: parsed };
}

export function getDriveChatServiceStatus(): DriveChatServiceStatus {
  const overrideId = (globalDriveStore.__kodesyncDriveFolderIdOverride || '').trim();
  const envRawId = (process.env['GOOGLE_DRIVE_CHAT_FOLDER_ID'] || '').trim();
  const envId = extractDriveFolderIdServer(envRawId);
  const folderId = overrideId || envId;
  const folderIdSource: 'runtime' | 'env' | 'missing' = overrideId
    ? 'runtime'
    : envId
    ? 'env'
    : 'missing';

  const email = (process.env['GOOGLE_SERVICE_ACCOUNT_EMAIL'] || '').trim();
  const privateKey = normalizePrivateKey(process.env['GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY'] || '');

  const missingEnv: string[] = [];
  if (!folderId) missingEnv.push('GOOGLE_DRIVE_CHAT_FOLDER_ID');
  if (!email) missingEnv.push('GOOGLE_SERVICE_ACCOUNT_EMAIL');
  if (!privateKey || !privateKey.includes('PRIVATE KEY')) {
    missingEnv.push('GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY');
  }

  return {
    configured: missingEnv.length === 0,
    folderId: folderId || undefined,
    folderIdSource,
    serviceAccountEmail: email || undefined,
    missingEnv,
  };
}

function requireConfiguredFolderId(): string {
  const status = getDriveChatServiceStatus();
  if (!status.configured || !status.folderId) {
    throw new Error(
      `Folder Google Drive otomatis belum dikonfigurasi (${status.missingEnv.join(', ')}).`
    );
  }
  return status.folderId;
}

async function getDriveServiceAccountToken(): Promise<string> {
  const email = (process.env['GOOGLE_SERVICE_ACCOUNT_EMAIL'] || '').trim();
  const privateKey = normalizePrivateKey(process.env['GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY'] || '');
  if (!email || !privateKey) {
    throw new Error('Kredensial Service Account Google belum diatur di server Secrets.');
  }

  const cached = globalDriveStore.__kodesyncDriveToken;
  if (cached && cached.email === email && cached.expiresAt > Date.now() + 120_000) {
    return cached.accessToken;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const headerB64 = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimB64 = base64UrlEncode(
    JSON.stringify({
      iss: email,
      scope: DRIVE_SCOPE,
      aud: GOOGLE_TOKEN_URL,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );

  const unsignedJwt = `${headerB64}.${claimB64}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsignedJwt);
  signer.end();

  let signatureB64 = '';
  try {
    signatureB64 = base64UrlEncode(signer.sign(privateKey));
  } catch {
    throw new Error('Format GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY tidak valid.');
  }

  const assertion = `${unsignedJwt}.${signatureB64}`;
  const resp = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  const data = (await resp.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error_description?: string;
    error?: string;
  };
  if (!resp.ok || !data.access_token) {
    throw new Error(
      data.error_description || data.error || 'Gagal mendapatkan token Google Drive Service Account.'
    );
  }

  const expiresInSec = typeof data.expires_in === 'number' ? data.expires_in : 3600;
  globalDriveStore.__kodesyncDriveToken = {
    accessToken: data.access_token,
    expiresAt: Date.now() + expiresInSec * 1000,
    email,
  };
  return data.access_token;
}

async function driveSaRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const token = await getDriveServiceAccountToken();
  const resp = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...((init?.headers as Record<string, string> | undefined) || {}),
    },
  });

  if (resp.status === 204) {
    return undefined as T;
  }

  const text = await resp.text();
  let parsed: Record<string, unknown> = {};
  if (text.trim()) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new Error(`Respons Google Drive tidak valid (${resp.status}).`);
    }
  }

  if (!resp.ok) {
    const errObj = parsed.error as
      | { message?: string; errors?: Array<{ reason?: string }> }
      | undefined;
    const reason = errObj?.errors?.[0]?.reason || '';
    if (reason === 'storageQuotaExceeded') {
      throw new Error(
        'Service Account tidak memiliki kuota untuk membuat file baru di folder pribadi. Gunakan Google Shared Drive (Drive Bersama), atau beralih ke Sign in with Google di browser.'
      );
    }
    if (resp.status === 403) {
      throw new Error(
        errObj?.message?.includes('API has not been used') ||
          errObj?.message?.includes('accessNotConfigured')
          ? 'Google Drive API belum diaktifkan di Google Cloud Console untuk project Service Account ini.'
          : 'Akses ditolak oleh Google Drive. Pastikan folder sudah dibagikan ke email Service Account sebagai Editor.'
      );
    }
    if (resp.status === 404) {
      throw new Error(
        'Folder atau file Google Drive tidak ditemukan. Periksa GOOGLE_DRIVE_CHAT_FOLDER_ID.'
      );
    }
    throw new Error(errObj?.message || `Permintaan Google Drive gagal (${resp.status}).`);
  }

  return parsed as T;
}

interface RawDriveMeta {
  id: string;
  name: string;
  modifiedTime?: string;
  size?: string;
  parents?: string[];
  appProperties?: Record<string, string>;
}

function inferRepoFromMeta(meta: RawDriveMeta): string {
  if (meta.appProperties?.kodesyncRepo) {
    return normalizeRepoKeyServer(meta.appProperties.kodesyncRepo);
  }
  const clean = meta.name.replace(/\.json$/i, '');
  const parts = clean.split('__');
  if (parts.length >= 3) {
    return normalizeRepoKeyServer(`${parts[1]}/${parts.slice(2).join('__')}`);
  }
  if (parts.length === 2) {
    return normalizeRepoKeyServer(`${parts[0]}/${parts[1]}`);
  }
  return 'local/workspace';
}

function isOwnedByUser(meta: RawDriveMeta, user: PublicAppUser): boolean {
  const propUserId = (meta.appProperties?.kodesyncUserId || '').trim();
  const propUsername = (meta.appProperties?.kodesyncUsername || '').trim().toLowerCase();
  if (propUserId && propUserId === user.id) return true;
  if (propUsername && propUsername === user.username.toLowerCase()) return true;
  // Cocokkan pola nama file legacy `{username}__{owner}__{repo}.json`
  const prefix = `${sanitizeUserSlugServer(user.username)}__`;
  if (!propUserId && !propUsername && meta.name.toLowerCase().startsWith(prefix)) {
    return true;
  }
  return false;
}

function mapRawToEntry(meta: RawDriveMeta): ServerDriveFileEntry {
  const count = meta.appProperties?.messageCount
    ? Number(meta.appProperties.messageCount)
    : undefined;
  const rawRole = meta.appProperties?.kodesyncRole;
  const ownerRole: 'admin' | 'user' | undefined =
    rawRole === 'admin' || rawRole === 'user' ? rawRole : undefined;
  return {
    fileId: meta.id,
    name: meta.name,
    repoFullName: inferRepoFromMeta(meta),
    modifiedTime: meta.modifiedTime || '',
    sizeBytes: Number(meta.size || 0) || 0,
    messageCount: Number.isFinite(count) ? count : undefined,
    ownerUserId: meta.appProperties?.kodesyncUserId || undefined,
    ownerUsername: meta.appProperties?.kodesyncUsername || undefined,
    ownerRole,
    source: 'server-sa',
  };
}

export async function listServerDriveChatFiles(
  user: PublicAppUser,
  options?: { includeAllForAdmin?: boolean }
): Promise<ServerDriveFileEntry[]> {
  const folderId = requireConfiguredFolderId();
  const query = `'${escapeDriveQueryLiteral(
    folderId
  )}' in parents and trashed = false and mimeType = 'application/json'`;
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
    query
  )}&fields=${encodeURIComponent(
    'files(id,name,modifiedTime,size,parents,appProperties)'
  )}&orderBy=${encodeURIComponent(
    'modifiedTime desc'
  )}&pageSize=100&supportsAllDrives=true&includeItemsFromAllDrives=true`;

  const data = await driveSaRequest<{ files?: RawDriveMeta[] }>(url);
  const files = data.files || [];
  const allowAll = user.role === 'admin' && Boolean(options?.includeAllForAdmin);
  return files
    .filter((f) => allowAll || isOwnedByUser(f, user))
    .map(mapRawToEntry);
}

async function fetchAndVerifyFileAccess(
  fileId: string,
  user: PublicAppUser
): Promise<RawDriveMeta> {
  if (!isValidDriveFileId(fileId)) {
    throw new Error('ID file Google Drive tidak valid.');
  }
  const folderId = requireConfiguredFolderId();
  const metaUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
    fileId
  )}?fields=${encodeURIComponent(
    'id,name,modifiedTime,size,parents,appProperties'
  )}&supportsAllDrives=true`;

  const meta = await driveSaRequest<RawDriveMeta>(metaUrl);
  if (!Array.isArray(meta.parents) || !meta.parents.includes(folderId)) {
    throw Object.assign(new Error('File berada di luar folder riwayat chat yang diizinkan.'), {
      status: 403,
    });
  }
  if (user.role !== 'admin' && !isOwnedByUser(meta, user)) {
    throw Object.assign(new Error('Anda tidak memiliki izin mengakses file riwayat chat ini.'), {
      status: 403,
    });
  }
  return meta;
}

export async function readServerDriveChatFile(
  fileId: string,
  user: PublicAppUser
): Promise<ServerDriveChatRecord> {
  const meta = await fetchAndVerifyFileAccess(fileId, user);
  const mediaUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
    fileId
  )}?alt=media&supportsAllDrives=true`;
  const data = await driveSaRequest<Partial<ServerDriveChatRecord>>(mediaUrl);

  if (!data || !Array.isArray(data.messages)) {
    throw new Error('Format file JSON riwayat chat tidak dikenali.');
  }

  return {
    version: 1,
    app: typeof data.app === 'string' ? data.app : 'KodeSync Studio',
    repoFullName: normalizeRepoKeyServer(data.repoFullName || inferRepoFromMeta(meta)),
    branch: typeof data.branch === 'string' ? data.branch : 'main',
    updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : Date.now(),
    projectMemory: typeof data.projectMemory === 'string' ? data.projectMemory : '',
    attachedPaths: Array.isArray(data.attachedPaths) ? data.attachedPaths : [],
    messageCount: data.messages.length,
    ownerUserId: meta.appProperties?.kodesyncUserId || data.ownerUserId || user.id,
    ownerUsername: meta.appProperties?.kodesyncUsername || data.ownerUsername || user.username,
    ownerRole:
      meta.appProperties?.kodesyncRole === 'admin' || meta.appProperties?.kodesyncRole === 'user'
        ? meta.appProperties.kodesyncRole
        : data.ownerRole === 'admin'
        ? 'admin'
        : user.role,
    messages: data.messages,
  };
}

export async function upsertServerDriveChatFile(
  user: PublicAppUser,
  body: Record<string, unknown>,
  existingFileId?: string
): Promise<ServerDriveFileEntry> {
  const folderId = requireConfiguredFolderId();
  let targetOwnerId = user.id;
  let targetOwnerUsername = user.username;
  let targetOwnerRole: 'admin' | 'user' = user.role;

  if (existingFileId) {
    const existingMeta = await fetchAndVerifyFileAccess(existingFileId, user);
    // Jika admin memperbarui file milik user lain, pertahankan tag pemilik asli
    if (existingMeta.appProperties?.kodesyncUserId) {
      targetOwnerId = existingMeta.appProperties.kodesyncUserId;
    }
    if (existingMeta.appProperties?.kodesyncUsername) {
      targetOwnerUsername = existingMeta.appProperties.kodesyncUsername;
    }
    if (
      existingMeta.appProperties?.kodesyncRole === 'admin' ||
      existingMeta.appProperties?.kodesyncRole === 'user'
    ) {
      targetOwnerRole = existingMeta.appProperties.kodesyncRole;
    }
  }

  const rawMessages = Array.isArray(body.messages) ? body.messages : null;
  if (!rawMessages) {
    throw new Error('Field messages harus berupa array.');
  }

  const repoFullName = normalizeRepoKeyServer(body.repoFullName);
  const record: ServerDriveChatRecord = {
    version: 1,
    app: 'KodeSync Studio',
    repoFullName,
    branch: typeof body.branch === 'string' && body.branch.trim() ? body.branch.trim() : 'main',
    updatedAt: Date.now(),
    projectMemory: typeof body.projectMemory === 'string' ? body.projectMemory : '',
    attachedPaths: Array.isArray(body.attachedPaths)
      ? body.attachedPaths.filter((p): p is string => typeof p === 'string')
      : [],
    messageCount: rawMessages.length,
    ownerUserId: targetOwnerId,
    ownerUsername: targetOwnerUsername,
    ownerRole: targetOwnerRole,
    messages: rawMessages,
  };

  const fileName = buildServerDriveFilename(targetOwnerUsername, repoFullName);
  const metadata: Record<string, unknown> = {
    name: fileName,
    mimeType: 'application/json',
    appProperties: {
      kodesyncType: 'chat-history',
      kodesyncRepo: repoFullName,
      kodesyncUserId: targetOwnerId,
      kodesyncUsername: targetOwnerUsername,
      kodesyncRole: targetOwnerRole,
      messageCount: String(rawMessages.length),
    },
  };
  if (!existingFileId) {
    metadata.parents = [folderId];
  }

  const boundary = `kodesync_srv_${Date.now().toString(36)}_${crypto
    .randomBytes(4)
    .toString('hex')}`;
  const multipartBody =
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
        'id,name,modifiedTime,size,parents,appProperties'
      )}&supportsAllDrives=true`
    : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=${encodeURIComponent(
        'id,name,modifiedTime,size,parents,appProperties'
      )}&supportsAllDrives=true`;

  const saved = await driveSaRequest<RawDriveMeta>(uploadUrl, {
    method: existingFileId ? 'PATCH' : 'POST',
    headers: {
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body: multipartBody,
  });

  return mapRawToEntry(saved);
}

export async function deleteServerDriveChatFile(
  fileId: string,
  user: PublicAppUser
): Promise<void> {
  await fetchAndVerifyFileAccess(fileId, user);
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
    fileId
  )}?supportsAllDrives=true`;
  await driveSaRequest<void>(url, { method: 'DELETE' });
}

export async function verifyServerDriveFolderAccess(): Promise<{
  folderId: string;
  name: string;
}> {
  const folderId = requireConfiguredFolderId();
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
    folderId
  )}?fields=${encodeURIComponent('id,name,mimeType')}&supportsAllDrives=true`;
  const meta = await driveSaRequest<{ id: string; name: string; mimeType?: string }>(url);
  if (meta.mimeType !== 'application/vnd.google-apps.folder') {
    throw new Error('ID yang dimasukkan bukan sebuah folder Google Drive.');
  }
  return { folderId: meta.id, name: meta.name || DRIVE_CHAT_FOLDER_LABEL };
}
