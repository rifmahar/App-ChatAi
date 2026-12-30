import {
  clearAppSessionToken,
  fetchJsonSafe,
  mergeAppSessionHeaders,
  setAppSessionToken,
} from './httpClient';

export type AppAuthStorage = 'sheets' | 'local';

export interface AppUser {
  id: string;
  username: string;
  name: string;
  role: 'admin' | 'user';
}

export interface AppAuthStatus {
  authenticated: boolean;
  storage: AppAuthStorage;
  hasUsers: boolean;
  user: AppUser | null;
  sheetError?: string;
}

export async function appAuthGetStatus(): Promise<AppAuthStatus> {
  const { ok, status, data } = await fetchJsonSafe<AppAuthStatus & { error?: string }>(
    '/api/app-auth/status',
    undefined,
    'Gagal memeriksa status login aplikasi.'
  );
  if (!ok) {
    throw new Error(
      data?.error || `Gagal memeriksa status server (${status}).`
    );
  }
  return data;
}

export async function appAuthRegister(
  username: string,
  name: string,
  password: string,
  confirmPassword: string
): Promise<{ token: string; storage: AppAuthStorage; user: AppUser; expiresAt: number }> {
  const { ok, data } = await fetchJsonSafe<{
    token?: string;
    storage?: AppAuthStorage;
    user?: AppUser;
    expiresAt?: number;
    error?: string;
  }>(
    '/api/app-auth/register',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, name, password, confirmPassword }),
    },
    'Gagal mendaftarkan akun.',
    0
  );
  if (!ok || !data.token || !data.user) {
    throw new Error(data.error || 'Gagal mendaftarkan akun.');
  }
  setAppSessionToken(data.token);
  return {
    token: data.token,
    storage: data.storage || 'local',
    user: data.user,
    expiresAt: data.expiresAt || Date.now(),
  };
}

export async function appAuthLogin(
  username: string,
  password: string
): Promise<{ token: string; storage: AppAuthStorage; user: AppUser; expiresAt: number }> {
  const { ok, data } = await fetchJsonSafe<{
    token?: string;
    storage?: AppAuthStorage;
    user?: AppUser;
    expiresAt?: number;
    error?: string;
  }>(
    '/api/app-auth/login',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    },
    'Login gagal.',
    0
  );
  if (!ok || !data.token || !data.user) {
    throw new Error(data.error || 'Username atau password salah.');
  }
  setAppSessionToken(data.token);
  return {
    token: data.token,
    storage: data.storage || 'local',
    user: data.user,
    expiresAt: data.expiresAt || Date.now(),
  };
}

export async function appAuthLogout(): Promise<void> {
  try {
    await fetch('/api/app-auth/logout', {
      method: 'POST',
      headers: mergeAppSessionHeaders(),
    });
  } catch {
    // Tetap bersihkan token lokal
  } finally {
    clearAppSessionToken();
  }
}
