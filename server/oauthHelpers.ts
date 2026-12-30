import crypto from 'node:crypto';
import type { Request } from 'express';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_SESSIONS = 5000;
const MAX_ACCOUNTS_PER_SESSION = 15;

interface PendingStateEntry {
  nonceHash: string;
  appSessionHash?: string;
  expiresAt: number;
}

export interface GitHubAccountSession {
  login: string;
  name: string;
  avatarUrl: string;
  htmlUrl: string;
  scopes: string;
  authMode: 'oauth' | 'pat';
  accessToken: string;
  refreshToken?: string;
  tokenExpiresAt?: number;
  addedAt: number;
}

export interface SessionEntry {
  accounts: Record<string, GitHubAccountSession>;
  activeAccountLogin: string | null;
  expiresAt: number;
}

export interface PublicGitHubAccount {
  login: string;
  name: string;
  avatarUrl: string;
  htmlUrl: string;
  scopes: string;
  authMode: 'oauth' | 'pat';
  addedAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __oauthPendingStates?: Map<string, PendingStateEntry>;
  __oauthSessions?: Map<string, SessionEntry>;
  __oauthAppSessionLinks?: Map<string, string>;
};

const pendingStates = (globalStore.__oauthPendingStates ??= new Map());
const sessions = (globalStore.__oauthSessions ??= new Map());
const appSessionLinks = (globalStore.__oauthAppSessionLinks ??= new Map());

export const STATE_COOKIE_NAME = 'oauth_state_nonce';
export const SESSION_COOKIE_NAME = 'oauth_session';

