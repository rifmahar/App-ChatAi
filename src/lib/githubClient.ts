import type {
  GitHubBranch,
  GitHubCommit,
  GitHubRepo,
  GitHubSavedAccount,
  GitHubUser,
} from '../types';
import { fetchJsonSafe, mergeAppSessionHeaders } from './httpClient';

export interface GitHubOAuthStatus {
  connected: boolean;
  configured: boolean;
  callbackUrl: string;
  accounts?: GitHubSavedAccount[];
  activeLogin?: string | null;
}

export async function ghGetOAuthStatus(): Promise<GitHubOAuthStatus> {
  try {
    const { ok, data } = await fetchJsonSafe<GitHubOAuthStatus>(
      '/api/auth/status',
      { credentials: 'include' },
      'Gagal memeriksa status OAuth.'
    );
    if (!ok) {
      return {
        connected: false,
        configured: false,
        callbackUrl: `${window.location.origin}/auth/callback`,
        accounts: [],
        activeLogin: null,
      };
    }
    return data;
  } catch {
    return {
      connected: false,
      configured: false,
      callbackUrl: `${window.location.origin}/auth/callback`,
      accounts: [],
      activeLogin: null,
    };
  }
}

export async function ghGetOAuthUrl(loginHint?: string): Promise<string> {
  const qs = loginHint?.trim()
    ? `?login=${encodeURIComponent(loginHint.trim())}`
    : '';
  const { ok, data } = await fetchJsonSafe<{ url?: string; error?: string }>(
    `/api/auth/url${qs}`,
    { credentials: 'include' },
    'Gagal mendapatkan URL login GitHub OAuth.'
  );
  if (!ok || !data.url) {
    throw new Error(data.error || 'Gagal mendapatkan URL login GitHub OAuth.');
  }
  return data.url;
}

export async function ghLogoutOAuth(): Promise<void> {
  await fetch('/api/auth/logout', {
    method: 'POST',
    credentials: 'include',
    headers: mergeAppSessionHeaders(),
  });
}

export async function ghListAccounts(): Promise<{
  accounts: GitHubSavedAccount[];
  activeLogin: string | null;
}> {
  const { ok, data } = await fetchJsonSafe<{
    accounts?: GitHubSavedAccount[];
    activeLogin?: string | null;
    error?: string;
  }>(
    '/api/github/accounts',
    { credentials: 'include' },
    'Gagal memuat daftar akun GitHub.'
  );
  if (!ok) {
    return { accounts: [], activeLogin: null };
  }
  return {
    accounts: data.accounts || [],
    activeLogin: data.activeLogin ?? null,
  };
}

export async function ghSavePatAccount(token: string): Promise<{
  account: GitHubSavedAccount | null;
  accounts: GitHubSavedAccount[];
  activeLogin: string | null;
}> {
  const { ok, data } = await fetchJsonSafe<{
    account?: GitHubSavedAccount | null;
    accounts?: GitHubSavedAccount[];
    activeLogin?: string | null;
    error?: string;
  }>(
    '/api/github/accounts/pat',
    {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    },
    'Gagal menghubungkan akun GitHub dengan token.',
    0
  );
  if (!ok) {
    throw new Error(data.error || 'Gagal menghubungkan akun GitHub dengan token.');
  }
  return {
    account: data.account ?? null,
    accounts: data.accounts || [],
    activeLogin: data.activeLogin ?? null,
  };
}

export async function ghSwitchAccount(login: string): Promise<{
  account: GitHubSavedAccount | null;
  accounts: GitHubSavedAccount[];
  activeLogin: string | null;
}> {
  const { ok, data } = await fetchJsonSafe<{
    account?: GitHubSavedAccount | null;
    accounts?: GitHubSavedAccount[];
    activeLogin?: string | null;
    error?: string;
  }>(
    '/api/github/accounts/switch',
    {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ login }),
    },
    'Gagal mengganti akun GitHub.',
    0
  );
  if (!ok) {
    throw new Error(data.error || 'Gagal mengganti akun GitHub.');
  }
  return {
    account: data.account ?? null,
    accounts: data.accounts || [],
    activeLogin: data.activeLogin ?? null,
  };
}

export async function ghRemoveAccount(login: string): Promise<{
  accounts: GitHubSavedAccount[];
  activeLogin: string | null;
}> {
  const { ok, data } = await fetchJsonSafe<{
    accounts?: GitHubSavedAccount[];
    activeLogin?: string | null;
    error?: string;
  }>(
    `/api/github/accounts/${encodeURIComponent(login)}`,
    {
      method: 'DELETE',
      credentials: 'include',
    },
    'Gagal menghapus akun GitHub.',
    0
  );
  if (!ok) {
    throw new Error(data.error || 'Gagal menghapus akun GitHub.');
  }
  return {
    accounts: data.accounts || [],
    activeLogin: data.activeLogin ?? null,
  };
}

function ghAuthHeaders(token: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }
  return headers;
}

function createHttpError(message: string, status: number): Error & { status: number } {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
}

