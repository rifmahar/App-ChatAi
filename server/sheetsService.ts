import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const SHEETS_HEADER_ROW = [
  'ID',
  'Name',
  'BaseURL',
  'Model',
  'ApiKey',
  'ApiKeyHash',
  'SecretEnvName',
  'Active',
  'UpdatedAt',
] as const;

const ENCRYPTED_PREFIX = 'enc:v1:';
const HASH_PREFIX = 'sha256$';

const SECRET_ENV_NAME_REGEX = /^[A-Z][A-Z0-9_]{2,60}_API_KEY$/;
const DISALLOWED_SECRET_NAMES = new Set(['GEMINI_API_KEY']);
const SPREADSHEET_ID_REGEX = /^[A-Za-z0-9_-]{20,100}$/;
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

interface CachedServiceToken {
  accessToken: string;
  expiresAt: number;
  email: string;
}

const SHEETS_DATA_DIR = path.resolve(process.cwd(), '.data');
const SHEETS_CONFIG_FILE = path.resolve(SHEETS_DATA_DIR, 'sheets-config.json');

const globalSheetsStore = globalThis as typeof globalThis & {
  __kodesyncSheetsToken?: CachedServiceToken | null;
  __kodesyncSheetApiKeys?: Map<string, string>;
  __kodesyncSheetKeysLoaded?: boolean;
  __kodesyncSpreadsheetIdOverride?: string | null;
  __kodesyncSpreadsheetIdLoaded?: boolean;
};

function loadPersistedSpreadsheetIdOnce(): void {
  if (globalSheetsStore.__kodesyncSpreadsheetIdLoaded) return;
  globalSheetsStore.__kodesyncSpreadsheetIdLoaded = true;
  try {
    if (!fs.existsSync(SHEETS_CONFIG_FILE)) return;
    const raw = fs.readFileSync(SHEETS_CONFIG_FILE, 'utf8');
    const parsed = JSON.parse(raw) as { spreadsheetId?: unknown };
    if (typeof parsed.spreadsheetId === 'string' && SPREADSHEET_ID_REGEX.test(parsed.spreadsheetId)) {
      globalSheetsStore.__kodesyncSpreadsheetIdOverride = parsed.spreadsheetId;
    }
  } catch {
    // Abaikan bila file tidak bisa dibaca
  }
}

function savePersistedSpreadsheetId(spreadsheetId: string | null): void {
  try {
    if (!spreadsheetId) {
      if (fs.existsSync(SHEETS_CONFIG_FILE)) fs.unlinkSync(SHEETS_CONFIG_FILE);
      return;
    }
    fs.mkdirSync(SHEETS_DATA_DIR, { recursive: true, mode: 0o700 });
    fs.writeFileSync(
      SHEETS_CONFIG_FILE,
      JSON.stringify({ spreadsheetId, updatedAt: new Date().toISOString() }, null, 2),
      { encoding: 'utf8', mode: 0o600 }
    );
  } catch {
    // Tetap jalan di memori bila filesystem read-only
  }
}

loadPersistedSpreadsheetIdOnce();

function getSheetApiKeyCache(): Map<string, string> {
  if (!globalSheetsStore.__kodesyncSheetApiKeys) {
    globalSheetsStore.__kodesyncSheetApiKeys = new Map<string, string>();
  }
  return globalSheetsStore.__kodesyncSheetApiKeys;
}

export function maskApiKey(rawKey: string): string {
  const clean = rawKey.trim();
  if (!clean) return '';
  if (clean.length <= 6) return '••••';
  return `••••${clean.slice(-4)}`;
}

export function getCachedSheetApiKey(providerId: string): string {
  if (!providerId) return '';
  return getSheetApiKeyCache().get(providerId.trim()) || '';
}

export type SheetKeyIntegrity =
  | 'verified'
  | 'mismatch'
  | 'plaintext'
  | 'decrypt_error'
  | 'none';

export type EncryptionSource = 'env_key' | 'admin_password' | 'missing';

function getSheetsMasterSecret(): { secret: string; source: EncryptionSource } {
  const dedicated = (process.env['SHEETS_ENCRYPTION_KEY'] || '').trim();
  if (dedicated) {
    return { secret: dedicated, source: 'env_key' };
  }
  const adminPass = (process.env['APP_ADMIN_PASSWORD'] || '').trim();
  if (adminPass) {
    return { secret: adminPass, source: 'admin_password' };
  }
  return { secret: '', source: 'missing' };
}

export function isEncryptedSheetApiKey(value: string): boolean {
  return value.trim().startsWith(ENCRYPTED_PREFIX);
}

export function hashApiKeySha256Salted(plainKey: string, existingSaltB64?: string): string {
  const salt = existingSaltB64
    ? Buffer.from(existingSaltB64, 'base64')
    : crypto.randomBytes(16);
  const digest = crypto
    .createHash('sha256')
    .update(salt)
    .update(':')
    .update(plainKey)
    .digest('hex');
  return `${HASH_PREFIX}${salt.toString('base64')}$${digest}`;
}

