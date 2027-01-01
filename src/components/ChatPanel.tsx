import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Brain,
  Check,
  ChevronDown,
  ChevronUp,
  Cloud,
  Code2,
  FileDiff,
  FolderTree,
  KeyRound,
  Loader2,
  Paperclip,
  Play,
  Rocket,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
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
  type BuildContext,
} from '../data/buildCategories';
import type { PromptPreset } from '../data/promptPresets';
import type {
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
import { SafeMarkdown } from '../lib/markdown';
import { GoogleSignInButton } from './common/GoogleSignInButton';
import { enhanceUserPrompt } from '../lib/promptEnhancer';

interface ChatPanelProps {
  messages: ChatMessage[];
  inputValue: string;
  onInputChange: (val: string) => void;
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
  onOpenFilesDrawer: () => void;
  onOpenSettingsTab: (tab: SettingsTab) => void;
  onPreviewProposedEdit: (edit: ProposedFileEdit) => void;
  onApplyProposedEdit: (messageId: string, edit: ProposedFileEdit) => void;
  onApplyAllEdits: (messageId: string, edits: ProposedFileEdit[]) => void;
  onRequestAiFixPatch: (edit: ProposedFileEdit) => void;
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

const QUICK_MODELS = [
  { id: 'google/gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
  { id: 'anthropic/claude-sonnet-4', label: 'Claude Sonnet 4' },
  { id: 'openai/gpt-4.1', label: 'GPT-4.1' },
  { id: 'deepseek/deepseek-r1', label: 'DeepSeek R1' },
];

const FEATURED_PRESET_IDS = ['setup-android', 'bug-fix', 'doc-readme'];

export function ChatPanel(props: ChatPanelProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const reasoningPreRef = useRef<HTMLPreElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [presetPanelOpen, setPresetPanelOpen] = useState(false);
  const [buildModalOpen, setBuildModalOpen] = useState(false);
  const [prdModalOpen, setPrdModalOpen] = useState(false);
  const [prdPreset, setPrdPreset] = useState<PromptPreset | null>(null);
  // Konteks build aktif (dari menu Build) — dipakai mode "Add New PRD".
  const [buildContext, setBuildContext] = useState<BuildContext | null>(null);
  // Mode "Tulis Ide di Chat": chip saran fitur aktif di bawah textarea.
  const [showBuildSuggestions, setShowBuildSuggestions] = useState(false);
  const [usedSuggestionIds, setUsedSuggestionIds] = useState<string[]>([]);
  const [expandedPayloadId, setExpandedPayloadId] = useState<string | null>(null);
  const [expandedReasoningId, setExpandedReasoningId] = useState<string | null>(null);
  const [collapsedStreamingReasoningId, setCollapsedStreamingReasoningId] = useState<string | null>(null);
  const [expandedUserFilesId, setExpandedUserFilesId] = useState<string | null>(null);
  const [showAllAttachments, setShowAllAttachments] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [isEnhancing, setIsEnhancing] = useState(false);
  const enhanceAbortRef = useRef<AbortController | null>(null);

  // Preset panel khusus preset non-build; kategori Build (APK/Web) lewat BuildModal.
  const nonBuildPresets = useMemo(
    () => PROMPT_PRESETS.filter((p) => !isBuildCategory(p.category)),
    []
  );

  const featuredPresets = useMemo(
    () => nonBuildPresets.filter((p) => FEATURED_PRESET_IDS.includes(p.id)),
    [nonBuildPresets]
  );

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

  // Pintu "PRD.md — Next Project" dari BuildModal: tanpa konteks build.
  const handleOpenStandalonePrd = (): void => {
    setBuildContext(null);
    setPrdPreset(null);
    setPrdModalOpen(true);
  };

  const handleAppendSuggestion = (id: string, sentence: string): void => {
    const base = props.inputValue.trim();
    props.onInputChange(base ? `${base}\n${sentence}` : sentence);
    setUsedSuggestionIds((prev) => [...prev, id]);
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [props.messages, props.isStreaming]);

  useEffect(() => {
    const pre = reasoningPreRef.current;
    if (!pre || !props.isStreaming) return;
    pre.scrollTop = pre.scrollHeight;
  }, [props.messages, props.isStreaming]);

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
    setElapsedSec(0);
    const id = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [props.isStreaming]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!props.isStreaming && props.inputValue.trim()) {
        props.onSendMessage();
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

  const lastMessageId = props.messages[props.messages.length - 1]?.id;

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
              Hubungkan Gemini, Claude, GPT, DeepSeek, dan provider favorit Anda dari satu tempat. Sandbox ringan menjaga payload tetap efisien hingga 1 juta token — lalu Push ke GitHub dengan percaya diri.
            </p>

            {/* Quick Model Switcher: pintasan model populer lintas provider */}
            <div className="mt-5 flex flex-wrap items-center gap-1.5">
              {QUICK_MODELS.map((m) => {
                const isActive = props.config.model === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => props.onSelectModel(m.id)}
                    className={`rounded-lg border px-3 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap ${
                      isActive
                        ? 'border-indigo-600 bg-indigo-600 text-white hover:bg-indigo-700 dark:hover:bg-indigo-500'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:text-indigo-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-indigo-500 dark:hover:bg-indigo-950 dark:hover:text-indigo-200'
                    }`}
                  >
                    {m.label}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => props.onOpenSettingsTab('openrouter')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-medium text-slate-600 transition-colors hover:border-slate-300 hover:text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-indigo-500 dark:hover:bg-indigo-950 dark:hover:text-indigo-200 whitespace-nowrap"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Payload & Model Lain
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

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex min-w-0 items-center gap-2.5 text-[12.5px] text-slate-600 dark:text-slate-300">
                <Cloud className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
                {props.driveConnected ? (
                  <span>
                    {props.driveMode === 'server-sa'
                      ? `Google Drive otomatis aktif${props.driveOwnerLabel ? ` (${props.driveOwnerLabel})` : ''} · ${props.driveSavedRepoCount} file JSON siap dipulihkan.`
                      : `Google Drive terhubung (${props.driveSavedRepoCount} file JSON riwayat chat tersimpan).`}
                  </span>
                ) : (
                  <span>
                    Simpan &amp; pulihkan riwayat chat JSON per user &amp; repo di Google Drive.
                  </span>
                )}
              </div>
              {props.driveConnected ? (
                <div className="flex shrink-0 items-center gap-2">
                  {props.activeDriveRepoFile && (
                    <button
                      type="button"
                      onClick={props.onRestoreActiveDriveChat}
                      className="rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-indigo-700"
                    >
                      Pulihkan Chat {props.activeDriveRepoFile.repoFullName}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => props.onOpenSettingsTab('context')}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-[12px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-indigo-950"
                  >
                    Kelola File Drive
                  </button>
                </div>
              ) : (
                <GoogleSignInButton
                  onClick={props.onSignInDrive}
                  isSigningIn={props.isSigningInDrive}
                />
              )}
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-7 pb-4">
            {props.messages.map((msg, msgIdx) => {
              const isUser = msg.role === 'user';
              const edits = msg.proposedEdits || [];
              const unappliedCount = edits.filter((e) => !e.applied).length;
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
              const isReasoningOpen =
                expandedReasoningId === msg.id ||
                (isActiveStreamingMsg &&
                  Boolean(msg.reasoningContent) &&
                  collapsedStreamingReasoningId !== msg.id);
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
                      <p className="whitespace-pre-wrap break-words">{msg.content}</p>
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
                              onClick={() => {
                                if (isActiveStreamingMsg) {
                                  if (isReasoningOpen) {
                                    setCollapsedStreamingReasoningId(msg.id);
                                    if (expandedReasoningId === msg.id) setExpandedReasoningId(null);
                                  } else {
                                    setCollapsedStreamingReasoningId(null);
                                    setExpandedReasoningId(msg.id);
                                  }
                                } else {
                                  setExpandedReasoningId(isReasoningOpen ? null : msg.id);
                                }
                              }}
                              className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-300 whitespace-nowrap"
                            >
                              {isActiveStreamingMsg ? (
                                <Loader2 className="h-3 w-3 animate-spin text-indigo-600 dark:text-indigo-400" />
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
                              <Loader2 className="h-3 w-3 shrink-0 animate-spin text-indigo-600 dark:text-indigo-400" />
                            ) : (
                              <Brain className="h-3 w-3 shrink-0 text-indigo-600 dark:text-indigo-400" />
                            )}
                            <span>
                              {isActiveStreamingMsg
                                ? 'Proses penalaran berjalan (riwayat putaran sebelumnya tetap ditampilkan)'
                                : 'Riwayat penalaran AI'}
                            </span>
                          </div>
                          <pre
                            ref={isActiveStreamingMsg ? reasoningPreRef : undefined}
                            className="max-h-56 overflow-auto whitespace-pre-wrap p-3 font-mono text-[11.5px] leading-relaxed text-slate-600 dark:text-slate-300"
                          >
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
                          <SafeMarkdown content={isActiveStreamingMsg ? displayMsgContent : msg.content} />
                          {isActiveStreamingMsg && (
                            <ReasoningActivityCard
                              elapsedSec={elapsedSec}
                              timeoutSec={props.config.serverTimeoutSec || 300}
                              hasContent={true}
                              reasoningContent={msg.reasoningContent}
                              sandboxReadFiles={msg.sandboxReadFiles}
                              totalContextTokens={cu.totalTokens}
                            />
                          )}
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
                          timeoutSec={props.config.serverTimeoutSec || 300}
                          hasContent={false}
                          reasoningContent={msg.reasoningContent}
                          sandboxReadFiles={msg.sandboxReadFiles}
                          totalContextTokens={cu.totalTokens}
                        />
                      ) : (
                        <p className="text-[13.5px] italic text-slate-400">
                          Tidak ada teks jawaban yang diterima dari model.
                        </p>
                      )}

                      {/* Usulan perubahan file */}
                      {edits.length > 0 && (
                        <div className="mt-3 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900">
                          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                            <span className="text-[12px] font-semibold text-slate-800 dark:text-slate-100">
                              Perubahan file diusulkan ({edits.length})
                            </span>
                            {unappliedCount > 1 && (
                              <button
                                type="button"
                                onClick={() => props.onApplyAllEdits(msg.id, edits)}
                                className="rounded-lg bg-indigo-600 px-3 py-1 text-[11.5px] font-medium text-white hover:bg-indigo-700 dark:hover:bg-indigo-500 whitespace-nowrap"
                              >
                                Terapkan Semua ({unappliedCount})
                              </button>
                            )}
                          </div>
                          <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-950">
                            {edits.map((edit) => (
                              <div
                                key={edit.id}
                                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[12px]"
                              >
                                <div className="flex min-w-0 items-center gap-2">
                                  <span
                                    className={`font-mono text-[10.5px] font-semibold ${
                                      edit.action === 'delete'
                                        ? 'text-rose-600 dark:text-rose-400'
                                        : edit.action === 'patch'
                                        ? 'text-indigo-600 dark:text-indigo-400'
                                        : 'text-emerald-600 dark:text-emerald-400'
                                    }`}
                                  >
                                    {edit.action === 'delete'
                                      ? 'HAPUS'
                                      : edit.action === 'patch'
                                      ? `PATCH · ${edit.patches?.length || 1}`
                                      : 'SIMPAN'}
                                  </span>
                                  <span className="truncate font-mono text-slate-800 dark:text-slate-200">
                                    {edit.path}
                                  </span>
                                </div>
                                <div className="flex shrink-0 items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => props.onPreviewProposedEdit(edit)}
                                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-indigo-950 dark:hover:text-indigo-200 whitespace-nowrap"
                                  >
                                    <FileDiff className="h-3 w-3" /> Diff
                                  </button>
                                  {edit.applied ? (
                                    edit.partialApplied ? (
                                      <>
                                        <span
                                          title={
                                            edit.applyError ||
                                            'Sebagian blok patch tidak cocok dan perlu diperiksa di Diff.'
                                          }
                                          className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-1 text-[11.5px] font-medium text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 whitespace-nowrap"
                                        >
                                          <AlertTriangle className="h-3 w-3" />
                                          Sebagian ({edit.appliedPatchCount ?? 0}/
                                          {(edit.appliedPatchCount ?? 0) + (edit.failedPatchCount ?? 0)})
                                        </span>
                                        <button
                                          type="button"
                                          disabled={props.isStreaming}
                                          onClick={() => props.onRequestAiFixPatch(edit)}
                                          title="Kirim detail blok yang gagal ke AI agar diperbaiki ulang"
                                          className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11.5px] font-medium text-amber-800 hover:bg-amber-50 disabled:opacity-50 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200 dark:hover:bg-amber-950/60 whitespace-nowrap"
                                        >
                                          <Sparkles className="h-3 w-3" />
                                          Minta AI Perbaiki
                                        </button>
                                      </>
                                    ) : (
                                      <span className="inline-flex items-center gap-1 px-2 py-1 text-[11.5px] font-medium text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                                        <Check className="h-3 w-3" /> Diterapkan
                                      </span>
                                    )
                                  ) : (
                                    <>
                                      {edit.applyError && (
                                        <>
                                          <span
                                            title={edit.applyError}
                                            className="inline-flex items-center gap-1 rounded-md bg-rose-50 px-2 py-1 text-[11px] font-medium text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 whitespace-nowrap"
                                          >
                                            <AlertTriangle className="h-3 w-3" />
                                            Gagal
                                          </span>
                                          <button
                                            type="button"
                                            disabled={props.isStreaming}
                                            onClick={() => props.onRequestAiFixPatch(edit)}
                                            title="Kirim detail blok yang gagal ke AI agar diperbaiki ulang"
                                            className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-[11.5px] font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-200 dark:hover:bg-rose-950/60 whitespace-nowrap"
                                          >
                                            <Sparkles className="h-3 w-3" />
                                            Minta AI Perbaiki
                                          </button>
                                        </>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => props.onApplyProposedEdit(msg.id, edit)}
                                        className="rounded-lg bg-indigo-600 px-2.5 py-1 text-[11.5px] font-medium text-white hover:bg-indigo-700 dark:hover:bg-indigo-500 whitespace-nowrap"
                                      >
                                        {edit.applyError ? 'Coba Lagi' : 'Terapkan'}
                                      </button>
                                    </>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Composer mengambang segar ala OpenRouter / Gemini */}
      <div className="bg-transparent px-4 pt-2 pb-4 sm:px-6">
        <div className="mx-auto max-w-3xl space-y-2">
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

          <div className="relative rounded-2xl border border-slate-200 bg-white px-4 pt-3 pb-2.5 shadow-sm transition-colors focus-within:border-indigo-500 dark:border-slate-800 dark:bg-slate-900 dark:focus-within:border-indigo-500">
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
              rows={2}
              value={props.inputValue}
              onChange={(e) => props.onInputChange(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Tanya sesuatu atau minta AI mengubah file kode..."
              className="max-h-44 min-h-[44px] w-full resize-none bg-transparent text-[14.5px] leading-relaxed text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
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
                <button
                  type="button"
                  onClick={props.onOpenFilesDrawer}
                  title="Pilih atau lampirkan file dari workspace"
                  className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-indigo-600 dark:text-slate-300 dark:hover:bg-indigo-950 dark:hover:text-indigo-200 whitespace-nowrap"
                >
                  <Paperclip className="h-3.5 w-3.5" />
                  <span>File</span>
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
                {props.messages.length > 0 && !props.isStreaming && (
                  <button
                    type="button"
                    onClick={props.onClearChat}
                    title="Bersihkan percakapan"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950 dark:hover:text-rose-300"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}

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
                    onClick={() => props.onSendMessage()}
                    disabled={!props.inputValue.trim()}
                    title="Kirim pesan (Enter)"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white transition-colors hover:bg-indigo-700 disabled:opacity-40 dark:hover:bg-indigo-500"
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
        onClose={() => setBuildModalOpen(false)}
        onContinueToChat={handleBuildContinueToChat}
        onContinueToPrd={handleBuildContinueToPrd}
        onOpenStandalonePrd={handleOpenStandalonePrd}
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
    </main>
  );
}