export async function ghGetUser(token: string): Promise<GitHubUser> {
  const { status, ok, data } = await fetchJsonSafe<GitHubUser & { error?: string }>(
    '/api/github/user',
    {
      headers: ghAuthHeaders(token),
      credentials: 'include',
    },
    'Token GitHub tidak valid.'
  );
  if (!ok) throw createHttpError(data.error || 'Token GitHub tidak valid.', status);
  return data;
}

export async function ghListRepos(token: string): Promise<GitHubRepo[]> {
  const { status, ok, data } = await fetchJsonSafe<{ repos?: GitHubRepo[]; error?: string }>(
    '/api/github/repos',
    {
      headers: ghAuthHeaders(token),
      credentials: 'include',
    },
    'Gagal memuat repositori.'
  );
  if (!ok) throw createHttpError(data.error || 'Gagal memuat repositori.', status);
  return data.repos || [];
}

export async function ghCreateRepo(
  token: string,
  payload: { name: string; description: string; private: boolean }
): Promise<GitHubRepo> {
  const { status, ok, data } = await fetchJsonSafe<{ repo?: GitHubRepo; error?: string }>(
    '/api/github/repos',
    {
      method: 'POST',
      headers: ghAuthHeaders(token),
      credentials: 'include',
      body: JSON.stringify(payload),
    },
    'Gagal membuat repositori.',
    0
  );
  if (!ok || !data.repo) throw createHttpError(data.error || 'Gagal membuat repositori.', status);
  return data.repo;
}

export async function ghListBranches(token: string, owner: string, repo: string): Promise<GitHubBranch[]> {
  const { status, ok, data } = await fetchJsonSafe<{ branches?: GitHubBranch[]; error?: string }>(
    `/api/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches`,
    {
      headers: ghAuthHeaders(token),
      credentials: 'include',
    },
    'Gagal memuat branch.'
  );
  if (!ok) throw createHttpError(data.error || 'Gagal memuat branch.', status);
  return data.branches || [];
}

export async function ghCreateBranch(
  token: string,
  owner: string,
  repo: string,
  name: string,
  fromSha: string
): Promise<GitHubBranch> {
  const { status, ok, data } = await fetchJsonSafe<GitHubBranch & { error?: string }>(
    `/api/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches`,
    {
      method: 'POST',
      headers: ghAuthHeaders(token),
      credentials: 'include',
      body: JSON.stringify({ name, fromSha }),
    },
    'Gagal membuat branch baru.',
    0
  );
  if (!ok) throw createHttpError(data.error || 'Gagal membuat branch baru.', status);
  return { name: data.name, sha: data.sha };
}

export async function ghGetStatus(
  token: string,
  owner: string,
  repo: string,
  branch: string
): Promise<{ headSha: string; commits: GitHubCommit[] }> {
  const encodedBranch = branch.split('/').map(encodeURIComponent).join('/');
  const { status, ok, data } = await fetchJsonSafe<{ headSha?: string; commits?: GitHubCommit[]; error?: string }>(
    `/api/github/status/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodedBranch}`,
    {
      headers: ghAuthHeaders(token),
      credentials: 'include',
    },
    'Gagal memeriksa status remote.'
  );
  if (!ok) throw createHttpError(data.error || 'Gagal memeriksa status remote.', status);
  return { headSha: data.headSha || '', commits: data.commits || [] };
}

export interface PullRepoResponse {
  owner: string;
  repo: string;
  branch: string;
  commitSha: string;
  treeSha: string;
  commitMessage: string;
  commitAuthor: string;
  commitDate: string;
  truncated: boolean;
  skippedCount: number;
  files: Array<{ path: string; content: string; sha: string; size: number }>;
}

export async function ghPullRepo(
  token: string,
  owner: string,
  repo: string,
  branch: string
): Promise<PullRepoResponse> {
  const { status, ok, data } = await fetchJsonSafe<PullRepoResponse & { error?: string }>(
    '/api/github/pull',
    {
      method: 'POST',
      headers: ghAuthHeaders(token),
      credentials: 'include',
      body: JSON.stringify({ owner, repo, branch }),
    },
    'Gagal melakukan pull dari GitHub.'
  );
  if (!ok) throw createHttpError(data.error || 'Gagal melakukan pull dari GitHub.', status);
  return data;
}

export interface PushRepoResponse {
  success: boolean;
  commitSha: string;
  shortSha: string;
  treeSha: string;
  commitUrl: string;
  changedCount: number;
  syncedFileShas: Record<string, string>;
}

export async function ghPushRepo(
  token: string,
  body: {
    owner: string;
    repo: string;
    branch: string;
    baseCommitSha: string;
    commitMessage: string;
    changes: Array<{ path: string; content?: string; action: 'upsert' | 'delete' }>;
    force?: boolean;
  }
): Promise<PushRepoResponse> {
  const { status, ok, data } = await fetchJsonSafe<
    PushRepoResponse & { error?: string; remoteHeadSha?: string }
  >(
    '/api/github/push',
    {
      method: 'POST',
      headers: ghAuthHeaders(token),
      credentials: 'include',
      body: JSON.stringify(body),
    },
    'Gagal melakukan push ke GitHub.',
    0
  );
  if (!ok) {
    const err = new Error(data.error || 'Gagal melakukan push ke GitHub.') as Error & { status?: number };
    err.status = status;
    throw err;
  }
  return data;
}