export function verifyApiKeySha256Salted(plainKey: string, storedHash: string): boolean {
  const trimmed = storedHash.trim();
  if (!trimmed.startsWith(HASH_PREFIX)) return false;
  const parts = trimmed.split('$');
  if (parts.length !== 3 || parts[0] !== 'sha256') return false;
  const saltB64 = parts[1];
  const expectedHex = parts[2];
  if (!saltB64 || !/^[a-f0-9]{64}$/i.test(expectedHex)) return false;
  const recomputed = hashApiKeySha256Salted(plainKey, saltB64);
  const computedHex = recomputed.split('$')[2] || '';
  const a = Buffer.from(computedHex, 'hex');
  const b = Buffer.from(expectedHex, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function encryptApiKeyForSheet(plainKey: string, masterSecret: string): string {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const derivedKey = crypto.scryptSync(masterSecret, salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', derivedKey, iv);
  const encrypted = Buffer.concat([cipher.update(plainKey, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return [
    'enc',
    'v1',
    salt.toString('base64'),
    iv.toString('base64'),
    authTag.toString('base64'),
    encrypted.toString('base64'),
  ].join(':');
}

export function decryptApiKeyFromSheet(
  cellValue: string,
  masterSecret: string
): { ok: boolean; plainKey: string; error?: string } {
  const trimmed = cellValue.trim();
  if (!trimmed.startsWith(ENCRYPTED_PREFIX)) {
    return { ok: true, plainKey: trimmed };
  }
  if (!masterSecret) {
    return {
      ok: false,
      plainKey: '',
      error: 'SHEETS_ENCRYPTION_KEY atau APP_ADMIN_PASSWORD belum diatur di Secrets server.',
    };
  }
  const parts = trimmed.split(':');
  if (parts.length !== 6) {
    return { ok: false, plainKey: '', error: 'Format enkripsi ApiKey di Sheet tidak valid.' };
  }
  try {
    const salt = Buffer.from(parts[2], 'base64');
    const iv = Buffer.from(parts[3], 'base64');
    const authTag = Buffer.from(parts[4], 'base64');
    const ciphertext = Buffer.from(parts[5], 'base64');
    const derivedKey = crypto.scryptSync(masterSecret, salt, 32);
    const decipher = crypto.createDecipheriv('aes-256-gcm', derivedKey, iv);
    decipher.setAuthTag(authTag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    return { ok: true, plainKey: plain };
  } catch {
    return {
      ok: false,
      plainKey: '',
      error: 'Gagal mendekripsi ApiKey — pastikan SHEETS_ENCRYPTION_KEY/APP_ADMIN_PASSWORD sama.',
    };
  }
}

export interface GlobalSheetsConfigStatus {
  configured: boolean;
  spreadsheetId?: string;
  spreadsheetIdSource?: 'runtime' | 'env' | 'missing';
  serviceAccountEmail?: string;
  missingEnv: string[];
  encryptionReady: boolean;
  encryptionSource: EncryptionSource;
}

export interface SheetMetadataResult {
  spreadsheetId: string;
  title: string;
  tabName: string;
  tabs: string[];
  existingRowCount: number;
}

export interface SheetProviderInput {
  id: string;
  name: string;
  baseUrl: string;
  model?: string;
  apiKey?: string;
  preserveSheetApiKey?: boolean;
  clearSheetApiKey?: boolean;
  secretEnvName?: string;
  active?: boolean;
}

export interface LoadedSheetProviderRecord {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  hasSheetApiKey: boolean;
  sheetApiKeyMask?: string;
  sheetKeyEncrypted: boolean;
  sheetKeyIntegrity: SheetKeyIntegrity;
  secretEnvName?: string;
  active: boolean;
}

export interface SavedKeyMeta {
  hasSheetApiKey: boolean;
  sheetApiKeyMask?: string;
  sheetKeyEncrypted: boolean;
  sheetKeyIntegrity: SheetKeyIntegrity;
}

export function extractSpreadsheetIdServer(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/i);
  if (urlMatch?.[1]) return urlMatch[1];
  if (SPREADSHEET_ID_REGEX.test(trimmed)) return trimmed;
  return null;
}

function normalizePrivateKey(raw: string): string {
  return raw
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/\\n/g, '\n');
}

function normalizeBaseUrlServer(raw: string): string {
  return raw
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/models$/i, '')
    .replace(/\/+$/, '');
}

function sanitizeSecretName(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const upper = raw.trim().toUpperCase();
  if (!upper) return undefined;
  if (!SECRET_ENV_NAME_REGEX.test(upper)) return undefined;
  if (DISALLOWED_SECRET_NAMES.has(upper)) return undefined;
  return upper;
}

function formatA1Range(tabName: string, cellRange: string): string {
  const escapedTab = tabName.replaceAll("'", "''");
  return `'${escapedTab}'!${cellRange}`;
}

export function setRuntimeSpreadsheetId(rawInput: string): {
  ok: true;
  spreadsheetId: string | null;
} | { ok: false; error: string } {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    globalSheetsStore.__kodesyncSpreadsheetIdOverride = null;
    savePersistedSpreadsheetId(null);
    getSheetApiKeyCache().clear();
    globalSheetsStore.__kodesyncSheetKeysLoaded = false;
    return { ok: true, spreadsheetId: extractSpreadsheetIdServer(process.env['GOOGLE_SHEETS_SPREADSHEET_ID'] || '') };
  }
  const parsed = extractSpreadsheetIdServer(trimmed);
  if (!parsed) {
    return {
      ok: false,
      error: 'ID atau URL Google Sheet tidak valid. Tempel URL lengkap atau ID spreadsheet (20–100 karakter).',
    };
  }
  globalSheetsStore.__kodesyncSpreadsheetIdOverride = parsed;
  savePersistedSpreadsheetId(parsed);
  getSheetApiKeyCache().clear();
  globalSheetsStore.__kodesyncSheetKeysLoaded = false;
  return { ok: true, spreadsheetId: parsed };
}

export function getGlobalSheetsStatus(): GlobalSheetsConfigStatus {
  const overrideId = (globalSheetsStore.__kodesyncSpreadsheetIdOverride || '').trim();
  const envRawId = (process.env['GOOGLE_SHEETS_SPREADSHEET_ID'] || '').trim();
  const envId = extractSpreadsheetIdServer(envRawId);
  const spreadsheetId = overrideId || envId;
  const spreadsheetIdSource: 'runtime' | 'env' | 'missing' = overrideId
    ? 'runtime'
    : envId
    ? 'env'
    : 'missing';

  const email = (process.env['GOOGLE_SERVICE_ACCOUNT_EMAIL'] || '').trim();
  const privateKey = normalizePrivateKey(process.env['GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY'] || '');

  const missingEnv: string[] = [];
  if (!spreadsheetId) missingEnv.push('GOOGLE_SHEETS_SPREADSHEET_ID');
  if (!email) missingEnv.push('GOOGLE_SERVICE_ACCOUNT_EMAIL');
  if (!privateKey || !privateKey.includes('PRIVATE KEY')) {
    missingEnv.push('GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY');
  }

  const encryption = getSheetsMasterSecret();

  return {
    configured: missingEnv.length === 0,
    spreadsheetId: spreadsheetId || undefined,
    spreadsheetIdSource,
    serviceAccountEmail: email || undefined,
    missingEnv,
    encryptionReady: encryption.source !== 'missing',
    encryptionSource: encryption.source,
  };
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/g, '');
}

async function getServiceAccountAccessToken(): Promise<string> {
  const email = (process.env['GOOGLE_SERVICE_ACCOUNT_EMAIL'] || '').trim();
  const privateKey = normalizePrivateKey(process.env['GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY'] || '');
  if (!email || !privateKey) {
    throw new Error('Kredensial Service Account Google Sheets belum diatur di server Secrets.');
  }

  const cached = globalSheetsStore.__kodesyncSheetsToken;
  if (cached && cached.email === email && cached.expiresAt > Date.now() + 120_000) {
    return cached.accessToken;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const headerB64 = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimB64 = base64UrlEncode(
    JSON.stringify({
      iss: email,
      scope: SHEETS_SCOPE,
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
    throw new Error(
      'Format GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY tidak valid. Pastikan berisi kunci PEM lengkap.'
    );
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
      data.error_description || data.error || 'Gagal mendapatkan token akses Service Account Google.'
    );
  }

  const expiresInSec = typeof data.expires_in === 'number' ? data.expires_in : 3600;
  globalSheetsStore.__kodesyncSheetsToken = {
    accessToken: data.access_token,
    expiresAt: Date.now() + expiresInSec * 1000,
    email,
  };
  return data.access_token;
}

async function sheetsRequest<T>(
  url: string,
  init?: RequestInit
): Promise<T> {
  const token = await getServiceAccountAccessToken();
  const resp = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...((init?.headers as Record<string, string> | undefined) || {}),
    },
  });

  const text = await resp.text();
  let data: Record<string, unknown> = {};
  if (text.trim()) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new Error(`Respons Google Sheets tidak valid (${resp.status}).`);
    }
  }

  if (!resp.ok) {
    const errObj = data.error as { message?: string } | undefined;
    if (resp.status === 403) {
      throw new Error(
        'Akses ditolak oleh Google Sheets. Pastikan Anda sudah membagikan spreadsheet ke email Service Account sebagai Editor.'
      );
    }
    if (resp.status === 404) {
      throw new Error(
        'Spreadsheet global tidak ditemukan. Periksa GOOGLE_SHEETS_SPREADSHEET_ID di Settings → Secrets.'
      );
    }
    throw new Error(errObj?.message || `Permintaan Google Sheets gagal (${resp.status}).`);
  }

  return data as T;
}

