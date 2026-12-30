import express from 'express';
import type { CookieOptions, NextFunction, Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteSessionToken,
  getRedirectUri,
  getSessionEntry,
  getSessionToken,
  isAllowedRequestOrigin,
  parseCookieHeader,
  renderOAuthCallbackHtml,
  saveSessionToken,
} from './server/oauthHelpers.ts';
import {
  resolveProviderBaseUrl,
  resolveProviderChatEndpoint,
} from './server/urlGuard.ts';
import {
  authenticateUserAccount,
  checkLoginRateLimit,
  clearLoginRateLimit,
  createAppSession,
  extractAppSessionToken,
  getAppSession,
  getAuthStatusSummary,
  recordFailedLogin,
  registerUserAccount,
  requireAdminRole,
  requireAppAuth,
  revokeAppSession,
} from './server/appAuth.ts';
import {
  fetchGlobalSheetMetadata,
  getGlobalSheetsStatus,
  readGlobalProvidersFromSheet,
  resolveSheetApiKeyById,
  setRuntimeSpreadsheetId,
  writeGlobalProvidersToSheet,
  type SheetProviderInput,
} from './server/sheetsService.ts';

dotenv.config();

const GITHUB_OAUTH_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const GITHUB_OAUTH_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const GITHUB_OAUTH_SCOPE = 'repo read:user';

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  partitioned: true,
  path: '/',
} as CookieOptions;

const STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  partitioned: true,
  path: '/auth/callback',
} as CookieOptions;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const GITHUB_API_BASE = 'https://api.github.com';
const OPENROUTER_API_BASE = 'https://openrouter.ai/api/v1';

const OWNER_REPO_REGEX = /^[A-Za-z0-9_.-]+$/;
const MAX_PULL_FILES = 300;
const MAX_FILE_BYTES = 524_288; // 512 KB per file
const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.tiff',
  '.pdf', '.zip', '.tar', '.gz', '.7z', '.rar', '.woff', '.woff2',
  '.ttf', '.otf', '.eot', '.mp3', '.mp4', '.wav', '.ogg', '.webm',
  '.mov', '.avi', '.exe', '.dll', '.so', '.dylib', '.bin', '.wasm',
  '.sqlite', '.db', '.pyc', '.class', '.jar',
]);

function isSafeRepoPath(filePath: string): boolean {
  if (!filePath || typeof filePath !== 'string') return false;
  if (filePath.includes('\0') || filePath.startsWith('/') || filePath.includes('\\')) return false;
  const parts = filePath.split('/');
  return parts.every((seg) => seg.length > 0 && seg !== '.' && seg !== '..');
}

function isBinaryPath(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  const extIdx = lower.lastIndexOf('.');
  if (extIdx === -1) return false;
  return BINARY_EXTENSIONS.has(lower.slice(extIdx));
}

function isValidBranchName(branch: string): boolean {
  if (!branch || typeof branch !== 'string') return false;
  if (branch.includes('\0') || branch.includes('..') || branch.includes('\\') || /\s/.test(branch)) return false;
  if (branch.startsWith('/') || branch.endsWith('/') || branch.endsWith('.lock')) return false;
  return /^[A-Za-z0-9._\-/]+$/.test(branch);
}

interface ResolvedGitHubAuth {
  token: string;
  viaCookie: boolean;
}

async function resolveGitHubAuth(req: Request): Promise<ResolvedGitHubAuth> {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return { token, viaCookie: false };
  }
  const custom = req.headers['x-github-token'];
  if (typeof custom === 'string' && custom.trim()) {
    return { token: custom.trim(), viaCookie: false };
  }
  const cookies = parseCookieHeader(req);
  const sid = cookies[SESSION_COOKIE_NAME];
  const session = getSessionEntry(sid);
  if (session) {
    // Jika token OAuth punya waktu kedaluwarsa dan sudah habis, perbarui otomatis memakai refresh_token
    if (
      session.tokenExpiresAt &&
      session.tokenExpiresAt <= Date.now() &&
      session.refreshToken &&
      process.env['GITHUB_CLIENT_ID'] &&
      process.env['GITHUB_CLIENT_SECRET']
    ) {
      try {
        const refreshResp = await fetch(GITHUB_OAUTH_TOKEN_URL, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({
            client_id: process.env['GITHUB_CLIENT_ID'],
            client_secret: process.env['GITHUB_CLIENT_SECRET'],
            grant_type: 'refresh_token',
            refresh_token: session.refreshToken,
          }),
        });
        const refreshData = (await parseJsonSafe(refreshResp)) as {
          access_token?: string;
          refresh_token?: string;
          expires_in?: number;
        };
        if (refreshResp.ok && refreshData.access_token && sid) {
          saveSessionToken(
            sid,
            refreshData.access_token,
            refreshData.refresh_token || session.refreshToken,
            refreshData.expires_in
          );
          return { token: refreshData.access_token, viaCookie: true };
        }
      } catch {
        // Fallback ke token lama bila gagal refresh
      }
    }
    return { token: session.accessToken, viaCookie: true };
  }
  return { token: '', viaCookie: false };
}

async function requireGitHubAuth(req: Request, res: Response, isMutation: boolean): Promise<string | null> {
  const auth = await resolveGitHubAuth(req);
  if (!auth.token) {
    res.status(401).json({ error: 'Hubungkan GitHub melalui OAuth atau masukkan token terlebih dahulu.' });
    return null;
  }
  // CSRF protection: enforce exact Origin header on all SameSite=None cookie mutations
  if (isMutation && auth.viaCookie && !isAllowedRequestOrigin(req)) {
    res.status(403).json({ error: 'Origin permintaan tidak diizinkan.' });
    return null;
  }
  return auth.token;
}

function githubHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'KodeSync-Studio/1.0',
  };
}

async function ghFetch(
  endpointPath: string,
  token: string,
  options: RequestInit = {}
): Promise<globalThis.Response> {
  const url = `${GITHUB_API_BASE}${endpointPath}`;
  const headers: Record<string, string> = {
    ...githubHeaders(token),
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...((options.headers as Record<string, string> | undefined) || {}),
  };
  return fetch(url, { ...options, headers });
}

const SECRET_ENV_NAME_REGEX = /^[A-Z][A-Z0-9_]{2,60}_API_KEY$/;
const DISALLOWED_SECRET_NAMES = new Set(['GEMINI_API_KEY']);

function isAllowedProviderSecretName(name: unknown): name is string {
  if (typeof name !== 'string') return false;
  const trimmed = name.trim();
  return SECRET_ENV_NAME_REGEX.test(trimmed) && !DISALLOWED_SECRET_NAMES.has(trimmed);
}

function getConfiguredProviderSecretNames(): string[] {
  return Object.keys(process.env)
    .filter(
      (k) =>
        isAllowedProviderSecretName(k) &&
        typeof process.env[k] === 'string' &&
        process.env[k]!.trim().length > 0
    )
    .sort((a, b) => a.localeCompare(b));
}

