import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Eraser,
  FolderOpen,
  FolderTree,
  GitBranch,
  Globe,
  GripHorizontal,
  Image as ImageIcon,
  KeyRound,
  ListChecks,
  Paperclip,
  Play,
  Rocket,
  RotateCcw,
  Search,
  Smartphone,
  Sparkles,
  Square,
  Wand2,
  X,
} from 'lucide-react';
import { PromptPresetPanel } from './PromptPresetPanel';
import { ReasoningActivityCard } from './chat/ReasoningActivityCard';
import { PrdBuilderModal, type SavePrdPayload } from './modals/PrdBuilderModal';
import { BuildModal } from './modals/BuildModal';
import { PROMPT_PRESETS, PROMPT_PRESET_CATEGORIES } from '../data/promptPresets';
import {
  isBuildCategory,
  FEATURE_SUGGESTIONS,
  type BuildCategoryId,
  type BuildContext,
} from '../data/buildCategories';
import type { PromptPreset } from '../data/promptPresets';
import type {
  ChatImageAttachment,
  ChatMessage,
  ContextUsageInfo,
  OpenRouterConfig,
  OpenRouterModel,
  ProposedFileEdit,
  SettingsTab,
  WorkspaceFile,
} from '../types';
import { CURATED_OPENROUTER_MODELS } from '../data/starterWorkspace';
import { formatTokenCount } from '../lib/api';
import { MAX_CHAT_IMAGES, processImageFile } from '../lib/imageAttachment';
import { SafeMarkdown } from '../lib/markdown';
import { hasLikelyUnparsedFixBlock } from '../lib/fileParser';
import { collectUnresolvedFailedEdits } from '../lib/changesTracker';
import { detectPendingAiAction } from '../lib/pendingActionDetector';
import { enhanceUserPrompt } from '../lib/promptEnhancer';

interface ChatPanelProps {
  messages: ChatMessage[];
  inputValue: string;
  onInputChange: (val: string) => void;
  attachedImages: ChatImageAttachment[];
  onAttachedImagesChange: (imgs: ChatImageAttachment[]) => void;
  onSendMessage: (overrideText?: string) => void;
  onRetryMessage: (messageId: string) => void;
  onContinueMessage: (messageId: string) => void;
  onDismissTruncated: (messageId: string) => void;
  onStopStreaming: () => void;
  onClearChat: () => void;
  isStreaming: boolean;
  config: OpenRouterConfig;
  configuredSecrets: string[];
  models: OpenRouterModel[];
  contextUsage: ContextUsageInfo;
  totalWorkspaceFiles: number;
  workspaceFiles: WorkspaceFile[];
  attachedPaths: string[];
  onToggleAttach: (path: string) => void;
  onClearAttachedFiles: () => void;
  onActivateLightweightSandbox: () => void;
  onSelectModel: (modelId: string) => void;
  sidebarOpen: boolean;
  onOpenFilesDrawer: () => void;
  onOpenSettingsTab: (tab: SettingsTab) => void;
  onPreviewProposedEdit: (edit: ProposedFileEdit) => void;
  onApplyProposedEdit: (messageId: string, edit: ProposedFileEdit) => void;
  onApplyAllEdits: (messageId: string, edits: ProposedFileEdit[]) => void;
  onRequestAiFixPatch: (edit: ProposedFileEdit) => void;
  onRequestAiFixMultiplePatches: (edits: ProposedFileEdit[]) => void;
  onOpenChangesPanel: () => void;
  onApprovePendingAction: (prompt: string, targetFiles: string[]) => void;
  driveConnected: boolean;
  driveMode?: 'server-sa' | 'oauth';
  driveOwnerLabel?: string;
  isSigningInDrive: boolean;
  driveSavedRepoCount: number;
  activeDriveRepoFile: { repoFullName: string; messageCount?: number } | null;
  onSignInDrive: () => void;
  onRestoreActiveDriveChat: () => void;
  onSavePrdDocument: (opts: SavePrdPayload) => void;
}

const DEFAULT_COMPOSER_HEIGHT = 48;
const MIN_COMPOSER_HEIGHT = 44;
const MAX_COMPOSER_HEIGHT = 480;

