import crypto from 'node:crypto';
import type { CookieOptions, Express, Request, Response } from 'express';
import {
  encodeUtf8Base64,
  parseJsonSafe,
  runWithConcurrency,
} from '../httpUtils.ts';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteSessionToken,
  getActiveSessionAccount,
  getLinkedGithubSessionId,
  getRedirectUri,
  getSessionEntry,
  getSessionToken,
  isAllowedRequestOrigin,
  linkGithubSessionToAppSession,
  listPublicSessionAccounts,
  parseCookieHeader,
  removeSessionAccount,
  renderOAuthCallbackHtml,
  resolveSessionIdFromRequest,
  switchSessionAccount,
  unlinkGithubSessionFromAppSession,
  upsertSessionAccount,
} from '../oauthHelpers.ts';

const GITHUB_OAUTH_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const GITHUB_OAUTH_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const GITHUB_OAUTH_SCOPE = 'repo read:user';
const GITHUB_API_BASE = 'https://api.github.com';

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/',
} as CookieOptions;

const STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/callback',
} as CookieOptions;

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
  const cookieSid = cookies[SESSION_COOKIE_NAME];
  const sid = resolveSessionIdFromRequest(req);
  const viaCookie = Boolean(cookieSid && sid === cookieSid);
  const account = getActiveSessionAccount(sid);
  if (account) {
    // Jika token OAuth punya waktu kedaluwarsa dan sudah habis, perbarui otomatis memakai refresh_token
    if (
      account.tokenExpiresAt &&
      account.tokenExpiresAt <= Date.now() &&
      account.refreshToken &&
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
            refresh_token: account.refreshToken,
          }),
        });
        const refreshData = (await parseJsonSafe(refreshResp)) as {
          access_token?: string;
          refresh_token?: string;
          expires_in?: number;
        };
        if (refreshResp.ok && refreshData.access_token && sid) {
          upsertSessionAccount(sid, {
            ...account,
            accessToken: refreshData.access_token,
            refreshToken: refreshData.refresh_token || account.refreshToken,
            expiresInSeconds: refreshData.expires_in,
          });
          return { token: refreshData.access_token, viaCookie };
        }
      } catch {
        // Fallback ke token lama bila gagal refresh
      }
    }
    return { token: account.accessToken, viaCookie };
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

