import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  DownloadCloud,
  FileCode2,
  FilePlus2,
  Folder,
  FolderOpen,
  GitBranch,
  MessageSquarePlus,
  Paperclip,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import type {
  ConnectedRepoState,
  DriveChatHistoryRecord,
  FileChangeSummary,
  GitHubUser,
  WorkspaceFile,
} from '../types';
import { listLocalRepoChatCaches } from '../lib/googleDriveChat';

interface FileTreePanelProps {
  files: WorkspaceFile[];
  changes: FileChangeSummary[];
  activeFilePath: string | null;
  attachedPaths: string[];
  onSelectFile: (path: string) => void;
  onToggleAttach: (path: string) => void;
  onAttachAllFiles: () => void;
  onClearAttachedFiles: () => void;
  onCreateFile: (path: string) => void;
  onDeleteFile: (path: string) => void;
  githubUser: GitHubUser | null;
  connectedRepo: ConnectedRepoState | null;
  isPulling: boolean;
  onPull: () => void;
  onNewChat: () => void;
  onCloseDrawer?: () => void;
  onOpenGitHubSettings: () => void;
  onLoadChatHistory?: (record: DriveChatHistoryRecord) => void;
  onDeleteChatHistory?: (storageKey: string) => void;
  currentUserUsername?: string | null;
  chatUpdateTrigger?: number;
}

interface TreeNode {
  name: string;
  path: string;
  isFolder: boolean;
  children: TreeNode[];
}

function buildTree(paths: string[]): TreeNode[] {
  const root: TreeNode[] = [];

  for (const fullPath of [...paths].sort((a, b) => a.localeCompare(b))) {
    const parts = fullPath.split('/');
    let current = root;
    let builtPath = '';
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      builtPath = builtPath ? `${builtPath}/${part}` : part;
      const isLast = i === parts.length - 1;
      let existing = current.find((n) => n.name === part && n.isFolder === !isLast);
      if (!existing) {
        existing = { name: part, path: builtPath, isFolder: !isLast, children: [] };
        current.push(existing);
      }
      current = existing.children;
    }
  }

  const sortNodes = (nodes: TreeNode[]): TreeNode[] => {
    nodes.sort((a, b) => {
      if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const n of nodes) {
      if (n.isFolder) sortNodes(n.children);
    }
    return nodes;
  };

  return sortNodes(root);
}