async function resolveProviderApiKey(
  rawKey: unknown,
  rawSecretName: unknown,
  rawProviderId?: unknown
): Promise<{
  apiKey: string;
  source?: 'inline' | 'sheet' | 'secret';
  usedSecretName?: string;
  missingSecretName?: string;
}> {
  const inlineKey = typeof rawKey === 'string' ? rawKey.trim() : '';
  if (inlineKey) {
    return { apiKey: inlineKey, source: 'inline' };
  }
  const providerId = typeof rawProviderId === 'string' ? rawProviderId.trim() : '';
  if (providerId) {
    const sheetKey = await resolveSheetApiKeyById(providerId);
    if (sheetKey) {
      return { apiKey: sheetKey, source: 'sheet' };
    }
  }
  if (isAllowedProviderSecretName(rawSecretName)) {
    const cleanName = rawSecretName.trim();
    const envVal = process.env[cleanName]?.trim() || '';
    if (envVal) {
      return { apiKey: envVal, source: 'secret', usedSecretName: cleanName };
    }
    return { apiKey: '', missingSecretName: cleanName };
  }
  return { apiKey: '' };
}

function extractModelsList(data: Record<string, unknown>, rawArray?: unknown): Array<{
  id: string;
  name: string;
  contextLength?: number;
  promptPrice?: string;
  completionPrice?: string;
}> {
  const list = Array.isArray(rawArray)
    ? rawArray
    : Array.isArray(data.data)
    ? data.data
    : Array.isArray(data.models)
    ? data.models
    : [];

  return list
    .filter((m) => {
      if (!m || typeof m !== 'object') return false;
      const item = m as Record<string, unknown>;
      const arch = (item.architecture || {}) as Record<string, unknown>;
      const outMods = arch.output_modalities;
      if (Array.isArray(outMods) && outMods.length > 0 && !outMods.includes('text')) {
        return false;
      }
      return true;
    })
    .map((m) => {
      const item = m as Record<string, unknown>;
      const pricing = (item.pricing || {}) as Record<string, unknown>;
      const id = String(item.id || item.name || '').trim();
      const name = String(item.display_name || item.name || id).trim();
      const ctx =
        typeof item.context_length === 'number'
          ? item.context_length
          : typeof item.context_window === 'number'
          ? item.context_window
          : undefined;
      return {
        id,
        name: name || id,
        contextLength: ctx,
        promptPrice: typeof pricing.prompt === 'string' ? pricing.prompt : undefined,
        completionPrice: typeof pricing.completion === 'string' ? pricing.completion : undefined,
      };
    })
    .filter((m) => m.id.length > 0)
    .sort((a, b) => a.id.localeCompare(b.id));
}

async function parseJsonSafe(res: globalThis.Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  if (!text) return {};
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { message: text.slice(0, 400) };
  }
}

function getRefererHeader(req: Request): string {
  if (process.env.APP_URL && process.env.APP_URL.startsWith('http')) {
    return process.env.APP_URL;
  }
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.startsWith('http')) {
    return origin;
  }
  return 'https://kodesync.local';
}

function encodeUtf8Base64(text: string): string {
  return Buffer.from(text, 'utf-8').toString('base64');
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIdx = 0;
  async function runner(): Promise<void> {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await worker(items[idx]);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => runner());
  await Promise.all(workers);
  return results;
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '25mb' }));

// Security headers suitable for iframe preview
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
  }
  next();
});

// ---------------- App Account Login & Register Routes (Google Sheets Users Tab) ----------------

app.options('/api/*', (req: Request, res: Response) => {
  if (isAllowedRequestOrigin(req) && typeof req.headers.origin === 'string') {
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-App-Session');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.status(204).end();
});

app.get('/api/app-auth/status', async (req: Request, res: Response) => {
  const token = extractAppSessionToken(req);
  const status = await getAuthStatusSummary(token);
  res.json(status);
});

app.post('/api/app-auth/register', async (req: Request, res: Response) => {
  const ipKey = req.ip || req.socket.remoteAddress || 'unknown';
  const rate = checkLoginRateLimit(ipKey);
  if (!rate.allowed) {
    res.status(429).json({
      error: `Terlalu banyak percobaan. Coba lagi dalam ${rate.retryAfterSec} detik.`,
    });
    return;
  }

  const username = typeof req.body?.username === 'string' ? req.body.username : '';
  const name = typeof req.body?.name === 'string' ? req.body.name : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const confirmPassword =
    typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword : password;

  const result = await registerUserAccount({ username, name, password, confirmPassword });
  if (!result.ok) {
    recordFailedLogin(ipKey);
    res.status(result.status).json({ error: result.error });
    return;
  }

  clearLoginRateLimit(ipKey);
  const session = createAppSession(result.user);
  res.status(201).json({
    authenticated: true,
    storage: result.storage,
    user: result.user,
    token: session.token,
    expiresAt: session.expiresAt,
  });
});

app.post('/api/app-auth/login', async (req: Request, res: Response) => {
  const ipKey = req.ip || req.socket.remoteAddress || 'unknown';
  const rate = checkLoginRateLimit(ipKey);
  if (!rate.allowed) {
    res.status(429).json({
      error: `Terlalu banyak percobaan gagal. Coba lagi dalam ${rate.retryAfterSec} detik.`,
    });
    return;
  }

  const username = typeof req.body?.username === 'string' ? req.body.username : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  const result = await authenticateUserAccount(username, password);
  if (!result.ok) {
    recordFailedLogin(ipKey);
    res.status(result.status).json({ error: result.error });
    return;
  }

  clearLoginRateLimit(ipKey);
  const session = createAppSession(result.user);
  res.json({
    authenticated: true,
    storage: result.storage,
    user: result.user,
    token: session.token,
    expiresAt: session.expiresAt,
  });
});

app.post('/api/app-auth/logout', (req: Request, res: Response) => {
  const token = extractAppSessionToken(req);
  revokeAppSession(token);
  res.json({ ok: true });
});

// Cegah request method yang salah pada /api/app-auth/* jatuh ke error sesi login
app.use('/api/app-auth', (req: Request, res: Response) => {
  res.status(405).json({
    error: `Metode permintaan autentikasi tidak didukung (${req.method} ${req.path || '/'}).`,
  });
});

// Proteksi wajib untuk seluruh endpoint API lain (Secrets, Multi-Provider, Sheets, GitHub)
app.use('/api', requireAppAuth);

// ---------------- Global Google Sheets Database Routes (Server Service Account) ----------------

app.get('/api/sheets/status', (req: Request, res: Response) => {
  const session = getAppSession(extractAppSessionToken(req));
  const status = getGlobalSheetsStatus();
  if (session?.user.role !== 'admin') {
    res.json({
      configured: status.configured,
      missingEnv: [],
      encryptionReady: status.encryptionReady,
      encryptionSource: status.encryptionSource,
    });
    return;
  }
  res.json(status);
});

app.put('/api/sheets/config', requireAdminRole, (req: Request, res: Response) => {
  const rawId = typeof req.body?.spreadsheetId === 'string' ? req.body.spreadsheetId : '';
  const result = setRuntimeSpreadsheetId(rawId);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.json(getGlobalSheetsStatus());
});

app.post('/api/sheets/metadata', requireAdminRole, async (_req: Request, res: Response) => {
  try {
    const metadata = await fetchGlobalSheetMetadata();
    res.json(metadata);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Gagal memeriksa metadata Google Sheets global.',
    });
  }
});