export function getAppUrl(): string {
  const raw = (process.env['APP_URL'] || '').trim().replace(/\/+$/, '');
  if (raw.startsWith('http://') || raw.startsWith('https://')) {
    try {
      new URL(raw);
      return raw;
    } catch {
      // Fallback below
    }
  }
  return 'http://localhost:3000';
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(req: Request): boolean {
  const originHeader = req.headers.origin;
  if (!originHeader || typeof originHeader !== 'string') return false;
  if (originHeader === getExpectedOrigin()) return true;
  try {
    const parsedOrigin = new URL(originHeader);
    const forwardedHost = req.headers['x-forwarded-host'];
    const rawHost =
      (Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost) ||
      req.headers.host;
    if (!rawHost) return false;
    const hostCandidate = rawHost.split(',')[0].trim();
    const forwardedProto = req.headers['x-forwarded-proto'];
    const protoCandidate = (
      (Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto) ||
      req.protocol ||
      'https'
    )
      .split(',')[0]
      .trim();
    return (
      parsedOrigin.host === hostCandidate &&
      parsedOrigin.protocol === `${protoCandidate}:`
    );
  } catch {
    return false;
  }
}

export function getRedirectUri(callbackPath = '/auth/callback'): string {
  return `${getAppUrl()}${callbackPath}`;
}

export function parseCookieHeader(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function hashAppSessionToken(appSessionToken: string | undefined): string | undefined {
  const trimmed = typeof appSessionToken === 'string' ? appSessionToken.trim() : '';
  return trimmed ? sha256Hex(trimmed) : undefined;
}

export function createOAuthState(appSessionToken?: string): { state: string; nonce: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    appSessionHash: hashAppSessionToken(appSessionToken),
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): { valid: boolean; appSessionHash?: string } {
  if (!incomingState || !cookieNonce) return { valid: false };
  const entry = pendingStates.get(incomingState);
  if (!entry) return { valid: false };
  pendingStates.delete(incomingState); // Single-use
  if (entry.expiresAt <= Date.now()) return { valid: false };

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  const valid =
    expectedBuf.length === actualBuf.length &&
    crypto.timingSafeEqual(expectedBuf, actualBuf);
  return valid ? { valid: true, appSessionHash: entry.appSessionHash } : { valid: false };
}

function cleanupSessions(now: number): void {
  for (const [key, entry] of sessions.entries()) {
    if (entry.expiresAt <= now) sessions.delete(key);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (!oldestKey) break;
    sessions.delete(oldestKey);
  }
}

export function getSessionEntry(sessionId: string | undefined): SessionEntry | null {
  if (!sessionId) return null;
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return entry;
}

export function upsertSessionAccount(
  sessionId: string,
  account: Omit<GitHubAccountSession, 'tokenExpiresAt' | 'addedAt'> & {
    expiresInSeconds?: number;
    addedAt?: number;
  }
): SessionEntry {
  const now = Date.now();
  cleanupSessions(now);

  const existing = getSessionEntry(sessionId);
  const accounts: Record<string, GitHubAccountSession> = existing
    ? { ...existing.accounts }
    : {};

  const key = account.login.toLowerCase();
  if (!accounts[key] && Object.keys(accounts).length >= MAX_ACCOUNTS_PER_SESSION) {
    const oldest = Object.values(accounts).sort((a, b) => a.addedAt - b.addedAt)[0];
    if (oldest) {
      delete accounts[oldest.login.toLowerCase()];
    }
  }

  accounts[key] = {
    login: account.login,
    name: account.name,
    avatarUrl: account.avatarUrl,
    htmlUrl: account.htmlUrl,
    scopes: account.scopes,
    authMode: account.authMode,
    accessToken: account.accessToken,
    refreshToken: account.refreshToken,
    tokenExpiresAt:
      typeof account.expiresInSeconds === 'number' && account.expiresInSeconds > 0
        ? now + account.expiresInSeconds * 1000 - 60_000
        : undefined,
    addedAt: account.addedAt ?? accounts[key]?.addedAt ?? now,
  };

  const entry: SessionEntry = {
    accounts,
    activeAccountLogin: account.login,
    expiresAt: now + SESSION_TTL_MS,
  };
  sessions.set(sessionId, entry);
  return entry;
}

export function getActiveSessionAccount(
  sessionId: string | undefined
): GitHubAccountSession | null {
  const entry = getSessionEntry(sessionId);
  if (!entry) return null;
  const activeKey = entry.activeAccountLogin?.toLowerCase();
  if (activeKey && entry.accounts[activeKey]) {
    return entry.accounts[activeKey];
  }
  const first = Object.values(entry.accounts)[0] || null;
  if (first) {
    entry.activeAccountLogin = first.login;
  }
  return first;
}

export function switchSessionAccount(
  sessionId: string | undefined,
  login: string
): GitHubAccountSession | null {
  const entry = getSessionEntry(sessionId);
  if (!entry) return null;
  const target = entry.accounts[login.trim().toLowerCase()];
  if (!target) return null;
  entry.activeAccountLogin = target.login;
  entry.expiresAt = Date.now() + SESSION_TTL_MS;
  return target;
}

export function removeSessionAccount(
  sessionId: string | undefined,
  login: string
): { remaining: PublicGitHubAccount[]; activeLogin: string | null } {
  const entry = getSessionEntry(sessionId);
  if (!entry) return { remaining: [], activeLogin: null };
  const targetKey = login.trim().toLowerCase();
  delete entry.accounts[targetKey];

  const remainingAccounts = Object.values(entry.accounts).sort((a, b) => a.addedAt - b.addedAt);
  if (remainingAccounts.length === 0) {
    if (sessionId) sessions.delete(sessionId);
    return { remaining: [], activeLogin: null };
  }

  if (!entry.activeAccountLogin || entry.activeAccountLogin.toLowerCase() === targetKey) {
    entry.activeAccountLogin = remainingAccounts[0].login;
  }

  return {
    remaining: listPublicSessionAccounts(sessionId),
    activeLogin: entry.activeAccountLogin,
  };
}

export function listPublicSessionAccounts(
  sessionId: string | undefined
): PublicGitHubAccount[] {
  const entry = getSessionEntry(sessionId);
  if (!entry) return [];
  return Object.values(entry.accounts)
    .sort((a, b) => a.addedAt - b.addedAt)
    .map(({ login, name, avatarUrl, htmlUrl, scopes, authMode, addedAt }) => ({
      login,
      name,
      avatarUrl,
      htmlUrl,
      scopes,
      authMode,
      addedAt,
    }));
}

export function linkGithubSessionToAppSession(
  appSessionTokenOrHash: string | undefined,
  githubSessionId: string,
  isAlreadyHashed = false
): void {
  const hash = isAlreadyHashed
    ? appSessionTokenOrHash
    : hashAppSessionToken(appSessionTokenOrHash);
  if (!hash || !githubSessionId) return;
  while (appSessionLinks.size >= MAX_SESSIONS) {
    const oldestKey = appSessionLinks.keys().next().value;
    if (!oldestKey) break;
    appSessionLinks.delete(oldestKey);
  }
  appSessionLinks.set(hash, githubSessionId);
}

export function getLinkedGithubSessionId(
  appSessionTokenOrHash: string | undefined,
  isAlreadyHashed = false
): string | undefined {
  const hash = isAlreadyHashed
    ? appSessionTokenOrHash
    : hashAppSessionToken(appSessionTokenOrHash);
  if (!hash) return undefined;
  const sid = appSessionLinks.get(hash);
  if (!sid) return undefined;
  if (!getSessionEntry(sid)) {
    appSessionLinks.delete(hash);
    return undefined;
  }
  return sid;
}

export function unlinkGithubSessionFromAppSession(
  appSessionToken: string | undefined
): void {
  const hash = hashAppSessionToken(appSessionToken);
  if (hash) appSessionLinks.delete(hash);
}

export function resolveSessionIdFromRequest(req: Request): string | undefined {
  const cookies = parseCookieHeader(req);
  const cookieSid = cookies[SESSION_COOKIE_NAME];
  if (cookieSid && getSessionEntry(cookieSid)) {
    return cookieSid;
  }
  const appHeader = req.headers['x-app-session'];
  if (typeof appHeader === 'string' && appHeader.trim()) {
    const linkedSid = getLinkedGithubSessionId(appHeader);
    if (linkedSid) return linkedSid;
  }
  return undefined;
}

export function getSessionToken(sessionId: string | undefined): string | null {
  return getActiveSessionAccount(sessionId)?.accessToken ?? null;
}

export function deleteSessionToken(sessionId: string | undefined): void {
  if (!sessionId) return;
  sessions.delete(sessionId);
  for (const [hash, linkedSid] of appSessionLinks.entries()) {
    if (linkedSid === sessionId) {
      appSessionLinks.delete(hash);
    }
  }
}

export function renderOAuthCallbackHtml(
  success: boolean,
  errorMessage?: string
): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Autentikasi GitHub gagal' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Login GitHub berhasil. Jendela ini akan tertutup otomatis.'
    : 'Login GitHub gagal. Anda dapat menutup jendela ini dan mencoba lagi.';

  return `<!doctype html>
<html lang="id">
  <head><meta charset="utf-8" /><title>OAuth Callback</title></head>
  <body style="font-family: system-ui, sans-serif; padding: 24px; color: #0f172a;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