export function ChatPanel(props: ChatPanelProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const filePopoverRef = useRef<HTMLDivElement | null>(null);
  const [presetPanelOpen, setPresetPanelOpen] = useState(false);
  const [buildModalOpen, setBuildModalOpen] = useState(false);
  // Preselect jenis build saat modal dibuka dari tombol aksi hero (Build APK/Web).
  const [buildPreselect, setBuildPreselect] = useState<BuildCategoryId | null>(null);
  const [prdModalOpen, setPrdModalOpen] = useState(false);
  const [prdPreset, setPrdPreset] = useState<PromptPreset | null>(null);
  // Konteks build aktif (dari menu Build) — dipakai mode "Add New PRD".
  const [buildContext, setBuildContext] = useState<BuildContext | null>(null);
  // Mode "Tulis Ide di Chat": chip saran fitur aktif di bawah textarea.
  const [showBuildSuggestions, setShowBuildSuggestions] = useState(false);
  const [usedSuggestionIds, setUsedSuggestionIds] = useState<string[]>([]);
  const [expandedPayloadId, setExpandedPayloadId] = useState<string | null>(null);
  const [expandedReasoningId, setExpandedReasoningId] = useState<string | null>(null);
  const [expandedUserFilesId, setExpandedUserFilesId] = useState<string | null>(null);
  const [showAllAttachments, setShowAllAttachments] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [isEnhancing, setIsEnhancing] = useState(false);
  const enhanceAbortRef = useRef<AbortController | null>(null);

  // Composer enhancements: image upload/paste/drop, upward drag resize, File popover, lightbox
  const [composerHeight, setComposerHeight] = useState<number>(DEFAULT_COMPOSER_HEIGHT);
  const [isResizingComposer, setIsResizingComposer] = useState(false);
  const [isDraggingImage, setIsDraggingImage] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<ChatImageAttachment | null>(null);
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const [fileSearchQuery, setFileSearchQuery] = useState('');
  const [dismissedFailedEditIds, setDismissedFailedEditIds] = useState<Set<string>>(() => new Set());

  // Preset panel khusus preset non-build; kategori Build (APK/Web) lewat BuildModal.
  const nonBuildPresets = useMemo(
    () => PROMPT_PRESETS.filter((p) => !isBuildCategory(p.category)),
    []
  );

  const featuredPresets = useMemo(() => nonBuildPresets.slice(0, 3), [nonBuildPresets]);

  const activeWorkspaceFiles = useMemo(() => {
    const q = fileSearchQuery.trim().toLowerCase();
    return props.workspaceFiles
      .filter((f) => !f.deleted)
      .filter((f) => !q || f.path.toLowerCase().includes(q))
      .slice(0, 80);
  }, [props.workspaceFiles, fileSearchQuery]);

  // finalPrompt berisi hasil enhance (alur sisipkan); tanpa itu pakai preset apa adanya.
  const handleSelectPreset = (preset: PromptPreset, finalPrompt?: string): void => {
    props.onInputChange(finalPrompt?.trim() || preset.prompt);
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  // "Next — Tulis Ide di Chat": konteks build disisipkan, user mengetik ide
  // sendiri di kotak chat (dibantu chip saran) lalu menekan Enhance.
  const handleBuildContinueToChat = (summary: string): void => {
    props.onInputChange(summary);
    setShowBuildSuggestions(true);
    setUsedSuggestionIds([]);
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  // "Lanjut ke PRD": buka PrdBuilderModal mode "Add New PRD" dengan konteks build.
  const handleBuildContinueToPrd = (ctx: BuildContext): void => {
    setBuildContext(ctx);
    setPrdPreset(null);
    setPrdModalOpen(true);
  };

  const handleAppendSuggestion = (id: string, sentence: string): void => {
    const base = props.inputValue.trim();
    props.onInputChange(base ? `${base}\n${sentence}` : sentence);
    setUsedSuggestionIds((prev) => [...prev, id]);
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const addImageFiles = async (fileList: File[]): Promise<void> => {
    if (fileList.length === 0) return;
    setImageError(null);
    const remainingSlots = MAX_CHAT_IMAGES - props.attachedImages.length;
    if (remainingSlots <= 0) {
      setImageError(`Maksimal ${MAX_CHAT_IMAGES} gambar per pesan.`);
      return;
    }

    const picked = fileList.slice(0, remainingSlots);
    const nextImages: ChatImageAttachment[] = [...props.attachedImages];
    for (const file of picked) {
      try {
        const processed = await processImageFile(file);
        nextImages.push(processed);
      } catch (err) {
        setImageError(err instanceof Error ? err.message : 'Gagal memproses gambar.');
      }
    }
    if (nextImages.length !== props.attachedImages.length) {
      props.onAttachedImagesChange(nextImages);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>): void => {
    const items = Array.from(e.clipboardData?.items || []);
    const imageFiles: File[] = [];
    for (const item of items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      void addImageFiles(imageFiles);
    }
  };

  const handleComposerResizeStart = (clientY: number): void => {
    const startY = clientY;
    const startHeight = composerHeight;
    setIsResizingComposer(true);

    const onMove = (moveY: number) => {
      const delta = startY - moveY; // Tarik ke atas => tinggi bertambah
      const maxAllowed = Math.min(MAX_COMPOSER_HEIGHT, Math.round(window.innerHeight * 0.62));
      const clamped = Math.max(MIN_COMPOSER_HEIGHT, Math.min(maxAllowed, startHeight + delta));
      setComposerHeight(clamped);
    };

    const handleMouseMove = (ev: MouseEvent) => onMove(ev.clientY);
    const handleTouchMove = (ev: TouchEvent) => {
      if (ev.touches[0]) onMove(ev.touches[0].clientY);
    };
    const cleanup = () => {
      setIsResizingComposer(false);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', cleanup);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', cleanup);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', cleanup);
    window.addEventListener('touchmove', handleTouchMove, { passive: true });
    window.addEventListener('touchend', cleanup);
  };

  // Auto-scroll pintar: lacak apakah pengguna "menempel" di dasar daftar pesan
  // (threshold 120px). Saat pengguna scroll ke atas untuk membaca riwayat —
  // terutama di tengah streaming — jangan paksa tarik ke bawah lagi.
  const isPinnedToBottomRef = useRef(true);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const updatePinned = (): void => {
      isPinnedToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    };
    updatePinned();
    el.addEventListener('scroll', updatePinned, { passive: true });
    return () => el.removeEventListener('scroll', updatePinned);
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    // Scroll otomatis hanya bila pengguna masih mengikuti pesan terbaru.
    if (!isPinnedToBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [props.messages, props.isStreaming]);
  const triggerSend = (overrideText?: string): void => {
    // Pesan baru dari pengguna selalu mengaktifkan kembali ikuti-otomatis.
    isPinnedToBottomRef.current = true;
    setComposerHeight(DEFAULT_COMPOSER_HEIGHT);
    props.onSendMessage(overrideText);
  };

  useEffect(() => {
    if (props.attachedPaths.length <= 4) {
      setShowAllAttachments(false);
    }
  }, [props.attachedPaths.length]);

  useEffect(() => {
    if (!props.isStreaming) {
      setElapsedSec(0);
      return;
    }
    // Kembalikan ukuran kotak input ke awal begitu prompt dikirim / streaming mulai
    setComposerHeight(DEFAULT_COMPOSER_HEIGHT);
    setElapsedSec(0);
    const id = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [props.isStreaming]);

  useEffect(() => {
    if (!fileMenuOpen) return;
    const handleClickOutside = (ev: MouseEvent) => {
      if (filePopoverRef.current && !filePopoverRef.current.contains(ev.target as Node)) {
        setFileMenuOpen(false);
      }
    };
    const handleEsc = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setFileMenuOpen(false);
    };
    window.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [fileMenuOpen]);

  useEffect(() => {
    if (!lightboxImage) return;
    const handleEsc = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setLightboxImage(null);
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [lightboxImage]);

  const canSend =
    !props.isStreaming &&
    (Boolean(props.inputValue.trim()) || props.attachedImages.length > 0);

  // Enter menghasilkan baris baru (newline); Ctrl+Enter / Cmd+Enter mengirim perintah
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (canSend) {
        triggerSend();
      }
    }
  };

  const handleEnhancePrompt = async (): Promise<void> => {
    if (!props.inputValue.trim() || isEnhancing) return;
    setIsEnhancing(true);
    const controller = new AbortController();
    enhanceAbortRef.current = controller;
    try {
      const enhanced = await enhanceUserPrompt({
        config: props.config,
        currentInput: props.inputValue,
        signal: controller.signal,
      });
      if (enhanced) {
        props.onInputChange(enhanced);
      }
    } catch {
      // Enhancer sudah punya fallback lokal; jika tetap gagal, biarkan teks
      // user apa adanya — jangan sampai unhandled rejection memutus UI.
    } finally {
      setIsEnhancing(false);
      enhanceAbortRef.current = null;
    }
  };

  const hasServerSecret = Boolean(
    props.config.secretEnvName && props.configuredSecrets.includes(props.config.secretEnvName)
  );
  const hasApiKey =
    Boolean(props.config.apiKey.trim()) ||
    Boolean(props.config.hasSheetApiKey) ||
    hasServerSecret;
  const cu = props.contextUsage;
  const sandboxEnabled =
    props.config.autoIncludeWorkspaceContext && props.config.sandboxIndexMode !== false;

  const selectedModelMeta = useMemo(() => {
    const all = props.models.length > 0 ? props.models : CURATED_OPENROUTER_MODELS;
    return all.find((m) => m.id === props.config.model) || null;
  }, [props.models, props.config.model]);

  const isFreeModel = props.config.model.toLowerCase().includes(':free');
  const modelContextLimit = selectedModelMeta?.contextLength;
  const exceedsModelLimit =
    typeof modelContextLimit === 'number' && cu.totalTokens > modelContextLimit * 0.88;
  const isHeavyForFree = isFreeModel && cu.totalTokens > 28_000;
  const isHeavyGeneral = cu.totalTokens > 80_000;
  const showHeavyPayloadWarning =
    props.attachedPaths.length > 1 && (exceedsModelLimit || isHeavyForFree || isHeavyGeneral);

  const lastMsg = props.messages[props.messages.length - 1];
  const lastMessageId = lastMsg?.id;
  const pendingAction = useMemo(() => {
    if (props.isStreaming || !lastMsg || lastMsg.role !== 'assistant') return null;
    return detectPendingAiAction(lastMsg, props.workspaceFiles);
  }, [props.isStreaming, lastMsg, props.workspaceFiles]);

  // Daftar edit gagal/sebagian yang belum terselesaikan di seluruh riwayat chat.
  // Memakai helper tunggal di changesTracker.ts agar sinkron dengan panel Asisten Koding.
  const unresolvedFailedEdits = useMemo(
    () => collectUnresolvedFailedEdits(props.messages, dismissedFailedEditIds),
    [props.messages, dismissedFailedEditIds]
  );

  return (
    <main className="openrouter-canvas-bg flex h-full min-w-0 flex-1 flex-col">
      {/* Area percakapan terbuka ala Gemini + nuansa multi-provider segar */}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 pt-6 pb-4 sm:px-6">
        {props.messages.length === 0 ? (
          <div className="mx-auto flex h-full max-w-3xl flex-col justify-center pb-6">
            {/* Badge identitas multi-provider */}
            <span className="mb-5 inline-flex items-center gap-1.5 rounded-full border border-indigo-200/80 bg-indigo-50 px-3 py-1 text-[10.5px] font-semibold uppercase tracking-[0.18em] text-indigo-700 dark:border-indigo-900 dark:bg-indigo-950 dark:text-indigo-300">
              <Sparkles className="h-3 w-3" />
              Multi-Provider AI Workspace
            </span>

            {/* Mark geometris dengan gradasi premium */}
            <div className="mb-5 inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-600 text-white shadow-lg ring-1 ring-indigo-400/40">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-6 w-6"
                aria-hidden="true"
              >
                <path d="M5 12h6l4-6h4" />
                <path d="M11 12l4 6h4" />
                <circle cx="5" cy="12" r="2" />
                <circle cx="19" cy="6" r="2" />
                <circle cx="19" cy="18" r="2" />
              </svg>
            </div>

            <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900 sm:text-[2.6rem] sm:leading-[1.15] dark:text-white">
              Satu workspace,{' '}
              <span className="text-indigo-600 dark:text-indigo-400">
                semua model AI
              </span>
              .
            </h1>
            <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-slate-500 dark:text-slate-400">
              Hubungkan AI favorit Anda, bangun aplikasi, lalu Push ke GitHub — dari satu tempat.
            </p>

            {/* Aksi utama: Build APK/Web, Katalog Preset, Sync GitHub */}
            <div className="mt-5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setBuildPreselect('apk');
                  setBuildModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-2 text-[12.5px] font-semibold text-white transition-colors hover:bg-rose-700 dark:hover:bg-rose-500 whitespace-nowrap"
              >
                <Smartphone className="h-4 w-4" />
                Build APK
              </button>
              <button
                type="button"
                onClick={() => {
                  setBuildPreselect('web');
                  setBuildModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-2 text-[12.5px] font-semibold text-white transition-colors hover:bg-rose-700 dark:hover:bg-rose-500 whitespace-nowrap"
              >
                <Globe className="h-4 w-4" />
                Build Web
              </button>
              <button
                type="button"
                onClick={() => setPresetPanelOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-[12.5px] font-semibold text-slate-700 transition-colors hover:border-indigo-400 hover:text-indigo-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-indigo-500 dark:hover:text-indigo-200 whitespace-nowrap"
              >
                <Wand2 className="h-4 w-4" />
                Katalog Preset
              </button>
              <button
                type="button"
                onClick={() => props.onOpenSettingsTab('github')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-[12.5px] font-semibold text-slate-700 transition-colors hover:border-indigo-400 hover:text-indigo-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-indigo-500 dark:hover:text-indigo-200 whitespace-nowrap"
              >
                <GitBranch className="h-4 w-4" />
                Sync GitHub
              </button>
            </div>

            {!hasApiKey && (
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 dark:border-amber-900 dark:bg-amber-950">
                <div className="flex items-center gap-2.5 text-[13px] text-amber-950 dark:text-amber-200">
                  <KeyRound className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>API Key {props.config.providerName || 'Provider'} belum diisi.</span>
                </div>
                <button
                  type="button"
                  onClick={() => props.onOpenSettingsTab('openrouter')}
                  className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-indigo-700 dark:hover:bg-indigo-500 whitespace-nowrap"
                >
                  Atur Provider &amp; Key
                </button>
              </div>
            )}

            <div className="mt-6">
              <div className="mb-2.5 flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-[12px] font-semibold text-slate-700 dark:text-slate-200">
                  <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
                  <span>Preset Prompt Unggulan</span>
                </div>
                <button
                  type="button"
                  onClick={() => setPresetPanelOpen(true)}
                  className="inline-flex items-center gap-1 text-[11.5px] font-medium text-indigo-600 hover:text-indigo-700 hover:underline dark:text-indigo-400 dark:hover:text-indigo-300"
                >
                  <span>Buka Semua Preset ({nonBuildPresets.length} template)</span>
                  <span aria-hidden="true">&rarr;</span>
                </button>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                {featuredPresets.map((item) => {
                  const Icon = item.icon;
                  const categoryBadge =
                    PROMPT_PRESET_CATEGORIES.find((c) => c.id === item.category)?.label ||
                    'Preset';
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectPreset(item)}
                      className="group flex flex-col items-start rounded-xl border border-slate-200 bg-white p-3.5 text-left transition-all hover:border-indigo-400 hover:bg-indigo-50/50 hover:shadow-xs dark:border-slate-800 dark:bg-slate-900 dark:hover:border-indigo-500 dark:hover:bg-indigo-950/40"
                    >
                      <div className="mb-2 flex w-full items-center justify-between gap-2">
                        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400">
                          <Icon className="h-4 w-4" />
                        </div>
                        <div className="flex items-center gap-1">
                          <span
                            className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-indigo-700 uppercase dark:bg-indigo-950/60 dark:text-indigo-300"
                          >
                            {categoryBadge}
                          </span>
                        </div>
                      </div>
                      <span className="text-[13px] font-semibold text-slate-900 group-hover:text-indigo-600 dark:text-white dark:group-hover:text-indigo-400">
                        {item.label}
                      </span>
                      <span className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-slate-500 dark:text-slate-400">
                        {item.description}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>


          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-7 pb-4">
            {props.messages.map((msg, msgIdx) => {
              const isUser = msg.role === 'user';
              const edits = msg.proposedEdits || [];
              const isPayloadOpen = expandedPayloadId === msg.id;
              const isUserFilesOpen = expandedUserFilesId === msg.id;
              const isActiveStreamingMsg = props.isStreaming && msg.id === lastMessageId && !isUser;
              // Saat streaming aktif, sembunyikan tag tool Sandbox (<read_file>/<search_code>)
              // agar kartu animasi reasoning tetap tampil penuh saat AI sedang membaca file.
              const displayMsgContent = isActiveStreamingMsg
                ? msg.content
                    .replace(/<(?:read_file|search_code)\b[^>]*\/?>(?:[\s\S]*?<\/(?:read_file|search_code)>)?/gi, '')
                    .replace(/<(?:read_file|search_code)\b[\s\S]*$/i, '')
                    .trim()
                : msg.content;
              // Saat streaming aktif, panel teks penalaran tidak dibuka otomatis agar
              // teks cepat tidak menggetarkan kartu status Reasoning.
              const isReasoningOpen = expandedReasoningId === msg.id;
              const prevMsg = msgIdx > 0 ? props.messages[msgIdx - 1] : null;
              const canRetry = Boolean(
                (msg.error || msg.truncated) &&
                  (msg.retryPrompt || (prevMsg?.role === 'user' && prevMsg.content.trim()))
              );
              const isPartialInterrupted = Boolean(
                !isActiveStreamingMsg &&
                  msg.content.trim() &&
                  (msg.truncated || msg.errorDetail)
              );
              const isPureError = Boolean(msg.error && !isPartialInterrupted);

              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                >
                  {isUser ? (
                    <div className="max-w-[85%] rounded-2xl border border-slate-200 bg-slate-100 px-4 py-3 text-[14.5px] leading-relaxed text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100">
                      {msg.attachedImages && msg.attachedImages.length > 0 && (
                        <div className="mb-2 flex flex-wrap gap-2">
                          {msg.attachedImages.map((img) => (
                            <button
                              key={img.id}
                              type="button"
                              onClick={() => setLightboxImage(img)}
                              title="Klik untuk memperbesar gambar"
                              className="group relative overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-950"
                            >
                              <img
                                src={img.dataUrl}
                                alt={img.name}
                                className="h-24 w-auto max-w-[200px] object-cover transition-transform group-hover:scale-105"
                              />
                            </button>
                          ))}
                        </div>
                      )}
                      {msg.content && (
                        <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                      )}
                      {msg.attachedFiles && msg.attachedFiles.length > 0 && (
                        <div className="mt-2 border-t border-slate-200 pt-2 font-mono text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
                          {msg.attachedFiles.length > 5 && !isUserFilesOpen ? (
                            <button
                              type="button"
                              onClick={() => setExpandedUserFilesId(msg.id)}
                              className="inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-indigo-600 transition-colors hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-950"
                            >
                              <Paperclip className="h-3 w-3" />
                              {msg.attachedFiles.length} file konteks terlampir (lihat)
                            </button>
                          ) : (
                            <div className="flex flex-wrap gap-x-2.5 gap-y-1">
                              {msg.attachedFiles.map((f) => (
                                <span key={f}>@{f}</span>
                              ))}
                              {msg.attachedFiles.length > 5 && (
                                <button
                                  type="button"
                                  onClick={() => setExpandedUserFilesId(null)}
                                  className="text-indigo-600 hover:underline dark:text-indigo-400"
                                >
                                  (sembunyikan)
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="w-full space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-slate-500 dark:text-slate-400">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                            {msg.error
                              ? `Kesalahan ${props.config.providerName || 'Provider'}`
                              : msg.model || props.config.providerName || 'AI'}
                          </span>
                          {msg.usage?.totalTokens !== undefined && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {msg.usage.totalTokens} token
                              </span>
                            </>
                          )}
                        </div>
                        <div className="flex items-center gap-3">
                          {msg.reasoningContent && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedReasoningId(isReasoningOpen ? null : msg.id)
                              }
                              className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-300 whitespace-nowrap"
                            >
                              {isActiveStreamingMsg ? (
                                <span className="relative inline-flex h-3.5 w-3.5 items-center justify-center">
                                  <span className="absolute inset-0 animate-spin rounded-full border-[1.5px] border-indigo-200 border-t-indigo-600 dark:border-indigo-800 dark:border-t-indigo-400" />
                                  <Brain className="h-2 w-2 text-indigo-600 dark:text-indigo-400" />
                                </span>
                              ) : (
                                <Brain className="h-3 w-3 text-indigo-500 dark:text-indigo-400" />
                              )}
                              Penalaran
                              {isReasoningOpen ? (
                                <ChevronUp className="h-3 w-3" />
                              ) : (
                                <ChevronDown className="h-3 w-3" />
                              )}
                            </button>
                          )}
                          {msg.rawPayloadPreview && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedPayloadId(isPayloadOpen ? null : msg.id)
                              }
                              className="inline-flex items-center gap-1 text-[11.5px] font-medium text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-300 whitespace-nowrap"
                            >
                              <Code2 className="h-3.5 w-3.5" />
                              Payload
                              {isPayloadOpen ? (
                                <ChevronUp className="h-3 w-3" />
                              ) : (
                                <ChevronDown className="h-3 w-3" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      {msg.sandboxReadFiles && msg.sandboxReadFiles.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-[11.5px] text-indigo-800 dark:border-indigo-900 dark:bg-indigo-950 dark:text-indigo-200">
                          <FolderTree className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
                          <span>Sandbox dibaca otomatis:</span>
                          <span className="font-mono">{msg.sandboxReadFiles.join(', ')}</span>
                        </div>
                      )}

                      {msg.savedMemoryNotes && msg.savedMemoryNotes.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11.5px] text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
                          <Brain className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                          <span>Memori proyek disimpan:</span>
                          <span>{msg.savedMemoryNotes.join(' · ')}</span>
                        </div>
                      )}

                      {isPayloadOpen && msg.rawPayloadPreview && (
                        <pre className="max-h-56 overflow-auto rounded-xl border border-slate-800 bg-slate-950 p-3.5 font-mono text-[11px] leading-relaxed text-slate-200">
                          <code>{msg.rawPayloadPreview}</code>
                        </pre>
                      )}

                      {isReasoningOpen && msg.reasoningContent && (
                        <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900">
                          <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-1.5 text-[11px] font-medium text-slate-600 dark:border-slate-800 dark:text-slate-300">
                            {isActiveStreamingMsg ? (
                              <span className="relative inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                                <span className="absolute inset-0 animate-spin rounded-full border-[1.5px] border-indigo-200 border-t-indigo-600 dark:border-indigo-800 dark:border-t-indigo-400" />
                                <Brain className="h-2 w-2 text-indigo-600 dark:text-indigo-400" />
                              </span>
                            ) : (
                              <Brain className="h-3 w-3 shrink-0 text-indigo-600 dark:text-indigo-400" />
                            )}
                            <span>
                              {isActiveStreamingMsg
                                ? 'Proses penalaran berjalan (riwayat putaran sebelumnya tetap ditampilkan)'
                                : 'Riwayat penalaran AI'}
                            </span>
                          </div>
                          <pre className="max-h-56 overflow-auto whitespace-pre-wrap p-3 font-mono text-[11.5px] leading-relaxed text-slate-600 dark:text-slate-300">
                            {msg.reasoningContent}
                          </pre>
                        </div>
                      )}

                      {isPureError ? (
                        <div className="space-y-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13.5px] leading-relaxed text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300">
                          <p>{msg.content}</p>
                          {canRetry && (
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={props.isStreaming}
                                onClick={() => props.onRetryMessage(msg.id)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-[12px] font-medium text-rose-700 transition-colors hover:bg-rose-100 disabled:opacity-50 dark:border-rose-700 dark:bg-rose-900 dark:text-rose-100 dark:hover:border-indigo-500 dark:hover:bg-indigo-600 dark:hover:text-white"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                <span>Muat Ulang Perintah</span>
                              </button>
                            </div>
                          )}
                        </div>
                      ) : displayMsgContent ? (
                        <div className="space-y-3">
                          {isActiveStreamingMsg && (
                            <ReasoningActivityCard
                              elapsedSec={elapsedSec}
                              hasContent={true}
                              outputContent={displayMsgContent}
                              reasoningContent={msg.reasoningContent}
                            />
                          )}
                          <SafeMarkdown content={isActiveStreamingMsg ? displayMsgContent : msg.content} />
                          {isPartialInterrupted && (
                            <div
                              className={`space-y-2.5 rounded-xl border px-4 py-3 text-[12.5px] leading-relaxed ${
                                msg.error
                                  ? 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-200'
                                  : 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200'
                              }`}
                            >
                              <div className="flex items-start gap-2">
                                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                                <span>
                                  {msg.errorDetail ||
                                    'Respons AI terpotong sebelum selesai. Anda dapat langsung melanjutkannya tanpa mengulang dari awal.'}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  disabled={props.isStreaming}
                                  onClick={() => props.onContinueMessage(msg.id)}
                                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-50 dark:hover:bg-indigo-500"
                                >
                                  <Play className="h-3.5 w-3.5" />
                                  <span>Lanjutkan Respons</span>
                                </button>
                                {canRetry && (
                                  <button
                                    type="button"
                                    disabled={props.isStreaming}
                                    onClick={() => props.onRetryMessage(msg.id)}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[12px] font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-indigo-500 dark:hover:bg-indigo-950"
                                  >
                                    <RotateCcw className="h-3.5 w-3.5" />
                                    <span>Muat Ulang Perintah</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => props.onDismissTruncated(msg.id)}
                                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-amber-800 transition-colors hover:bg-amber-100 dark:text-amber-200 dark:hover:bg-amber-900"
                                >
                                  <X className="h-3.5 w-3.5" />
                                  <span>Sudah Lengkap</span>
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      ) : isActiveStreamingMsg ? (
                        <ReasoningActivityCard
                          elapsedSec={elapsedSec}
                          hasContent={false}
                          outputContent=""
                          reasoningContent={msg.reasoningContent}
                        />
                      ) : (
                        <p className="text-[13.5px] italic text-slate-400">
                          Tidak ada teks jawaban yang diterima dari model.
                        </p>
                      )}

                      {/* Tombol bantu jika AI sudah menulis blok kode perbaikan namun belum masuk ke panel perubahan */}
                      {edits.length === 0 &&
                        !isActiveStreamingMsg &&
                        msg.id === lastMessageId &&
                        !msg.error &&
                        !msg.truncated &&
                        !pendingAction &&
                        hasLikelyUnparsedFixBlock(msg.content) && (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3 py-2 text-[12px] text-indigo-900 dark:border-indigo-900 dark:bg-indigo-950/50 dark:text-indigo-200">
                            <span>
                              Blok kode di atas belum masuk ke panel perubahan. Minta AI memformatnya agar muncul tombol Terapkan?
                            </span>
                            <button
                              type="button"
                              disabled={props.isStreaming}
                              onClick={() =>
                                triggerSend(
                                  [
                                    'Konversikan seluruh perbaikan kode pada jawaban Anda tepat sebelum ini menjadi tag perubahan agar tombol Terapkan langsung muncul (JANGAN dibungkus ``` markdown):',
                                    '',
                                    '<patch path="path/relatif/file.ext">',
                                    '<search>',
                                    'baris kode asli persis dari file saat ini (tanpa "// ... existing code ...")',
                                    '</search>',
                                    '<replace>',
                                    'baris kode baru yang sudah diperbaiki',
                                    '</replace>',
                                    '</patch>',
                                    '',
                                    'Atau gunakan <file path="path/relatif/file.ext">isi file lengkap tanpa disingkat</file> jika membuat file baru / menulis ulang penuh. Jangan ubah isi perbaikannya.',
                                  ].join('\n')
                                )
                              }
                              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1 text-[11.5px] font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-50 dark:hover:bg-indigo-500 whitespace-nowrap"
                            >
                              <Sparkles className="h-3 w-3" />
                              <span>Format ke Panel Perubahan</span>
                            </button>
                          </div>
                        )}

                      {/* Ringkasan ringkas perubahan file — daftar lengkap & review AI terpusat di panel Asisten Koding */}
                      {edits.length > 0 && (() => {
                        const appliedCleanCount = edits.filter((e) => e.applied && !e.partialApplied).length;
                        const failedCount = edits.filter(
                          (e) => (e.applied && e.partialApplied) || (!e.applied && !e.rejected && Boolean(e.applyError))
                        ).length;
                        const rejectedCount = edits.filter((e) => !e.applied && Boolean(e.rejected)).length;
                        const pendingCount = edits.filter(
                          (e) => !e.applied && !e.rejected && !e.applyError
                        ).length;
                        return (
                          <div
                            id={`proposed-edits-msg-${msg.id}`}
                            className="mt-3 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900"
                          >
                            <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px]">
                              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
                                <ListChecks className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
                                {edits.length} file diusulkan
                              </span>
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium">
                                {pendingCount > 0 && (
                                  <span className="rounded-md bg-indigo-50 px-1.5 py-0.5 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300">
                                    {pendingCount} menunggu
                                  </span>
                                )}
                                {failedCount > 0 && (
                                  <span className="rounded-md bg-rose-50 px-1.5 py-0.5 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300">
                                    {failedCount} gagal
                                  </span>
                                )}
                                {rejectedCount > 0 && (
                                  <span className="rounded-md bg-slate-200/80 px-1.5 py-0.5 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                    {rejectedCount} ditolak
                                  </span>
                                )}
                                {appliedCleanCount > 0 && (
                                  <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300">
                                    {appliedCleanCount} arsip
                                  </span>
                                )}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={props.onOpenChangesPanel}
                              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[11.5px] font-semibold text-white transition-colors hover:bg-indigo-700 dark:hover:bg-indigo-500 whitespace-nowrap"
                            >
                              <Sparkles className="h-3 w-3" />
                              Buka Panel Asisten
                            </button>
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
              );
            })}

            {/* Konfirmasi cepat ala Antigravity saat AI berhenti menunggu baca/lacak file atau persetujuan rencana */}
            {pendingAction && (
              <div className="rounded-2xl border border-indigo-200 bg-indigo-50/80 p-3.5 shadow-xs dark:border-indigo-900 dark:bg-indigo-950/60">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex items-center gap-2 text-[12.5px] font-semibold text-indigo-900 dark:text-indigo-100">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
                      <span>{pendingAction.headline}</span>
                    </div>
                    {pendingAction.targetFiles.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {pendingAction.targetFiles.map((filePath) => (
                          <span
                            key={filePath}
                            className="inline-flex items-center rounded-lg border border-indigo-200 bg-white px-2 py-0.5 font-mono text-[11px] text-indigo-700 dark:border-indigo-800 dark:bg-slate-900 dark:text-indigo-300"
                          >
                            {filePath}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={props.onOpenChangesPanel}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-white px-3 py-2 text-[12px] font-medium text-indigo-700 transition-colors hover:bg-indigo-100 dark:border-indigo-800 dark:bg-slate-900 dark:text-indigo-200 dark:hover:bg-indigo-950 whitespace-nowrap"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Tinjau di Asisten</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        props.onApprovePendingAction(
                          pendingAction.suggestedPrompt,
                          pendingAction.targetFiles
                        )
                      }
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-[12px] font-semibold text-white shadow-xs transition-colors hover:bg-indigo-700 dark:hover:bg-indigo-500 whitespace-nowrap"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      <span>Next — {pendingAction.buttonLabel}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Composer mengambang segar ala OpenRouter / Gemini */}
      <div className="bg-transparent px-4 pt-2 pb-4 sm:px-6">
        <div className="mx-auto max-w-3xl space-y-2">
          {/* Banner ringkas di atas kotak input jika ada file gagal/sebagian gagal */}
          {unresolvedFailedEdits.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50/95 px-3 py-2 shadow-xs dark:border-rose-900 dark:bg-rose-950/85">
              <div className="flex min-w-0 items-center gap-2 text-[12px] font-semibold text-rose-800 dark:text-rose-100">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
                <span className="truncate">
                  {unresolvedFailedEdits.length} file gagal diterapkan
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={props.onOpenChangesPanel}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-[11.5px] font-medium text-rose-800 transition-colors hover:bg-rose-100 dark:border-rose-800 dark:bg-slate-950 dark:text-rose-200 dark:hover:bg-rose-900/60 whitespace-nowrap"
                >
                  <ListChecks className="h-3 w-3" />
                  Buka Panel
                </button>
                {unresolvedFailedEdits.length > 1 && (
                  <button
                    type="button"
                    disabled={props.isStreaming}
                    onClick={() =>
                      props.onRequestAiFixMultiplePatches(
                        unresolvedFailedEdits.map((item) => item.edit)
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-[11.5px] font-semibold text-white transition-colors hover:bg-rose-700 disabled:opacity-50 dark:hover:bg-rose-500 whitespace-nowrap"
                  >
                    <Sparkles className="h-3 w-3" />
                    Perbaiki Semua ({unresolvedFailedEdits.length})
                  </button>
                )}
                <button
                  type="button"
                  title="Tutup peringatan"
                  onClick={() =>
                    setDismissedFailedEditIds((prev) => {
                      const next = new Set(prev);
                      for (const item of unresolvedFailedEdits) next.add(item.edit.id);
                      return next;
                    })
                  }
                  className="inline-flex h-6 w-6 items-center justify-center rounded-md text-rose-500 transition-colors hover:bg-rose-100 hover:text-rose-700 dark:hover:bg-rose-900 dark:hover:text-rose-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Peringatan payload berat */}
          {showHeavyPayloadWarning && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-[12px] text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
              <div className="flex min-w-0 items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>
                  Payload <strong>{formatTokenCount(cu.totalTokens)} token</strong> ({props.attachedPaths.length} file)
                  {exceedsModelLimit && modelContextLimit
                    ? ` mendekati/melebihi batas model (${formatTokenCount(modelContextLimit)}).`
                    : isFreeModel
                    ? ' cukup berat untuk endpoint :free dan rawan lambat/timeout.'
                    : ' sangat besar dan dapat memperlambat respons.'}
                </span>
              </div>
              <button
                type="button"
                onClick={props.onActivateLightweightSandbox}
                className="shrink-0 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11.5px] font-medium text-white transition-colors hover:bg-indigo-700 dark:hover:bg-indigo-500 whitespace-nowrap"
              >
                Mode Sandbox Ringan
              </button>
            </div>
          )}

          <div
            onDragOver={(e) => {
              if (e.dataTransfer?.types?.includes('Files')) {
                e.preventDefault();
                setIsDraggingImage(true);
              }
            }}
            onDragLeave={(e) => {
              if (e.currentTarget === e.target) setIsDraggingImage(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setIsDraggingImage(false);
              const files = Array.from(e.dataTransfer?.files || []).filter((f) =>
                f.type.startsWith('image/')
              );
              if (files.length > 0) void addImageFiles(files);
            }}
            className={`relative rounded-2xl border bg-white px-3.5 pt-1.5 pb-2 shadow-sm transition-colors dark:bg-slate-900 ${
              isDraggingImage
                ? 'border-indigo-500 ring-2 ring-indigo-500/20'
                : 'border-slate-200 focus-within:border-indigo-500 dark:border-slate-800 dark:focus-within:border-indigo-500'
            }`}
          >
            {/* Input tersembunyi untuk unggah gambar/screenshot */}
            <input
              ref={imageInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              multiple
              className="hidden"
              onChange={(e) => {
                const picked = Array.from(e.target.files || []);
                if (picked.length > 0) void addImageFiles(picked);
                e.target.value = '';
              }}
            />

            {/* Pegangan tarik ke atas untuk memperbesar kotak tulis perintah */}
            <div
              role="separator"
              aria-orientation="horizontal"
              aria-label="Tarik ke atas untuk memperbesar kotak perintah"
              title="Tarik ke atas untuk memperluas kotak input"
              onMouseDown={(e) => {
                e.preventDefault();
                handleComposerResizeStart(e.clientY);
              }}
              onTouchStart={(e) => {
                if (e.touches[0]) handleComposerResizeStart(e.touches[0].clientY);
              }}
              className={`-mx-2 mb-1 flex h-2.5 cursor-ns-resize select-none items-center justify-center rounded-md transition-colors ${
                isResizingComposer
                  ? 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400'
                  : 'text-slate-300 hover:bg-slate-100 hover:text-slate-500 dark:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-400'
              }`}
            >
              <GripHorizontal className="h-3 w-3" />
            </div>

            {imageError && (
              <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11.5px] text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-200">
                <span>{imageError}</span>
                <button
                  type="button"
                  onClick={() => setImageError(null)}
                  className="text-rose-500 hover:text-rose-700 dark:hover:text-rose-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Thumbnail tangkapan layar / gambar yang siap dikirim */}
            {props.attachedImages.length > 0 && (
              <div className="mb-2 flex flex-wrap items-center gap-2">
                {props.attachedImages.map((img) => (
                  <div
                    key={img.id}
                    className="group relative overflow-hidden rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-950"
                  >
                    <button
                      type="button"
                      onClick={() => setLightboxImage(img)}
                      title={`${img.name} — klik untuk memperbesar`}
                      className="block"
                    >
                      <img
                        src={img.dataUrl}
                        alt={img.name}
                        className="h-14 w-14 object-cover transition-transform group-hover:scale-105"
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        props.onAttachedImagesChange(
                          props.attachedImages.filter((item) => item.id !== img.id)
                        )
                      }
                      aria-label={`Hapus gambar ${img.name}`}
                      className="absolute top-1 right-1 inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-900/75 text-white transition-colors hover:bg-rose-600"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* File konteks yang dilampirkan — ringkas otomatis jika > 4 file */}
            {props.attachedPaths.length > 0 && (
              <div className="mb-2">
                {props.attachedPaths.length > 4 && !showAllAttachments ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11.5px] dark:border-slate-800 dark:bg-slate-950">
                    <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                      <Paperclip className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                      <span>
                        <strong>{props.attachedPaths.length}</strong> file dilampirkan penuh (
                        <span className="font-mono">{formatTokenCount(cu.filesTokens)} token</span>)
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowAllAttachments(true)}
                        className="rounded px-1.5 py-0.5 font-medium text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
                      >
                        Tampilkan
                      </button>
                      <button
                        type="button"
                        onClick={props.onActivateLightweightSandbox}
                        className="rounded px-1.5 py-0.5 font-medium text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
                      >
                        Ringankan
                      </button>
                      <button
                        type="button"
                        onClick={props.onClearAttachedFiles}
                        className="rounded px-1.5 py-0.5 font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950 dark:hover:text-rose-200"
                      >
                        Lepas semua
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex max-h-28 flex-wrap items-center gap-1.5 overflow-y-auto text-[11.5px]">
                    {props.attachedPaths.map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => props.onToggleAttach(p)}
                        title="Klik untuk melepas file dari konteks"
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:border-indigo-500 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
                      >
                        <span className="max-w-[170px] truncate">{p}</span>
                        <X className="h-3 w-3 text-slate-400" />
                      </button>
                    ))}
                    {props.attachedPaths.length > 4 && (
                      <button
                        type="button"
                        onClick={() => setShowAllAttachments(false)}
                        className="rounded-lg px-2 py-0.5 font-medium text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200"
                      >
                        Sembunyikan
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            <textarea
              ref={textareaRef}
              value={props.inputValue}
              onChange={(e) => props.onInputChange(e.target.value)}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              style={{ height: `${composerHeight}px` }}
              placeholder="Ceritakan ide Anda atau arahkan AI membangun sesuatu..."
              className="min-h-[44px] w-full resize-none overflow-y-auto bg-transparent text-[14px] leading-relaxed text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
            />

            {/* Chip saran fitur — aktif saat mode "Tulis Ide di Chat" dari menu Build */}
            {showBuildSuggestions && !props.isStreaming && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500">
                  Saran fitur:
                </span>
                {FEATURE_SUGGESTIONS.filter((s) => !usedSuggestionIds.includes(s.id)).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => handleAppendSuggestion(s.id, s.sentence)}
                    className="rounded-lg border border-dashed border-indigo-300 bg-indigo-50/60 px-2.5 py-1 text-[11.5px] font-medium text-indigo-700 transition-colors hover:border-indigo-500 hover:bg-indigo-100 dark:border-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-900/60"
                  >
                    {s.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setShowBuildSuggestions(false)}
                  title="Sembunyikan saran fitur"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}

            <div className="mt-1.5 flex items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-1 text-[12px] text-slate-500 dark:text-slate-400">
                <div ref={filePopoverRef} className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setFileMenuOpen((v) => !v);
                      setFileSearchQuery('');
                    }}
                    title="Lampirkan file proyek, gambar, atau buka Explorer"
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium transition-colors whitespace-nowrap ${
                      fileMenuOpen
                        ? 'bg-indigo-600 text-white hover:bg-indigo-700 dark:hover:bg-indigo-500'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-indigo-600 dark:text-slate-300 dark:hover:bg-indigo-950 dark:hover:text-indigo-200'
                    }`}
                  >
                    <Paperclip className="h-3.5 w-3.5" />
                    <span>File</span>
                    {props.attachedPaths.length > 0 && (
                      <span className="rounded-md bg-indigo-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-700 dark:bg-indigo-900 dark:text-indigo-200">
                        {props.attachedPaths.length}
                      </span>
                    )}
                  </button>

                  {fileMenuOpen && (
                    <div className="absolute bottom-full left-0 z-50 mb-2 w-80 max-w-[90vw] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900">
                      <div className="border-b border-slate-200 p-2.5 dark:border-slate-800">
                        <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950">
                          <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          <input
                            type="text"
                            value={fileSearchQuery}
                            onChange={(e) => setFileSearchQuery(e.target.value)}
                            placeholder="Cari file workspace..."
                            autoFocus
                            className="w-full bg-transparent text-[12px] text-slate-800 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
                          />
                        </div>
                      </div>

                      <div className="max-h-52 space-y-0.5 overflow-y-auto p-1.5">
                        {activeWorkspaceFiles.length === 0 ? (
                          <p className="px-2.5 py-4 text-center text-[12px] text-slate-400">
                            Tidak ada file proyek yang cocok.
                          </p>
                        ) : (
                          activeWorkspaceFiles.map((wf) => {
                            const checked = props.attachedPaths.includes(wf.path);
                            return (
                              <button
                                key={wf.path}
                                type="button"
                                onClick={() => props.onToggleAttach(wf.path)}
                                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left font-mono text-[11.5px] transition-colors ${
                                  checked
                                    ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-200'
                                    : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
                                }`}
                              >
                                <span className="truncate">{wf.path}</span>
                                {checked && <Check className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />}
                              </button>
                            );
                          })
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-slate-200 bg-slate-50 p-2 dark:border-slate-800 dark:bg-slate-950">
                        <button
                          type="button"
                          onClick={() => {
                            setFileMenuOpen(false);
                            imageInputRef.current?.click();
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-slate-700 transition-colors hover:border-indigo-400 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-indigo-500"
                        >
                          <ImageIcon className="h-3.5 w-3.5" />
                          <span>Pilih Gambar</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setFileMenuOpen(false);
                            props.onOpenFilesDrawer();
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-slate-700 transition-colors hover:border-indigo-400 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-indigo-500"
                        >
                          <FolderOpen className="h-3.5 w-3.5" />
                          <span>{props.sidebarOpen ? 'Tutup Explorer' : 'Buka Explorer'}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => imageInputRef.current?.click()}
                  title="Lampirkan gambar atau tempel screenshot lewat Ctrl+V"
                  className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-indigo-600 dark:text-slate-300 dark:hover:bg-indigo-950 dark:hover:text-indigo-200 whitespace-nowrap"
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  <span>Gambar</span>
                  {props.attachedImages.length > 0 && (
                    <span className="rounded-md bg-indigo-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-700 dark:bg-indigo-900 dark:text-indigo-200">
                      {props.attachedImages.length}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setPresetPanelOpen((v) => !v)}
                  title="Preset prompt siap pakai: build APK, audit kode, perbaikan bug, performa, dan lainnya"
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium transition-colors whitespace-nowrap ${
                    presetPanelOpen
                      ? 'bg-indigo-600 text-white hover:bg-indigo-700 dark:hover:bg-indigo-500'
                      : 'text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200'
                  }`}
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  <span>Preset</span>
                </button>
                <button
                  type="button"
                  onClick={() => setBuildModalOpen(true)}
                  title="Build APK/Web — pilih Frontend Stack & Design Skill, lalu tulis ide build Anda sendiri"
                  className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium text-rose-700 transition-colors hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200 whitespace-nowrap"
                >
                  <Rocket className="h-3.5 w-3.5" />
                  <span>Build</span>
                </button>

                {sandboxEnabled && props.totalWorkspaceFiles > 0 && (
                  <button
                    type="button"
                    onClick={() => props.onOpenSettingsTab('context')}
                    title="Semua file proyek otomatis terindeks ringan di Sandbox; AI membaca isi file seperlunya saja."
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-medium text-indigo-600 transition-colors hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200 whitespace-nowrap"
                  >
                    <FolderTree className="h-3.5 w-3.5" />
                    <span>Sandbox · {props.totalWorkspaceFiles} file</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => props.onOpenSettingsTab('context')}
                  title="Atur level Context Memory (1 sampai 3) agar AI tidak cepat lupa"
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-medium text-emerald-700 transition-colors hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200 whitespace-nowrap"
                >
                  <Brain className="h-3.5 w-3.5" />
                  <span>Memori Lv.{cu.memoryLevel}</span>
                </button>
                <button
                  type="button"
                  onClick={() => props.onOpenSettingsTab('context')}
                  title="Atur panjang konteks chat hingga 1.000.000 token"
                  className="rounded-lg px-2 py-1 font-mono text-[11.5px] tabular-nums text-slate-500 transition-colors hover:bg-slate-100 hover:text-indigo-600 dark:text-slate-400 dark:hover:bg-indigo-950 dark:hover:text-indigo-200 whitespace-nowrap"
                >
                  {formatTokenCount(cu.totalTokens)} / {formatTokenCount(cu.maxContextTokens)}
                </button>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    props.onInputChange('');
                    props.onAttachedImagesChange([]);
                    setImageError(null);
                  }}
                  disabled={(!props.inputValue.trim() && props.attachedImages.length === 0) || props.isStreaming}
                  title="Bersihkan isi kotak input"
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-rose-600 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-rose-950 dark:hover:text-rose-300 whitespace-nowrap"
                >
                  <Eraser className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Bersihkan</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleEnhancePrompt()}
                  disabled={!props.inputValue.trim() || isEnhancing || props.isStreaming}
                  title="Enhanced Prompt — sempurnakan instruksi agar lebih terstruktur dan tepat"
                  className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-[12px] font-medium transition-colors disabled:opacity-40 ${
                    isEnhancing
                      ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-800 dark:bg-indigo-950 dark:text-indigo-300'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-400 hover:bg-indigo-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-indigo-500 dark:hover:bg-indigo-950'
                  }`}
                >
                  <Sparkles className={`h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400 ${isEnhancing ? 'animate-spin' : ''}`} />
                  <span className="hidden sm:inline">
                    {isEnhancing ? 'Menyempurnakan...' : 'Enhance'}
                  </span>
                </button>

                {props.isStreaming ? (
                  <button
                    type="button"
                    onClick={props.onStopStreaming}
                    title="Hentikan respons"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-rose-600 text-white transition-colors hover:bg-rose-700 dark:hover:bg-rose-500"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => triggerSend()}
                    disabled={!canSend}
                    title="Kirim pesan (Ctrl+Enter)"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-600 text-white transition-colors hover:bg-indigo-700 disabled:opacity-40 dark:hover:bg-indigo-500"
                  >
                    <ArrowUp className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>

            {/* Modal katalog preset prompt (tengah, luas, 2-kolom di desktop) */}
            <PromptPresetPanel
              open={presetPanelOpen}
              onClose={() => setPresetPanelOpen(false)}
              config={props.config}
              onSelectPreset={handleSelectPreset}
            />
          </div>
        </div>
      </div>

      <BuildModal
        open={buildModalOpen}
        initialType={buildPreselect}
        onClose={() => {
          setBuildModalOpen(false);
          setBuildPreselect(null);
        }}
        onContinueToChat={handleBuildContinueToChat}
        onContinueToPrd={handleBuildContinueToPrd}
      />

      <PrdBuilderModal
        open={prdModalOpen}
        onClose={() => setPrdModalOpen(false)}
        config={props.config}
        workspaceFiles={props.workspaceFiles}
        preset={prdPreset}
        initialPrompt={prdPreset ? prdPreset.prompt : props.inputValue}
        initialTask={props.inputValue}
        buildContext={buildContext}
        onSkipToPrompt={(prompt) => {
          props.onInputChange(prompt);
          requestAnimationFrame(() => textareaRef.current?.focus());
        }}
        onSavePrd={props.onSavePrdDocument}
      />

      {/* Lightbox pratinjau penuh untuk gambar tangkapan layar */}
      {lightboxImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Pratinjau gambar"
          className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="relative max-h-[90vh] max-w-[90vw] overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 p-2 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setLightboxImage(null)}
              aria-label="Tutup pratinjau"
              className="absolute top-3 right-3 z-10 inline-flex h-8 w-8 items-center justify-center rounded-full bg-slate-950/80 text-white transition-colors hover:bg-rose-600"
            >
              <X className="h-4 w-4" />
            </button>
            <img
              src={lightboxImage.dataUrl}
              alt={lightboxImage.name}
              className="max-h-[82vh] max-w-[85vw] rounded-xl object-contain"
            />
            <p className="mt-2 truncate px-2 text-center text-[12px] text-slate-300">
              {lightboxImage.name} ({lightboxImage.width}x{lightboxImage.height})
            </p>
          </div>
        </div>
      )}
    </main>
  );
}