export function mountGitHubOAuthCallbackRoute(app: Express): void {
  app.get(['/auth/callback', '/auth/callback/'], async (req: Request, res: Response) => {
    const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
    const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
    const cookies = parseCookieHeader(req);
    const stateNonce = cookies[STATE_COOKIE_NAME];

    res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

    const stateCheck = consumeOAuthState(state, stateNonce);
    if (error || !code || !stateCheck.valid) {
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

      const userResp = await ghFetch('/user', tokenData.access_token);
      const userData = await parseJsonSafe(userResp);
      if (!userResp.ok || typeof userData.login !== 'string') {
        throw new Error('Gagal membaca profil akun GitHub setelah login.');
      }

      const existingSid = cookies[SESSION_COOKIE_NAME];
      const linkedSid = stateCheck.appSessionHash
        ? getLinkedGithubSessionId(stateCheck.appSessionHash, true)
        : undefined;
      const sessionId =
        existingSid && getSessionEntry(existingSid)
          ? existingSid
          : linkedSid || crypto.randomBytes(32).toString('hex');

      upsertSessionAccount(sessionId, {
        login: userData.login,
        name:
          typeof userData.name === 'string' && userData.name.trim()
            ? userData.name
            : userData.login,
        avatarUrl: typeof userData.avatar_url === 'string' ? userData.avatar_url : '',
        htmlUrl: typeof userData.html_url === 'string' ? userData.html_url : '',
        scopes: userResp.headers.get('x-oauth-scopes') || GITHUB_OAUTH_SCOPE,
        authMode: 'oauth',
        accessToken: tokenData.access_token,
        refreshToken: tokenData.refresh_token,
        expiresInSeconds: tokenData.expires_in,
      });

      if (stateCheck.appSessionHash) {
        linkGithubSessionToAppSession(stateCheck.appSessionHash, sessionId, true);
      }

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
}

export function mountGitHubApiRoutes(app: Express): void {
  // ---------------- GitHub OAuth 2.0 & Multi-Account Routes ----------------

  app.get('/api/auth/url', (req: Request, res: Response) => {
    const clientId = process.env['GITHUB_CLIENT_ID']?.trim();
    const clientSecret = process.env['GITHUB_CLIENT_SECRET']?.trim();
    if (!clientId || !clientSecret) {
      res.status(500).json({
        error: 'GITHUB_CLIENT_ID dan GITHUB_CLIENT_SECRET belum diatur di Settings > Secrets.',
      });
      return;
    }

    const appSessionHeader = req.headers['x-app-session'];
    const appSessionToken =
      typeof appSessionHeader === 'string' ? appSessionHeader : undefined;
    const { state, nonce } = createOAuthState(appSessionToken);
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
    const rawLogin = typeof req.query['login'] === 'string' ? req.query['login'].trim() : '';
    if (rawLogin && /^[A-Za-z0-9-]+$/.test(rawLogin)) {
      params.set('login', rawLogin);
    }
    res.json({ url: `${GITHUB_OAUTH_AUTHORIZE_URL}?${params.toString()}` });
  });

  app.get('/api/auth/status', (req: Request, res: Response) => {
    const sid = resolveSessionIdFromRequest(req);
    const configured = Boolean(
      process.env['GITHUB_CLIENT_ID']?.trim() && process.env['GITHUB_CLIENT_SECRET']?.trim()
    );
    const entry = getSessionEntry(sid);
    res.json({
      connected: Boolean(getSessionToken(sid)),
      configured,
      callbackUrl: getRedirectUri('/auth/callback'),
      accounts: listPublicSessionAccounts(sid),
      activeLogin: entry?.activeAccountLogin ?? null,
    });
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    if (!isAllowedRequestOrigin(req)) {
      res.status(403).json({ error: 'Origin permintaan tidak diizinkan.' });
      return;
    }
    const cookies = parseCookieHeader(req);
    const cookieSid = cookies[SESSION_COOKIE_NAME];
    const resolvedSid = resolveSessionIdFromRequest(req);
    if (cookieSid) deleteSessionToken(cookieSid);
    if (resolvedSid && resolvedSid !== cookieSid) deleteSessionToken(resolvedSid);
    const appHeader = req.headers['x-app-session'];
    if (typeof appHeader === 'string') unlinkGithubSessionFromAppSession(appHeader);
    res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
    res.json({ ok: true });
  });

  // Daftar akun GitHub tersimpan di sesi server (tanpa membocorkan token)
  app.get('/api/github/accounts', (req: Request, res: Response) => {
    const sid = resolveSessionIdFromRequest(req);
    const entry = getSessionEntry(sid);
    res.json({
      accounts: listPublicSessionAccounts(sid),
      activeLogin: entry?.activeAccountLogin ?? null,
    });
  });

  // Tambah atau perbarui akun GitHub menggunakan PAT ke brankas sesi HttpOnly server
  app.post('/api/github/accounts/pat', async (req: Request, res: Response) => {
    if (!isAllowedRequestOrigin(req)) {
      res.status(403).json({ error: 'Origin permintaan tidak diizinkan.' });
      return;
    }
    const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!rawToken) {
      res.status(400).json({ error: 'Personal Access Token wajib diisi.' });
      return;
    }

    try {
      const upstream = await ghFetch('/user', rawToken);
      const data = await parseJsonSafe(upstream);
      if (!upstream.ok || typeof data.login !== 'string') {
        res.status(upstream.status === 401 ? 401 : 400).json({
          error:
            typeof data.message === 'string'
              ? data.message
              : 'Token GitHub tidak valid atau kedaluwarsa.',
        });
        return;
      }

      const verifiedLogin = data.login;
      const existingSid = resolveSessionIdFromRequest(req);
      const sessionId =
        existingSid && getSessionEntry(existingSid)
          ? existingSid
          : crypto.randomBytes(32).toString('hex');

      const scopes = upstream.headers.get('x-oauth-scopes') || '';
      const entry = upsertSessionAccount(sessionId, {
        login: verifiedLogin,
        name:
          typeof data.name === 'string' && data.name.trim() ? data.name : verifiedLogin,
        avatarUrl: typeof data.avatar_url === 'string' ? data.avatar_url : '',
        htmlUrl: typeof data.html_url === 'string' ? data.html_url : '',
        scopes,
        authMode: 'pat',
        accessToken: rawToken,
      });

      const appHeader = req.headers['x-app-session'];
      if (typeof appHeader === 'string' && appHeader.trim()) {
        linkGithubSessionToAppSession(appHeader, sessionId);
      }

      res.cookie(SESSION_COOKIE_NAME, sessionId, {
        ...BASE_COOKIE_OPTIONS,
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });

      const saved = listPublicSessionAccounts(sessionId);
      const activeAccount =
        saved.find((a) => a.login.toLowerCase() === verifiedLogin.toLowerCase()) || null;
      res.json({
        account: activeAccount,
        accounts: saved,
        activeLogin: entry.activeAccountLogin,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal memverifikasi token GitHub.',
      });
    }
  });

  // Ganti akun GitHub aktif sekali klik di sesi server
  app.post('/api/github/accounts/switch', (req: Request, res: Response) => {
    if (!isAllowedRequestOrigin(req)) {
      res.status(403).json({ error: 'Origin permintaan tidak diizinkan.' });
      return;
    }
    const login = typeof req.body?.login === 'string' ? req.body.login.trim() : '';
    if (!login) {
      res.status(400).json({ error: 'Username akun GitHub wajib diisi.' });
      return;
    }

    const sid = resolveSessionIdFromRequest(req);
    const switched = switchSessionAccount(sid, login);
    if (!switched) {
      res.status(404).json({
        error: `Sesi akun @${login} tidak ditemukan di server. Silakan hubungkan kembali.`,
      });
      return;
    }

    const accounts = listPublicSessionAccounts(sid);
    const activeAccount =
      accounts.find((a) => a.login.toLowerCase() === switched.login.toLowerCase()) || null;
    res.json({
      account: activeAccount,
      accounts,
      activeLogin: switched.login,
    });
  });

  // Hapus satu akun dari daftar akun terhubung
  app.delete('/api/github/accounts/:login', (req: Request, res: Response) => {
    if (!isAllowedRequestOrigin(req)) {
      res.status(403).json({ error: 'Origin permintaan tidak diizinkan.' });
      return;
    }
    const login = typeof req.params.login === 'string' ? req.params.login.trim() : '';
    if (!login) {
      res.status(400).json({ error: 'Username akun tidak valid.' });
      return;
    }

    const sid = resolveSessionIdFromRequest(req);
    const { remaining, activeLogin } = removeSessionAccount(sid, login);
    if (remaining.length === 0) {
      const appHeader = req.headers['x-app-session'];
      if (typeof appHeader === 'string') unlinkGithubSessionFromAppSession(appHeader);
      res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
    }
    res.json({
      accounts: remaining,
      activeLogin,
    });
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
}
