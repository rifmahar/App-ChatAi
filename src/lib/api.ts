import type {
  ChatMessage,
  ContextMemoryLevel,
  ContextUsageInfo,
  GitHubBranch,
  GitHubCommit,
  GitHubRepo,
  GitHubUser,
  OpenRouterConfig,
  OpenRouterKeyInfo,
  OpenRouterModel,
  WorkspaceFile,
} from '../types';
import { buildSystemPromptWithInstructions } from './fileParser';

export interface BuildPayloadResult {
  payload: Record<string, unknown>;
  customHeaders: Record<string, string>;
  contextUsage?: ContextUsageInfo;
  error?: string;
}

/** Estimasi cepat jumlah token (cocok untuk campuran kode & bahasa Indonesia). */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 3.5);
}

export function formatTokenCount(tokens: number): string {
  if (tokens >= 1_000_000) {
    const val = tokens / 1_000_000;
    return `${val % 1 === 0 ? val.toFixed(0) : val.toFixed(2)}M`;
  }
  if (tokens >= 1_000) {
    const val = tokens / 1_000;
    return `${val >= 100 ? Math.round(val) : val.toFixed(1)}K`;
  }
  return String(tokens);
}

const MAX_SINGLE_FILE_CHARS = 160_000;

export function isHeavyOrBoilerplateFile(filePath: string, content: string): boolean {
  const lower = filePath.toLowerCase();
  if (lower.startsWith('public/assets/')) return true;
  if (lower === 'gradlew' || lower === 'gradlew.bat' || lower.endsWith('/gradlew') || lower.endsWith('/gradlew.bat')) {
    return true;
  }
  if (lower.includes('gradle/wrapper/')) return true;
  if (/(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|cargo\.lock|composer\.lock|podfile\.lock)$/i.test(lower)) {
    return true;
  }
  if (/\.(min\.js|min\.css|map)$/i.test(lower)) return true;
  if (content.length > 80_000) return true;
  return false;
}

function formatByteSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

export function buildWorkspaceTreeIndex(files: WorkspaceFile[], attachedPaths: string[]): string {
  const active = files
    .filter((f) => !f.deleted)
    .sort((a, b) => a.path.localeCompare(b.path));
  if (active.length === 0) return '';
  const attachedSet = new Set(attachedPaths);
  const lines = active.map((f) => {
    const size = formatByteSize(f.content.length);
    const flags: string[] = [];
    if (attachedSet.has(f.path)) flags.push('TERLAMPIR');
    if (f.content.length > 80_000) flags.push('BESAR');
    const suffix = flags.length > 0 ? ` [${flags.join(', ')}]` : '';
    return `- ${f.path} (${size})${suffix}`;
  });
  return `Daftar file proyek di Sandbox (${active.length} file):\n${lines.join('\n')}`;
}

export function buildWorkspaceContextText(files: WorkspaceFile[], attachedPaths: string[]): string {
  const selected = files.filter((f) => !f.deleted && attachedPaths.includes(f.path));
  if (selected.length === 0) return '';
  return selected
    .map((f) => {
      const content =
        f.content.length > MAX_SINGLE_FILE_CHARS
          ? `${f.content.slice(0, MAX_SINGLE_FILE_CHARS)}\n\n[... sebagian isi file ${f.path} dipotong karena melebihi 160 KB ...]`
          : f.content;
      return `--- FILE: ${f.path} ---\n${content}`;
    })
    .join('\n\n');
}

export function normalizeMemoryLevel(level?: number): ContextMemoryLevel {
  if (level === 1 || level === 2 || level === 3) return level;
  return 2;
}

function selectHistoryWithinBudget(
  history: ChatMessage[],
  availableHistoryTokens: number,
  maxMessages?: number
): { included: ChatMessage[]; omitted: ChatMessage[]; omittedCount: number; usedTokens: number } {
  const valid = history.filter(
    (m) => (m.role === 'user' || m.role === 'assistant') && !m.error && m.content.trim()
  );
  const included: ChatMessage[] = [];
  let usedTokens = 0;

  // Iterasi dari pesan terbaru ke terlama supaya konteks terkini selalu diprioritaskan
  for (let i = valid.length - 1; i >= 0; i--) {
    if (typeof maxMessages === 'number' && included.length >= maxMessages) {
      break;
    }
    const msg = valid[i];
    const msgTokens = estimateTokens(msg.content) + 4;
    if (included.length > 0 && usedTokens + msgTokens > availableHistoryTokens) {
      break;
    }
    included.push(msg);
    usedTokens += msgTokens;
  }

  included.reverse();
  const omittedCount = valid.length - included.length;
  return {
    included,
    omitted: omittedCount > 0 ? valid.slice(0, omittedCount) : [],
    omittedCount,
    usedTokens,
  };
}

