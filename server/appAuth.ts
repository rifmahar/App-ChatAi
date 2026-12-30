import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import {
  appendUserToSheet,
  getGlobalSheetsStatus,
  readUsersFromSheet,
  type SheetUserRecord,
} from './sheetsService.ts';

const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 jam
const MAX_SESSIONS = 100;
const LOGIN_WINDOW_MS = 10 * 60 * 1000; // 10 menit
const MAX_FAILED_ATTEMPTS = 8;
const USERNAME_REGEX = /^[a-z0-9._-]{3,32}$/;

export interface PublicAppUser {
  id: string;
  username: string;
  name: string;
  role: 'admin' | 'user';
}

interface AppSessionEntry {
  createdAt: number;
  expiresAt: number;
  user: PublicAppUser;
}

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const globalAuthStore = globalThis as typeof globalThis & {
  __kodesyncAppSessions?: Map<string, AppSessionEntry>;
  __kodesyncLoginRate?: Map<string, RateLimitEntry>;
  __kodesyncLocalUsers?: SheetUserRecord[];
};

const LOCAL_USERS_FILE = path.resolve(process.cwd(), '.data', 'local-users.json');

function loadLocalUsersFromDisk(): SheetUserRecord[] {
  try {
    if (!fs.existsSync(LOCAL_USERS_FILE)) return [];
    const raw = fs.readFileSync(LOCAL_USERS_FILE, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (u): u is SheetUserRecord =>
        Boolean(u) &&
        typeof u === 'object' &&
        typeof (u as SheetUserRecord).id === 'string' &&
        typeof (u as SheetUserRecord).username === 'string' &&
        typeof (u as SheetUserRecord).passwordHash === 'string' &&
        ((u as SheetUserRecord).role === 'admin' || (u as SheetUserRecord).role === 'user')
    );
  } catch {
    return [];
  }
}