function requireSpreadsheetId(): string {
  const status = getGlobalSheetsStatus();
  if (!status.configured || !status.spreadsheetId) {
    throw new Error(
      `Database Google Sheets global belum lengkap. Tambahkan Secrets: ${status.missingEnv.join(', ')}.`
    );
  }
  return status.spreadsheetId;
}

export const PROVIDERS_TAB_NAME = 'Providers';

async function ensureProvidersTabExists(
  spreadsheetId: string,
  tabs: string[]
): Promise<{ tabName: string; tabs: string[]; existingRowCount: number }> {
  const existingProvidersTab = tabs.find(
    (t) => t.toLowerCase() === PROVIDERS_TAB_NAME.toLowerCase()
  );
  if (existingProvidersTab) {
    let existingRowCount = 0;
    try {
      const range = encodeURIComponent(formatA1Range(existingProvidersTab, 'A1:I500'));
      const valRes = await sheetsRequest<{ values?: string[][] }>(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
          spreadsheetId
        )}/values/${range}`
      );
      existingRowCount = Math.max(0, (valRes.values?.length || 0) - 1);
    } catch {
      existingRowCount = 0;
    }
    return { tabName: existingProvidersTab, tabs, existingRowCount };
  }

  // Jika ada tab lama selain "Users" yang sudah berisi data, tetap gunakan agar data lama tidak hilang
  const otherTabs = tabs.filter((t) => t.toLowerCase() !== 'users');
  for (const candidate of otherTabs) {
    try {
      const range = encodeURIComponent(formatA1Range(candidate, 'A1:I500'));
      const valRes = await sheetsRequest<{ values?: string[][] }>(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
          spreadsheetId
        )}/values/${range}`
      );
      const rowCount = valRes.values?.length || 0;
      if (rowCount > 0) {
        return {
          tabName: candidate,
          tabs,
          existingRowCount: Math.max(0, rowCount - 1),
        };
      }
    } catch {
      // Lanjut cek tab berikutnya
    }
  }

  // Buat tab khusus "Providers" lengkap dengan header kolom A1:I1 (tidak pernah menimpa tab "Users")
  await sheetsRequest<Record<string, unknown>>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}:batchUpdate`,
    {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            addSheet: {
              properties: {
                title: PROVIDERS_TAB_NAME,
              },
            },
          },
        ],
      }),
    }
  );

  const headerRange = encodeURIComponent(formatA1Range(PROVIDERS_TAB_NAME, 'A1:I1'));
  await sheetsRequest<Record<string, unknown>>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${headerRange}?valueInputOption=RAW`,
    {
      method: 'PUT',
      body: JSON.stringify({
        range: formatA1Range(PROVIDERS_TAB_NAME, 'A1:I1'),
        majorDimension: 'ROWS',
        values: [[...SHEETS_HEADER_ROW]],
      }),
    }
  );

  return {
    tabName: PROVIDERS_TAB_NAME,
    tabs: [...tabs, PROVIDERS_TAB_NAME],
    existingRowCount: 0,
  };
}