export function FileTreePanel(props: FileTreePanelProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(new Set());
  const [showNewFileInput, setShowNewFileInput] = useState(false);
  const [newFilePath, setNewFilePath] = useState('');
  const [newFileError, setNewFileError] = useState('');

  const recentChatHistories = useMemo(() => {
    return listLocalRepoChatCaches(props.currentUserUsername);
  }, [props.currentUserUsername, props.chatUpdateTrigger, props.files]);

  const changeMap = useMemo(() => {
    const map = new Map<string, FileChangeSummary>();
    for (const c of props.changes) {
      map.set(c.path, c);
    }
    return map;
  }, [props.changes]);

  const activeFilesCount = useMemo(
    () => props.files.filter((f) => !f.deleted).length,
    [props.files]
  );

  const visibleFilePaths = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return props.files
      .filter((f) => !f.deleted)
      .map((f) => f.path)
      .filter((p) => !q || p.toLowerCase().includes(q));
  }, [props.files, searchQuery]);

  const tree = useMemo(() => buildTree(visibleFilePaths), [visibleFilePaths]);

  const toggleFolder = (path: string): void => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const handleCreateFileSubmit = (e: React.FormEvent): void => {
    e.preventDefault();
    const clean = newFilePath.trim().replace(/^(?:\.\/|\/)+/, '');
    if (!clean) return;
    const segments = clean.split('/');
    if (
      clean.includes('\\') ||
      clean.includes('\0') ||
      segments.some((s) => !s || s === '.' || s === '..')
    ) {
      setNewFileError('Nama/path file tidak valid.');
      return;
    }
    setNewFileError('');
    props.onCreateFile(clean);
    setNewFilePath('');
    setShowNewFileInput(false);
  };

  const renderNode = (node: TreeNode, depth: number): React.ReactNode => {
    if (node.isFolder) {
      const isCollapsed = collapsedFolders.has(node.path) && !searchQuery.trim();
      return (
        <div key={`dir-${node.path}`}>
          <button
            type="button"
            onClick={() => toggleFolder(node.path)}
            style={{ paddingLeft: `${depth * 12 + 8}px` }}
            className="flex w-full items-center gap-1.5 rounded-md py-1.5 pr-2 text-left text-[12.5px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
          >
            {isCollapsed ? (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            )}
            {isCollapsed ? (
              <Folder className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            ) : (
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
            )}
            <span className="truncate">{node.name}</span>
          </button>
          {!isCollapsed && <div>{node.children.map((child) => renderNode(child, depth + 1))}</div>}
        </div>
      );
    }

    const isActive = props.activeFilePath === node.path;
    const isAttached = props.attachedPaths.includes(node.path);
    const change = changeMap.get(node.path);

    return (
      <div
        key={`file-${node.path}`}
        style={{ paddingLeft: `${depth * 12 + 22}px` }}
        className={`group flex items-center justify-between gap-1 rounded-md py-1 pr-1.5 transition-colors ${
          isActive
            ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-200'
            : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-indigo-950 dark:hover:text-indigo-200'
        }`}
      >
        <button
          type="button"
          onClick={() => props.onSelectFile(node.path)}
          className="flex min-w-0 flex-1 items-center gap-1.5 py-0.5 text-left text-[12.5px]"
        >
          <FileCode2
            className={`h-3.5 w-3.5 shrink-0 ${
              isActive ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'
            }`}
          />
          <span className="truncate">{node.name}</span>
        </button>

        <div className="flex shrink-0 items-center gap-0.5">
          {change && (
            <span
              title={change.status === 'added' ? 'File baru' : 'Dimodifikasi'}
              className={`px-1 font-mono text-[10px] font-semibold ${
                change.status === 'added'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {change.status === 'added' ? 'A' : 'M'}
            </span>
          )}
          <button
            type="button"
            onClick={() => props.onToggleAttach(node.path)}
            title={isAttached ? 'Lepas dari konteks chat AI' : 'Lampirkan ke konteks chat AI'}
            className={`rounded p-1 transition-colors ${
              isAttached
                ? 'text-indigo-600 dark:text-indigo-400'
                : 'text-slate-400 opacity-0 group-hover:opacity-100 hover:text-slate-700 dark:hover:text-indigo-200'
            }`}
          >
            <Paperclip className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => props.onDeleteFile(node.path)}
            title="Hapus file"
            className="rounded p-1 text-slate-400 opacity-0 transition-colors group-hover:opacity-100 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950 dark:hover:text-rose-300"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <aside className="flex h-full flex-col border-r border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-900">
      {/* Aksi Chat Baru ala Gemini Sidebar */}
      <div className="flex items-center gap-2 px-3 pt-3 pb-2">
        <button
          type="button"
          onClick={props.onNewChat}
          className="flex flex-1 items-center gap-2 rounded-full border border-slate-200 bg-white px-3.5 py-2 text-[12.5px] font-medium text-slate-800 shadow-2xs transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:border-indigo-500 dark:hover:bg-indigo-950 dark:hover:text-indigo-200 whitespace-nowrap"
        >
          <MessageSquarePlus className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
          Chat Baru
        </button>
        {props.onCloseDrawer && (
          <button
            type="button"
            onClick={props.onCloseDrawer}
            title="Tutup panel samping"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Riwayat Chat Terbaru (3 Terakhir) */}
      {recentChatHistories.length > 0 && (
        <div className="border-b border-slate-200 px-3 pb-2 pt-1 dark:border-slate-800">
          <div className="flex items-center justify-between pb-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <span>Riwayat Chat Terbaru (3)</span>
          </div>
          <div className="space-y-1.5">
            {recentChatHistories.map((item) => {
              const lastMsg = item.record.messages[item.record.messages.length - 1];
              const snippet = lastMsg?.content || `${item.record.messageCount} pesan`;
              return (
                <div
                  key={item.storageKey}
                  className="group/hist flex items-center justify-between gap-1.5 rounded-lg bg-white px-2.5 py-1.5 border border-slate-200/80 shadow-2xs hover:border-indigo-300 hover:bg-indigo-50/50 dark:border-slate-800 dark:bg-slate-950 dark:hover:border-indigo-500 dark:hover:bg-indigo-950/60"
                >
                  <button
                    type="button"
                    onClick={() => props.onLoadChatHistory?.(item.record)}
                    className="flex min-w-0 flex-1 flex-col text-left"
                  >
                    <div className="flex items-center gap-1">
                      <span className="truncate text-[11.5px] font-medium text-slate-800 dark:text-slate-200">
                        {item.record.repoFullName}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-slate-400">
                        ({item.record.messageCount})
                      </span>
                    </div>
                    <p className="truncate text-[10.5px] text-slate-500 dark:text-slate-400">
                      {snippet}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => props.onDeleteChatHistory?.(item.storageKey)}
                    title="Hapus riwayat chat"
                    className="rounded p-1 text-slate-400 opacity-60 transition-colors group-hover/hist:opacity-100 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950 dark:hover:text-rose-300"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Header File Explorer */}
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <div className="flex items-center gap-1.5 text-[12px] font-semibold text-slate-600 dark:text-slate-300">
          File Proyek
          <span className="font-mono text-[11px] font-normal tabular-nums text-slate-400">
            {activeFilesCount}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setShowNewFileInput((v) => !v)}
          title="Buat file baru"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
        >
          <FilePlus2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Search */}
      <div className="px-2.5 pb-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari file..."
            className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-2 text-[12px] text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
        </div>
      </div>

      {showNewFileInput && (
        <form
          onSubmit={handleCreateFileSubmit}
          className="space-y-1 border-b border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-950/60"
        >
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={newFilePath}
              onChange={(e) => {
                setNewFilePath(e.target.value);
                if (newFileError) setNewFileError('');
              }}
              placeholder="mis. src/utils/helper.ts"
              autoFocus
              className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2 py-1 font-mono text-[12px] text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
            <button
              type="submit"
              className="rounded-md bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-700 dark:hover:bg-indigo-500 whitespace-nowrap"
            >
              Buat
            </button>
          </div>
          {newFileError && (
            <p className="text-[11px] text-rose-600 dark:text-rose-400">{newFileError}</p>
          )}
        </form>
      )}

      {/* Aksi cepat lampirkan konteks */}
      <div className="space-y-1 border-b border-slate-100 px-3 py-1.5 text-[11px] text-slate-500 dark:border-slate-800/80 dark:text-slate-400">
        <div className="flex items-center justify-between gap-2">
          <span>
            Konteks penuh:{' '}
            <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
              {props.attachedPaths.length}
            </span>
          </span>
          <div className="flex items-center gap-2">
            {props.attachedPaths.length > 0 && (
              <button
                type="button"
                onClick={props.onClearAttachedFiles}
                className="font-medium text-rose-600 hover:underline dark:text-rose-400 whitespace-nowrap"
              >
                Lepas semua
              </button>
            )}
            <button
              type="button"
              onClick={props.onAttachAllFiles}
              className="font-medium text-indigo-600 hover:underline dark:text-indigo-400 whitespace-nowrap"
            >
              Lampirkan kode
            </button>
          </div>
        </div>
        <p className="text-[10.5px] leading-snug text-slate-400 dark:text-slate-500">
          {activeFilesCount} file otomatis terindeks ringan di Sandbox AI.
        </p>
      </div>

      {/* Tree view */}
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 py-2">
        {tree.length === 0 ? (
          <p className="px-3 py-6 text-center text-[12px] text-slate-400">
            Tidak ada file yang cocok.
          </p>
        ) : (
          tree.map((node) => renderNode(node, 0))
        )}
      </div>

      {/* Footer ringkas shortcut GitHub di dalam Pengaturan */}
      <div className="space-y-2 border-t border-slate-200 p-2.5 dark:border-slate-800">
        <button
          type="button"
          onClick={props.onOpenGitHubSettings}
          className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-left transition-colors hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-950 dark:hover:border-indigo-500 dark:hover:bg-indigo-950"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 truncate text-[12px] font-medium text-slate-800 dark:text-slate-200">
              <GitBranch className="h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-indigo-400" />
              <span className="truncate">
                {props.connectedRepo
                  ? `${props.connectedRepo.repo} · ${props.connectedRepo.branch}`
                  : props.githubUser
                  ? `@${props.githubUser.login}`
                  : 'GitHub belum terhubung'}
              </span>
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              {props.changes.length > 0
                ? `${props.changes.length} perubahan siap di-push`
                : 'Kelola pull & push di Pengaturan'}
            </div>
          </div>
          <Settings className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        </button>

        {props.connectedRepo && (
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={props.onPull}
              disabled={props.isPulling}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:border-indigo-500 dark:hover:bg-indigo-950 dark:hover:text-indigo-200 whitespace-nowrap"
            >
              {props.isPulling ? (
                <RefreshCw className="h-3 w-3 animate-spin" />
              ) : (
                <DownloadCloud className="h-3 w-3" />
              )}
              {props.isPulling ? 'Pulling...' : 'Pull'}
            </button>
            <button
              type="button"
              onClick={props.onOpenGitHubSettings}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                props.changes.length > 0
                  ? 'bg-indigo-600 text-white hover:bg-indigo-700 dark:hover:bg-indigo-500'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:border-indigo-500 dark:hover:bg-indigo-950 dark:hover:text-indigo-200'
              }`}
            >
              <UploadCloud className="h-3 w-3" />
              {props.changes.length > 0 ? `Push (${props.changes.length})` : 'Push'}
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