function buildContextMemoryBlock(
  config: OpenRouterConfig,
  workspaceFiles: WorkspaceFile[],
  omittedMessages: ChatMessage[]
): string {
  const memoryLevel = normalizeMemoryLevel(config.contextMemoryLevel);
  const sections: string[] = [];

  const pinnedMemory = (config.projectMemory || '').trim();
  if (pinnedMemory) {
    sections.push(`[Memori Proyek Tersimpan]:\n${pinnedMemory}`);
  }

  if (memoryLevel >= 2) {
    const dirtyFiles = workspaceFiles
      .filter((f) => f.deleted || f.baseContent === null || f.content !== f.baseContent)
      .slice(0, 25);
    if (dirtyFiles.length > 0) {
      const trailLines = dirtyFiles.map((f) => {
        const tag = f.deleted ? 'HAPUS' : f.baseContent === null ? 'BARU' : 'UBAH';
        return `- [${tag}] ${f.path}`;
      });
      sections.push(`[Jejak Perubahan Workspace Sesi Ini]:\n${trailLines.join('\n')}`);
    }

    if (omittedMessages.length > 0) {
      const anchorLines: string[] = [];
      const userMsgs = omittedMessages.filter((m) => m.role === 'user');
      const assistantMsgs = omittedMessages.filter((m) => m.role === 'assistant');

      for (const um of userMsgs.slice(0, 3)) {
        const compact = um.content.replace(/\s+/g, ' ').trim().slice(0, 180);
        if (compact) anchorLines.push(`- Permintaan awal user: ${compact}`);
      }
      if (userMsgs.length > 3) {
        const latestOmittedUser = userMsgs[userMsgs.length - 1];
        const compact = latestOmittedUser.content.replace(/\s+/g, ' ').trim().slice(0, 180);
        if (compact) anchorLines.push(`- Permintaan terdahulu terakhir: ${compact}`);
      }

      const touchedPaths = Array.from(
        new Set(
          assistantMsgs.flatMap((am) => (am.proposedEdits || []).map((e) => e.path))
        )
      ).slice(0, 12);
      if (touchedPaths.length > 0) {
        anchorLines.push(`- File yang sempat dibahas/diubah sebelumnya: ${touchedPaths.join(', ')}`);
      }

      if (anchorLines.length > 0) {
        sections.push(
          `[Ringkasan Otomatis Percakapan Terdahulu (${omittedMessages.length} pesan terpotong)]:\n${anchorLines.join('\n')}`
        );
      }
    }
  }

  if (sections.length === 0) return '';
  return `\n\n=== CONTEXT MEMORY (LEVEL ${memoryLevel}) ===\n${sections.join('\n\n')}`;
}

export function generateSessionMemorySummary(
  messages: ChatMessage[],
  workspaceFiles: WorkspaceFile[]
): string {
  const validUsers = messages.filter((m) => m.role === 'user' && m.content.trim());
  const dirtyFiles = workspaceFiles.filter(
    (f) => f.deleted || f.baseContent === null || f.content !== f.baseContent
  );

  const lines: string[] = [];
  for (const m of validUsers.slice(-4)) {
    const compact = m.content.replace(/\s+/g, ' ').trim().slice(0, 140);
    if (compact) lines.push(`- Fokus/tugas: ${compact}`);
  }
  if (dirtyFiles.length > 0) {
    lines.push(
      `- File dimodifikasi: ${dirtyFiles
        .slice(0, 12)
        .map((f) => f.path)
        .join(', ')}`
    );
  }
  return lines.join('\n');
}