app.get('/api/sheets/providers', async (_req: Request, res: Response) => {
  try {
    const data = await readGlobalProvidersFromSheet();
    res.json(data);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Gagal membaca provider dari Google Sheets global.',
    });
  }
});

app.put('/api/sheets/providers', requireAdminRole, async (req: Request, res: Response) => {
  try {
    const rawProviders = Array.isArray(req.body?.providers) ? req.body.providers : null;
    if (!rawProviders) {
      res.status(400).json({ error: 'Format daftar provider tidak valid.' });
      return;
    }
    const sanitized: SheetProviderInput[] = rawProviders
      .filter((p: unknown) => p && typeof p === 'object')
      .map((p: Record<string, unknown>) => ({
        id: typeof p.id === 'string' ? p.id : '',
        name: typeof p.name === 'string' ? p.name : '',
        baseUrl: typeof p.baseUrl === 'string' ? p.baseUrl : '',
        model: typeof p.model === 'string' ? p.model : '',
        apiKey: typeof p.apiKey === 'string' ? p.apiKey : '',
        preserveSheetApiKey: p.preserveSheetApiKey !== false,
        clearSheetApiKey: Boolean(p.clearSheetApiKey),
        secretEnvName: typeof p.secretEnvName === 'string' ? p.secretEnvName : undefined,
        active: Boolean(p.active),
      }));
    const activeProviderId =
      typeof req.body?.activeProviderId === 'string' ? req.body.activeProviderId : '';
    const saved = await writeGlobalProvidersToSheet(sanitized, activeProviderId);
    res.json(saved);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Gagal menyimpan provider ke Google Sheets global.',
    });
  }
});

// ---------------- OpenRouter Proxy Routes ----------------

app.post('/api/openrouter/validate', async (req: Request, res: Response) => {
  try {
    const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
    if (!apiKey) {
      res.status(400).json({ error: 'API Key OpenRouter wajib diisi.' });
      return;
    }

    const upstream = await fetch(`${OPENROUTER_API_BASE}/key`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'HTTP-Referer': getRefererHeader(req),
        'X-Title': 'KodeSync Studio',
      },
    });

    const data = await parseJsonSafe(upstream);
    if (!upstream.ok) {
      const errObj = data.error as { message?: string } | undefined;
      res.status(upstream.status).json({
        error: errObj?.message || (typeof data.message === 'string' ? data.message : 'API Key tidak valid atau ditolak OpenRouter.'),
      });
      return;
    }

    const keyData = (data.data || {}) as Record<string, unknown>;
    res.json({
      valid: true,
      label: typeof keyData.label === 'string' ? keyData.label : undefined,
      usage: typeof keyData.usage === 'number' ? keyData.usage : undefined,
      limit: typeof keyData.limit === 'number' ? keyData.limit : null,
      isFreeTier: Boolean(keyData.is_free_tier),
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Gagal memvalidasi API Key ke OpenRouter.',
    });
  }
});

app.get('/api/openrouter/models', async (req: Request, res: Response) => {
  try {
    const authHeader = req.headers.authorization;
    const headers: Record<string, string> = {
      'HTTP-Referer': getRefererHeader(req),
      'X-Title': 'KodeSync Studio',
    };
    if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
      headers.Authorization = authHeader;
    }

    const upstream = await fetch(`${OPENROUTER_API_BASE}/models`, { headers });
    const data = await parseJsonSafe(upstream);
    if (!upstream.ok) {
      res.status(upstream.status).json({ error: 'Gagal memuat daftar model OpenRouter.' });
      return;
    }

    const rawModels = Array.isArray(data.data) ? data.data : [];
    const models = extractModelsList(data, rawModels);

    res.json({ models });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Tidak dapat terhubung ke katalog model OpenRouter.',
    });
  }
});

// Mengembalikan hanya NAMA variabel *_API_KEY yang aktif di server Secrets (tanpa nilai rahasia)
app.get('/api/secrets/status', (_req: Request, res: Response) => {
  res.json({
    configured: getConfiguredProviderSecretNames(),
  });
});

// Multi-Provider: Ambil daftar model dari Base URL OpenAI-compatible manapun (dengan guard SSRF)
app.post('/api/provider/models', async (req: Request, res: Response) => {
  try {
    const resolvedKey = await resolveProviderApiKey(
      req.body?.apiKey,
      req.body?.secretEnvName,
      req.body?.providerId
    );
    const { baseUrl, isOpenRouter } = await resolveProviderBaseUrl(req.body?.baseUrl);

    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (resolvedKey.apiKey) {
      headers.Authorization = `Bearer ${resolvedKey.apiKey}`;
    }
    if (isOpenRouter) {
      headers['HTTP-Referer'] = getRefererHeader(req);
      headers['X-Title'] = 'KodeSync Studio';
    }

    const upstream = await fetch(`${baseUrl}/models`, {
      method: 'GET',
      headers,
      redirect: 'error',
    });
    const text = await upstream.text();
    let data: Record<string, unknown> = {};
    let parsedArray: unknown = undefined;
    if (text) {
      try {
        const parsed = JSON.parse(text) as unknown;
        if (Array.isArray(parsed)) parsedArray = parsed;
        else if (parsed && typeof parsed === 'object') data = parsed as Record<string, unknown>;
      } catch {
        data = { message: text.slice(0, 300) };
      }
    }

    if (!upstream.ok) {
      const errObj = data.error as { message?: string } | undefined;
      res.status(upstream.status).json({
        error:
          errObj?.message ||
          (typeof data.message === 'string'
            ? data.message
            : `Gagal memuat daftar model (${upstream.status}).`),
      });
      return;
    }

    const models = extractModelsList(data, parsedArray);
    res.json({ models });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Gagal terhubung ke endpoint model provider.',
    });
  }
});

