/**
 * useWorkspaceFiles — mengelola berkas proyek di sandbox, lampiran konteks,
 * pratinjau diff, serta operasi buat/ubah/hapus/revert file.
 */
import { useMemo, useState } from 'react';
import type {
  ChatMessage,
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
  const [activeFilePath, setActiveFilePath] = useState<string | null>('src/app.ts');
  const [attachedPaths, setAttachedPaths] = useState<string[]>(['src/app.ts']);
  const [previewEdit, setPreviewEdit] = useState<ProposedFileEdit | null>(null);

  const changes = useMemo(() => getFileChanges(files), [files]);
  const activeFile = useMemo(
    () => files.find((f) => f.path === activeFilePath && !f.deleted) || null,
    [files, activeFilePath]
  );
  const totalWorkspaceFiles = useMemo(
    () => files.filter((f) => !f.deleted).length,
    [files]
  );

  const handleSelectFile = (path: string): void => {
    setActiveFilePath(path);
    setPreviewEdit(null);
    onOpenEditorTab('editor');
    if (window.innerWidth < 1024) {
      onCloseMobileSidebar();
    }
  };

  const handleSelectDiffFile = (path: string): void => {
    setActiveFilePath(path);
    setPreviewEdit(null);
    onOpenEditorTab('diff');
  };

  const handleToggleAttach = (path: string): void => {
    setAttachedPaths((prev) =>
      prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path]
    );
  };

  const handleAttachAllFiles = (
    config: OpenRouterConfig,
    messages: ChatMessage[],
    chatInput: string
  ): void => {
    const activeFiles = files.filter((f) => !f.deleted);
    const smartFiles = activeFiles.filter((f) => !isHeavyOrBoilerplateFile(f.path, f.content));
    const chosen = smartFiles.length > 0 ? smartFiles : activeFiles;
    const chosenPaths = chosen.map((f) => f.path);
    const skippedCount = activeFiles.length - chosenPaths.length;

    setAttachedPaths(chosenPaths);

    const nextUsage = computeContextUsage(config, messages, chatInput, files, chosenPaths);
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
  };

  const handleActivateLightweightSandbox = (
    onEnableSandboxConfig: () => void
  ): void => {
    const activeTarget =
      activeFilePath && files.some((f) => f.path === activeFilePath && !f.deleted)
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
  };

  const handleClearAttachedFiles = (): void => {
    setAttachedPaths([]);
  };

  const handleCreateFile = (path: string): void => {
    if (files.some((f) => f.path === path && !f.deleted)) {
      setActiveFilePath(path);
      onOpenEditorTab('editor');
      return;
    }
    setFiles((prev) => {
      const existingIdx = prev.findIndex((f) => f.path === path);
      if (existingIdx !== -1) {
        const next = [...prev];
        next[existingIdx] = { ...next[existingIdx], content: '', deleted: false };
        return next;
      }
      return [...prev, { path, content: '', baseContent: null }];
    });
    setActiveFilePath(path);
    setAttachedPaths((prev) => (prev.includes(path) ? prev : [...prev, path]));
    onOpenEditorTab('editor');
  };

  const handleUpdateFileContent = (path: string, content: string): void => {
    setFiles((prev) => prev.map((f) => (f.path === path ? { ...f, content } : f)));
  };

  const handleDeleteFile = (path: string): void => {
    setFiles((prev) => {
      const target = prev.find((f) => f.path === path);
      if (!target) return prev;
      if (target.baseContent === null) {
        return prev.filter((f) => f.path !== path);
      }
      return prev.map((f) => (f.path === path ? { ...f, deleted: true } : f));
    });
    setAttachedPaths((prev) => prev.filter((p) => p !== path));
    if (activeFilePath === path) {
      setActiveFilePath(null);
    }
  };

  const handleRevertFile = (path: string): void => {
    setFiles((prev) => {
      const target = prev.find((f) => f.path === path);
      if (!target) return prev;
      if (target.baseContent === null) {
        return prev.filter((f) => f.path !== path);
      }
      return prev.map((f) =>
        f.path === path ? { ...f, content: f.baseContent ?? '', deleted: false } : f
      );
    });
    pushToast({ type: 'info', title: `Perubahan pada ${path} dibatalkan` });
  };

  const applyEditToWorkspace = (
    edit: ProposedFileEdit
  ): { ok: boolean; error?: string; appliedPatches?: number; failedPatches?: number } => {
    if (edit.action === 'delete') {
      handleDeleteFile(edit.path);
      return { ok: true };
    }
    if (edit.action === 'patch') {
      const target = files.find((f) => f.path === edit.path && !f.deleted);
      if (!target) {
        return {
          ok: false,
          error: `File ${edit.path} tidak ditemukan di workspace untuk ditambal.`,
        };
      }
      const patchRes = applyPatchBlocksToContent(target.content, edit.patches || []);
      if (patchRes.appliedCount === 0) {
        return {
          ok: false,
          error:
            patchRes.firstError ||
            `Tidak ada blok <search> yang cocok dengan isi ${edit.path}.`,
          appliedPatches: 0,
          failedPatches: patchRes.failedCount,
        };
      }
      setFiles((prev) =>
        prev.map((f) =>
          f.path === edit.path ? { ...f, content: patchRes.content, deleted: false } : f
        )
      );
      setActiveFilePath(edit.path);
      return {
        ok: true,
        appliedPatches: patchRes.appliedCount,
        failedPatches: patchRes.failedCount,
        error: patchRes.firstError,
      };
    }
    setFiles((prev) => {
      const idx = prev.findIndex((f) => f.path === edit.path);
      if (idx === -1) {
        return [...prev, { path: edit.path, content: edit.content, baseContent: null }];
      }
      const next = [...prev];
      next[idx] = { ...next[idx], content: edit.content, deleted: false };
      return next;
    });
    setActiveFilePath(edit.path);
    return { ok: true };
  };

  const applyPulledWorkspace = (
    pulledFiles: WorkspaceFile[],
    defaultPick: string | null
  ): void => {
    setFiles(pulledFiles);
    setActiveFilePath(defaultPick);
    setAttachedPaths(defaultPick ? [defaultPick] : []);
    setPreviewEdit(null);
  };

  const markWorkspacePushed = (syncedFileShas: Record<string, string>): void => {
    setFiles((prev) =>
      prev
        .filter((f) => !f.deleted)
        .map((f) => ({
          ...f,
          baseContent: f.content,
          sha: syncedFileShas[f.path] || f.sha,
        }))
    );
  };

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
    applyPulledWorkspace,
    markWorkspacePushed,
  };
}