export function computeContextUsage(
  config: OpenRouterConfig,
  history: ChatMessage[],
  draftUserMessage: string,
  workspaceFiles: WorkspaceFile[],
  attachedPaths: string[]
): ContextUsageInfo {
  const memoryLevel = normalizeMemoryLevel(config.contextMemoryLevel);
  const maxContextTokens = Math.max(4_096, Math.min(1_000_000, config.maxContextTokens || 1_000_000));
  const sandboxEnabled = config.sandboxIndexMode !== false;
  const systemPromptFull = buildSystemPromptWithInstructions(
    config.systemPrompt,
    sandboxEnabled,
    memoryLevel
  );
  const systemTokens = estimateTokens(systemPromptFull) + 8;

  const baseMemoryBlock = buildContextMemoryBlock(config, workspaceFiles, []);
  const baseMemoryTokens = baseMemoryBlock ? estimateTokens(baseMemoryBlock) + 6 : 0;

  const indexText =
    config.autoIncludeWorkspaceContext && sandboxEnabled
      ? buildWorkspaceTreeIndex(workspaceFiles, attachedPaths)
      : '';
  const indexTokens = indexText ? estimateTokens(indexText) + 8 : 0;

  const contextText = config.autoIncludeWorkspaceContext
    ? buildWorkspaceContextText(workspaceFiles, attachedPaths)
    : '';
  const filesTokens = contextText ? estimateTokens(contextText) + 12 : 0;
  const draftTokens = draftUserMessage.trim() ? estimateTokens(draftUserMessage) + 6 : 0;

  const reservedOutput = Math.min(config.maxTokens || 8192, Math.floor(maxContextTokens * 0.2));
  const historyBudget = Math.max(
    0,
    maxContextTokens -
      reservedOutput -
      systemTokens -
      baseMemoryTokens -
      indexTokens -
      filesTokens -
      draftTokens
  );

  const validCount = history.filter(
    (m) => (m.role === 'user' || m.role === 'assistant') && !m.error && m.content.trim()
  ).length;

  const maxMsgs = memoryLevel === 1 ? 12 : undefined;
  const { included, omitted, omittedCount, usedTokens } = selectHistoryWithinBudget(
    history,
    historyBudget,
    maxMsgs
  );
  const fullMemoryBlock = buildContextMemoryBlock(config, workspaceFiles, omitted);
  const memoryTokens = fullMemoryBlock ? estimateTokens(fullMemoryBlock) + 6 : 0;
  const totalTokens = systemTokens + memoryTokens + indexTokens + filesTokens + usedTokens + draftTokens;

  return {
    systemTokens,
    memoryTokens,
    indexTokens,
    filesTokens,
    historyTokens: usedTokens,
    draftTokens,
    totalTokens,
    maxContextTokens,
    memoryLevel,
    includedMessageCount: included.length,
    totalMessageCount: validCount,
    omittedMessageCount: omittedCount,
    percentUsed: Math.min(100, (totalTokens / maxContextTokens) * 100),
  };
}

