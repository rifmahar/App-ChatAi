/**
 * useGitHubSync — mengelola autentikasi GitHub (OAuth popup & PAT cadangan),
 * pemilihan repositori/branch, Pull, Push, pembuatan repo/branch, dan draf pesan commit AI.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ConnectedRepoState,
  FileChangeSummary,
  GitHubBranch,
  GitHubCommit,
  GitHubRepo,
  GitHubSavedAccount,
  GitHubUser,
  OpenRouterConfig,
  WorkspaceFile,
} from '../types';
import {
  ghCreateBranch,
  ghCreateRepo,
  ghGetOAuthStatus,
  ghGetOAuthUrl,
  ghGetStatus,
  ghGetUser,
  ghListAccounts,
  ghListBranches,
  ghListRepos,
  ghLogoutOAuth,
  ghPullRepo,
  ghPushRepo,
  ghRemoveAccount,
  ghSavePatAccount,
  ghSwitchAccount,
  sendOpenRouterPayload,
} from '../lib/api';
import type { PushToastFn } from './useToasts';

export interface UseGitHubSyncOptions {
  appAuthenticated: boolean;
  config: OpenRouterConfig;
  activeProviderId: string;
  activeConfigHasAuth: boolean;
  /** Konteks dari Laporan Review Asisten Koding (workSummary + impactSummary) — opsional. */
  assistantReviewSummary?: string | null;
  changes: FileChangeSummary[];
  files: WorkspaceFile[];
  applyPulledWorkspace: (pulledFiles: WorkspaceFile[], defaultPick: string | null) => void;
  markWorkspacePushed: (syncedFileShas: Record<string, string>) => void;
  onAfterPull: () => void;
  pushToast: PushToastFn;
}