export async function fetchGlobalSheetMetadata(): Promise<SheetMetadataResult> {
  const spreadsheetId = requireSpreadsheetId();
  const data = await sheetsRequest<{
    spreadsheetId?: string;
    properties?: { title?: string };
    sheets?: Array<{ properties?: { title?: string } }>;
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}?fields=spreadsheetId,properties.title,sheets.properties(title)`
  );

  const initialTabs = (data.sheets || [])
    .map((s) => s.properties?.title || '')
    .filter(Boolean);

  const resolved = await ensureProvidersTabExists(spreadsheetId, initialTabs);

  return {
    spreadsheetId: data.spreadsheetId || spreadsheetId,
    title: data.properties?.title || 'Spreadsheet Global',
    tabName: resolved.tabName,
    tabs: resolved.tabs,
    existingRowCount: resolved.existingRowCount,
  };
}

function parseSheetHeaderCols(headerRow: string[]) {
  const header = headerRow.map((h) => String(h || '').trim().toLowerCase());
  const colIndex = (keys: string[], fallback: number): number => {
    const idx = header.findIndex((h) => keys.includes(h));
    return idx >= 0 ? idx : fallback;
  };
  const hasApiKeyHeader = header.some((h) =>
    ['apikey', 'api_key', 'api key', 'key', 'token'].includes(h)
  );
  const hasApiKeyHashHeader = header.some((h) =>
    ['apikeyhash', 'api_key_hash', 'key_hash', 'sha256', 'hash'].includes(h)
  );
  return {
    idCol: colIndex(['id', 'provider_id'], 0),
    nameCol: colIndex(['name', 'nama', 'provider'], 1),
    urlCol: colIndex(['baseurl', 'base_url', 'url', 'endpoint'], 2),
    modelCol: colIndex(['model', 'default_model'], 3),
    apiKeyCol: hasApiKeyHeader
      ? colIndex(['apikey', 'api_key', 'api key', 'key', 'token'], 4)
      : -1,
    apiKeyHashCol: hasApiKeyHashHeader
      ? colIndex(['apikeyhash', 'api_key_hash', 'key_hash', 'sha256', 'hash'], 5)
      : -1,
    secretCol: colIndex(
      ['secretenvname', 'secret_env_name', 'secret', 'env_name'],
      hasApiKeyHashHeader ? 6 : hasApiKeyHeader ? 5 : 4
    ),
    activeCol: colIndex(
      ['active', 'aktif'],
      hasApiKeyHashHeader ? 7 : hasApiKeyHeader ? 6 : 5
    ),
  };
}

export async function readGlobalProvidersFromSheet(): Promise<{
  metadata: SheetMetadataResult;
  providers: LoadedSheetProviderRecord[];
  activeProviderId: string | null;
  skippedCount: number;
}> {
  const metadata = await fetchGlobalSheetMetadata();
  const range = encodeURIComponent(formatA1Range(metadata.tabName, 'A1:I500'));
  const data = await sheetsRequest<{ values?: string[][] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      metadata.spreadsheetId
    )}/values/${range}`
  );

  const keyCache = getSheetApiKeyCache();
  keyCache.clear();
  globalSheetsStore.__kodesyncSheetKeysLoaded = true;
  const master = getSheetsMasterSecret();

  const rows = data.values || [];
  if (rows.length <= 1) {
    return {
      metadata: { ...metadata, existingRowCount: 0 },
      providers: [],
      activeProviderId: null,
      skippedCount: 0,
    };
  }

  const cols = parseSheetHeaderCols(rows[0]);
  const providers: LoadedSheetProviderRecord[] = [];
  let activeProviderId: string | null = null;
  let skippedCount = 0;

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.every((c) => !String(c || '').trim())) continue;

    const cleanUrl = normalizeBaseUrlServer(String(row[cols.urlCol] || ''));
    if (!cleanUrl || !cleanUrl.toLowerCase().startsWith('https://')) {
      skippedCount += 1;
      continue;
    }

    const id = String(row[cols.idCol] || '').trim() || `prov-sheet-${i}`;
    const name = String(row[cols.nameCol] || '').trim() || `Provider ${i}`;
    const model = String(row[cols.modelCol] || '').trim();
    const rawApiKeyCell =
      cols.apiKeyCol >= 0 ? String(row[cols.apiKeyCol] || '').trim() : '';
    const rawApiKeyHashCell =
      cols.apiKeyHashCol >= 0 ? String(row[cols.apiKeyHashCol] || '').trim() : '';
    const secretEnvName = sanitizeSecretName(row[cols.secretCol]);
    const rawActive = String(row[cols.activeCol] || '').trim().toLowerCase();
    const active = rawActive === 'true' || rawActive === '1' || rawActive === 'ya' || rawActive === 'yes';

    let hasSheetApiKey = false;
    let sheetApiKeyMask: string | undefined;
    let sheetKeyEncrypted = false;
    let sheetKeyIntegrity: SheetKeyIntegrity = 'none';

    if (rawApiKeyCell) {
      if (isEncryptedSheetApiKey(rawApiKeyCell)) {
        sheetKeyEncrypted = true;
        const decrypted = decryptApiKeyFromSheet(rawApiKeyCell, master.secret);
        if (decrypted.ok && decrypted.plainKey) {
          const hashOk = rawApiKeyHashCell
            ? verifyApiKeySha256Salted(decrypted.plainKey, rawApiKeyHashCell)
            : true;
          sheetKeyIntegrity = hashOk ? 'verified' : 'mismatch';
          if (hashOk) {
            keyCache.set(id, decrypted.plainKey);
            hasSheetApiKey = true;
            sheetApiKeyMask = maskApiKey(decrypted.plainKey);
          }
        } else {
          sheetKeyIntegrity = 'decrypt_error';
        }
      } else {
        // Key teks biasa yang ditempel manual langsung di Sheet — tetap dimuat & ditandai untuk dienkripsi ulang
        keyCache.set(id, rawApiKeyCell);
        hasSheetApiKey = true;
        sheetApiKeyMask = maskApiKey(rawApiKeyCell);
        sheetKeyEncrypted = false;
        sheetKeyIntegrity = 'plaintext';
      }
    }

    if (active && !activeProviderId) {
      activeProviderId = id;
    }

    providers.push({
      id,
      name,
      baseUrl: cleanUrl,
      model,
      hasSheetApiKey,
      sheetApiKeyMask,
      sheetKeyEncrypted,
      sheetKeyIntegrity,
      secretEnvName,
      active,
    });
  }

  return {
    metadata: { ...metadata, existingRowCount: providers.length },
    providers,
    activeProviderId: activeProviderId || providers[0]?.id || null,
    skippedCount,
  };
}