// Multi-Provider: Tes koneksi API Key + Base URL + langsung tarik daftar model
app.post('/api/provider/test', async (req: Request, res: Response) => {
  try {
    const resolvedKey = await resolveProviderApiKey(
      req.body?.apiKey,
      req.body?.secretEnvName,
      req.body?.providerId
    );
    const { baseUrl, isOpenRouter } = await resolveProviderBaseUrl(req.body?.baseUrl);
    if (!resolvedKey.apiKey) {
      res.status(400).json({
        error: resolvedKey.missingSecretName
          ? `API Key belum tersedia di Google Sheet dan Secret "${resolvedKey.missingSecretName}" belum diatur.`
          : 'API Key wajib diisi atau disimpan di kolom ApiKey Google Sheet global.',
      });
      return;
    }

    const headers: Record<string, string> = {
      Accept: 'application/json',
      Authorization: `Bearer ${resolvedKey.apiKey}`,
    };
    if (isOpenRouter) {
      headers['HTTP-Referer'] = getRefererHeader(req);
      headers['X-Title'] = 'KodeSync Studio';
    }

    let keyInfo: {
      valid: boolean;
      label?: string;
      usage?: number;
      limit?: number | null;
      isFreeTier?: boolean;
    } = { valid: true };

    if (isOpenRouter) {
      const keyRes = await fetch(`${baseUrl}/key`, {
        method: 'GET',
        headers,
        redirect: 'error',
      });
      const keyBody = await parseJsonSafe(keyRes);
      if (!keyRes.ok) {
        const errObj = keyBody.error as { message?: string } | undefined;
        res.status(keyRes.status).json({
          error:
            errObj?.message ||
            (typeof keyBody.message === 'string'
              ? keyBody.message
              : 'API Key tidak valid atau ditolak OpenRouter.'),
        });
        return;
      }
      const keyData = (keyBody.data || {}) as Record<string, unknown>;
      keyInfo = {
        valid: true,
        label: typeof keyData.label === 'string' ? keyData.label : undefined,
        usage: typeof keyData.usage === 'number' ? keyData.usage : undefined,
        limit: typeof keyData.limit === 'number' ? keyData.limit : null,
        isFreeTier: Boolean(keyData.is_free_tier),
      };
    }

    const modelsRes = await fetch(`${baseUrl}/models`, {
      method: 'GET',
      headers,
      redirect: 'error',
    });
    const modelsText = await modelsRes.text();
    let modelsData: Record<string, unknown> = {};
    let parsedArray: unknown = undefined;
    if (modelsText) {
      try {
        const parsed = JSON.parse(modelsText) as unknown;
        if (Array.isArray(parsed)) parsedArray = parsed;
        else if (parsed && typeof parsed === 'object') modelsData = parsed as Record<string, unknown>;
      } catch {
        modelsData = { message: modelsText.slice(0, 300) };
      }
    }

    if (!modelsRes.ok) {
      if (isOpenRouter) {
        // Key valid meskipun katalog model sementara gagal dimuat
        res.json({ keyInfo, models: [] });
        return;
      }
      const errObj = modelsData.error as { message?: string } | undefined;
      res.status(modelsRes.status).json({
        error:
          errObj?.message ||
          (typeof modelsData.message === 'string'
            ? modelsData.message
            : `Tes koneksi gagal (${modelsRes.status}). Periksa Base URL dan API Key.`),
      });
      return;
    }

    const models = extractModelsList(modelsData, parsedArray);
    res.json({ keyInfo, models });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Gagal mengetes koneksi ke provider.',
    });
  }
});

