import type {
  ChatMessage,
  ContextMemoryLevel,
  ContextUsageInfo,
  OpenRouterConfig,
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

export function normalizeServerTimeoutSec(val?: unknown): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return 300;
  return Math.max(60, Math.min(600, Math.round(num)));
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

  const reservedOutput = Math.min(config.maxTokens || 16384, Math.floor(maxContextTokens * 0.2));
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
  const reservedOutput = Math.min(config.maxTokens || 16384, Math.floor(maxContextTokens * 0.2));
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

/**
 * Membangun payload lanjutan ("Lanjutkan Respons") ketika output AI terpotong akibat timeout atau max_tokens.
 */
export function buildContinuationPayload(
  config: OpenRouterConfig,
  priorHistory: ChatMessage[],
  partialAssistantContent: string,
  workspaceFiles: WorkspaceFile[],
  attachedPaths: string[]
): BuildPayloadResult {
  const tailSnippet = partialAssistantContent.slice(-900);
  const continuationInstruction = [
    'Respons Anda sebelumnya terpotong sebelum selesai (kemungkinan karena timeout atau batas token output).',
    'Di bawah ini adalah akhir dari teks yang sudah Anda hasilkan:',
    '```text',
    tailSnippet,
    '```',
    'INSTRUKSI KETAT:',
    '1. LANJUTKAN tepat dari karakter/baris terakhir di atas tanpa mengulang kode atau penjelasan yang sudah terkirim.',
    '2. Jika sebelumnya Anda sedang berada di dalam tag <file path="..."> atau <patch path="...">, langsung teruskan isi sisanya lalu tutup dengan </file> atau </patch>.',
    '3. Jangan membungkus ulang tag pembuka yang sudah dimulai sebelumnya, dan jangan menyingkat kode dengan "// ...existing code".',
  ].join('\n');

  const historyWithPartial: ChatMessage[] = [
    ...priorHistory,
    {
      id: 'partial-continue-anchor',
      role: 'assistant',
      content: partialAssistantContent,
      createdAt: Date.now(),
    },
  ];

  return buildOpenRouterPayload(
    config,
    historyWithPartial,
    continuationInstruction,
    workspaceFiles,
    attachedPaths
  );
}