function saveLocalUsersToDisk(users: SheetUserRecord[]): void {
  try {
    const dir = path.dirname(LOCAL_USERS_FILE);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(LOCAL_USERS_FILE, JSON.stringify(users, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
  } catch {
    // Tetap berjalan dengan state memori bila filesystem bersifat read-only
  }
}

const appSessions = (globalAuthStore.__kodesyncAppSessions ??= new Map());
const loginRateMap = (globalAuthStore.__kodesyncLoginRate ??= new Map());
const localUsers = (globalAuthStore.__kodesyncLocalUsers ??= loadLocalUsersFromDisk());

export function getEnvAdminPassword(): string {
  return (process.env['APP_ADMIN_PASSWORD'] || '').trim();
}

export function getAuthStorageType(): 'sheets' | 'local' {
  return getGlobalSheetsStatus().configured ? 'sheets' : 'local';
}

export function normalizeUsername(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase();
}

export function isValidUsername(username: string): boolean {
  return USERNAME_REGEX.test(username);
}

export function encodePasswordHash(password: string): string {
  const saltHex = crypto.randomBytes(16).toString('hex');
  const hashHex = crypto.scryptSync(password, saltHex, 64).toString('hex');
  return `scrypt$${saltHex}$${hashHex}`;
}

export function verifyEncodedPassword(password: string, storedHash: string): boolean {
  const trimmed = storedHash.trim();
  const parts = trimmed.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, saltHex, hashHex] = parts;
  if (!saltHex || !hashHex || !/^[a-f0-9]+$/i.test(hashHex)) return false;
  const derived = crypto.scryptSync(password, saltHex, 64);
  const expected = Buffer.from(hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function verifyEnvPassword(candidate: string, envPass: string): boolean {
  const salt = 'kodesync-env-compare-v1';
  const a = crypto.scryptSync(candidate, salt, 64);
  const b = crypto.scryptSync(envPass, salt, 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function getAuthStatusSummary(token: string): Promise<{
  authenticated: boolean;
  storage: 'sheets' | 'local';
  hasUsers: boolean;
  user: PublicAppUser | null;
  sheetError?: string;
}> {
  const storage = getAuthStorageType();
  const session = getAppSession(token);
  let hasUsers = localUsers.length > 0 || Boolean(getEnvAdminPassword());
  let sheetError: string | undefined;
  if (storage === 'sheets') {
    try {
      const sheetUsers = await readUsersFromSheet();
      hasUsers = sheetUsers.length > 0 || Boolean(getEnvAdminPassword());
    } catch (err) {
      // Tetap responsif dan tampilkan penyebab gagal akses Sheet ke admin
      hasUsers = Boolean(getEnvAdminPassword());
      sheetError =
        (err instanceof Error ? err.message : 'Gagal membaca tab Users Google Sheets.').slice(
          0,
          260
        );
    }
  }
  return {
    authenticated: Boolean(session),
    storage,
    hasUsers,
    user: session?.user || null,
    ...(sheetError ? { sheetError } : {}),
  };
}

export async function registerUserAccount(params: {
  username: string;
  name?: string;
  password: string;
  confirmPassword: string;
}): Promise<{ ok: true; user: PublicAppUser; storage: 'sheets' | 'local' } | { ok: false; status: number; error: string }> {
  const username = normalizeUsername(params.username);
  if (!isValidUsername(username)) {
    return {
      ok: false,
      status: 400,
      error: 'Username 3–32 karakter (huruf kecil, angka, titik, strip, atau garis bawah).',
    };
  }
  if (!params.password || params.password.length < 6) {
    return {
      ok: false,
      status: 400,
      error: 'Password minimal harus 6 karakter.',
    };
  }
  if (params.password !== params.confirmPassword) {
    return {
      ok: false,
      status: 400,
      error: 'Konfirmasi password tidak cocok.',
    };
  }

  const displayName = (params.name || '').trim().slice(0, 80) || username;
  const storage = getAuthStorageType();
  const passwordHash = encodePasswordHash(params.password);
  const nowIso = new Date().toISOString();

  if (storage === 'sheets') {
    let existingUsers: SheetUserRecord[];
    try {
      existingUsers = await readUsersFromSheet();
    } catch (err) {
      return {
        ok: false,
        status: 400,
        error:
          err instanceof Error
            ? err.message
            : 'Gagal mengakses tab Users di Google Sheets.',
      };
    }

    if (existingUsers.some((u) => u.username === username)) {
      return {
        ok: false,
        status: 409,
        error: `Username "${username}" sudah terdaftar.`,
      };
    }

    const newUser: SheetUserRecord = {
      id: `usr-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      username,
      name: displayName,
      passwordHash,
      role: existingUsers.length === 0 ? 'admin' : 'user',
      createdAt: nowIso,
    };

    try {
      await appendUserToSheet(newUser);
    } catch (err) {
      return {
        ok: false,
        status: 400,
        error:
          err instanceof Error
            ? err.message
            : 'Gagal menyimpan akun ke tab Users Google Sheets.',
      };
    }

    return {
      ok: true,
      storage: 'sheets',
      user: {
        id: newUser.id,
        username: newUser.username,
        name: newUser.name,
        role: newUser.role,
      },
    };
  }

  // Fallback memori lokal bila Google Sheets global belum dikonfigurasi
  if (localUsers.some((u) => u.username === username)) {
    return {
      ok: false,
      status: 409,
      error: `Username "${username}" sudah terdaftar.`,
    };
  }

  const newUser: SheetUserRecord = {
    id: `usr-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    username,
    name: displayName,
    passwordHash,
    role: localUsers.length === 0 ? 'admin' : 'user',
    createdAt: nowIso,
  };
  localUsers.push(newUser);
  saveLocalUsersToDisk(localUsers);

  return {
    ok: true,
    storage: 'local',
    user: {
      id: newUser.id,
      username: newUser.username,
      name: newUser.name,
      role: newUser.role,
    },
  };
}

export async function authenticateUserAccount(
  rawUsername: string,
  password: string
): Promise<{ ok: true; user: PublicAppUser; storage: 'sheets' | 'local' } | { ok: false; status: number; error: string }> {
  const username = normalizeUsername(rawUsername);
  if (!password) {
    return { ok: false, status: 400, error: 'Masukkan password terlebih dahulu.' };
  }

  const storage = getAuthStorageType();
  const envPass = getEnvAdminPassword();

  // Cari di Google Sheets (bila aktif)
  if (storage === 'sheets') {
    let sheetUsers: SheetUserRecord[] = [];
    try {
      sheetUsers = await readUsersFromSheet();
    } catch (err) {
      // Jika Sheet gagal diakses tetapi APP_ADMIN_PASSWORD cocok untuk admin, tetap izinkan masuk
      if (envPass && (!username || username === 'admin') && verifyEnvPassword(password, envPass)) {
        return {
          ok: true,
          storage: 'sheets',
          user: { id: 'env-admin', username: 'admin', name: 'Admin', role: 'admin' },
        };
      }
      return {
        ok: false,
        status: 400,
        error:
          err instanceof Error
            ? err.message
            : 'Gagal membaca data akun dari Google Sheets.',
      };
    }

    if (username) {
      const matched = sheetUsers.find((u) => u.username === username);
      if (matched && verifyEncodedPassword(password, matched.passwordHash)) {
        return {
          ok: true,
          storage: 'sheets',
          user: {
            id: matched.id,
            username: matched.username,
            name: matched.name,
            role: matched.role,
          },
        };
      }
    }

    // Fallback opsional ke APP_ADMIN_PASSWORD untuk username 'admin'
    if (envPass && (!username || username === 'admin') && verifyEnvPassword(password, envPass)) {
      return {
        ok: true,
        storage: 'sheets',
        user: { id: 'env-admin', username: 'admin', name: 'Admin', role: 'admin' },
      };
    }

    return { ok: false, status: 401, error: 'Username atau password salah.' };
  }

  // Fallback memori lokal bila Google Sheets belum dikonfigurasi
  if (username) {
    const matched = localUsers.find((u) => u.username === username);
    if (matched && verifyEncodedPassword(password, matched.passwordHash)) {
      return {
        ok: true,
        storage: 'local',
        user: {
          id: matched.id,
          username: matched.username,
          name: matched.name,
          role: matched.role,
        },
      };
    }
  }

  if (envPass && (!username || username === 'admin') && verifyEnvPassword(password, envPass)) {
    return {
      ok: true,
      storage: 'local',
      user: { id: 'env-admin', username: 'admin', name: 'Admin', role: 'admin' },
    };
  }

  return { ok: false, status: 401, error: 'Username atau password salah.' };
}

export function createAppSession(user: PublicAppUser): { token: string; expiresAt: number } {
  const now = Date.now();
  for (const [tok, entry] of appSessions.entries()) {
    if (entry.expiresAt <= now) appSessions.delete(tok);
  }
  while (appSessions.size >= MAX_SESSIONS) {
    const oldestKey = appSessions.keys().next().value;
    if (!oldestKey) break;
    appSessions.delete(oldestKey);
  }
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = now + SESSION_TTL_MS;
  appSessions.set(token, {
    createdAt: now,
    expiresAt,
    user,
  });
  return { token, expiresAt };
}

export function extractAppSessionToken(req: Request): string {
  const customHeader = req.headers['x-app-session'];
  if (typeof customHeader === 'string' && customHeader.trim()) {
    return customHeader.trim();
  }
  return '';
}

export function getAppSession(token: string): AppSessionEntry | null {
  if (!token) return null;
  const entry = appSessions.get(token);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    appSessions.delete(token);
    return null;
  }
  return entry;
}

export function isValidAppSession(token: string): boolean {
  return Boolean(getAppSession(token));
}

export function revokeAppSession(token: string): void {
  if (token) appSessions.delete(token);
}

export function checkLoginRateLimit(ipKey: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const existing = loginRateMap.get(ipKey);
  if (!existing || existing.resetAt <= now) {
    return { allowed: true };
  }
  if (existing.count >= MAX_FAILED_ATTEMPTS) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }
  return { allowed: true };
}

export function recordFailedLogin(ipKey: string): void {
  const now = Date.now();
  const existing = loginRateMap.get(ipKey);
  if (!existing || existing.resetAt <= now) {
    loginRateMap.set(ipKey, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    return;
  }
  existing.count += 1;
}

export function clearLoginRateLimit(ipKey: string): void {
  loginRateMap.delete(ipKey);
}

export function requireAppAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractAppSessionToken(req);
  if (!isValidAppSession(token)) {
    res.status(401).json({
      error: 'Sesi login diperlukan atau sudah berakhir. Silakan masuk kembali.',
      code: 'APP_AUTH_REQUIRED',
    });
    return;
  }
  next();
}

export function requireAdminRole(req: Request, res: Response, next: NextFunction): void {
  const token = extractAppSessionToken(req);
  const session = getAppSession(token);
  if (!session) {
    res.status(401).json({
      error: 'Sesi login diperlukan atau sudah berakhir. Silakan masuk kembali.',
      code: 'APP_AUTH_REQUIRED',
    });
    return;
  }
  if (session.user.role !== 'admin') {
    res.status(403).json({
      error: 'Akses khusus Admin. Akun User hanya dapat memilih dan memakai provider yang sudah diatur Admin.',
      code: 'ADMIN_ROLE_REQUIRED',
    });
    return;
  }
  next();
}
