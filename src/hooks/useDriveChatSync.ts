/**
 * useDriveChatSync — sinkronisasi riwayat chat JSON per user (akun login & role)
 * dan per repositori GitHub di Google Drive.
 *
 * Mendukung 2 mode otomatis:
 * 1. `server-sa` (Otomatis tanpa Sign in with Google): jika admin sudah mengatur
 *    GOOGLE_DRIVE_CHAT_FOLDER_ID + Service Account, aplikasi langsung mengecek
 *    file JSON yang cocok dengan sesi login user & memuatnya otomatis.
 * 2. `oauth` (Google Drive pribadi via Sign in with Google): fallback jika mode
 *    Service Account belum diatur, tetap menandai file JSON dengan sesi user & role.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { User } from 'firebase/auth';
import type {
  ChatMessage,
  ConnectedRepoState,
  DriveChatFileEntry,
  OpenRouterConfig,
} from '../types';
import type { AppUser } from '../lib/api';
import {
  clearCachedDriveToken,
  getDriveAccessToken,
  googleDriveLogout,
  googleDriveSignIn,
  initDriveAuth,
} from '../lib/googleDriveAuth';
import {
  buildDriveChatRecord,
  clearLocalRepoChatCache,
  deleteDriveChatFile,
  DriveAuthExpiredError,
  isDriveFileMatchingUser,
  listDriveChatFiles,
  normalizeRepoKey,
  readDriveAutoSavePref,
  readDriveChatHistory,
  readLocalChatClearedAt,
  readLocalRepoChatCache,
  repoKeyToDriveFilename,
  upsertDriveChatHistory,
  writeDriveAutoSavePref,
  writeLocalChatClearedAt,
  writeLocalRepoChatCache,
  type ChatSessionOwner,
} from '../lib/googleDriveChat';
import {
  deleteServerDriveFile,
  getServerDriveChatStatus,
  listServerDriveFiles,
  readServerDriveFile,
  updateServerDriveFolderId,
  upsertServerDriveFile,
  type ServerDriveChatStatus,
} from '../lib/driveChatClient';
import type { PushToastFn } from './useToasts';

export type DriveSyncMode = 'server-sa' | 'oauth';

export type DriveConfirmAction =
  | {
      kind: 'enable-autosave';
      repoFullName: string;
      fileName: string;
    }
  | {
      kind: 'overwrite-file';
      repoFullName: string;
      fileName: string;
      existingFileId: string;
      messageCount: number;
    }
  | {
      kind: 'delete-file';
      file: DriveChatFileEntry;
    };

export interface UseDriveChatSyncOptions {
  appAuthenticated: boolean;
  appUser: AppUser | null;
  connectedRepo: ConnectedRepoState | null;
  messages: ChatMessage[];
  isStreaming: boolean;
  config: OpenRouterConfig;
  setConfig: Dispatch<SetStateAction<OpenRouterConfig>>;
  attachedPaths: string[];
  replaceMessages: (next: ChatMessage[]) => void;
  pushToast: PushToastFn;
}

export function useDriveChatSync({
  appAuthenticated,
  appUser,
  connectedRepo,
  messages,
  isStreaming,
  config,
  setConfig,
  attachedPaths,
  replaceMessages,
  pushToast,
}: UseDriveChatSyncOptions) {
  const [driveMode, setDriveMode] = useState<DriveSyncMode>('oauth');
  const [serverDriveStatus, setServerDriveStatus] = useState<ServerDriveChatStatus>({
    configured: false,
    missingEnv: [],
  });
  const [isCheckingServerStatus, setIsCheckingServerStatus] = useState(false);
  const [isSavingFolderConfig, setIsSavingFolderConfig] = useState(false);
  const [showAllUsersForAdmin, setShowAllUsersForAdmin] = useState(false);

  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [driveUser, setDriveUser] = useState<User | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [driveFiles, setDriveFiles] = useState<DriveChatFileEntry[]>([]);
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [isSyncingDrive, setIsSyncingDrive] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [lastDriveSyncedAt, setLastDriveSyncedAt] = useState<number | null>(null);
  const [autoSaveDrive, setAutoSaveDrive] = useState<boolean>(readDriveAutoSavePref);
  const [confirmAction, setConfirmAction] = useState<DriveConfirmAction | null>(null);

  const sessionOwner: ChatSessionOwner | null = useMemo(
    () =>
      appUser?.id
        ? { id: appUser.id, username: appUser.username, role: appUser.role }
        : null,
    [appUser?.id, appUser?.username, appUser?.role]
  );

  const isAdmin = appUser?.role === 'admin';
  const serverModeActive = driveMode === 'server-sa' && serverDriveStatus.configured;
  const driveConnected = serverModeActive || (!needsAuth && Boolean(driveUser));

  const activeRepoKey = useMemo(
    () =>
      connectedRepo
        ? normalizeRepoKey(`${connectedRepo.owner}/${connectedRepo.repo}`)
        : 'local/workspace',
    [connectedRepo]
  );

  const activeBranch = connectedRepo?.branch || 'main';
  const activeFileName = useMemo(
    () => repoKeyToDriveFilename(activeRepoKey, appUser?.username),
    [activeRepoKey, appUser?.username]
  );

  const activeDriveFile = useMemo(
    () =>
      driveFiles.find(
        (f) =>
          f.repoFullName.toLowerCase() === activeRepoKey.toLowerCase() &&
          isDriveFileMatchingUser(f, sessionOwner)
      ) || null,
    [driveFiles, activeRepoKey, sessionOwner]
  );

  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const prevRepoKeyRef = useRef<string | null>(null);
  const prevUserIdRef = useRef<string | null>(null);
  const prevStreamingRef = useRef(false);
  const autoLoadedKeyRef = useRef<string | null>(null);
  const serverModeActiveRef = useRef(serverModeActive);
  serverModeActiveRef.current = serverModeActive;
  const prevShowAllRef = useRef(showAllUsersForAdmin);
  const appUserRef = useRef(appUser);
  appUserRef.current = appUser;
  const showAllUsersRef = useRef(showAllUsersForAdmin);
  showAllUsersRef.current = showAllUsersForAdmin;
  const isAdminRef = useRef(isAdmin);
  isAdminRef.current = isAdmin;

  const handleExpiredToken = useCallback((notice?: string): void => {
    clearCachedDriveToken();
    setNeedsAuth(true);
    setDriveError(notice || 'Sesi Google Drive berakhir. Klik Sign in with Google untuk lanjut.');
    setAuthNotice(notice || 'Izin sesi Google Drive perlu diperbarui.');
  }, []);

  const refreshServerFiles = useCallback(
    async (opts?: { includeAll?: boolean }): Promise<DriveChatFileEntry[]> => {
      setIsLoadingFiles(true);
      setDriveError(null);
      try {
        const list = await listServerDriveFiles({
          includeAll: isAdmin && Boolean(opts?.includeAll ?? showAllUsersForAdmin),
        });
        setDriveFiles(list);
        return list;
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Gagal memuat daftar file JSON dari Google Drive server.';
        setDriveError(msg);
        return [];
      } finally {
        setIsLoadingFiles(false);
      }
    },
    [isAdmin, showAllUsersForAdmin]
  );

  const refreshOAuthFiles = useCallback(
    async (explicitToken?: string): Promise<DriveChatFileEntry[]> => {
      const token = explicitToken || getDriveAccessToken();
      if (!token) {
        setNeedsAuth(true);
        return [];
      }
      setIsLoadingFiles(true);
      setDriveError(null);
      try {
        const list = await listDriveChatFiles(token);
        const scoped =
          isAdmin && showAllUsersForAdmin
            ? list
            : list.filter((f) => isDriveFileMatchingUser(f, sessionOwner));
        setDriveFiles(scoped);
        return scoped;
      } catch (err) {
        if (err instanceof DriveAuthExpiredError) {
          handleExpiredToken(err.message);
          return [];
        }
        const msg =
          err instanceof Error ? err.message : 'Gagal memuat daftar file dari Google Drive.';
        setDriveError(msg);
        return [];
      } finally {
        setIsLoadingFiles(false);
      }
    },
    [handleExpiredToken, isAdmin, sessionOwner, showAllUsersForAdmin]
  );

  const refreshDriveFiles = useCallback(
    async (explicitToken?: string): Promise<DriveChatFileEntry[]> => {
      if (serverModeActive) {
        return refreshServerFiles();
      }
      return refreshOAuthFiles(explicitToken);
    },
    [refreshOAuthFiles, refreshServerFiles, serverModeActive]
  );

  const loadFromDriveFile = useCallback(
    async (
      fileId: string,
      options?: { silent?: boolean; explicitToken?: string; forceServer?: boolean }
    ): Promise<boolean> => {
      const useServer = options?.forceServer ?? serverModeActive;
      setIsSyncingDrive(true);
      setDriveError(null);
      try {
        const record = useServer
          ? await readServerDriveFile(fileId)
          : await (async () => {
              const token = options?.explicitToken || getDriveAccessToken();
              if (!token) {
                throw new DriveAuthExpiredError();
              }
              return readDriveChatHistory(token, fileId);
            })();

        replaceMessages(record.messages);
        writeLocalChatClearedAt(record.repoFullName, appUser?.username, null);
        writeLocalRepoChatCache(record, appUser?.username);
        if (record.projectMemory && !config.projectMemory.trim()) {
          setConfig((prev) => ({
            ...prev,
            projectMemory: prev.projectMemory.trim()
              ? prev.projectMemory
              : record.projectMemory,
          }));
        }
        setLastDriveSyncedAt(record.updatedAt);
        if (!options?.silent) {
          pushToast({
            type: 'success',
            title: `Riwayat chat dimuat (${record.messages.length} pesan)`,
            detail: useServer
              ? `Otomatis via sesi @${appUser?.username || 'user'} · ${record.repoFullName}`
              : `Repo: ${record.repoFullName} dari Google Drive`,
          });
        }
        return true;
      } catch (err) {
        if (err instanceof DriveAuthExpiredError) {
          handleExpiredToken(err.message);
        } else {
          const msg =
            err instanceof Error ? err.message : 'Gagal membaca file JSON dari Google Drive.';
          setDriveError(msg);
          if (!options?.silent) {
            pushToast({ type: 'error', title: 'Gagal memuat dari Google Drive', detail: msg });
          }
        }
        return false;
      } finally {
        setIsSyncingDrive(false);
      }
    },
    [appUser?.username, config.projectMemory, handleExpiredToken, pushToast, replaceMessages, serverModeActive, setConfig]
  );

  const loadFromDriveFileRef = useRef(loadFromDriveFile);
  loadFromDriveFileRef.current = loadFromDriveFile;
  const refreshOAuthFilesRef = useRef(refreshOAuthFiles);
  refreshOAuthFilesRef.current = refreshOAuthFiles;
  const refreshServerFilesRef = useRef(refreshServerFiles);
  refreshServerFilesRef.current = refreshServerFiles;

  // Periksa status Drive Service Account otomatis saat login user terverifikasi
  useEffect(() => {
    const currentUser = appUserRef.current;
    if (!appAuthenticated || !currentUser) {
      if (prevUserIdRef.current !== null) {
        prevUserIdRef.current = null;
        autoLoadedKeyRef.current = null;
        setDriveFiles((prev) => (prev.length === 0 ? prev : []));
        setDriveMode((prev) => (prev === 'oauth' ? prev : 'oauth'));
        setServerDriveStatus((prev) =>
          !prev.configured && prev.missingEnv.length === 0
            ? prev
            : { configured: false, missingEnv: [] }
        );
        setLastDriveSyncedAt(null);
      }
      return;
    }

    let cancelled = false;
    const isNewUser = prevUserIdRef.current !== currentUser.id;
    prevUserIdRef.current = currentUser.id;
    if (isNewUser) {
      autoLoadedKeyRef.current = null;
    }

    const checkServerDrive = async (): Promise<void> => {
      if (isNewUser) {
        setIsCheckingServerStatus(true);
      }
      try {
        const status = await getServerDriveChatStatus();
        if (cancelled) return;
        setServerDriveStatus((prev) =>
          prev.configured === status.configured &&
          prev.folderId === status.folderId &&
          prev.folderName === status.folderName &&
          prev.serviceAccountEmail === status.serviceAccountEmail &&
          prev.missingEnv.join(',') === status.missingEnv.join(',')
            ? prev
            : status
        );
        if (status.configured) {
          setDriveMode('server-sa');
          setNeedsAuth(false);
          setIsCheckingAuth(false);
          setAuthNotice(null);
          const list = await listServerDriveFiles({
            includeAll: isAdminRef.current && showAllUsersRef.current,
          });
          if (cancelled) return;
          setDriveFiles(list);

          const targetKey = `${currentUser.id}::${activeRepoKey}`;
          const matched = list.find(
            (f) =>
              f.repoFullName.toLowerCase() === activeRepoKey.toLowerCase() &&
              isDriveFileMatchingUser(f, {
                id: currentUser.id,
                username: currentUser.username,
                role: currentUser.role,
              })
          );
          const clearedAt = readLocalChatClearedAt(activeRepoKey, currentUser.username);
          const remoteMs = matched ? Date.parse(matched.modifiedTime || '') : NaN;
          const skipAutoRestore =
            Boolean(clearedAt) && (!Number.isFinite(remoteMs) || remoteMs <= (clearedAt ?? 0));
          if (clearedAt && Number.isFinite(remoteMs) && remoteMs > clearedAt) {
            writeLocalChatClearedAt(activeRepoKey, currentUser.username, null);
          }
          if (
            matched &&
            !skipAutoRestore &&
            messagesRef.current.length === 0 &&
            autoLoadedKeyRef.current !== targetKey
          ) {
            autoLoadedKeyRef.current = targetKey;
            await loadFromDriveFileRef.current(matched.fileId, {
              silent: false,
              forceServer: true,
            });
          }
        } else {
          setDriveMode((prev) => (prev === 'oauth' ? prev : 'oauth'));
        }
      } catch (err) {
        if (!cancelled) {
          setDriveError(
            err instanceof Error
              ? err.message
              : 'Gagal memeriksa koneksi Google Drive otomatis.'
          );
        }
      } finally {
        if (!cancelled) {
          setIsCheckingServerStatus(false);
        }
      }
    };

    void checkServerDrive();
    return () => {
      cancelled = true;
    };
  }, [appAuthenticated, appUser?.id, activeRepoKey]);

  // Pantau status Firebase Auth untuk mode OAuth pribadi (cukup 1 kali subscribe)
  useEffect(() => {
    const unsubscribe = initDriveAuth(
      (signedInUser, accessToken) => {
        setDriveUser((prev) => (prev?.uid === signedInUser.uid ? prev : signedInUser));
        setNeedsAuth((prev) => (prev ? false : prev));
        setIsCheckingAuth((prev) => (prev ? false : prev));
        setAuthNotice((prev) => (prev === null ? prev : null));
        if (!serverModeActiveRef.current) {
          void refreshOAuthFilesRef.current(accessToken);
        }
      },
      (signedInUser) => {
        setDriveUser((prev) => {
          const next = signedInUser || null;
          if (!prev && !next) return prev;
          if (prev && next && prev.uid === next.uid) return prev;
          return next;
        });
        if (!serverModeActiveRef.current) {
          setNeedsAuth((prev) => (prev ? prev : true));
          setDriveFiles((prev) => (prev.length === 0 ? prev : []));
        }
        setIsCheckingAuth((prev) => (prev ? false : prev));
      }
    );
    return unsubscribe;
  }, []);

  // Muat ulang daftar file hanya saat Admin benar-benar mengubah filter "Semua User"
  useEffect(() => {
    if (prevShowAllRef.current === showAllUsersForAdmin) return;
    prevShowAllRef.current = showAllUsersForAdmin;
    if (!appAuthenticated || !isAdmin) return;
    if (serverModeActiveRef.current) {
      void refreshServerFilesRef.current({ includeAll: showAllUsersForAdmin });
    } else if (!needsAuth && getDriveAccessToken()) {
      void refreshOAuthFilesRef.current();
    }
  }, [appAuthenticated, isAdmin, needsAuth, showAllUsersForAdmin]);

  const executeSaveToDrive = useCallback(
    async (options?: {
      silent?: boolean;
      existingFileId?: string;
      explicitToken?: string;
    }): Promise<boolean> => {
      if (messagesRef.current.length === 0) return false;

      const record = buildDriveChatRecord({
        repoFullName: activeRepoKey,
        branch: activeBranch,
        projectMemory: config.projectMemory,
        attachedPaths,
        messages: messagesRef.current,
        owner: sessionOwner,
      });
      writeLocalChatClearedAt(activeRepoKey, appUser?.username, null);
      writeLocalRepoChatCache(record, appUser?.username);

      setIsSyncingDrive(true);
      setDriveError(null);
      try {
        let savedEntry: DriveChatFileEntry;
        if (serverModeActive) {
          savedEntry = await upsertServerDriveFile(
            record,
            options?.existingFileId ?? activeDriveFile?.fileId
          );
        } else {
          const token = options?.explicitToken || getDriveAccessToken();
          if (!token) {
            handleExpiredToken();
            return false;
          }
          savedEntry = await upsertDriveChatHistory(
            token,
            record,
            options?.existingFileId ?? activeDriveFile?.fileId
          );
        }

        setDriveFiles((prev) => {
          const filtered = prev.filter((f) => f.fileId !== savedEntry.fileId);
          return [savedEntry, ...filtered];
        });
        setLastDriveSyncedAt(record.updatedAt);
        if (!options?.silent) {
          pushToast({
            type: 'success',
            title: 'Riwayat chat disimpan ke Google Drive',
            detail: `${savedEntry.name} (${record.messageCount} pesan)`,
          });
        }
        return true;
      } catch (err) {
        if (err instanceof DriveAuthExpiredError) {
          handleExpiredToken(err.message);
        } else {
          const msg =
            err instanceof Error ? err.message : 'Gagal menyimpan file JSON ke Google Drive.';
          setDriveError(msg);
          if (!options?.silent) {
            pushToast({
              type: 'error',
              title: 'Gagal menyimpan ke Google Drive',
              detail: msg,
            });
          }
        }
        return false;
      } finally {
        setIsSyncingDrive(false);
      }
    },
    [
      activeBranch,
      activeDriveFile?.fileId,
      activeRepoKey,
      appUser?.username,
      attachedPaths,
      config.projectMemory,
      handleExpiredToken,
      pushToast,
      serverModeActive,
      sessionOwner,
    ]
  );

  // Simpan konfigurasi Folder ID Google Drive otomatis (khusus Admin)
  const handleSaveServerFolderId = useCallback(
    async (rawFolderId: string): Promise<boolean> => {
      if (!isAdmin) return false;
      setIsSavingFolderConfig(true);
      setDriveError(null);
      try {
        const status = await updateServerDriveFolderId(rawFolderId);
        setServerDriveStatus(status);
        if (status.configured) {
          setDriveMode('server-sa');
          setNeedsAuth(false);
          setAuthNotice(null);
          const list = await refreshServerFiles();
          pushToast({
            type: 'success',
            title: 'Folder Google Drive otomatis aktif',
            detail: status.folderName
              ? `Terhubung ke "${status.folderName}" (${list.length} file JSON).`
              : `${list.length} file JSON ditemukan untuk akun @${appUser?.username || 'admin'}.`,
          });
        } else {
          setDriveMode('oauth');
          setDriveFiles([]);
          pushToast({
            type: 'info',
            title: 'Mode otomatis Drive dinonaktifkan',
            detail: 'Aplikasi kembali memakai Sign in with Google di browser.',
          });
        }
        return true;
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Gagal menyimpan ID folder Google Drive.';
        setDriveError(msg);
        pushToast({
          type: 'error',
          title: 'Gagal memverifikasi folder Drive',
          detail: msg,
        });
        return false;
      } finally {
        setIsSavingFolderConfig(false);
      }
    },
    [appUser?.username, isAdmin, pushToast, refreshServerFiles]
  );

  // Login Google Drive (mode OAuth pribadi)
  const handleDriveSignIn = useCallback(async (): Promise<void> => {
    setIsSigningIn(true);
    setAuthNotice(null);
    setDriveError(null);
    try {
      const result = await googleDriveSignIn();
      if (!result) return;
      setDriveUser(result.user);
      setNeedsAuth(false);
      setDriveMode('oauth');
      const list = await refreshOAuthFiles(result.accessToken);
      const matched = list.find(
        (f) =>
          f.repoFullName.toLowerCase() === activeRepoKey.toLowerCase() &&
          isDriveFileMatchingUser(f, sessionOwner)
      );
      if (matched && messagesRef.current.length === 0) {
        await loadFromDriveFile(matched.fileId, {
          silent: false,
          explicitToken: result.accessToken,
          forceServer: false,
        });
      } else {
        pushToast({
          type: 'success',
          title: 'Google Drive terhubung',
          detail: `${list.length} file riwayat JSON cocok dengan akun @${appUser?.username || 'user'}.`,
        });
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Login Google Drive dibatalkan atau popup diblokir.';
      setAuthNotice(msg);
      pushToast({ type: 'error', title: 'Gagal menghubungkan Google Drive', detail: msg });
    } finally {
      setIsSigningIn(false);
    }
  }, [activeRepoKey, appUser?.username, loadFromDriveFile, pushToast, refreshOAuthFiles, sessionOwner]);

  const handleDriveLogout = useCallback(async (): Promise<void> => {
    if (serverModeActive) {
      pushToast({
        type: 'info',
        title: 'Drive dikelola otomatis oleh sesi login akun',
        detail: 'Keluar dari akun aplikasi untuk memutus akses riwayat chat Anda.',
      });
      return;
    }
    await googleDriveLogout();
    setDriveUser(null);
    setNeedsAuth(true);
    setDriveFiles([]);
    setLastDriveSyncedAt(null);
    setAutoSaveDrive(false);
    writeDriveAutoSavePref(false);
    pushToast({ type: 'info', title: 'Sesi Google Drive diputuskan' });
  }, [pushToast, serverModeActive]);

  // Simpan cadangan lokal per user + per repo setiap kali percakapan berubah
  useEffect(() => {
    if (!appAuthenticated || !appUser || isStreaming || messages.length === 0) return;
    const timer = window.setTimeout(() => {
      const record = buildDriveChatRecord({
        repoFullName: activeRepoKey,
        branch: activeBranch,
        projectMemory: config.projectMemory,
        attachedPaths,
        messages,
        owner: sessionOwner,
      });
      writeLocalChatClearedAt(activeRepoKey, appUser.username, null);
      writeLocalRepoChatCache(record, appUser.username);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [
    appAuthenticated,
    appUser,
    isStreaming,
    messages,
    activeRepoKey,
    activeBranch,
    config.projectMemory,
    attachedPaths,
    sessionOwner,
  ]);

  // Pulihkan riwayat otomatis saat reload atau saat Pull/ganti repo GitHub
  useEffect(() => {
    if (!appAuthenticated || !appUser) return;
    const prevKey = prevRepoKeyRef.current;
    prevRepoKeyRef.current = activeRepoKey;

    if (prevKey === activeRepoKey) return;

    const switchingToRealRepo = prevKey === 'local/workspace' && activeRepoKey !== 'local/workspace';
    if (messagesRef.current.length > 0 && !switchingToRealRepo) {
      return;
    }

    let cancelled = false;
    const restore = async (): Promise<void> => {
      const targetKey = `${appUser.id}::${activeRepoKey}`;
      const matched =
        driveFiles.find(
          (f) =>
            f.repoFullName.toLowerCase() === activeRepoKey.toLowerCase() &&
            isDriveFileMatchingUser(f, sessionOwner)
        ) || null;

      const clearedAt = readLocalChatClearedAt(activeRepoKey, appUser.username);
      const remoteMs = matched ? Date.parse(matched.modifiedTime || '') : NaN;
      const skipDriveAutoRestore =
        Boolean(clearedAt) && (!Number.isFinite(remoteMs) || remoteMs <= (clearedAt ?? 0));
      if (clearedAt && Number.isFinite(remoteMs) && remoteMs > clearedAt) {
        writeLocalChatClearedAt(activeRepoKey, appUser.username, null);
      }

      if (
        driveConnected &&
        matched &&
        !skipDriveAutoRestore &&
        !cancelled &&
        autoLoadedKeyRef.current !== targetKey
      ) {
        autoLoadedKeyRef.current = targetKey;
        const ok = await loadFromDriveFile(matched.fileId, {
          silent: activeRepoKey === 'local/workspace',
          explicitToken: serverModeActive ? undefined : getDriveAccessToken() || undefined,
          forceServer: serverModeActive,
        });
        if (ok) return;
      }

      if (clearedAt && !Number.isFinite(remoteMs)) {
        return;
      }
      if (clearedAt && Number.isFinite(remoteMs) && remoteMs <= clearedAt) {
        return;
      }

      const localCached = readLocalRepoChatCache(activeRepoKey, appUser.username);
      if (!cancelled && localCached && localCached.messages.length > 0) {
        replaceMessages(localCached.messages);
        if (activeRepoKey !== 'local/workspace') {
          pushToast({
            type: 'info',
            title: `Riwayat chat ${activeRepoKey} dipulihkan`,
            detail: `${localCached.messages.length} pesan dari cache lokal akun @${appUser.username}.`,
          });
        }
      }
    };

    void restore();
    return () => {
      cancelled = true;
    };
  }, [
    appAuthenticated,
    appUser,
    activeRepoKey,
    driveConnected,
    driveFiles,
    loadFromDriveFile,
    pushToast,
    replaceMessages,
    serverModeActive,
    sessionOwner,
  ]);

  // Auto-save ke Google Drive setelah balasan AI selesai jika diaktifkan
  useEffect(() => {
    const wasStreaming = prevStreamingRef.current;
    prevStreamingRef.current = isStreaming;

    if (
      wasStreaming &&
      !isStreaming &&
      autoSaveDrive &&
      driveConnected &&
      messages.length > 0
    ) {
      void executeSaveToDrive({ silent: true });
    }
  }, [isStreaming, autoSaveDrive, driveConnected, messages.length, executeSaveToDrive]);

  const requestSaveToDrive = useCallback((): void => {
    if (!driveConnected) {
      void handleDriveSignIn();
      return;
    }
    if (messagesRef.current.length === 0) {
      pushToast({
        type: 'info',
        title: 'Belum ada pesan chat untuk disimpan',
      });
      return;
    }
    if (activeDriveFile) {
      setConfirmAction({
        kind: 'overwrite-file',
        repoFullName: activeRepoKey,
        fileName: activeDriveFile.name,
        existingFileId: activeDriveFile.fileId,
        messageCount: messagesRef.current.length,
      });
      return;
    }
    void executeSaveToDrive({ silent: false });
  }, [
    activeDriveFile,
    activeRepoKey,
    driveConnected,
    executeSaveToDrive,
    handleDriveSignIn,
    pushToast,
  ]);

  const requestToggleAutoSaveDrive = useCallback((): void => {
    if (autoSaveDrive) {
      setAutoSaveDrive(false);
      writeDriveAutoSavePref(false);
      pushToast({ type: 'info', title: 'Auto-Save Google Drive dimatikan' });
      return;
    }
    if (!driveConnected) {
      pushToast({
        type: 'info',
        title: 'Hubungkan Google Drive terlebih dahulu',
        detail: 'Atur folder otomatis (Admin) atau klik Sign in with Google.',
      });
      return;
    }
    setConfirmAction({
      kind: 'enable-autosave',
      repoFullName: activeRepoKey,
      fileName: activeFileName,
    });
  }, [activeFileName, activeRepoKey, autoSaveDrive, driveConnected, pushToast]);

  const requestDeleteDriveFile = useCallback((file: DriveChatFileEntry): void => {
    setConfirmAction({ kind: 'delete-file', file });
  }, []);

  const handleConfirmAction = useCallback(async (): Promise<void> => {
    const action = confirmAction;
    if (!action) return;
    setConfirmAction(null);

    if (action.kind === 'enable-autosave') {
      setAutoSaveDrive(true);
      writeDriveAutoSavePref(true);
      pushToast({
        type: 'success',
        title: 'Auto-Save Google Drive aktif',
        detail: `File JSON ${action.fileName} otomatis diperbarui setelah chat selesai.`,
      });
      if (messagesRef.current.length > 0) {
        await executeSaveToDrive({ silent: true });
      }
      return;
    }

    if (action.kind === 'overwrite-file') {
      await executeSaveToDrive({
        silent: false,
        existingFileId: action.existingFileId,
      });
      return;
    }

    if (action.kind === 'delete-file') {
      setIsSyncingDrive(true);
      try {
        if (serverModeActive || action.file.source === 'server-sa') {
          await deleteServerDriveFile(action.file.fileId);
        } else {
          const token = getDriveAccessToken();
          if (!token) {
            handleExpiredToken();
            return;
          }
          await deleteDriveChatFile(token, action.file.fileId);
        }
        setDriveFiles((prev) => prev.filter((f) => f.fileId !== action.file.fileId));
        pushToast({
          type: 'info',
          title: `File ${action.file.name} dihapus dari Google Drive`,
        });
      } catch (err) {
        if (err instanceof DriveAuthExpiredError) {
          handleExpiredToken(err.message);
        } else {
          pushToast({
            type: 'error',
            title: 'Gagal menghapus file di Google Drive',
            detail: err instanceof Error ? err.message : '',
          });
        }
      } finally {
        setIsSyncingDrive(false);
      }
    }
  }, [confirmAction, executeSaveToDrive, handleExpiredToken, pushToast, serverModeActive]);

  const handleClearChatCache = useCallback((): void => {
    clearLocalRepoChatCache(activeRepoKey, appUser?.username);
    writeLocalChatClearedAt(activeRepoKey, appUser?.username, Date.now());
    if (appUser) {
      autoLoadedKeyRef.current = `${appUser.id}::${activeRepoKey}`;
    }
  }, [activeRepoKey, appUser]);

  return {
    driveMode,
    serverDriveStatus,
    isCheckingServerStatus,
    isSavingFolderConfig,
    isAdmin,
    sessionOwner,
    showAllUsersForAdmin,
    setShowAllUsersForAdmin,
    isCheckingAuth: isCheckingAuth || isCheckingServerStatus,
    needsAuth: !serverModeActive && needsAuth,
    driveConnected,
    driveUser,
    isSigningIn,
    authNotice,
    driveFiles,
    isLoadingFiles,
    isSyncingDrive,
    driveError,
    lastDriveSyncedAt,
    autoSaveDrive,
    activeRepoKey,
    activeFileName,
    activeDriveFile,
    confirmAction,
    setConfirmAction,
    handleConfirmAction,
    handleDriveSignIn,
    handleDriveLogout,
    handleSaveServerFolderId,
    refreshDriveFiles,
    loadFromDriveFile,
    requestSaveToDrive,
    requestToggleAutoSaveDrive,
    requestDeleteDriveFile,
    handleClearChatCache,
  };
}