export function buildOpenRouterPayload(
  config: OpenRouterConfig,
  history: ChatMessage[],
  latestUserMessage: string,
  workspaceFiles: WorkspaceFile[],
  attachedPaths: string[]
): BuildPayloadResult {
  // Parse custom headers
  let customHeaders: Record<string, string> = {};
  if (config.customHeadersJson.trim()) {
    try {
      const parsed = JSON.parse(config.customHeadersJson);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { payload: {}, customHeaders: {}, error: 'Custom Headers harus berupa objek JSON.' };
      }
      customHeaders = Object.fromEntries(
        Object.entries(parsed as Record<string, unknown>)
          .filter(([, v]) => typeof v === 'string')
          .map(([k, v]) => [k, String(v)])
      );
    } catch {
      return { payload: {}, customHeaders: {}, error: 'Format JSON pada Custom Headers tidak valid.' };
    }
  }

  const memoryLevel = normalizeMemoryLevel(config.contextMemoryLevel);
  const maxContextTokens = Math.max(4_096, Math.min(1_000_000, config.maxContextTokens || 1_000_000));
  const sandboxEnabled = config.sandboxIndexMode !== false;
  const systemPromptBase = buildSystemPromptWithInstructions(
    config.systemPrompt,
    sandboxEnabled,
    memoryLevel
  );
  const indexText =
    config.autoIncludeWorkspaceContext && sandboxEnabled
      ? buildWorkspaceTreeIndex(workspaceFiles, attachedPaths)
      : '';
  const filesContextText = config.autoIncludeWorkspaceContext
    ? buildWorkspaceContextText(workspaceFiles, attachedPaths)
    : '';

  const contextSegments: string[] = [];
  if (indexText) contextSegments.push(indexText);
  if (filesContextText) contextSegments.push(`Isi file terlampir:\n\n${filesContextText}`);
  const combinedWorkspaceContext = contextSegments.join('\n\n');

  const userContentWithContext = combinedWorkspaceContext
    ? `${combinedWorkspaceContext}\n\n---\n\nPermintaan pengguna:\n${latestUserMessage}`
    : latestUserMessage;

  const contextUsage = computeContextUsage(
    config,
    history,
    latestUserMessage,
    workspaceFiles,
    attachedPaths
  );

  const baseMemoryBlock = buildContextMemoryBlock(config, workspaceFiles, []);
  const systemTokens = estimateTokens(systemPromptBase) + 8;
  const baseMemoryTokens = baseMemoryBlock ? estimateTokens(baseMemoryBlock) + 6 : 0;
  const indexTokens = indexText ? estimateTokens(indexText) + 8 : 0;
  const filesTokens = filesContextText ? estimateTokens(filesContextText) + 12 : 0;
  const draftTokens = latestUserMessage.trim() ? estimateTokens(latestUserMessage) + 6 : 0;
  const reservedOutput = Math.min(config.maxTokens || 8192, Math.floor(maxContextTokens * 0.2));
  const historyBudget = Math.max(
    0,
    maxContextTokens -
      reservedOutput -
      systemTokens -
      baseMemoryTokens -
      indexTokens -
      filesTokens -
      draftTokens
  );

  const maxMsgs = memoryLevel === 1 ? 12 : undefined;
  const { included, omitted } = selectHistoryWithinBudget(history, historyBudget, maxMsgs);
  const fullMemoryBlock = buildContextMemoryBlock(config, workspaceFiles, omitted);
  const systemPromptFull = `${systemPromptBase}${fullMemoryBlock}`;

  if (config.mode === 'raw') {
    let rawObj: Record<string, unknown>;
    try {
      const parsed = JSON.parse(config.rawPayloadTemplate);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { payload: {}, customHeaders, error: 'Raw Payload harus berupa objek JSON.' };
      }
      rawObj = parsed as Record<string, unknown>;
    } catch {
      return { payload: {}, customHeaders, error: 'Format JSON pada Raw Payload tidak valid.' };
    }

    const historyMessages = included.map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: m.content,
    }));
    const historyJson = JSON.stringify(historyMessages);

    // Ganti placeholder pada string dan array di dalam messages
    const replacePlaceholders = (val: unknown): unknown => {
      if (typeof val === 'string') {
        if (val.trim() === '{{CHAT_HISTORY}}') {
          return historyMessages;
        }
        return val
          .replaceAll('{{SYSTEM_PROMPT}}', systemPromptFull)
          .replaceAll('{{USER_MESSAGE}}', userContentWithContext)
          .replaceAll('{{WORKSPACE_CONTEXT}}', combinedWorkspaceContext)
          .replaceAll('{{MODEL}}', config.model)
          .replaceAll('{{CHAT_HISTORY}}', historyJson);
      }
      if (Array.isArray(val)) {
        return val.flatMap((item) =>
          typeof item === 'string' && item.trim() === '{{CHAT_HISTORY}}'
            ? historyMessages
            : [replacePlaceholders(item)]
        );
      }
      if (val && typeof val === 'object') {
        return Object.fromEntries(
          Object.entries(val as Record<string, unknown>).map(([k, v]) => [k, replacePlaceholders(v)])
        );
      }
      return val;
    };

    const hydrated = replacePlaceholders(rawObj) as Record<string, unknown>;
    if (!hydrated.model || typeof hydrated.model !== 'string') {
      hydrated.model = config.model;
    }
    return { payload: hydrated, customHeaders, contextUsage };
  }

  // Mode Form Builder — sertakan riwayat chat sesuai level Context Memory & kapasitas token
  let extraFields: Record<string, unknown> = {};
  if (config.extraPayloadJson.trim()) {
    try {
      const parsed = JSON.parse(config.extraPayloadJson);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { payload: {}, customHeaders, error: 'Field tambahan payload harus berupa objek JSON.' };
      }
      extraFields = parsed as Record<string, unknown>;
    } catch {
      return { payload: {}, customHeaders, error: 'Format JSON pada field tambahan payload tidak valid.' };
    }
  }

  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: systemPromptFull },
  ];

  for (const m of included) {
    messages.push({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: m.content,
    });
  }

  if (latestUserMessage.trim()) {
    messages.push({
      role: 'user',
      content: userContentWithContext,
    });
  }

  const payload: Record<string, unknown> = {
    model: config.model.trim() || 'google/gemini-2.5-flash',
    temperature: config.temperature,
    max_tokens: config.maxTokens,
    top_p: config.topP,
    stream: config.stream,
    ...extraFields,
    messages,
  };

  return { payload, customHeaders, contextUsage };
}