async function handleProviderChatProxy(req: Request, res: Response): Promise<void> {
  try {
    const resolvedKey = await resolveProviderApiKey(
      req.body?.apiKey,
      req.body?.secretEnvName,
      req.body?.providerId
    );
    const payload = req.body?.payload;
    const customHeaders = req.body?.customHeaders;
    let targetUrl: string;
    let isOpenRouter = false;

    try {
      const resolved = await resolveProviderChatEndpoint(req.body?.endpoint);
      targetUrl = resolved.chatUrl;
      isOpenRouter = resolved.isOpenRouter;
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : 'Endpoint tidak valid.' });
      return;
    }

    if (!resolvedKey.apiKey) {
      res.status(400).json({
        error: resolvedKey.missingSecretName
          ? `API Key belum tersedia di Google Sheet dan Secret "${resolvedKey.missingSecretName}" belum diatur.`
          : 'Masukkan API Key provider atau simpan di kolom ApiKey Google Sheet global terlebih dahulu.',
      });
      return;
    }

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      res.status(400).json({ error: 'Payload harus berupa objek JSON yang valid.' });
      return;
    }

    const payloadObj = payload as Record<string, unknown>;
    if (typeof payloadObj.model !== 'string' || !payloadObj.model.trim()) {
      res.status(400).json({ error: 'Field "model" wajib ada di dalam payload JSON.' });
      return;
    }

    if (!Array.isArray(payloadObj.messages) || payloadObj.messages.length === 0) {
      res.status(400).json({ error: 'Field "messages" wajib berupa array non-kosong di dalam payload JSON.' });
      return;
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${resolvedKey.apiKey}`,
      'Content-Type': 'application/json',
    };
    if (isOpenRouter) {
      headers['HTTP-Referer'] = getRefererHeader(req);
      headers['X-Title'] = 'KodeSync Studio';
    }

    // Izinkan hanya header tambahan yang aman untuk OpenRouter
    const disallowedHeaderNames = new Set([
      'authorization', 'host', 'content-length', 'connection', 'cookie', 'set-cookie',
    ]);
    if (customHeaders && typeof customHeaders === 'object' && !Array.isArray(customHeaders)) {
      for (const [k, v] of Object.entries(customHeaders as Record<string, unknown>)) {
        const lower = k.toLowerCase().trim();
        if (lower && !disallowedHeaderNames.has(lower) && typeof v === 'string') {
          headers[k.trim()] = v;
        }
      }
    }

    const wantsStream = payloadObj.stream === true;
    const upstreamController = new AbortController();
    let timedOut = false;
    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      upstreamController.abort();
    }, 180_000);

    const onClientClose = (): void => {
      if (!res.writableFinished) {
        upstreamController.abort();
      }
    };
    res.on('close', onClientClose);

    if (wantsStream) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();
      res.write(': connected\n\n');

      const heartbeat = setInterval(() => {
        if (!res.writableEnded) {
          res.write(': waiting\n\n');
        }
      }, 4500);

      try {
        const upstream = await fetch(targetUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify(payloadObj),
          signal: upstreamController.signal,
          redirect: 'error',
        });

        clearInterval(heartbeat);

        if (!upstream.ok) {
          const errData = await parseJsonSafe(upstream);
          const errObj = errData.error as { message?: string } | undefined;
          let errMsg =
            errObj?.message ||
            (typeof errData.message === 'string'
              ? errData.message
              : `OpenRouter error (${upstream.status})`);
          if (upstream.status === 404) {
            errMsg = `Endpoint/model tidak ditemukan di provider (404). Coba kirim ulang atau pilih model lain. (${errMsg})`;
          } else if (upstream.status === 413) {
            errMsg = `Payload terlalu besar untuk model/endpoint ini (413). Lepas beberapa file atau gunakan Mode Sandbox Ringan. (${errMsg})`;
          } else if (upstream.status === 429) {
            errMsg = `Batas pemakaian/rate limit model OpenRouter tercapai (429). Coba kurangi file lampiran atau pilih model lain. (${errMsg})`;
          }
          if (!res.writableEnded) {
            res.write(`data: ${JSON.stringify({ error: { message: errMsg, status: upstream.status } })}\n\n`);
            res.write('data: [DONE]\n\n');
          }
          return;
        }

        if (!upstream.body) {
          const data = await parseJsonSafe(upstream);
          if (!res.writableEnded) {
            res.write(`data: ${JSON.stringify(data)}\n\n`);
            res.write('data: [DONE]\n\n');
          }
          return;
        }

        const reader = upstream.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && !res.writableEnded) {
            res.write(Buffer.from(value));
          }
        }
      } catch (streamErr) {
        clearInterval(heartbeat);
        if (!res.writableEnded) {
          const msg = timedOut
            ? 'Waktu tunggu ke OpenRouter habis (180 detik). Payload kemungkinan terlalu berat untuk model ini — coba gunakan Mode Sandbox Ringan atau model berkapasitas besar.'
            : streamErr instanceof Error && streamErr.name === 'AbortError'
            ? 'Permintaan streaming dibatalkan.'
            : streamErr instanceof Error
            ? streamErr.message
            : 'Gagal membaca stream respons dari OpenRouter.';
          res.write(`data: ${JSON.stringify({ error: { message: msg } })}\n\n`);
          res.write('data: [DONE]\n\n');
        }
      } finally {
        clearInterval(heartbeat);
        clearTimeout(timeoutTimer);
        res.off('close', onClientClose);
        if (!res.writableEnded) {
          res.end();
        }
      }
      return;
    }

    try {
      const upstream = await fetch(targetUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(payloadObj),
        signal: upstreamController.signal,
        redirect: 'error',
      });

      if (!upstream.ok) {
        const errData = await parseJsonSafe(upstream);
        const errObj = errData.error as { message?: string; metadata?: Record<string, unknown> } | undefined;
        res.status(upstream.status).json({
          error:
            errObj?.message ||
            (typeof errData.message === 'string'
              ? errData.message
              : `OpenRouter error (${upstream.status})`),
          details: errObj?.metadata || undefined,
        });
        return;
      }

      const data = await parseJsonSafe(upstream);
      res.json(data);
    } finally {
      clearTimeout(timeoutTimer);
      res.off('close', onClientClose);
    }
  } catch (err) {
    if (!res.headersSent) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal mengirim payload ke provider.',
      });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
}

app.post('/api/openrouter/chat', handleProviderChatProxy);
app.post('/api/provider/chat', handleProviderChatProxy);

// ---------------- GitHub OAuth 2.0 Routes ----------------

app.get('/api/auth/url', (_req: Request, res: Response) => {
  const clientId = process.env['GITHUB_CLIENT_ID']?.trim();
  const clientSecret = process.env['GITHUB_CLIENT_SECRET']?.trim();
  if (!clientId || !clientSecret) {
    res.status(500).json({
      error: 'GITHUB_CLIENT_ID dan GITHUB_CLIENT_SECRET belum diatur di Settings > Secrets.',
    });
    return;
  }

  const { state, nonce } = createOAuthState();
  res.cookie(STATE_COOKIE_NAME, nonce, {
    ...STATE_COOKIE_BASE,
    maxAge: 10 * 60 * 1000,
  });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri('/auth/callback'),
    response_type: 'code',
    scope: GITHUB_OAUTH_SCOPE,
    state,
  });
  res.json({ url: `${GITHUB_OAUTH_AUTHORIZE_URL}?${params.toString()}` });
});

app.get(['/auth/callback', '/auth/callback/'], async (req: Request, res: Response) => {
  const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const cookies = parseCookieHeader(req);
  const stateNonce = cookies[STATE_COOKIE_NAME];

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

  if (error || !code || !consumeOAuthState(state, stateNonce)) {
    res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, error || 'State OAuth tidak valid atau kedaluwarsa.'));
    return;
  }

  try {
    const tokenResp = await fetch(GITHUB_OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: process.env['GITHUB_CLIENT_ID'] || '',
        client_secret: process.env['GITHUB_CLIENT_SECRET'] || '',
        code,
        redirect_uri: getRedirectUri('/auth/callback'),
      }),
    });

    const tokenData = (await parseJsonSafe(tokenResp)) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };
    if (!tokenResp.ok || !tokenData.access_token) {
      throw new Error(tokenData.error_description || tokenData.error || 'Gagal menukar kode OAuth.');
    }

    const sessionId = crypto.randomBytes(32).toString('hex');
    saveSessionToken(
      sessionId,
      tokenData.access_token,
      tokenData.refresh_token,
      tokenData.expires_in
    );
    res.cookie(SESSION_COOKIE_NAME, sessionId, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.type('html').send(renderOAuthCallbackHtml(true));
  } catch (err) {
    console.error('GitHub OAuth callback error:', err instanceof Error ? err.message : 'unknown');
    // Hindari 502/503/504 karena proxy Nginx menggantinya dengan warmup.html
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'Penukaran token OAuth gagal. Coba login kembali.'));
  }
});

app.get('/api/auth/status', (req: Request, res: Response) => {
  const cookies = parseCookieHeader(req);
  const sid = cookies[SESSION_COOKIE_NAME];
  const configured = Boolean(
    process.env['GITHUB_CLIENT_ID']?.trim() && process.env['GITHUB_CLIENT_SECRET']?.trim()
  );
  res.json({
    connected: Boolean(getSessionToken(sid)),
    configured,
    callbackUrl: getRedirectUri('/auth/callback'),
  });
});

app.post('/api/auth/logout', (req: Request, res: Response) => {
  if (!isAllowedRequestOrigin(req)) {
    res.status(403).json({ error: 'Origin permintaan tidak diizinkan.' });
    return;
  }
  const cookies = parseCookieHeader(req);
  deleteSessionToken(cookies[SESSION_COOKIE_NAME]);
  res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
  res.json({ ok: true });
});

// ---------------- GitHub Proxy Routes ----------------

app.get('/api/github/user', async (req: Request, res: Response) => {
  const token = await requireGitHubAuth(req, res, false);
  if (!token) return;
  try {
    const upstream = await ghFetch('/user', token);
    const data = await parseJsonSafe(upstream);
    if (!upstream.ok) {
      res.status(upstream.status).json({
        error: typeof data.message === 'string' ? data.message : 'Token GitHub tidak valid.',
      });
      return;
    }
    const scopes = upstream.headers.get('x-oauth-scopes') || '';
    res.json({
      login: data.login,
      name: data.name || data.login,
      avatarUrl: data.avatar_url,
      htmlUrl: data.html_url,
      scopes,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal terhubung ke GitHub.' });
  }
});

app.get('/api/github/repos', async (req: Request, res: Response) => {
  const token = await requireGitHubAuth(req, res, false);
  if (!token) return;
  try {
    const upstream = await ghFetch('/user/repos?sort=updated&per_page=100&affiliation=owner,collaborator,organization_member', token);
    const text = await upstream.text();
    if (!upstream.ok) {
      let msg = 'Gagal mengambil daftar repositori.';
      try {
        const parsed = JSON.parse(text) as { message?: string };
        if (parsed.message) msg = parsed.message;
      } catch {
        // fallback message
      }
      res.status(upstream.status).json({ error: msg });
      return;
    }
    const raw = JSON.parse(text) as Array<Record<string, unknown>>;
    const repos = raw.map((r) => {
      const ownerObj = (r.owner || {}) as Record<string, unknown>;
      return {
        id: r.id,
        name: r.name,
        fullName: r.full_name,
        owner: ownerObj.login,
        private: Boolean(r.private),
        defaultBranch: r.default_branch || 'main',
        description: r.description || '',
        updatedAt: r.updated_at,
        htmlUrl: r.html_url,
      };
    });
    res.json({ repos });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal memuat repositori GitHub.' });
  }
});

app.post('/api/github/repos', async (req: Request, res: Response) => {
  const token = await requireGitHubAuth(req, res, true);
  if (!token) return;
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
  const isPrivate = Boolean(req.body?.private);

  if (!name || !OWNER_REPO_REGEX.test(name)) {
    res.status(400).json({ error: 'Nama repositori hanya boleh berisi huruf, angka, titik, strip, atau garis bawah.' });
    return;
  }

  try {
    const upstream = await ghFetch('/user/repos', token, {
      method: 'POST',
      body: JSON.stringify({
        name,
        description,
        private: isPrivate,
        auto_init: true,
      }),
    });
    const data = await parseJsonSafe(upstream);
    if (!upstream.ok) {
      res.status(upstream.status).json({
        error: typeof data.message === 'string' ? data.message : 'Gagal membuat repositori baru.',
      });
      return;
    }
    const ownerObj = (data.owner || {}) as Record<string, unknown>;
    res.json({
      repo: {
        id: data.id,
        name: data.name,
        fullName: data.full_name,
        owner: ownerObj.login,
        private: Boolean(data.private),
        defaultBranch: data.default_branch || 'main',
        description: data.description || '',
        updatedAt: data.updated_at,
        htmlUrl: data.html_url,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal membuat repositori.' });
  }
});

app.get('/api/github/repos/:owner/:repo/branches', async (req: Request, res: Response) => {
  const token = await requireGitHubAuth(req, res, false);
  if (!token) return;
  const { owner, repo } = req.params;
  if (!OWNER_REPO_REGEX.test(owner) || !OWNER_REPO_REGEX.test(repo)) {
    res.status(400).json({ error: 'Owner atau nama repositori tidak valid.' });
    return;
  }

  try {
    const upstream = await ghFetch(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches?per_page=100`, token);
    const text = await upstream.text();
    if (!upstream.ok) {
      let msg = 'Gagal memuat daftar branch.';
      try {
        const parsed = JSON.parse(text) as { message?: string };
        if (parsed.message) msg = parsed.message;
      } catch {
        // fallback
      }
      res.status(upstream.status).json({ error: msg });
      return;
    }
    const raw = JSON.parse(text) as Array<Record<string, unknown>>;
    const branches = raw.map((b) => {
      const commitObj = (b.commit || {}) as Record<string, unknown>;
      return {
        name: String(b.name || ''),
        sha: String(commitObj.sha || ''),
      };
    });
    res.json({ branches });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal memuat branch.' });
  }
});