export async function resolveSheetApiKeyById(providerId: string): Promise<string> {
  const cleanId = providerId.trim();
  if (!cleanId) return '';
  const cached = getCachedSheetApiKey(cleanId);
  if (cached) return cached;

  // Jika cache server belum pernah diisi (mis. setelah restart), coba muat ulang 1x dari Sheet
  if (!globalSheetsStore.__kodesyncSheetKeysLoaded && getGlobalSheetsStatus().configured) {
    try {
      await readGlobalProvidersFromSheet();
      return getCachedSheetApiKey(cleanId);
    } catch {
      return '';
    }
  }
  return '';
}

interface ExistingSheetKeyCell {
  rawKeyCell: string;
  rawHashCell: string;
}

export async function writeGlobalProvidersToSheet(
  providers: SheetProviderInput[],
  activeProviderId: string
): Promise<{
  spreadsheetId: string;
  title: string;
  tabName: string;
  updatedRows: number;
  savedKeyMeta: Record<string, SavedKeyMeta>;
}> {
  const metadata = await fetchGlobalSheetMetadata();
  const master = getSheetsMasterSecret();

  // Baca cell key & hash yang sudah ada agar baris yang tidak diubah tetap terlindungi
  const existingById = new Map<string, ExistingSheetKeyCell>();
  const existingByUrl = new Map<string, ExistingSheetKeyCell>();
  try {
    const readRange = encodeURIComponent(formatA1Range(metadata.tabName, 'A1:I500'));
    const existingData = await sheetsRequest<{ values?: string[][] }>(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        metadata.spreadsheetId
      )}/values/${readRange}`
    );
    const exRows = existingData.values || [];
    if (exRows.length > 1) {
      const cols = parseSheetHeaderCols(exRows[0]);
      if (cols.apiKeyCol >= 0) {
        for (let i = 1; i < exRows.length; i++) {
          const r = exRows[i];
          if (!r) continue;
          const rId = String(r[cols.idCol] || '').trim();
          const rUrl = normalizeBaseUrlServer(String(r[cols.urlCol] || ''));
          const rawKeyCell = String(r[cols.apiKeyCol] || '').trim();
          const rawHashCell =
            cols.apiKeyHashCol >= 0 ? String(r[cols.apiKeyHashCol] || '').trim() : '';
          if (rawKeyCell) {
            const entry = { rawKeyCell, rawHashCell };
            if (rId) existingById.set(rId, entry);
            if (rUrl) existingByUrl.set(rUrl, entry);
          }
        }
      }
    }
  } catch {
    // Abaikan error baca awal jika tab kosong
  }

  // Tolak menulis API Key baru (atau plaintext) bila kunci enkripsi master belum tersedia
  const needsEncryptionForWrite = providers.some((p) => {
    if (p.clearSheetApiKey) return false;
    const inlineKey = typeof p.apiKey === 'string' ? p.apiKey.trim() : '';
    if (inlineKey) return true;
    const cleanId = String(p.id || '').trim();
    const cleanUrl = normalizeBaseUrlServer(String(p.baseUrl || ''));
    const existing = existingById.get(cleanId) || existingByUrl.get(cleanUrl);
    if (existing && !isEncryptedSheetApiKey(existing.rawKeyCell) && p.preserveSheetApiKey !== false) {
      return true;
    }
    return false;
  });

  if (needsEncryptionForWrite && !master.secret) {
    throw new Error(
      'Kunci enkripsi belum diatur. Tambahkan SHEETS_ENCRYPTION_KEY atau APP_ADMIN_PASSWORD di Settings → Secrets agar API Key tersimpan terenkripsi (AES-256-GCM + SHA-256+Salt).'
    );
  }

  const nowIso = new Date().toISOString();
  const rows: string[][] = [[...SHEETS_HEADER_ROW]];
  const nextCache = new Map<string, string>();
  const savedKeyMeta: Record<string, SavedKeyMeta> = {};

  for (const p of providers) {
    const cleanUrl = normalizeBaseUrlServer(String(p.baseUrl || ''));
    if (!cleanUrl || !cleanUrl.toLowerCase().startsWith('https://')) continue;
    const cleanId = String(p.id || '').trim().slice(0, 80);
    const inlineKey = typeof p.apiKey === 'string' ? p.apiKey.trim().slice(0, 500) : '';

    let outKeyCell = '';
    let outHashCell = '';
    let cachePlain = '';
    let hasSheetApiKey = false;
    let sheetApiKeyMask: string | undefined;
    let sheetKeyEncrypted = false;
    let sheetKeyIntegrity: SheetKeyIntegrity = 'none';

    if (p.clearSheetApiKey) {
      outKeyCell = '';
      outHashCell = '';
    } else if (inlineKey) {
      outKeyCell = encryptApiKeyForSheet(inlineKey, master.secret);
      outHashCell = hashApiKeySha256Salted(inlineKey);
      cachePlain = inlineKey;
      hasSheetApiKey = true;
      sheetApiKeyMask = maskApiKey(inlineKey);
      sheetKeyEncrypted = true;
      sheetKeyIntegrity = 'verified';
    } else if (p.preserveSheetApiKey !== false) {
      const existing = existingById.get(cleanId) || existingByUrl.get(cleanUrl);
      const cachedPlain = getCachedSheetApiKey(cleanId);

      if (existing && isEncryptedSheetApiKey(existing.rawKeyCell)) {
        // Pertahankan nilai terenkripsi & hash SHA-256+Salt yang sudah ada di Sheet
        outKeyCell = existing.rawKeyCell;
        if (existing.rawHashCell) {
          outHashCell = existing.rawHashCell;
        } else if (cachedPlain) {
          outHashCell = hashApiKeySha256Salted(cachedPlain);
        }
        if (cachedPlain) {
          cachePlain = cachedPlain;
          hasSheetApiKey = true;
          sheetApiKeyMask = maskApiKey(cachedPlain);
          sheetKeyEncrypted = true;
          sheetKeyIntegrity = outHashCell
            ? verifyApiKeySha256Salted(cachedPlain, outHashCell)
              ? 'verified'
              : 'mismatch'
            : 'verified';
        } else if (master.secret) {
          const dec = decryptApiKeyFromSheet(existing.rawKeyCell, master.secret);
          if (dec.ok && dec.plainKey) {
            cachePlain = dec.plainKey;
            hasSheetApiKey = true;
            sheetApiKeyMask = maskApiKey(dec.plainKey);
            sheetKeyEncrypted = true;
            sheetKeyIntegrity = 'verified';
          } else {
            sheetKeyEncrypted = true;
            sheetKeyIntegrity = 'decrypt_error';
          }
        }
      } else if (existing && existing.rawKeyCell) {
        // Otomatis enkripsi + tambahkan hash SHA-256+Salt untuk key teks biasa yang lama
        const plain = existing.rawKeyCell;
        outKeyCell = encryptApiKeyForSheet(plain, master.secret);
        outHashCell = hashApiKeySha256Salted(plain);
        cachePlain = plain;
        hasSheetApiKey = true;
        sheetApiKeyMask = maskApiKey(plain);
        sheetKeyEncrypted = true;
        sheetKeyIntegrity = 'verified';
      } else if (cachedPlain && master.secret) {
        outKeyCell = encryptApiKeyForSheet(cachedPlain, master.secret);
        outHashCell = hashApiKeySha256Salted(cachedPlain);
        cachePlain = cachedPlain;
        hasSheetApiKey = true;
        sheetApiKeyMask = maskApiKey(cachedPlain);
        sheetKeyEncrypted = true;
        sheetKeyIntegrity = 'verified';
      }
    }

    if (cleanId && cachePlain) {
      nextCache.set(cleanId, cachePlain);
    }
    if (cleanId) {
      savedKeyMeta[cleanId] = {
        hasSheetApiKey,
        sheetApiKeyMask,
        sheetKeyEncrypted,
        sheetKeyIntegrity,
      };
    }

    rows.push([
      cleanId,
      String(p.name || '').trim().slice(0, 80),
      cleanUrl.slice(0, 300),
      String(p.model || '').trim().slice(0, 160),
      outKeyCell,
      outHashCell,
      sanitizeSecretName(p.secretEnvName) || '',
      p.id === activeProviderId || p.active ? 'TRUE' : 'FALSE',
      nowIso,
    ]);
  }

  const clearRange = encodeURIComponent(formatA1Range(metadata.tabName, 'A1:I1000'));
  await sheetsRequest<Record<string, unknown>>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      metadata.spreadsheetId
    )}/values/${clearRange}:clear`,
    { method: 'POST', body: JSON.stringify({}) }
  );

  const writeRange = encodeURIComponent(formatA1Range(metadata.tabName, `A1:I${rows.length}`));
  await sheetsRequest<Record<string, unknown>>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      metadata.spreadsheetId
    )}/values/${writeRange}?valueInputOption=RAW`,
    {
      method: 'PUT',
      body: JSON.stringify({
        range: formatA1Range(metadata.tabName, `A1:I${rows.length}`),
        majorDimension: 'ROWS',
        values: rows,
      }),
    }
  );

  // Perbarui cache server-side setelah penulisan berhasil
  const keyCache = getSheetApiKeyCache();
  keyCache.clear();
  for (const [k, v] of nextCache.entries()) {
    keyCache.set(k, v);
  }
  globalSheetsStore.__kodesyncSheetKeysLoaded = true;

  return {
    spreadsheetId: metadata.spreadsheetId,
    title: metadata.title,
    tabName: metadata.tabName,
    updatedRows: Math.max(0, rows.length - 1),
    savedKeyMeta,
  };
}

// ---------------- Akun Login Pengguna di Tab "Users" Google Sheets ----------------

export const USERS_TAB_NAME = 'Users';
export const USERS_HEADER_ROW = [
  'ID',
  'Username',
  'Name',
  'PasswordHash',
  'Role',
  'CreatedAt',
] as const;

export interface SheetUserRecord {
  id: string;
  username: string;
  name: string;
  passwordHash: string;
  role: 'admin' | 'user';
  createdAt: string;
}

async function ensureUsersTabExists(spreadsheetId: string): Promise<string> {
  const data = await sheetsRequest<{
    sheets?: Array<{ properties?: { title?: string } }>;
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}?fields=sheets.properties(title)`
  );
  const existingTab = (data.sheets || [])
    .map((s) => s.properties?.title || '')
    .find((t) => t.toLowerCase() === USERS_TAB_NAME.toLowerCase());

  if (existingTab) {
    return existingTab;
  }

  await sheetsRequest<Record<string, unknown>>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}:batchUpdate`,
    {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            addSheet: {
              properties: {
                title: USERS_TAB_NAME,
              },
            },
          },
        ],
      }),
    }
  );

  const headerRange = encodeURIComponent(formatA1Range(USERS_TAB_NAME, 'A1:F1'));
  await sheetsRequest<Record<string, unknown>>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${headerRange}?valueInputOption=RAW`,
    {
      method: 'PUT',
      body: JSON.stringify({
        range: formatA1Range(USERS_TAB_NAME, 'A1:F1'),
        majorDimension: 'ROWS',
        values: [[...USERS_HEADER_ROW]],
      }),
    }
  );

  return USERS_TAB_NAME;
}