export function createCompactPayloadPreview(payload: Record<string, unknown>): string {
  const clone = { ...payload };
  if (Array.isArray(clone.messages)) {
    clone.messages = clone.messages.map((m) => {
      if (!m || typeof m !== 'object') return m;
      const msg = m as Record<string, unknown>;
      if (typeof msg.content === 'string' && msg.content.length > 6000) {
        return {
          ...msg,
          content: `${msg.content.slice(0, 3500)}\n\n... [diringkas ${formatByteSize(msg.content.length - 3500)} untuk pratinjau UI agar browser tetap ringan] ...`,
        };
      }
      return msg;
    });
  }
  return JSON.stringify(clone, null, 2);
}

function isHtmlPayload(contentType: string, text: string): boolean {
  const ct = contentType.toLowerCase();
  if (ct.includes('text/html')) return true;
  const trimmed = text.trimStart().slice(0, 80).toLowerCase();
  return trimmed.startsWith('<!doctype') || trimmed.startsWith('<html');
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

// Token sesi login pribadi hanya disimpan di memori JS aktif (tidak pernah di localStorage/sessionStorage).
let appSessionToken = '';
let authRequiredCallback: (() => void) | null = null;

export function setAppSessionToken(token: string): void {
  appSessionToken = token.trim();
}

export function getAppSessionToken(): string {
  return appSessionToken;
}

export function onAppAuthRequired(cb: (() => void) | null): void {
  authRequiredCallback = cb;
}

function mergeAppSessionHeaders(initHeaders?: HeadersInit): Record<string, string> {
  const merged: Record<string, string> = {};
  if (initHeaders instanceof Headers) {
    initHeaders.forEach((v, k) => {
      merged[k] = v;
    });
  } else if (Array.isArray(initHeaders)) {
    for (const [k, v] of initHeaders) {
      merged[k] = v;
    }
  } else if (initHeaders) {
    Object.assign(merged, initHeaders);
  }
  if (appSessionToken) {
    merged['X-App-Session'] = appSessionToken;
  }
  return merged;
}

export async function fetchJsonSafe<T>(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  fallbackError: string,
  maxHtmlRetries = 2
): Promise<{ status: number; ok: boolean; data: T }> {
  let attempt = 0;
  const urlStr = typeof input === 'string' ? input : input.toString();
  const isPublicAppAuth = urlStr.startsWith('/api/app-auth/');

  while (true) {
    const res = await fetch(input, {
      ...init,
      headers: mergeAppSessionHeaders(init?.headers),
    });
    const contentType = res.headers.get('content-type') || '';
    const rawText = await res.text();

    if (isHtmlPayload(contentType, rawText)) {
      if (attempt < maxHtmlRetries) {
        attempt += 1;
        await sleepWithAbort(500 * attempt, init?.signal ?? undefined);
        continue;
      }
      throw new Error(
        'Server sedang bersiap atau mengembalikan halaman HTML, bukan JSON. Coba muat ulang perintah.'
      );
    }

    if (!rawText.trim()) {
      if (!res.ok) {
        throw new Error(`${fallbackError} (${res.status})`);
      }
      return { status: res.status, ok: res.ok, data: {} as T };
    }

    try {
      const parsed = JSON.parse(rawText) as T;
      if (
        !isPublicAppAuth &&
        res.status === 401 &&
        parsed &&
        typeof parsed === 'object' &&
        (parsed as { code?: string }).code === 'APP_AUTH_REQUIRED'
      ) {
        appSessionToken = '';
        authRequiredCallback?.();
      }
      return { status: res.status, ok: res.ok, data: parsed };
    } catch {
      throw new Error(
        !res.ok
          ? `${fallbackError} (${res.status}): ${rawText.slice(0, 180)}`
          : 'Respons server bukan format JSON yang valid. Coba ulangi beberapa saat lagi.'
      );
    }
  }
}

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
  appSessionToken = data.token;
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
  appSessionToken = data.token;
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
    appSessionToken = '';
  }
}

export function normalizeBaseUrlClient(raw: string): string {
  return raw
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/models$/i, '')
    .replace(/\/+$/, '');
}