app.post('/api/github/repos/:owner/:repo/branches', async (req: Request, res: Response) => {
  const token = await requireGitHubAuth(req, res, true);
  if (!token) return;
  const { owner, repo } = req.params;
  const branchName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const fromSha = typeof req.body?.fromSha === 'string' ? req.body.fromSha.trim() : '';

  if (!OWNER_REPO_REGEX.test(owner) || !OWNER_REPO_REGEX.test(repo)) {
    res.status(400).json({ error: 'Owner atau nama repositori tidak valid.' });
    return;
  }
  if (!isValidBranchName(branchName) || !/^[a-f0-9]{40}$/i.test(fromSha)) {
    res.status(400).json({ error: 'Nama branch atau base SHA tidak valid.' });
    return;
  }

  try {
    const upstream = await ghFetch(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/refs`, token, {
      method: 'POST',
      body: JSON.stringify({
        ref: `refs/heads/${branchName}`,
        sha: fromSha,
      }),
    });
    const data = await parseJsonSafe(upstream);
    if (!upstream.ok) {
      res.status(upstream.status).json({
        error: typeof data.message === 'string' ? data.message : 'Gagal membuat branch baru.',
      });
      return;
    }
    res.json({ name: branchName, sha: fromSha });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal membuat branch.' });
  }
});

app.get('/api/github/status/:owner/:repo/:branch(*)', async (req: Request, res: Response) => {
  const token = await requireGitHubAuth(req, res, false);
  if (!token) return;
  const owner = req.params.owner;
  const repo = req.params.repo;
  const branch = req.params.branch;
  if (!OWNER_REPO_REGEX.test(owner) || !OWNER_REPO_REGEX.test(repo) || !isValidBranchName(branch)) {
    res.status(400).json({ error: 'Parameter repositori atau branch tidak valid.' });
    return;
  }

  try {
    const encodedOwner = encodeURIComponent(owner);
    const encodedRepo = encodeURIComponent(repo);
    const encodedBranch = encodeURIComponent(branch);

    const commitsRes = await ghFetch(`/repos/${encodedOwner}/${encodedRepo}/commits?sha=${encodedBranch}&per_page=8`, token);
    const text = await commitsRes.text();
    if (!commitsRes.ok) {
      let msg = 'Gagal memeriksa status commit remote.';
      try {
        const parsed = JSON.parse(text) as { message?: string };
        if (parsed.message) msg = parsed.message;
      } catch {
        // ignore
      }
      res.status(commitsRes.status).json({ error: msg });
      return;
    }

    const raw = JSON.parse(text) as Array<Record<string, unknown>>;
    const commits = raw.map((c) => {
      const commitObj = (c.commit || {}) as Record<string, unknown>;
      const authorObj = (commitObj.author || {}) as Record<string, unknown>;
      return {
        sha: String(c.sha || ''),
        shortSha: String(c.sha || '').slice(0, 7),
        message: String(commitObj.message || '').split('\n')[0],
        author: String(authorObj.name || 'Unknown'),
        date: String(authorObj.date || ''),
        htmlUrl: String(c.html_url || ''),
      };
    });

    res.json({
      headSha: commits[0]?.sha || '',
      commits,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal membaca riwayat commit.' });
  }
});

app.post('/api/github/pull', async (req: Request, res: Response) => {
  const token = await requireGitHubAuth(req, res, true);
  if (!token) return;
  const owner = typeof req.body?.owner === 'string' ? req.body.owner.trim() : '';
  const repo = typeof req.body?.repo === 'string' ? req.body.repo.trim() : '';
  const branch = typeof req.body?.branch === 'string' ? req.body.branch.trim() : 'main';

  if (!OWNER_REPO_REGEX.test(owner) || !OWNER_REPO_REGEX.test(repo) || !isValidBranchName(branch)) {
    res.status(400).json({ error: 'Owner, repositori, atau branch tidak valid.' });
    return;
  }

  try {
    const encOwner = encodeURIComponent(owner);
    const encRepo = encodeURIComponent(repo);
    const encodedRef = branch.split('/').map(encodeURIComponent).join('/');

    // 1. Resolve branch ref -> commit SHA
    const refRes = await ghFetch(`/repos/${encOwner}/${encRepo}/git/ref/heads/${encodedRef}`, token);
    const refData = await parseJsonSafe(refRes);
    if (!refRes.ok) {
      const msg =
        refRes.status === 404 || refRes.status === 409
          ? `Branch "${branch}" belum memiliki commit atau repositori masih kosong.`
          : typeof refData.message === 'string'
          ? refData.message
          : `Branch "${branch}" tidak ditemukan.`;
      res.status(refRes.status).json({ error: msg });
      return;
    }

    const obj = (refData.object || {}) as Record<string, unknown>;
    const commitSha = String(obj.sha || '');
    if (!commitSha) {
      res.status(500).json({ error: 'Commit SHA tidak ditemukan pada branch tersebut.' });
      return;
    }

    // 2. Fetch commit details -> tree SHA
    const commitRes = await ghFetch(`/repos/${encOwner}/${encRepo}/git/commits/${commitSha}`, token);
    const commitData = await parseJsonSafe(commitRes);
    if (!commitRes.ok) {
      res.status(commitRes.status).json({
        error: typeof commitData.message === 'string' ? commitData.message : 'Gagal membaca commit GitHub.',
      });
      return;
    }
    const treeObj = (commitData.tree || {}) as Record<string, unknown>;
    const treeSha = String(treeObj.sha || '');
    const authorObj = (commitData.author || {}) as Record<string, unknown>;

    // 3. Fetch recursive tree
    const treeRes = await ghFetch(`/repos/${encOwner}/${encRepo}/git/trees/${treeSha}?recursive=1`, token);
    const treeData = await parseJsonSafe(treeRes);
    if (!treeRes.ok) {
      res.status(treeRes.status).json({
        error: typeof treeData.message === 'string' ? treeData.message : 'Gagal membaca pohon file repositori.',
      });
      return;
    }

    const entries = Array.isArray(treeData.tree) ? (treeData.tree as Array<Record<string, unknown>>) : [];
    const blobEntries = entries.filter((e) => e.type === 'blob' && isSafeRepoPath(String(e.path || '')));

    const skippedPaths: string[] = [];
    const fetchableEntries: Array<{ path: string; sha: string; size: number }> = [];

    for (const entry of blobEntries) {
      const entryPath = String(entry.path);
      const entrySize = typeof entry.size === 'number' ? entry.size : 0;
      const entrySha = String(entry.sha || '');
      if (
        isBinaryPath(entryPath) ||
        entrySize > MAX_FILE_BYTES ||
        entryPath.includes('node_modules/') ||
        entryPath.startsWith('.git/') ||
        fetchableEntries.length >= MAX_PULL_FILES
      ) {
        skippedPaths.push(entryPath);
        continue;
      }
      fetchableEntries.push({ path: entryPath, sha: entrySha, size: entrySize });
    }

    // 4. Fetch blobs with bounded concurrency
    const pulledFiles = await runWithConcurrency(fetchableEntries, 8, async (entry) => {
      const blobRes = await ghFetch(`/repos/${encOwner}/${encRepo}/git/blobs/${entry.sha}`, token);
      if (!blobRes.ok) {
        return null;
      }
      const blobData = await parseJsonSafe(blobRes);
      const encoding = String(blobData.encoding || '');
      const rawContent = String(blobData.content || '');
      if (encoding === 'base64') {
        const buf = Buffer.from(rawContent.replace(/\n/g, ''), 'base64');
        // Deteksi cepat byte null (indikasi file biner)
        if (buf.includes(0)) {
          skippedPaths.push(entry.path);
          return null;
        }
        return {
          path: entry.path,
          content: buf.toString('utf-8'),
          sha: entry.sha,
          size: entry.size,
        };
      }
      return {
        path: entry.path,
        content: rawContent,
        sha: entry.sha,
        size: entry.size,
      };
    });

    const files = pulledFiles.filter((f): f is NonNullable<typeof f> => f !== null);

    res.json({
      owner,
      repo,
      branch,
      commitSha,
      treeSha,
      commitMessage: String(commitData.message || '').split('\n')[0],
      commitAuthor: String(authorObj.name || 'Unknown'),
      commitDate: String(authorObj.date || ''),
      truncated: Boolean(treeData.truncated) || skippedPaths.length > 0,
      skippedCount: skippedPaths.length,
      files,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal melakukan pull dari GitHub.' });
  }
});

app.post('/api/github/push', async (req: Request, res: Response) => {
  const token = await requireGitHubAuth(req, res, true);
  if (!token) return;

  const owner = typeof req.body?.owner === 'string' ? req.body.owner.trim() : '';
  const repo = typeof req.body?.repo === 'string' ? req.body.repo.trim() : '';
  const branch = typeof req.body?.branch === 'string' ? req.body.branch.trim() : 'main';
  const baseCommitSha = typeof req.body?.baseCommitSha === 'string' ? req.body.baseCommitSha.trim() : '';
  const commitMessage = typeof req.body?.commitMessage === 'string' ? req.body.commitMessage.trim() : '';
  const force = Boolean(req.body?.force);
  const rawChanges = Array.isArray(req.body?.changes) ? req.body.changes : [];

  if (!OWNER_REPO_REGEX.test(owner) || !OWNER_REPO_REGEX.test(repo) || !isValidBranchName(branch)) {
    res.status(400).json({ error: 'Owner, repositori, atau branch tidak valid.' });
    return;
  }
  if (!commitMessage) {
    res.status(400).json({ error: 'Pesan commit wajib diisi.' });
    return;
  }
  if (rawChanges.length === 0) {
    res.status(400).json({ error: 'Tidak ada perubahan file untuk di-push.' });
    return;
  }

  interface PushChange {
    path: string;
    content?: string;
    action: 'upsert' | 'delete';
  }

  const changes: PushChange[] = [];
  for (const ch of rawChanges) {
    const item = ch as Record<string, unknown>;
    const filePath = typeof item.path === 'string' ? item.path.trim() : '';
    const action = item.action === 'delete' ? 'delete' : 'upsert';
    if (!isSafeRepoPath(filePath)) {
      res.status(400).json({ error: `Path file tidak valid: "${filePath}"` });
      return;
    }
    changes.push({
      path: filePath,
      action,
      content: typeof item.content === 'string' ? item.content : '',
    });
  }

  try {
    const encOwner = encodeURIComponent(owner);
    const encRepo = encodeURIComponent(repo);
    const encodedRef = branch.split('/').map(encodeURIComponent).join('/');

    // 1. Cek HEAD branch saat ini
    const refRes = await ghFetch(`/repos/${encOwner}/${encRepo}/git/ref/heads/${encodedRef}`, token);
    const refData = await parseJsonSafe(refRes);
    if (!refRes.ok) {
      res.status(refRes.status).json({
        error: typeof refData.message === 'string' ? refData.message : `Branch "${branch}" tidak ditemukan.`,
      });
      return;
    }

    const latestObj = (refData.object || {}) as Record<string, unknown>;
    const latestCommitSha = String(latestObj.sha || '');

    if (!force && baseCommitSha && latestCommitSha !== baseCommitSha) {
      res.status(409).json({
        error: 'Branch remote sudah memiliki commit baru. Lakukan Pull terlebih dahulu sebelum Push untuk mencegah konflik.',
        remoteHeadSha: latestCommitSha,
      });
      return;
    }

    // 2. Ambil base tree SHA dari commit terbaru
    const parentCommitRes = await ghFetch(`/repos/${encOwner}/${encRepo}/git/commits/${latestCommitSha}`, token);
    const parentCommitData = await parseJsonSafe(parentCommitRes);
    if (!parentCommitRes.ok) {
      res.status(parentCommitRes.status).json({
        error: typeof parentCommitData.message === 'string' ? parentCommitData.message : 'Gagal membaca commit dasar.',
      });
      return;
    }
    const baseTreeObj = (parentCommitData.tree || {}) as Record<string, unknown>;
    const baseTreeSha = String(baseTreeObj.sha || '');

    // 3. Buat blob untuk setiap file upsert
    const treeItems: Array<{ path: string; mode: string; type: string; sha: string | null }> = [];
    for (const ch of changes) {
      if (ch.action === 'delete') {
        treeItems.push({ path: ch.path, mode: '100644', type: 'blob', sha: null });
        continue;
      }
      const blobRes = await ghFetch(`/repos/${encOwner}/${encRepo}/git/blobs`, token, {
        method: 'POST',
        body: JSON.stringify({
          content: encodeUtf8Base64(ch.content || ''),
          encoding: 'base64',
        }),
      });
      const blobData = await parseJsonSafe(blobRes);
      if (!blobRes.ok || typeof blobData.sha !== 'string') {
        res.status(blobRes.status || 500).json({
          error: typeof blobData.message === 'string' ? blobData.message : `Gagal mengunggah blob untuk ${ch.path}`,
        });
        return;
      }
      treeItems.push({
        path: ch.path,
        mode: '100644',
        type: 'blob',
        sha: blobData.sha,
      });
    }

    // 4. Buat tree baru
    const newTreeRes = await ghFetch(`/repos/${encOwner}/${encRepo}/git/trees`, token, {
      method: 'POST',
      body: JSON.stringify({
        base_tree: baseTreeSha,
        tree: treeItems,
      }),
    });
    const newTreeData = await parseJsonSafe(newTreeRes);
    if (!newTreeRes.ok || typeof newTreeData.sha !== 'string') {
      res.status(newTreeRes.status || 500).json({
        error: typeof newTreeData.message === 'string' ? newTreeData.message : 'Gagal membuat git tree baru.',
      });
      return;
    }

    // 5. Buat commit baru
    const newCommitRes = await ghFetch(`/repos/${encOwner}/${encRepo}/git/commits`, token, {
      method: 'POST',
      body: JSON.stringify({
        message: commitMessage,
        tree: newTreeData.sha,
        parents: [latestCommitSha],
      }),
    });
    const newCommitData = await parseJsonSafe(newCommitRes);
    if (!newCommitRes.ok || typeof newCommitData.sha !== 'string') {
      res.status(newCommitRes.status || 500).json({
        error: typeof newCommitData.message === 'string' ? newCommitData.message : 'Gagal membuat commit baru.',
      });
      return;
    }

    // 6. Update ref branch
    const updateRefRes = await ghFetch(`/repos/${encOwner}/${encRepo}/git/refs/heads/${encodedRef}`, token, {
      method: 'PATCH',
      body: JSON.stringify({
        sha: newCommitData.sha,
        force,
      }),
    });
    const updateRefData = await parseJsonSafe(updateRefRes);
    if (!updateRefRes.ok) {
      res.status(updateRefRes.status).json({
        error: typeof updateRefData.message === 'string' ? updateRefData.message : 'Gagal memperbarui branch remote.',
      });
      return;
    }

    // 7. Pastikan SHA file tersinkron dikembalikan
    const syncedFileShas: Record<string, string> = {};
    for (const item of treeItems) {
      if (item.sha) {
        syncedFileShas[item.path] = item.sha;
      }
    }

    res.json({
      success: true,
      commitSha: newCommitData.sha,
      shortSha: String(newCommitData.sha).slice(0, 7),
      treeSha: newTreeData.sha,
      commitUrl: `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commit/${newCommitData.sha}`,
      changedCount: changes.length,
      syncedFileShas,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal melakukan push ke GitHub.' });
  }
});

// ---------------- Static / Vite Middleware ----------------

// Pastikan error atau endpoint /api/* yang tidak dikenal selalu mengembalikan JSON (bukan HTML <!doctype>)
app.use('/api', (req: Request, res: Response) => {
  res.status(404).json({ error: `Endpoint API tidak ditemukan (${req.method} ${req.path}).` });
});

app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  if (req.path.startsWith('/api/')) {
    const status =
      typeof (err as { status?: number })?.status === 'number'
        ? (err as { status: number }).status
        : 500;
    const message =
      status === 413
        ? 'Ukuran payload melebihi batas server (25 MB). Aktifkan Mode Sandbox Ringan atau kurangi file lampiran.'
        : err instanceof Error
        ? err.message
        : 'Terjadi kesalahan internal server.';
    res.status(status).json({ error: message });
    return;
  }
  next(err);
});

async function startServer(): Promise<void> {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build tidak ditemukan. Jalankan npm run build terlebih dahulu.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`KodeSync Studio berjalan di http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Gagal memulai server:', err);
  process.exit(1);
});