export function useGitHubSync({
  appAuthenticated,
  config,
  activeProviderId,
  activeConfigHasAuth,
  assistantReviewSummary,
  changes,
  files,
  applyPulledWorkspace,
  markWorkspacePushed,
  onAfterPull,
  pushToast,
}: UseGitHubSyncOptions) {
  const [githubToken, setGithubToken] = useState('');
  const [githubAuthMode, setGithubAuthMode] = useState<'oauth' | 'pat' | null>(null);
  const [githubAccounts, setGithubAccounts] = useState<GitHubSavedAccount[]>([]);
  const patTokensRef = useRef<Record<string, string>>({});
  const [oauthConfigured, setOauthConfigured] = useState(false);
  const [oauthCallbackUrl, setOauthCallbackUrl] = useState(
    () => `${window.location.origin}/auth/callback`
  );
  const [isOAuthConnecting, setIsOAuthConnecting] = useState(false);
  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const [githubUser, setGithubUser] = useState<GitHubUser | null>(null);
  const [repos, setRepos] = useState<GitHubRepo[]>([]);
  const [selectedRepoFullName, setSelectedRepoFullName] = useState('');
  const [branches, setBranches] = useState<GitHubBranch[]>([]);
  const [selectedBranch, setSelectedBranch] = useState('main');
  const [connectedRepo, setConnectedRepo] = useState<ConnectedRepoState | null>(null);
  const [recentCommits, setRecentCommits] = useState<GitHubCommit[]>([]);
  const [commitMessage, setCommitMessage] = useState('');
  const [isLoadingGh, setIsLoadingGh] = useState(false);
  const [isPulling, setIsPulling] = useState(false);
  const [isPushing, setIsPushing] = useState(false);
  const [isGeneratingCommitMsg, setIsGeneratingCommitMsg] = useState(false);
  const [newRepoModalOpen, setNewRepoModalOpen] = useState(false);
  const [newBranchModalOpen, setNewBranchModalOpen] = useState(false);

  const isGitHubAuthed =
    githubAuthMode === 'oauth' || Boolean(githubToken) || Boolean(githubUser);

  const stopOAuthPolling = useCallback((): void => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const resetSelectedRepoContext = useCallback((): void => {
    setSelectedRepoFullName('');
    setBranches([]);
    setConnectedRepo(null);
    setRecentCommits([]);
  }, []);

  const loadOAuthSessionAccount = useCallback(
    async (silent = false): Promise<void> => {
      setIsLoadingGh(true);
      try {
        const [{ accounts, activeLogin }, user, repoList] = await Promise.all([
          ghListAccounts(),
          ghGetUser(''),
          ghListRepos(''),
        ]);
        const activeMeta = accounts.find(
          (a) =>
            a.login.toLowerCase() === (activeLogin || user.login).toLowerCase()
        );
        const mode = activeMeta?.authMode || 'oauth';
        const patFallback =
          mode === 'pat' ? patTokensRef.current[user.login.toLowerCase()] || '' : '';

        setGithubToken(patFallback);
        setGithubAuthMode(mode);
        setGithubAccounts(accounts);
        setGithubUser((prev) => {
          if (prev && prev.login.toLowerCase() !== user.login.toLowerCase()) {
            resetSelectedRepoContext();
          }
          return user;
        });
        setRepos(repoList);
        if (!silent) {
          pushToast({
            type: 'success',
            title: `Login GitHub berhasil (@${user.login})`,
            detail: `${repoList.length} repositori siap di-pull.`,
          });
        }
      } catch (err) {
        if (!silent) {
          pushToast({
            type: 'error',
            title: 'Gagal memuat akun GitHub OAuth',
            detail: err instanceof Error ? err.message : 'Coba login kembali.',
          });
        }
      } finally {
        setIsLoadingGh(false);
      }
    },
    [pushToast, resetSelectedRepoContext]
  );

  // Cek status GitHub OAuth & daftar akun tersimpan setelah user login ke aplikasi
  useEffect(() => {
    if (!appAuthenticated) return;
    let active = true;
    ghGetOAuthStatus()
      .then((status) => {
        if (!active) return;
        setOauthConfigured(status.configured);
        if (status.callbackUrl) {
          setOauthCallbackUrl(status.callbackUrl);
        }
        if (status.accounts && status.accounts.length > 0) {
          setGithubAccounts(status.accounts);
        }
        if (status.connected) {
          void loadOAuthSessionAccount(true);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [appAuthenticated, loadOAuthSessionAccount]);

  // Listener postMessage popup OAuth dengan validasi exact origin & source
  useEffect(() => {
    const handleMessage = (event: MessageEvent): void => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      const data = event.data as { type?: string; error?: string } | undefined;
      if (data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopOAuthPolling();
        popupRef.current = null;
        setIsOAuthConnecting(false);
        void loadOAuthSessionAccount(false);
      } else if (data?.type === 'OAUTH_AUTH_ERROR') {
        stopOAuthPolling();
        popupRef.current = null;
        setIsOAuthConnecting(false);
        pushToast({
          type: 'error',
          title: 'Login GitHub OAuth gagal',
          detail: data.error || 'Persetujuan dibatalkan atau state kedaluwarsa.',
        });
      }
    };
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopOAuthPolling();
    };
  }, [loadOAuthSessionAccount, pushToast, stopOAuthPolling]);

  const handleStartGitHubOAuth = async (): Promise<void> => {
    setIsOAuthConnecting(true);
    try {
      const authUrl = await ghGetOAuthUrl();
      const popup = window.open(authUrl, 'oauth_popup', 'width=600,height=720');
      if (!popup) {
        setIsOAuthConnecting(false);
        pushToast({
          type: 'error',
          title: 'Popup diblokir browser',
          detail: 'Izinkan popup untuk situs ini agar dapat login GitHub OAuth.',
        });
        return;
      }

      popupRef.current = popup;
      stopOAuthPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopOAuthPolling();
        popupRef.current = null;
        setIsOAuthConnecting(false);
        try {
          const status = await ghGetOAuthStatus();
          if (status.connected) {
            await loadOAuthSessionAccount(false);
          }
        } catch {
          // Abaikan error transien saat popup ditutup manual
        }
      }, 500);
    } catch (err) {
      setIsOAuthConnecting(false);
      pushToast({
        type: 'error',
        title: 'OAuth belum siap',
        detail: err instanceof Error ? err.message : 'Periksa konfigurasi GITHUB_CLIENT_ID.',
      });
    }
  };

  const handleConnectGitHub = async (token: string): Promise<void> => {
    setIsLoadingGh(true);
    try {
      const saved = await ghSavePatAccount(token);
      const user: GitHubUser = saved.account || (await ghGetUser(token));
      patTokensRef.current[user.login.toLowerCase()] = token;
      const repoList = await ghListRepos(token);

      if (githubUser && githubUser.login.toLowerCase() !== user.login.toLowerCase()) {
        resetSelectedRepoContext();
      }
      setGithubToken(token);
      setGithubAuthMode('pat');
      setGithubUser(user);
      setGithubAccounts((prev) => {
        if (saved.accounts.length > 0) return saved.accounts;
        const entry: GitHubSavedAccount = {
          ...user,
          authMode: 'pat',
          addedAt: Date.now(),
        };
        const withoutOld = prev.filter(
          (a) => a.login.toLowerCase() !== user.login.toLowerCase()
        );
        return [...withoutOld, entry];
      });
      setRepos(repoList);
      pushToast({
        type: 'success',
        title: `Terhubung ke GitHub sebagai @${user.login}`,
        detail: `${repoList.length} repositori siap di-pull (Token PAT).`,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal menghubungkan GitHub',
        detail: err instanceof Error ? err.message : 'Pastikan token memiliki izin repo.',
      });
    } finally {
      setIsLoadingGh(false);
    }
  };

  const handleSwitchGitHubAccount = async (login: string): Promise<void> => {
    if (isLoadingGh) return;
    if (githubUser && githubUser.login.toLowerCase() === login.toLowerCase()) return;

    setIsLoadingGh(true);
    try {
      const patMem = patTokensRef.current[login.toLowerCase()];
      let switchedAccount: GitHubSavedAccount | null = null;
      let nextAccounts = githubAccounts;

      try {
        const res = await ghSwitchAccount(login);
        switchedAccount = res.account;
        if (res.accounts.length > 0) nextAccounts = res.accounts;
      } catch (err) {
        if (!patMem) {
          throw err;
        }
      }

      const mode = switchedAccount?.authMode || (patMem ? 'pat' : 'oauth');
      const tokenForReq = mode === 'pat' ? patMem || '' : '';
      const [user, repoList] = await Promise.all([
        ghGetUser(tokenForReq),
        ghListRepos(tokenForReq),
      ]);

      resetSelectedRepoContext();
      setGithubToken(tokenForReq);
      setGithubAuthMode(mode);
      setGithubUser(user);
      setGithubAccounts(nextAccounts);
      setRepos(repoList);

      pushToast({
        type: 'success',
        title: `Beralih ke akun @${user.login}`,
        detail: `${repoList.length} repositori dimuat (${mode === 'oauth' ? 'OAuth' : 'Token PAT'}).`,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: `Gagal beralih ke @${login}`,
        detail: err instanceof Error ? err.message : 'Silakan login ulang.',
      });
    } finally {
      setIsLoadingGh(false);
    }
  };

  const handleRemoveGitHubAccount = async (login: string): Promise<void> => {
    delete patTokensRef.current[login.toLowerCase()];
    setIsLoadingGh(true);
    try {
      let remaining = githubAccounts.filter(
        (a) => a.login.toLowerCase() !== login.toLowerCase()
      );
      let nextActive: string | null = remaining[0]?.login || null;

      try {
        const res = await ghRemoveAccount(login);
        remaining = res.accounts;
        nextActive = res.activeLogin;
      } catch {
        // Fallback jika hanya ada di memori lokal PAT
      }

      setGithubAccounts(remaining);

      if (remaining.length === 0 || !nextActive) {
        setGithubToken('');
        setGithubAuthMode(null);
        setGithubUser(null);
        setRepos([]);
        resetSelectedRepoContext();
        pushToast({ type: 'info', title: `Akun @${login} diputuskan` });
        return;
      }

      if (githubUser && githubUser.login.toLowerCase() === login.toLowerCase()) {
        const nextMeta = remaining.find(
          (a) => a.login.toLowerCase() === nextActive!.toLowerCase()
        );
        const mode = nextMeta?.authMode || 'oauth';
        const tokenForReq =
          mode === 'pat' ? patTokensRef.current[nextActive.toLowerCase()] || '' : '';
        const [user, repoList] = await Promise.all([
          ghGetUser(tokenForReq),
          ghListRepos(tokenForReq),
        ]);
        resetSelectedRepoContext();
        setGithubToken(tokenForReq);
        setGithubAuthMode(mode);
        setGithubUser(user);
        setRepos(repoList);
        pushToast({
          type: 'info',
          title: `Akun @${login} dihapus`,
          detail: `Akun aktif beralih ke @${user.login}.`,
        });
      } else {
        pushToast({ type: 'info', title: `Akun @${login} dihapus dari daftar` });
      }
    } catch (err) {
      pushToast({
        type: 'error',
        title: `Gagal menghapus akun @${login}`,
        detail: err instanceof Error ? err.message : '',
      });
    } finally {
      setIsLoadingGh(false);
    }
  };

  const handleDisconnectGitHub = async (): Promise<void> => {
    try {
      await ghLogoutOAuth();
    } catch {
      // Abaikan error logout jaringan
    }
    patTokensRef.current = {};
    setGithubToken('');
    setGithubAuthMode(null);
    setGithubAccounts([]);
    setGithubUser(null);
    setRepos([]);
    resetSelectedRepoContext();
    pushToast({ type: 'info', title: 'Semua koneksi GitHub diputus' });
  };

  const handleRefreshRepos = async (): Promise<void> => {
    if (!isGitHubAuthed) return;
    setIsLoadingGh(true);
    try {
      const list = await ghListRepos(githubToken);
      setRepos(list);
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal memuat ulang repositori',
        detail: err instanceof Error ? err.message : '',
      });
    } finally {
      setIsLoadingGh(false);
    }
  };

  const loadBranchesAndStatus = async (
    token: string,
    owner: string,
    repo: string,
    defaultBranch: string
  ): Promise<void> => {
    setIsLoadingGh(true);
    try {
      const branchList = await ghListBranches(token, owner, repo);
      setBranches(branchList);
      const targetBranch =
        branchList.find((b) => b.name === defaultBranch)?.name ||
        branchList[0]?.name ||
        defaultBranch;
      setSelectedBranch(targetBranch);
      const status = await ghGetStatus(token, owner, repo, targetBranch);
      setRecentCommits(status.commits);
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal membaca branch repositori',
        detail: err instanceof Error ? err.message : '',
      });
    } finally {
      setIsLoadingGh(false);
    }
  };

  const handleSelectRepo = (fullName: string): void => {
    setSelectedRepoFullName(fullName);
    setConnectedRepo(null);
    setRecentCommits([]);
    if (!fullName || !isGitHubAuthed) return;
    const repoObj = repos.find((r) => r.fullName === fullName);
    const [owner, repo] = fullName.split('/');
    void loadBranchesAndStatus(githubToken, owner, repo, repoObj?.defaultBranch || 'main');
  };

  const handleSelectBranch = async (branch: string): Promise<void> => {
    setSelectedBranch(branch);
    if (!isGitHubAuthed || !selectedRepoFullName) return;
    const [owner, repo] = selectedRepoFullName.split('/');
    try {
      const status = await ghGetStatus(githubToken, owner, repo, branch);
      setRecentCommits(status.commits);
      setConnectedRepo((prev) =>
        prev && prev.owner === owner && prev.repo === repo && prev.branch === branch
          ? { ...prev, remoteHeadSha: status.headSha }
          : prev
      );
    } catch {
      // Abaikan bila branch baru kosong
    }
  };

  const clearStaleGitHubSession = useCallback((): void => {
    setGithubToken('');
    setGithubAuthMode(null);
    setGithubUser(null);
    setGithubAccounts([]);
  }, []);

  const handlePull = async (): Promise<void> => {
    if (!isGitHubAuthed || !selectedRepoFullName || !selectedBranch) return;

    // Guard: Pull akan menimpa seluruh workspace lokal dengan isi remote.
    // Jika ada perubahan yang belum di-push, minta konfirmasi eksplisit agar user tidak kehilangan kerja.
    if (changes.length > 0) {
      const proceed = window.confirm(
        `Anda memiliki ${changes.length} perubahan lokal yang belum di-push ke GitHub.\n\n` +
          `Melakukan Pull akan MENIMPA seluruh perubahan lokal tersebut dan tidak dapat dibatalkan.\n\n` +
          `Lanjutkan Pull?`
      );
      if (!proceed) return;
    }

    const [owner, repo] = selectedRepoFullName.split('/');
    setIsPulling(true);
    const activeToken =
      githubToken ||
      (githubUser ? patTokensRef.current[githubUser.login.toLowerCase()] || '' : '');
    try {
      const pulled = await ghPullRepo(activeToken, owner, repo, selectedBranch);
      const pulledFiles: WorkspaceFile[] = pulled.files.map((f) => ({
        path: f.path,
        content: f.content,
        baseContent: f.content,
        sha: f.sha,
      }));
      const defaultPick =
        pulledFiles.find((f) => f.path === 'src/App.tsx')?.path ||
        pulledFiles.find((f) => f.path === 'README.md')?.path ||
        pulledFiles[0]?.path ||
        null;
      applyPulledWorkspace(pulledFiles, defaultPick);
      setConnectedRepo({
        owner,
        repo,
        branch: pulled.branch,
        commitSha: pulled.commitSha,
        treeSha: pulled.treeSha,
        lastSyncedAt: Date.now(),
        commitMessage: pulled.commitMessage,
        remoteHeadSha: pulled.commitSha,
        truncated: pulled.truncated,
        skippedCount: pulled.skippedCount,
      });

      const status = await ghGetStatus(activeToken, owner, repo, pulled.branch);
      setRecentCommits(status.commits);

      onAfterPull();
      pushToast({
        type: 'success',
        title: `Pull berhasil: ${pulled.files.length} file`,
        detail: `${owner}/${repo}@${pulled.branch} (${pulled.commitSha.slice(0, 7)})`,
      });
    } catch (err) {
      const status = (err as { status?: number } | null)?.status;
      if (status === 401) {
        clearStaleGitHubSession();
        pushToast({
          type: 'error',
          title: 'Sesi GitHub perlu dihubungkan ulang',
          detail:
            'Sesi GitHub di server sempat terputus atau cookie diblokir. Klik Login dengan GitHub lagi untuk melanjutkan.',
        });
      } else {
        pushToast({
          type: 'error',
          title: 'Pull dari GitHub gagal',
          detail: err instanceof Error ? err.message : 'Periksa branch dan izin token.',
        });
      }
    } finally {
      setIsPulling(false);
    }
  };

  const handleCheckRemoteStatus = async (): Promise<void> => {
    if (!isGitHubAuthed || !selectedRepoFullName || !selectedBranch) return;
    const [owner, repo] = selectedRepoFullName.split('/');
    try {
      const status = await ghGetStatus(githubToken, owner, repo, selectedBranch);
      setRecentCommits(status.commits);
      setConnectedRepo((prev) =>
        prev ? { ...prev, remoteHeadSha: status.headSha } : prev
      );
      const ahead =
        connectedRepo && status.headSha && status.headSha !== connectedRepo.commitSha;
      pushToast({
        type: ahead ? 'info' : 'success',
        title: ahead ? 'Ada commit baru di remote' : 'Branch sudah paling mutakhir',
        detail: `HEAD remote: ${status.headSha.slice(0, 7)}`,
      });
    } catch (err) {
      const status = (err as { status?: number } | null)?.status;
      if (status === 401) {
        clearStaleGitHubSession();
      }
      pushToast({
        type: 'error',
        title: 'Gagal memeriksa remote',
        detail: err instanceof Error ? err.message : '',
      });
    }
  };

  const handlePush = async (): Promise<void> => {
    if (!isGitHubAuthed || !connectedRepo || changes.length === 0 || !commitMessage.trim()) return;
    setIsPushing(true);
    const activeToken =
      githubToken ||
      (githubUser ? patTokensRef.current[githubUser.login.toLowerCase()] || '' : '');
    try {
      const pushChanges = changes.map((c) => {
        const fileObj = files.find((f) => f.path === c.path);
        return {
          path: c.path,
          action: c.status === 'deleted' ? ('delete' as const) : ('upsert' as const),
          content: c.status === 'deleted' ? undefined : fileObj?.content ?? '',
        };
      });

      const res = await ghPushRepo(activeToken, {
        owner: connectedRepo.owner,
        repo: connectedRepo.repo,
        branch: connectedRepo.branch,
        baseCommitSha: connectedRepo.commitSha,
        commitMessage: commitMessage.trim(),
        changes: pushChanges,
      });

      markWorkspacePushed(res.syncedFileShas);
      setConnectedRepo((prev) =>
        prev
          ? {
              ...prev,
              commitSha: res.commitSha,
              remoteHeadSha: res.commitSha,
              treeSha: res.treeSha,
              commitMessage: commitMessage.trim(),
              lastSyncedAt: Date.now(),
            }
          : prev
      );
      setCommitMessage('');

      const status = await ghGetStatus(
        activeToken,
        connectedRepo.owner,
        connectedRepo.repo,
        connectedRepo.branch
      );
      setRecentCommits(status.commits);

      pushToast({
        type: 'success',
        title: `Push berhasil (${res.shortSha})`,
        detail: `${res.changedCount} file dikirim ke ${connectedRepo.branch}.`,
        linkUrl: res.commitUrl,
        linkLabel: 'Lihat commit',
      });
    } catch (err) {
      const status = (err as { status?: number } | null)?.status;
      if (status === 401) {
        clearStaleGitHubSession();
        pushToast({
          type: 'error',
          title: 'Sesi GitHub perlu dihubungkan ulang',
          detail: 'Klik Login dengan GitHub lagi sebelum melakukan Push (perubahan lokal Anda aman).',
        });
      } else {
        const isConflict = status === 409;
        pushToast({
          type: 'error',
          title: isConflict ? 'Konflik dengan remote branch' : 'Push ke GitHub gagal',
          detail: isConflict
            ? 'Remote branch sudah punya commit baru — klik Pull untuk sinkronkan terlebih dahulu.'
            : err instanceof Error
            ? err.message
            : 'Terjadi kesalahan saat push.',
        });
      }
    } finally {
      setIsPushing(false);
    }
  };

  const handleGenerateCommitMessage = async (): Promise<void> => {
    if (!activeConfigHasAuth || changes.length === 0) return;
    setIsGeneratingCommitMsg(true);
    try {
      const summaryLines = changes
        .map((c) => `${c.status.toUpperCase()} ${c.path} (+${c.additions} -${c.deletions})`)
        .join('\n');
      // D.14: konteks dari Asisten Koding membuat draf commit memahami TUJUAN
      // perubahan (workSummary/impactSummary), bukan hanya daftar file berubah.
      const assistantContext = assistantReviewSummary?.trim();
      const payload = {
        model: config.model || 'google/gemini-2.5-flash',
        temperature: 0.2,
        max_tokens: 120,
        stream: false,
        messages: [
          {
            role: 'system',
            content:
              'Buat satu baris pesan commit Git bergaya Conventional Commits dalam bahasa Indonesia. Tanpa tanda kutip atau penjelasan tambahan.',
          },
          {
            role: 'user',
            content: `Ringkasan perubahan:\n${summaryLines}${
              assistantContext ? `\n\nKonteks tujuan perubahan (dari Asisten Review):\n${assistantContext}` : ''
            }`,
          },
        ],
      };
      const result = await sendOpenRouterPayload(
        config.apiKey.trim(),
        config.endpoint,
        payload,
        {},
        { onChunk: () => {} },
        config.secretEnvName,
        activeProviderId
      );
      const cleaned = result.content.replace(/^["'`]+|["'`]+$/g, '').split('\n')[0].trim();
      if (cleaned) setCommitMessage(cleaned);
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal membuat draf commit',
        detail: err instanceof Error ? err.message : '',
      });
    } finally {
      setIsGeneratingCommitMsg(false);
    }
  };

  const handleCreateRepoSubmit = async (data: {
    name: string;
    description: string;
    private: boolean;
  }): Promise<void> => {
    if (!isGitHubAuthed) return;
    try {
      const newRepo = await ghCreateRepo(githubToken, data);
      setRepos((prev) => [newRepo, ...prev]);
      setSelectedRepoFullName(newRepo.fullName);
      setSelectedBranch(newRepo.defaultBranch);
      await loadBranchesAndStatus(githubToken, newRepo.owner, newRepo.name, newRepo.defaultBranch);
      pushToast({
        type: 'success',
        title: `Repositori ${newRepo.fullName} dibuat`,
        detail: 'Klik Pull dari GitHub untuk memuat branch awalnya.',
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal membuat repositori',
        detail: err instanceof Error ? err.message : '',
      });
    }
  };

  const handleCreateBranchSubmit = async (branchName: string): Promise<void> => {
    if (!isGitHubAuthed || !connectedRepo) return;
    try {
      const created = await ghCreateBranch(
        githubToken,
        connectedRepo.owner,
        connectedRepo.repo,
        branchName,
        connectedRepo.commitSha
      );
      setBranches((prev) => [...prev, created]);
      setSelectedBranch(created.name);
      setConnectedRepo((prev) => (prev ? { ...prev, branch: created.name } : prev));
      pushToast({
        type: 'success',
        title: `Branch ${created.name} berhasil dibuat`,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal membuat branch',
        detail: err instanceof Error ? err.message : '',
      });
    }
  };

  return {
    githubAuthMode,
    githubAccounts,
    oauthConfigured,
    oauthCallbackUrl,
    isOAuthConnecting,
    githubUser,
    repos,
    selectedRepoFullName,
    branches,
    selectedBranch,
    connectedRepo,
    recentCommits,
    commitMessage,
    setCommitMessage,
    isLoadingGh,
    isPulling,
    isPushing,
    isGeneratingCommitMsg,
    newRepoModalOpen,
    setNewRepoModalOpen,
    newBranchModalOpen,
    setNewBranchModalOpen,
    handleStartGitHubOAuth,
    handleConnectGitHub,
    handleSwitchGitHubAccount,
    handleRemoveGitHubAccount,
    handleDisconnectGitHub,
    handleRefreshRepos,
    handleSelectRepo,
    handleSelectBranch,
    handlePull,
    handleCheckRemoteStatus,
    handlePush,
    handleGenerateCommitMessage,
    handleCreateRepoSubmit,
    handleCreateBranchSubmit,
  };
}