export function buildChatEndpointFromBase(baseUrl: string): string {
  const clean = normalizeBaseUrlClient(baseUrl);
  return clean ? `${clean}/chat/completions` : 'https://openrouter.ai/api/v1/chat/completions';
}

export async function fetchConfiguredSecretNames(): Promise<string[]> {
  try {
    const { ok, data } = await fetchJsonSafe<{ configured?: string[] }>(
      '/api/secrets/status',
      undefined,
      'Gagal memeriksa daftar Secrets server.'
    );
    if (!ok || !Array.isArray(data.configured)) return [];
    return data.configured;
  } catch {
    return [];
  }
}

export async function testProviderConnection(
  baseUrl: string,
  apiKey: string,
  secretEnvName?: string,
  providerId?: string
): Promise<{ keyInfo: OpenRouterKeyInfo; models: OpenRouterModel[] }> {
  const { ok, data } = await fetchJsonSafe<{
    keyInfo?: OpenRouterKeyInfo;
    models?: OpenRouterModel[];
    error?: string;
  }>(
    '/api/provider/test',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        baseUrl: normalizeBaseUrlClient(baseUrl),
        apiKey,
        secretEnvName: secretEnvName?.trim() || undefined,
        providerId: providerId?.trim() || undefined,
      }),
    },
    'Gagal mengetes koneksi provider.'
  );
  if (!ok) {
    throw new Error(data.error || 'Gagal mengetes koneksi provider.');
  }
  return {
    keyInfo: data.keyInfo || { valid: true },
    models: data.models || [],
  };
}

export async function fetchProviderModels(
  baseUrl: string,
  apiKey?: string,
  secretEnvName?: string,
  providerId?: string
): Promise<OpenRouterModel[]> {
  const { ok, data } = await fetchJsonSafe<{ models?: OpenRouterModel[]; error?: string }>(
    '/api/provider/models',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        baseUrl: normalizeBaseUrlClient(baseUrl),
        apiKey: apiKey?.trim() || '',
        secretEnvName: secretEnvName?.trim() || undefined,
        providerId: providerId?.trim() || undefined,
      }),
    },
    'Gagal memuat daftar model provider.'
  );
  if (!ok) {
    throw new Error(data.error || 'Gagal memuat daftar model provider.');
  }
  return data.models || [];
}

export async function validateOpenRouterKey(apiKey: string): Promise<OpenRouterKeyInfo> {
  const { ok, data } = await fetchJsonSafe<OpenRouterKeyInfo & { error?: string }>(
    '/api/openrouter/validate',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey }),
    },
    'Gagal memvalidasi API Key OpenRouter.'
  );
  if (!ok) {
    throw new Error(data.error || 'Gagal memvalidasi API Key OpenRouter.');
  }
  return data;
}

export async function fetchOpenRouterModels(apiKey?: string): Promise<OpenRouterModel[]> {
  const headers: Record<string, string> = {};
  if (apiKey?.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }
  const { ok, data } = await fetchJsonSafe<{ models?: OpenRouterModel[]; error?: string }>(
    '/api/openrouter/models',
    { headers },
    'Gagal memuat daftar model.'
  );
  if (!ok) {
    throw new Error(data.error || 'Gagal memuat daftar model.');
  }
  return data.models || [];
}

export interface StreamCallbacks {
  onChunk: (deltaText: string) => void;
  onReasoning?: (deltaText: string) => void;
  signal?: AbortSignal;
}

export interface OpenRouterResponseResult {
  content: string;
  reasoning?: string;
  model?: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
}

