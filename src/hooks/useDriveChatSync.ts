/**
 * useDriveChatSync — sinkronisasi otomatis riwayat chat berbentuk JSON per repositori GitHub
 * ke Google Drive (dengan folder khusus `KodeSync Studio - Chat History`), serta cadangan
 * lokal non-rahasia di browser agar progres tidak hilang saat reload.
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
import {
  clearCachedDriveToken,
  getDriveAccessToken,
  googleDriveLogout,
  googleDriveSignIn,
  initDriveAuth,
} from '../lib/googleDriveAuth';
import {
  buildDriveChatRecord,
  deleteDriveChatFile,
  DriveAuthExpiredError,
  listDriveChatFiles,
  normalizeRepoKey,
  readDriveAutoSavePref,
  readDriveChatHistory,
  readLocalRepoChatCache,
  repoKeyToDriveFilename,
  upsertDriveChatHistory,
  writeDriveAutoSavePref,
  writeLocalRepoChatCache,
} from '../lib/googleDriveChat';
import type { PushToastFn } from './useToasts';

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
  connectedRepo,
  messages,
  isStreaming,
  config,
  setConfig,
  attachedPaths,
  replaceMessages,
  pushToast,
}: UseDriveChatSyncOptions) {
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

  const activeRepoKey = useMemo(
    () =>
      connectedRepo
        ? normalizeRepoKey(`${connectedRepo.owner}/${connectedRepo.repo}`)
        : 'local/workspace',
    [connectedRepo]
  );

  const activeBranch = connectedRepo?.branch || 'main';
  const activeFileName = useMemo(
    () => repoKeyToDriveFilename(activeRepoKey),
    [activeRepoKey]
  );

  const activeDriveFile = useMemo(
    () =>
      driveFiles.find(
        (f) => f.repoFullName.toLowerCase() === activeRepoKey.toLowerCase()
      ) || null,
    [driveFiles, activeRepoKey]
  );

  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const prevRepoKeyRef = useRef<string | null>(null);
  const prevStreamingRef = useRef(false);
  const skipNextLocalRestoreRef = useRef(false);

  const handleExpiredToken = useCallback((notice?: string): void => {
    clearCachedDriveToken();
    setNeedsAuth(true);
    setDriveError(notice || 'Sesi Google Drive berakhir. Klik Sign in with Google untuk lanjut.');
    setAuthNotice(notice || 'Izin sesi Google Drive perlu diperbarui.');
  }, []);

  const refreshDriveFiles = useCallback(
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
        setDriveFiles(list);
        return list;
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
    [handleExpiredToken]
  );

  // Pantau status Firebase Auth untuk Google Drive
  useEffect(() => {
    const unsubscribe = initDriveAuth(
      (signedInUser, accessToken) => {
        setDriveUser(signedInUser);
        setNeedsAuth(false);
        setIsCheckingAuth(false);
        setAuthNotice(null);
        void refreshDriveFiles(accessToken);
      },
      (signedInUser) => {
        setDriveUser(signedInUser || null);
        setNeedsAuth(true);
        setIsCheckingAuth(false);
        setDriveFiles([]);
      }
    );
    return unsubscribe;
  }, [refreshDriveFiles]);

  const loadFromDriveFile = useCallback(
    async (
      fileId: string,
      options?: { silent?: boolean; explicitToken?: string }
    ): Promise<boolean> => {
      const token = options?.explicitToken || getDriveAccessToken();
      if (!token) {
        handleExpiredToken();
        return false;
      }
      setIsSyncingDrive(true);
      setDriveError(null);
      try {
        const record = await readDriveChatHistory(token, fileId);
        replaceMessages(record.messages);
        writeLocalRepoChatCache(record);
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
            detail: `Repo: ${record.repoFullName} dari Google Drive`,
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
    [config.projectMemory, handleExpiredToken, pushToast, replaceMessages, setConfig]
  );

  const executeSaveToDrive = useCallback(
    async (options?: {
      silent?: boolean;
      existingFileId?: string;
      explicitToken?: string;
    }): Promise<boolean> => {
      const token = options?.explicitToken || getDriveAccessToken();
      if (!token) {
        handleExpiredToken();
        return false;
      }
      if (messagesRef.current.length === 0) return false;

      setIsSyncingDrive(true);
      setDriveError(null);
      try {
        const record = buildDriveChatRecord({
          repoFullName: activeRepoKey,
          branch: activeBranch,
          projectMemory: config.projectMemory,
          attachedPaths,
          messages: messagesRef.current,
        });
        writeLocalRepoChatCache(record);
        const savedEntry = await upsertDriveChatHistory(
          token,
          record,
          options?.existingFileId ?? activeDriveFile?.fileId
        );
        setDriveFiles((prev) => {
          const filtered = prev.filter((f) => f.fileId !== savedEntry.fileId);
          return [savedEntry, ...filtered];
        });
        setLastDriveSyncedAt(record.updatedAt);
        if (!options?.silent) {
          pushToast({
            type: 'success',
            title: `Riwayat chat disimpan ke Google Drive`,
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
      attachedPaths,
      config.projectMemory,
      handleExpiredToken,
      pushToast,
    ]
  );

  // Login Google Drive
  const handleDriveSignIn = useCallback(async (): Promise<void> => {
    setIsSigningIn(true);
    setAuthNotice(null);
    setDriveError(null);
    try {
      const result = await googleDriveSignIn();
      if (!result) return;
      setDriveUser(result.user);
      setNeedsAuth(false);
      const list = await refreshDriveFiles(result.accessToken);
      const matched = list.find(
        (f) => f.repoFullName.toLowerCase() === activeRepoKey.toLowerCase()
      );
      if (matched && messagesRef.current.length === 0) {
        await loadFromDriveFile(matched.fileId, {
          silent: false,
          explicitToken: result.accessToken,
        });
      } else {
        pushToast({
          type: 'success',
          title: 'Google Drive terhubung',
          detail: `${list.length} file riwayat JSON ditemukan di Drive.`,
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
  }, [activeRepoKey, loadFromDriveFile, pushToast, refreshDriveFiles]);

  const handleDriveLogout = useCallback(async (): Promise<void> => {
    await googleDriveLogout();
    setDriveUser(null);
    setNeedsAuth(true);
    setDriveFiles([]);
    setLastDriveSyncedAt(null);
    setAutoSaveDrive(false);
    writeDriveAutoSavePref(false);
    pushToast({ type: 'info', title: 'Sesi Google Drive diputuskan' });
  }, [pushToast]);

  // Simpan cadangan lokal per repo setiap kali percakapan berubah (tanpa menyentuh Drive kecuali diizinkan)
  useEffect(() => {
    if (!appAuthenticated || isStreaming || messages.length === 0) return;
    const timer = window.setTimeout(() => {
      const record = buildDriveChatRecord({
        repoFullName: activeRepoKey,
        branch: activeBranch,
        projectMemory: config.projectMemory,
        attachedPaths,
        messages,
      });
      writeLocalRepoChatCache(record);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [
    appAuthenticated,
    isStreaming,
    messages,
    activeRepoKey,
    activeBranch,
    config.projectMemory,
    attachedPaths,
  ]);

  // Pulihkan riwayat otomatis saat reload atau saat Pull/ganti repo GitHub
  useEffect(() => {
    if (!appAuthenticated) return;
    const prevKey = prevRepoKeyRef.current;
    prevRepoKeyRef.current = activeRepoKey;

    if (prevKey === activeRepoKey) return;
    if (skipNextLocalRestoreRef.current) {
      skipNextLocalRestoreRef.current = false;
      return;
    }

    const switchingToRealRepo = prevKey === 'local/workspace' && activeRepoKey !== 'local/workspace';
    if (messagesRef.current.length > 0 && !switchingToRealRepo) {
      return;
    }

    let cancelled = false;
    const restore = async (): Promise<void> => {
      const token = getDriveAccessToken();
      if (token && !needsAuth) {
        const matched =
          driveFiles.find(
            (f) => f.repoFullName.toLowerCase() === activeRepoKey.toLowerCase()
          ) || null;
        if (matched && !cancelled) {
          const ok = await loadFromDriveFile(matched.fileId, {
            silent: activeRepoKey === 'local/workspace',
            explicitToken: token,
          });
          if (ok) return;
        }
      }

      const localCached = readLocalRepoChatCache(activeRepoKey);
      if (!cancelled && localCached && localCached.messages.length > 0) {
        replaceMessages(localCached.messages);
        if (activeRepoKey !== 'local/workspace') {
          pushToast({
            type: 'info',
            title: `Riwayat chat ${activeRepoKey} dipulihkan`,
            detail: `${localCached.messages.length} pesan dari cache lokal browser.`,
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
    activeRepoKey,
    needsAuth,
    driveFiles,
    loadFromDriveFile,
    replaceMessages,
    pushToast,
  ]);

  // Auto-save ke Google Drive setelah balasan AI selesai jika pengguna sudah mengaktifkan izin Auto-Save
  useEffect(() => {
    const wasStreaming = prevStreamingRef.current;
    prevStreamingRef.current = isStreaming;

    if (
      wasStreaming &&
      !isStreaming &&
      autoSaveDrive &&
      !needsAuth &&
      messages.length > 0
    ) {
      void executeSaveToDrive({ silent: true });
    }
  }, [isStreaming, autoSaveDrive, needsAuth, messages.length, executeSaveToDrive]);

  const requestSaveToDrive = useCallback((): void => {
    if (needsAuth || !getDriveAccessToken()) {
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
    executeSaveToDrive,
    handleDriveSignIn,
    needsAuth,
    pushToast,
  ]);

  const requestToggleAutoSaveDrive = useCallback((): void => {
    if (autoSaveDrive) {
      setAutoSaveDrive(false);
      writeDriveAutoSavePref(false);
      pushToast({ type: 'info', title: 'Auto-Save Google Drive dimatikan' });
      return;
    }
    if (needsAuth || !getDriveAccessToken()) {
      pushToast({
        type: 'info',
        title: 'Hubungkan Google Drive terlebih dahulu',
        detail: 'Klik Sign in with Google sebelum mengaktifkan simpan otomatis.',
      });
      return;
    }
    setConfirmAction({
      kind: 'enable-autosave',
      repoFullName: activeRepoKey,
      fileName: activeFileName,
    });
  }, [activeFileName, activeRepoKey, autoSaveDrive, needsAuth, pushToast]);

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
      const token = getDriveAccessToken();
      if (!token) {
        handleExpiredToken();
        return;
      }
      setIsSyncingDrive(true);
      try {
        await deleteDriveChatFile(token, action.file.fileId);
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
  }, [confirmAction, executeSaveToDrive, handleExpiredToken, pushToast]);

  return {
    isCheckingAuth,
    needsAuth,
    driveConnected: !needsAuth && Boolean(driveUser),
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
    refreshDriveFiles,
    loadFromDriveFile,
    requestSaveToDrive,
    requestToggleAutoSaveDrive,
    requestDeleteDriveFile,
  };
}