export async function readUsersFromSheet(): Promise<SheetUserRecord[]> {
  const spreadsheetId = requireSpreadsheetId();
  const tabName = await ensureUsersTabExists(spreadsheetId);
  const range = encodeURIComponent(formatA1Range(tabName, 'A1:F500'));
  const data = await sheetsRequest<{ values?: string[][] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${range}`
  );

  const rows = data.values || [];
  if (rows.length <= 1) {
    // Pastikan header ada jika tab Users masih kosong total
    if (rows.length === 0) {
      const headerRange = encodeURIComponent(formatA1Range(tabName, 'A1:F1'));
      await sheetsRequest<Record<string, unknown>>(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
          spreadsheetId
        )}/values/${headerRange}?valueInputOption=RAW`,
        {
          method: 'PUT',
          body: JSON.stringify({
            range: formatA1Range(tabName, 'A1:F1'),
            majorDimension: 'ROWS',
            values: [[...USERS_HEADER_ROW]],
          }),
        }
      );
    }
    return [];
  }

  const header = rows[0].map((h) => String(h || '').trim().toLowerCase());
  const colIndex = (keys: string[], fallback: number): number => {
    const idx = header.findIndex((h) => keys.includes(h));
    return idx >= 0 ? idx : fallback;
  };
  const idCol = colIndex(['id', 'user_id'], 0);
  const usernameCol = colIndex(['username', 'user', 'email'], 1);
  const nameCol = colIndex(['name', 'nama'], 2);
  const hashCol = colIndex(['passwordhash', 'password_hash', 'hash', 'password'], 3);
  const roleCol = colIndex(['role', 'peran'], 4);
  const createdCol = colIndex(['createdat', 'created_at', 'dibuat'], 5);

  const users: SheetUserRecord[] = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.every((c) => !String(c || '').trim())) continue;
    const username = String(row[usernameCol] || '').trim().toLowerCase();
    const passwordHash = String(row[hashCol] || '').trim();
    if (!username || !passwordHash) continue;
    const rawRole = String(row[roleCol] || '').trim().toLowerCase();
    users.push({
      id: String(row[idCol] || '').trim() || `usr-sheet-${i}`,
      username,
      name: String(row[nameCol] || '').trim() || username,
      passwordHash,
      role: rawRole === 'admin' ? 'admin' : 'user',
      createdAt: String(row[createdCol] || '').trim() || new Date().toISOString(),
    });
  }
  return users;
}

export async function appendUserToSheet(user: SheetUserRecord): Promise<void> {
  const spreadsheetId = requireSpreadsheetId();
  const tabName = await ensureUsersTabExists(spreadsheetId);
  const range = encodeURIComponent(formatA1Range(tabName, 'A1:F1'));
  await sheetsRequest<Record<string, unknown>>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    {
      method: 'POST',
      body: JSON.stringify({
        majorDimension: 'ROWS',
        values: [
          [
            user.id.slice(0, 80),
            user.username.trim().toLowerCase().slice(0, 40),
            user.name.trim().slice(0, 80),
            user.passwordHash,
            user.role,
            user.createdAt,
          ],
        ],
      }),
    }
  );
}