export async function sendOpenRouterPayload(
  apiKey: string,
  endpoint: string,
  payload: Record<string, unknown>,
  customHeaders: Record<string, string>,
  callbacks: StreamCallbacks,
  secretEnvName?: string,
  providerId?: string
): Promise<OpenRouterResponseResult> {
  let res: Response | null = null;
  let contentType = '';
  let bufferedBodyText: string | null = null;

  for (let attempt = 0; attempt <= 2; attempt++) {
    res = await fetch('/api/provider/chat', {
      method: 'POST',
      headers: mergeAppSessionHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        apiKey,
        secretEnvName: secretEnvName?.trim() || undefined,
        providerId: providerId?.trim() || undefined,
        endpoint,
        payload,
        customHeaders,
      }),
      signal: callbacks.signal,
    });

    contentType = res.headers.get('content-type') || '';

    if (res.ok && contentType.includes('text/event-stream') && res.body) {
      bufferedBodyText = null;
      break;
    }

    bufferedBodyText = await res.text();
    if (isHtmlPayload(contentType, bufferedBodyText)) {
      if (attempt < 2) {
        await sleepWithAbort(500 * (attempt + 1), callbacks.signal);
        continue;
      }
      throw new Error(
        'Server proxy sedang bersiap atau mengembalikan halaman HTML, bukan respons AI. Silakan klik "Muat Ulang Perintah".'
      );
    }
    break;
  }

  if (!res) {
    throw new Error('Tidak dapat menghubungi server chat.');
  }

  if (!res.ok) {
    const errText = bufferedBodyText ?? (await res.text());
    let msg = `OpenRouter error (${res.status})`;
    try {
      const parsed = JSON.parse(errText) as { error?: string; code?: string };
      if (parsed.error) msg = parsed.error;
      if (res.status === 401 && parsed.code === 'APP_AUTH_REQUIRED') {
        appSessionToken = '';
        authRequiredCallback?.();
      }
    } catch {
      if (errText) msg = errText.slice(0, 300);
    }
    throw new Error(msg);
  }

  if (contentType.includes('text/event-stream') && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let fullContent = '';
    let fullReasoning = '';
    let resolvedModel = typeof payload.model === 'string' ? payload.model : undefined;
    let usage: OpenRouterResponseResult['usage'] = undefined;

    const processLine = (rawLine: string): void => {
      const line = rawLine.trim();
      if (!line || line.startsWith(':') || !line.startsWith('data:')) return;
      const dataStr = line.slice(5).trim();
      if (dataStr === '[DONE]') return;

      let parsed: {
        model?: string;
        error?: { message?: string };
        choices?: Array<{
          finish_reason?: string;
          delta?: {
            content?: string | null;
            reasoning?: string | null;
            reasoning_content?: string | null;
          };
          message?: {
            content?: string | null;
            reasoning?: string | null;
            reasoning_content?: string | null;
          };
        }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };
      try {
        parsed = JSON.parse(dataStr) as typeof parsed;
      } catch {
        return;
      }

      if (parsed.error?.message) {
        throw new Error(parsed.error.message);
      }
      if (parsed.model) resolvedModel = parsed.model;
      if (parsed.usage) {
        usage = {
          promptTokens: parsed.usage.prompt_tokens,
          completionTokens: parsed.usage.completion_tokens,
          totalTokens: parsed.usage.total_tokens,
        };
      }

      const choice = parsed.choices?.[0];
      const reasoningDelta =
        choice?.delta?.reasoning ??
        choice?.delta?.reasoning_content ??
        choice?.message?.reasoning ??
        choice?.message?.reasoning_content ??
        '';
      if (reasoningDelta) {
        fullReasoning += reasoningDelta;
        callbacks.onReasoning?.(reasoningDelta);
      }

      const delta = choice?.delta?.content ?? choice?.message?.content ?? '';
      if (delta) {
        fullContent += delta;
        callbacks.onChunk(delta);
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const rawLine of lines) {
        processLine(rawLine);
      }
    }

    if (buffer.trim()) {
      processLine(buffer);
    }

    if (!fullContent.trim()) {
      if (fullReasoning.trim()) {
        fullContent = fullReasoning;
        callbacks.onChunk(fullReasoning);
      } else {
        throw new Error(
          'Model tidak mengirimkan teks jawaban (respons kosong). Jika payload besar atau memakai model :free, coba aktifkan Mode Sandbox Ringan atau pilih model lain.'
        );
      }
    }

    return {
      content: fullContent,
      reasoning: fullReasoning || undefined,
      model: resolvedModel,
      usage,
    };
  }

  // Non-streaming JSON response (parsed safely from buffered text)
  const rawNonStream = bufferedBodyText ?? (await res.text());
  let data: {
    model?: string;
    error?: { message?: string };
    choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  };
  try {
    data = JSON.parse(rawNonStream) as typeof data;
  } catch {
    throw new Error(
      'Respons model tidak berbentuk JSON/SSE yang valid. Silakan klik "Muat Ulang Perintah".'
    );
  }

  if (data.error?.message) {
    throw new Error(data.error.message);
  }

  const rawMsg = data.choices?.[0]?.message?.content;
  let content = '';
  if (typeof rawMsg === 'string') {
    content = rawMsg;
  } else if (Array.isArray(rawMsg)) {
    content = rawMsg.map((part) => part.text || '').join('');
  } else {
    content = JSON.stringify(data, null, 2);
  }

  callbacks.onChunk(content);

  return {
    content,
    model: data.model || (typeof payload.model === 'string' ? payload.model : undefined),
    usage: data.usage
      ? {
          promptTokens: data.usage.prompt_tokens,
          completionTokens: data.usage.completion_tokens,
          totalTokens: data.usage.total_tokens,
        }
      : undefined,
  };
}

