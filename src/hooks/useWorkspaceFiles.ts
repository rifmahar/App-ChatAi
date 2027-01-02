/**
 * useWorkspaceFiles — mengelola berkas proyek di sandbox, lampiran konteks,
 * pratinjau diff, serta operasi buat/ubah/hapus/revert file.
 *
 * Catatan penting:
 * - Semua mutasi file melewati `commitFiles` yang memperbarui `filesRef` dan
 *   state React secara sinkron. Ini mencegah bug "stale closure" saat beberapa
 *   patch diterapkan berurutan ke file yang sama (mis. tombol Terapkan Semua).
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import type {
  ChatMessage,
  FailedPatchBlockInfo,
  OpenRouterConfig,
  ProposedFileEdit,
  WorkspaceFile,
} from '../types';
import { INITIAL_STARTER_FILES } from '../data/starterWorkspace';
import { getFileChanges } from '../lib/diff';
import {
  computeContextUsage,
  formatTokenCount,
  isHeavyOrBoilerplateFile,
} from '../lib/api';
import { applyPatchBlocksToContent } from '../lib/fileParser';
import { isSensitivePath } from '../lib/assistantLint';
import type { PushToastFn } from './useToasts';

export interface UseWorkspaceFilesOptions {
  pushToast: PushToastFn;
  onOpenEditorTab: (tab: 'editor' | 'diff') => void;
  onCloseMobileSidebar: () => void;
}

export function useWorkspaceFiles({
  pushToast,
  onOpenEditorTab,
  onCloseMobileSidebar,
}: UseWorkspaceFilesOptions) {
  const [files, setFiles] = useState<WorkspaceFile[]>(INITIAL_STARTER_FILES);
  const filesRef = useRef<WorkspaceFile[]>(INITIAL_STARTER_FILES);
  const [activeFilePath, setActiveFilePath] = useState<string | null>('src/app.ts');
  const [attachedPaths, setAttachedPaths] = useState<string[]>(['src/app.ts']);
  const [previewEdit, setPreviewEdit] = useState<ProposedFileEdit | null>(null);

  /**
   * Simpan state file + ref secara sinkron. Aman dipanggil berkali-kali dalam
   * satu tick (mis. loop Terapkan Semua) karena pembacaan berikutnya selalu
   * memakai `filesRef.current` yang sudah terbarui.
   */
  const commitFiles = useCallback((next: WorkspaceFile[]): void => {
    filesRef.current = next;
    setFiles(next);
  }, []);

  const changes = useMemo(() => getFileChanges(files), [files]);
  const activeFile = useMemo(
    () => files.find((f) => f.path === activeFilePath && !f.deleted) || null,
    [files, activeFilePath]
  );
  const totalWorkspaceFiles = useMemo(
    () => files.filter((f) => !f.deleted).length,
    [files]
  );

  const handleSelectFile = useCallback(
    (path: string): void => {
      setActiveFilePath(path);
      setPreviewEdit(null);
      onOpenEditorTab('editor');
      if (window.innerWidth < 1024) {
        onCloseMobileSidebar();
      }
    },
    [onOpenEditorTab, onCloseMobileSidebar]
  );

  const handleSelectDiffFile = useCallback(
    (path: string): void => {
      setActiveFilePath(path);
      setPreviewEdit(null);
      onOpenEditorTab('diff');
    },
    [onOpenEditorTab]
  );

  const handleToggleAttach = useCallback((path: string): void => {
    setAttachedPaths((prev) =>
      prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path]
    );
  }, []);

  // Distabilkan dengan useCallback agar memo() di App.tsx (ChatPanel/FileTreePanel/
  // SettingsModal) tetap efektif; isi file selalu dibaca via filesRef.
  const handleAttachAllFiles = useCallback(
    (config: OpenRouterConfig, messages: ChatMessage[], chatInput: string): void => {
      const activeFiles = filesRef.current.filter((f) => !f.deleted);
      const smartFiles = activeFiles.filter((f) => !isHeavyOrBoilerplateFile(f.path, f.content));
      const chosen = smartFiles.length > 0 ? smartFiles : activeFiles;
      const chosenPaths = chosen.map((f) => f.path);
      const skippedCount = activeFiles.length - chosenPaths.length;

      setAttachedPaths(chosenPaths);

      const nextUsage = computeContextUsage(config, messages, chatInput, filesRef.current, chosenPaths);
      if (nextUsage.totalTokens > 90_000) {
        pushToast({
          type: 'info',
          title: `${chosenPaths.length} file dilampirkan (~${formatTokenCount(nextUsage.totalTokens)} token)`,
          detail:
            'Payload cukup besar untuk model :free. Anda bisa beralih ke Mode Sandbox Ringan agar AI membaca file seperlunya saja.',
        });
      } else {
        pushToast({
          type: 'info',
          title: `${chosenPaths.length} file kode dilampirkan`,
          detail:
            skippedCount > 0
              ? `${skippedCount} file aset/boilerplate besar dilewati otomatis (tetap terindeks di Sandbox).`
              : undefined,
        });
      }
    },
    [pushToast]
  );

  const handleActivateLightweightSandbox = useCallback(
    (onEnableSandboxConfig: () => void): void => {
      const activeTarget =
        activeFilePath && filesRef.current.some((f) => f.path === activeFilePath && !f.deleted)
          ? [activeFilePath]
          : [];
      setAttachedPaths(activeTarget);
      onEnableSandboxConfig();
      pushToast({
        type: 'success',
        title: 'Mode Sandbox Ringan aktif',
        detail:
          activeTarget.length > 0
            ? `Semua ${totalWorkspaceFiles} file tetap terindeks; hanya ${activeTarget[0]} yang dikirim penuh.`
            : `Semua ${totalWorkspaceFiles} file terindeks ringan — AI akan membaca isi file seperlunya.`,
      });
    },
    [activeFilePath, totalWorkspaceFiles, pushToast]
  );

  const handleClearAttachedFiles = useCallback((): void => {
    setAttachedPaths([]);
  }, []);

  const handleCreateFile = (path: string): void => {
    const current = filesRef.current;
    const existingIdx = current.findIndex((f) => f.path === path);

    if (existingIdx !== -1 && !current[existingIdx].deleted) {
      setActiveFilePath(path);
      onOpenEditorTab('editor');
      return;
    }

    if (existingIdx !== -1) {
      const next = [...current];
      // File ini pernah dihapus secara soft (masih punya baseContent dari Git).
      // Hidupkan kembali dengan isi aslinya — bukan string kosong — agar tidak
      // muncul sebagai perubahan semu di Diff dan tidak menimpa repo saat push.
      next[existingIdx] = {
        ...next[existingIdx],
        content: next[existingIdx].baseContent ?? '',
        deleted: false,
      };
      commitFiles(next);
    } else {
      commitFiles([...current, { path, content: '', baseContent: null }]);
    }

    setActiveFilePath(path);
    setAttachedPaths((prev) => (prev.includes(path) ? prev : [...prev, path]));
    onOpenEditorTab('editor');
  };

  const handleUpdateFileContent = useCallback(
    (path: string, content: string): void => {
      commitFiles(filesRef.current.map((f) => (f.path === path ? { ...f, content } : f)));
    },
    [commitFiles]
  );

  const handleDeleteFile = useCallback(
    (path: string): void => {
      const current = filesRef.current;
      const target = current.find((f) => f.path === path);
      if (!target) return;

      const next =
        target.baseContent === null
          ? current.filter((f) => f.path !== path)
          : current.map((f) => (f.path === path ? { ...f, deleted: true } : f));

      commitFiles(next);
      setAttachedPaths((prev) => prev.filter((p) => p !== path));
      setActiveFilePath((prev) => (prev === path ? null : prev));
    },
    [commitFiles]
  );

  const handleRevertFile = useCallback(
    (path: string): void => {
      const current = filesRef.current;
      const target = current.find((f) => f.path === path);
      if (!target) return;

      if (target.baseContent === null) {
        commitFiles(current.filter((f) => f.path !== path));
        setAttachedPaths((prev) => prev.filter((p) => p !== path));
        setActiveFilePath((prev) => (prev === path ? null : prev));
      } else {
        commitFiles(
          current.map((f) =>
            f.path === path ? { ...f, content: f.baseContent ?? '', deleted: false } : f
          )
        );
      }

      pushToast({ type: 'info', title: `Perubahan pada ${path} dibatalkan` });
    },
    [commitFiles, pushToast]
  );

  const applyEditToWorkspace = useCallback(
    (
      edit: ProposedFileEdit,
      opts?: { bypassSensitiveGuard?: boolean }
    ): {
      ok: boolean;
      error?: string;
      appliedPatches?: number;
      failedPatches?: number;
      failedBlocks?: FailedPatchBlockInfo[];
    } => {
      const current = filesRef.current;

      // GUARDRAIL file sensitif (server/**, .env*, package.json, lockfile):
      // blokir penerapan langsung; hanya bisa dilewati lewat modal konfirmasi
      // eksplisit di App (bypassSensitiveGuard: true).
      if (!opts?.bypassSensitiveGuard && isSensitivePath(edit.path)) {
        return {
          ok: false,
          error:
            `GUARDRAIL: "${edit.path}" adalah file sensitif (server/.env/package.json/lockfile). ` +
            'Buka pratinjau diff lalu konfirmasi secara eksplisit untuk menerapkannya.',
        };
      }

      if (edit.action === 'delete') {
        const target = current.find((f) => f.path === edit.path);
        if (target) {
          const next =
            target.baseContent === null
              ? current.filter((f) => f.path !== edit.path)
              : current.map((f) => (f.path === edit.path ? { ...f, deleted: true } : f));
          commitFiles(next);
        }
        setAttachedPaths((prev) => prev.filter((p) => p !== edit.path));
        setActiveFilePath((prev) => (prev === edit.path ? null : prev));
        return { ok: true };
      }

      if (edit.action === 'patch') {
        const idx = current.findIndex((f) => f.path === edit.path && !f.deleted);
        if (idx === -1) {
          return {
            ok: false,
            error: `File ${edit.path} tidak ditemukan di workspace untuk ditambal.`,
          };
        }

        const patchRes = applyPatchBlocksToContent(current[idx].content, edit.patches || []);
        if (patchRes.appliedCount === 0) {
          return {
            ok: false,
            error:
              patchRes.firstError ||
              `Tidak ada blok <search> yang cocok dengan isi ${edit.path}.`,
            appliedPatches: 0,
            failedPatches: patchRes.failedCount,
            failedBlocks: patchRes.failedBlocks,
          };
        }

        const next = [...current];
        next[idx] = { ...next[idx], content: patchRes.content, deleted: false };
        commitFiles(next);
        setActiveFilePath(edit.path);
        return {
          ok: true,
          appliedPatches: patchRes.appliedCount,
          failedPatches: patchRes.failedCount,
          failedBlocks: patchRes.failedBlocks,
          error: patchRes.firstError,
        };
      }

      // upsert
      const idx = current.findIndex((f) => f.path === edit.path);
      const next = [...current];
      if (idx === -1) {
        next.push({ path: edit.path, content: edit.content, baseContent: null });
      } else {
        next[idx] = { ...next[idx], content: edit.content, deleted: false };
      }
      commitFiles(next);
      setActiveFilePath(edit.path);
      return { ok: true };
    },
    [commitFiles]
  );

  /**
   * Undo arsip: kembalikan file ke kondisi SEBELUM usulan AI diterapkan.
   * - File baru buatan AI (baseContent === null) → dihapus kembali dari workspace.
   * - File lama → konten dikembalikan ke baseContent (sekaligus dibatalkan status terhapus bila ada).
   */
  const undoAppliedEdit = useCallback(
    (edit: ProposedFileEdit): void => {
      const current = filesRef.current;
      const target = current.find((f) => f.path === edit.path);
      if (!target) return;

      if (target.baseContent === null) {
        commitFiles(current.filter((f) => f.path !== edit.path));
        setAttachedPaths((prev) => prev.filter((p) => p !== edit.path));
        setActiveFilePath((prev) => (prev === edit.path ? null : prev));
        return;
      }

      commitFiles(
        current.map((f) =>
          f.path === edit.path ? { ...f, content: f.baseContent ?? '', deleted: false } : f
        )
      );
    },
    [commitFiles]
  );

  const applyPulledWorkspace = useCallback(
    (pulledFiles: WorkspaceFile[], defaultPick: string | null): void => {
      commitFiles(pulledFiles);
      setActiveFilePath(defaultPick);
      setAttachedPaths(defaultPick ? [defaultPick] : []);
      setPreviewEdit(null);
    },
    [commitFiles]
  );

  const markWorkspacePushed = useCallback(
    (syncedFileShas: Record<string, string>): void => {
      commitFiles(
        filesRef.current
          .filter((f) => !f.deleted)
          .map((f) => ({
            ...f,
            baseContent: f.content,
            sha: syncedFileShas[f.path] || f.sha,
          }))
      );
    },
    [commitFiles]
  );

  return {
    files,
    activeFilePath,
    attachedPaths,
    previewEdit,
    setPreviewEdit,
    changes,
    activeFile,
    totalWorkspaceFiles,
    handleSelectFile,
    handleSelectDiffFile,
    handleToggleAttach,
    handleAttachAllFiles,
    handleActivateLightweightSandbox,
    handleClearAttachedFiles,
    handleCreateFile,
    handleUpdateFileContent,
    handleDeleteFile,
    handleRevertFile,
    applyEditToWorkspace,
    undoAppliedEdit,
    applyPulledWorkspace,
    markWorkspacePushed,
  };
}