// ---------------- GitHub OAuth & Proxy Client ----------------

export interface GitHubOAuthStatus {
  connected: boolean;
  configured: boolean;
  callbackUrl: string;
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
      };
    }
    return data;
  } catch {
    return {
      connected: false,
      configured: false,
      callbackUrl: `${window.location.origin}/auth/callback`,
    };
  }
}

export async function ghGetOAuthUrl(): Promise<string> {
  const { ok, data } = await fetchJsonSafe<{ url?: string; error?: string }>(
    '/api/auth/url',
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

function ghAuthHeaders(token: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }
  return headers;
}

export async function ghGetUser(token: string): Promise<GitHubUser> {
  const { ok, data } = await fetchJsonSafe<GitHubUser & { error?: string }>(
    '/api/github/user',
    {
      headers: ghAuthHeaders(token),
      credentials: 'include',
    },
    'Token GitHub tidak valid.'
  );
  if (!ok) throw new Error(data.error || 'Token GitHub tidak valid.');
  return data;
}

export async function ghListRepos(token: string): Promise<GitHubRepo[]> {
  const { ok, data } = await fetchJsonSafe<{ repos?: GitHubRepo[]; error?: string }>(
    '/api/github/repos',
    {
      headers: ghAuthHeaders(token),
      credentials: 'include',
    },
    'Gagal memuat repositori.'
  );
  if (!ok) throw new Error(data.error || 'Gagal memuat repositori.');
  return data.repos || [];
}

export async function ghCreateRepo(
  token: string,
  payload: { name: string; description: string; private: boolean }
): Promise<GitHubRepo> {
  const { ok, data } = await fetchJsonSafe<{ repo?: GitHubRepo; error?: string }>(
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
  if (!ok || !data.repo) throw new Error(data.error || 'Gagal membuat repositori.');
  return data.repo;
}

export async function ghListBranches(token: string, owner: string, repo: string): Promise<GitHubBranch[]> {
  const { ok, data } = await fetchJsonSafe<{ branches?: GitHubBranch[]; error?: string }>(
    `/api/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches`,
    {
      headers: ghAuthHeaders(token),
      credentials: 'include',
    },
    'Gagal memuat branch.'
  );
  if (!ok) throw new Error(data.error || 'Gagal memuat branch.');
  return data.branches || [];
}

export async function ghCreateBranch(
  token: string,
  owner: string,
  repo: string,
  name: string,
  fromSha: string
): Promise<GitHubBranch> {
  const { ok, data } = await fetchJsonSafe<GitHubBranch & { error?: string }>(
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
  if (!ok) throw new Error(data.error || 'Gagal membuat branch baru.');
  return { name: data.name, sha: data.sha };
}

export async function ghGetStatus(
  token: string,
  owner: string,
  repo: string,
  branch: string
): Promise<{ headSha: string; commits: GitHubCommit[] }> {
  const encodedBranch = branch.split('/').map(encodeURIComponent).join('/');
  const { ok, data } = await fetchJsonSafe<{ headSha?: string; commits?: GitHubCommit[]; error?: string }>(
    `/api/github/status/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodedBranch}`,
    {
      headers: ghAuthHeaders(token),
      credentials: 'include',
    },
    'Gagal memeriksa status remote.'
  );
  if (!ok) throw new Error(data.error || 'Gagal memeriksa status remote.');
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
  const { ok, data } = await fetchJsonSafe<PullRepoResponse & { error?: string }>(
    '/api/github/pull',
    {
      method: 'POST',
      headers: ghAuthHeaders(token),
      credentials: 'include',
      body: JSON.stringify({ owner, repo, branch }),
    },
    'Gagal melakukan pull dari GitHub.'
  );
  if (!ok) throw new Error(data.error || 'Gagal melakukan pull dari GitHub.');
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
