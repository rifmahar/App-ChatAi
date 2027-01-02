import type {
  ChatImageAttachment,
  ChatMessage,
  ContextMemoryLevel,
  ContextUsageInfo,
  OpenRouterConfig,
  WorkspaceFile,
} from '../types';
import { buildSystemPromptWithInstructions, getTruncationReason } from './fileParser';
import type { ReadFileRequest, SearchCodeRequest } from './fileParser';
import { estimateImagesTokens, isValidRasterImageDataUrl } from './imageAttachment';
import { extractPrdForContext, findPrdFile, PRD_PATH } from './prd';

type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };
type ChatMessageContent = string | ChatContentPart[];

function buildMultimodalUserContent(
  text: string,
  images?: ChatImageAttachment[]
): ChatMessageContent {
  const validImages = (images || []).filter((img) => isValidRasterImageDataUrl(img.dataUrl));
  if (validImages.length === 0) {
    return text;
  }
  const safeText = text.trim() ? text : 'Tolong periksa dan analisa tangkapan layar berikut.';
  return [
    { type: 'text', text: safeText },
    ...validImages.map((img) => ({
      type: 'image_url' as const,
      image_url: { url: img.dataUrl },
    })),
  ];
}

export interface BuildPayloadResult {
  payload: Record<string, unknown>;
  customHeaders: Record<string, string>;
  contextUsage?: ContextUsageInfo;
  error?: string;
}

export interface SandboxBudget {
  maxChars: number;
  approxTokens: number;
  maxRounds: number;
  maxFilesPerRound: number;
  maxSearchesPerRound: number;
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
const MAX_SLICE_LINES = 350;
const MAX_SLICE_CHARS = 28_000;
const MAX_SEARCH_MATCHES_PER_QUERY = 25;
const MAX_SEARCH_MATCHES_PER_FILE = 6;
const MAX_SEARCH_LINE_CHARS = 140;

function countLinesFast(text: string): number {
  if (!text) return 0;
  let count = 1;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) count++;
  }
  return count;
}

/**
 * Menghitung batas karakter & putaran Sandbox secara dinamis berdasarkan
 * pengaturan maxContextTokens serta model aktif (tetap aman untuk model :free,
 * lega untuk model 200K-1M token).
 */
export function computeDynamicSandboxBudget(
  config: OpenRouterConfig,
  modelContextLimit?: number
): SandboxBudget {
  const configuredMax = Math.max(4_096, Math.min(1_000_000, config.maxContextTokens || 1_000_000));
  const effectiveMaxTokens =
    typeof modelContextLimit === 'number' && modelContextLimit > 0
      ? Math.min(configuredMax, modelContextLimit)
      : configuredMax;

  const isFree = (config.model || '').toLowerCase().includes(':free');
  const reservedOutput = Math.min(config.maxTokens || 16_384, Math.floor(effectiveMaxTokens * 0.2));
  const usableTokens = Math.max(8_000, effectiveMaxTokens - reservedOutput - 6_000);

  // Gunakan maksimal 55% ruang token untuk file yang dimuat otomatis (sisa untuk riwayat & bukti pencarian)
  const targetFileTokens = Math.floor(usableTokens * 0.55);
  const rawMaxChars = Math.floor(targetFileTokens * 3.5);

  const maxChars = isFree
    ? Math.max(80_000, Math.min(120_000, rawMaxChars))
    : Math.max(80_000, Math.min(1_400_000, rawMaxChars));

  return {
    maxChars,
    approxTokens: Math.ceil(maxChars / 3.5),
    maxRounds: isFree ? 8 : 12,
    maxFilesPerRound: isFree ? 10 : 14,
    maxSearchesPerRound: 6,
  };
}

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
    const lineCount = countLinesFast(f.content);
    const flags: string[] = [];
    if (attachedSet.has(f.path)) flags.push('TERLAMPIR');
    if (f.content.length > 80_000) flags.push('BESAR');
    const suffix = flags.length > 0 ? ` [${flags.join(', ')}]` : '';
    return `- ${f.path} (${size}, ${lineCount} baris)${suffix}`;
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
          ? `${f.content.slice(0, MAX_SINGLE_FILE_CHARS)}\n\n[... sebagian isi file ${f.path} dipotong karena melebihi 160 KB. Gunakan <read_file path="${f.path}" start="BARIS_AWAL" end="BARIS_AKHIR" /> untuk membaca bagian lain. ...]`
          : f.content;
      return `--- FILE: ${f.path} ---\n${content}`;
    })
    .join('\n\n');
}

/**
 * Memformat potongan rentang baris dari sebuah file untuk <read_file path="..." start="..." end="..." />.
 */
export function formatReadFileSlice(file: WorkspaceFile, req: ReadFileRequest): string {
  const allLines = file.content.replace(/\r\n/g, '\n').split('\n');
  const totalLines = allLines.length;
  const start = Math.max(1, Math.min(totalLines, req.startLine ?? 1));
  const requestedEnd = req.endLine ?? Math.min(totalLines, start + 180);
  const clampedEnd = Math.max(start, Math.min(totalLines, requestedEnd, start + MAX_SLICE_LINES - 1));

  const sliceLines: string[] = [];
  let charCount = 0;
  let actualEnd = start - 1;
  for (let i = start; i <= clampedEnd; i++) {
    const lineText = `${i}: ${allLines[i - 1]}`;
    if (sliceLines.length > 0 && charCount + lineText.length + 1 > MAX_SLICE_CHARS) {
      break;
    }
    sliceLines.push(lineText);
    charCount += lineText.length + 1;
    actualEnd = i;
  }

  const truncatedNote =
    actualEnd < requestedEnd && actualEnd < totalLines
      ? `\n[... dipotong di baris ${actualEnd}; total file ${totalLines} baris. Minta rentang lanjutan jika diperlukan. ...]`
      : '';

  return `--- POTONGAN FILE: ${file.path} (baris ${start}-${actualEnd} dari ${totalLines}) ---\n${sliceLines.join('\n')}${truncatedNote}`;
}

/**
 * Menjalankan pencarian teks cepat (case-insensitive) lintas seluruh file proyek di Sandbox.
 * Mengembalikan ringkasan kompak path:baris:cuplikan agar AI langsung menemukan lokasi bug.
 */
export function runWorkspaceCodeSearch(
  files: WorkspaceFile[],
  requests: SearchCodeRequest[]
): string {
  const activeFiles = files
    .filter((f) => !f.deleted)
    .sort((a, b) => a.path.localeCompare(b.path));

  const sections: string[] = [];

  for (const req of requests) {
    const qLower = req.query.toLowerCase();
    const prefixLower = req.pathPrefix ? req.pathPrefix.toLowerCase() : '';
    const matches: string[] = [];
    let totalMatches = 0;
    const matchedFiles = new Set<string>();

    for (const file of activeFiles) {
      const pathLower = file.path.toLowerCase();
      if (prefixLower && !pathLower.startsWith(prefixLower) && !pathLower.includes(`/${prefixLower}`)) {
        continue;
      }
      // Lewati file boilerplate / minified / lockfile saat pencarian global (kecuali folder diminta eksplisit)
      if (!prefixLower && isHeavyOrBoilerplateFile(file.path, '')) {
        continue;
      }
      if (!file.content.toLowerCase().includes(qLower)) {
        continue;
      }

      const lines = file.content.replace(/\r\n/g, '\n').split('\n');
      let fileMatchCount = 0;
      for (let idx = 0; idx < lines.length; idx++) {
        if (!lines[idx].toLowerCase().includes(qLower)) continue;
        totalMatches++;
        matchedFiles.add(file.path);
        if (matches.length < MAX_SEARCH_MATCHES_PER_QUERY && fileMatchCount < MAX_SEARCH_MATCHES_PER_FILE) {
          const trimmed = lines[idx].trim();
          const snippet =
            trimmed.length > MAX_SEARCH_LINE_CHARS
              ? `${trimmed.slice(0, MAX_SEARCH_LINE_CHARS)}...`
              : trimmed;
          matches.push(`${file.path}:${idx + 1}: ${snippet}`);
          fileMatchCount++;
        }
      }
    }

    const scopeLabel = req.pathPrefix ? ` di "${req.pathPrefix}"` : '';
    if (matches.length === 0) {
      sections.push(`Hasil <search_code query="${req.query}"${scopeLabel}>: tidak ditemukan kecocokan.`);
    } else {
      const moreNote =
        totalMatches > matches.length
          ? `\n[... menampilkan ${matches.length} dari ${totalMatches} kecocokan di ${matchedFiles.size} file; persempit query atau tambahkan path="..." bila perlu ...]`
          : '';
      sections.push(
        `Hasil <search_code query="${req.query}"${scopeLabel}> (${totalMatches} kecocokan di ${matchedFiles.size} file):\n${matches.join('\n')}${moreNote}`
      );
    }
  }

  return sections.join('\n\n');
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

function hasMessageBody(m: ChatMessage): boolean {
  return Boolean(m.content.trim() || (m.attachedImages && m.attachedImages.length > 0));
}

function selectHistoryWithinBudget(
  history: ChatMessage[],
  availableHistoryTokens: number,
  maxMessages?: number
): { included: ChatMessage[]; omitted: ChatMessage[]; omittedCount: number; usedTokens: number } {
  const valid = history.filter(
    (m) => (m.role === 'user' || m.role === 'assistant') && !m.error && hasMessageBody(m)
  );
  const included: ChatMessage[] = [];
  let usedTokens = 0;

  // Iterasi dari pesan terbaru ke terlama supaya konteks terkini selalu diprioritaskan
  for (let i = valid.length - 1; i >= 0; i--) {
    if (typeof maxMessages === 'number' && included.length >= maxMessages) {
      break;
    }
    const msg = valid[i];
    const msgTokens =
      estimateTokens(msg.content) + estimateImagesTokens(msg.attachedImages) + 4;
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

  // Injeksi otomatis docs/PRD.md jika ada di workspace dan belum dipin sebagai [PRD TUJUAN]
  if (findPrdFile(workspaceFiles) && !pinnedMemory.includes('[PRD TUJUAN]')) {
    const prdContext = extractPrdForContext(workspaceFiles, 2200).trim();
    if (prdContext) {
      sections.push(`[Acuan ${PRD_PATH}]:\n${prdContext}`);
    }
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

interface ResolvedContextPlan {
  systemPromptFull: string;
  included: ChatMessage[];
  omitted: ChatMessage[];
  usage: ContextUsageInfo;
}

/**
 * Perhitungan rencana konteks terpadu — satu-satunya tempat budget token,
 * pemilihan riwayat, dan system prompt final dihitung. Dipakai bersama oleh
 * computeContextUsage (pratinjau UI) dan buildOpenRouterPayload (payload asli)
 * sehingga estimasi di UI selalu identik dengan yang benar-benar dikirim.
 */
function resolveContextPlan(
  config: OpenRouterConfig,
  history: ChatMessage[],
  latestUserMessage: string,
  workspaceFiles: WorkspaceFile[],
  attachedPaths: string[],
  draftImages: ChatImageAttachment[] = []
): ResolvedContextPlan {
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

  const systemTokens = estimateTokens(systemPromptBase) + 8;
  const baseMemoryBlock = buildContextMemoryBlock(config, workspaceFiles, []);
  const baseMemoryTokens = baseMemoryBlock ? estimateTokens(baseMemoryBlock) + 6 : 0;
  const indexTokens = indexText ? estimateTokens(indexText) + 8 : 0;
  const filesTokens = filesContextText ? estimateTokens(filesContextText) + 12 : 0;
  const draftTextTokens = latestUserMessage.trim() ? estimateTokens(latestUserMessage) + 6 : 0;
  const draftImageTokens = estimateImagesTokens(draftImages);
  const draftTokens = draftTextTokens + draftImageTokens;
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
  const { included, omitted, omittedCount, usedTokens } = selectHistoryWithinBudget(
    history,
    historyBudget,
    maxMsgs
  );

  const fullMemoryBlock = buildContextMemoryBlock(config, workspaceFiles, omitted);
  const systemPromptFull = `${systemPromptBase}${fullMemoryBlock}`;
  const memoryTokens = fullMemoryBlock ? estimateTokens(fullMemoryBlock) + 6 : 0;
  const totalTokens = systemTokens + memoryTokens + indexTokens + filesTokens + usedTokens + draftTokens;

  const usage: ContextUsageInfo = {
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
    totalMessageCount: history.filter(
      (m) => (m.role === 'user' || m.role === 'assistant') && !m.error && hasMessageBody(m)
    ).length,
    omittedMessageCount: omittedCount,
    percentUsed: Math.min(100, (totalTokens / maxContextTokens) * 100),
  };

  return { systemPromptFull, included, omitted, usage };
}

export function computeContextUsage(
  config: OpenRouterConfig,
  history: ChatMessage[],
  draftUserMessage: string,
  workspaceFiles: WorkspaceFile[],
  attachedPaths: string[],
  draftImages: ChatImageAttachment[] = []
): ContextUsageInfo {
  return resolveContextPlan(
    config,
    history,
    draftUserMessage,
    workspaceFiles,
    attachedPaths,
    draftImages
  ).usage;
}

export function buildOpenRouterPayload(
  config: OpenRouterConfig,
  history: ChatMessage[],
  latestUserMessage: string,
  workspaceFiles: WorkspaceFile[],
  attachedPaths: string[],
  latestImages: ChatImageAttachment[] = []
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

  const sandboxEnabled = config.sandboxIndexMode !== false;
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

  const effectiveLatestText =
    latestUserMessage.trim() || latestImages.length === 0
      ? latestUserMessage
      : 'Tolong periksa tangkapan layar berikut.';
  const userContentWithContext = combinedWorkspaceContext
    ? `${combinedWorkspaceContext}\n\n---\n\nPermintaan pengguna:\n${effectiveLatestText}`
    : effectiveLatestText;
  const multimodalLatestContent = buildMultimodalUserContent(
    userContentWithContext,
    latestImages
  );

  // Rencana konteks (budget token, riwayat yang disertakan, dan system prompt final)
  // dihitung sekali lewat resolveContextPlan — sebelumnya logika ini duplikat di
  // computeContextUsage dan di sini, berisiko estimasi UI berbeda dari payload asli.
  const { systemPromptFull, included, usage: contextUsage } = resolveContextPlan(
    config,
    history,
    latestUserMessage,
    workspaceFiles,
    attachedPaths,
    latestImages
  );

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
      content:
        m.role === 'assistant'
          ? m.content
          : buildMultimodalUserContent(m.content, m.attachedImages),
    }));
    const historyJson = JSON.stringify(historyMessages);

    // Ganti placeholder pada string dan array di dalam messages
    const replacePlaceholders = (val: unknown): unknown => {
      if (typeof val === 'string') {
        if (val.trim() === '{{CHAT_HISTORY}}') {
          return historyMessages;
        }
        if (val.trim() === '{{USER_MESSAGE}}' && typeof multimodalLatestContent !== 'string') {
          return multimodalLatestContent;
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

  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: ChatMessageContent }> = [
    { role: 'system', content: systemPromptFull },
  ];

  for (const m of included) {
    messages.push({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content:
        m.role === 'assistant'
          ? m.content
          : buildMultimodalUserContent(m.content, m.attachedImages),
    });
  }

  if (latestUserMessage.trim() || latestImages.length > 0) {
    messages.push({
      role: 'user',
      content: multimodalLatestContent,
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
      if (Array.isArray(msg.content)) {
        return {
          ...msg,
          content: msg.content.map((part) => {
            if (!part || typeof part !== 'object') return part;
            const partObj = part as Record<string, unknown>;
            if (partObj.type === 'text' && typeof partObj.text === 'string' && partObj.text.length > 6000) {
              return {
                ...partObj,
                text: `${partObj.text.slice(0, 3500)}\n\n... [diringkas ${formatByteSize(partObj.text.length - 3500)} untuk pratinjau UI] ...`,
              };
            }
            if (
              partObj.type === 'image_url' &&
              partObj.image_url &&
              typeof partObj.image_url === 'object'
            ) {
              const imgObj = partObj.image_url as Record<string, unknown>;
              if (typeof imgObj.url === 'string' && imgObj.url.startsWith('data:image/')) {
                return {
                  type: 'image_url',
                  image_url: {
                    url: `[gambar tangkapan layar base64 · ${formatByteSize(imgObj.url.length)} · diringkas untuk pratinjau UI]`,
                  },
                };
              }
            }
            return part;
          }),
        };
      }
      return msg;
    });
  }
  return JSON.stringify(clone, null, 2);
}

/**
 * Membangun payload lanjutan ("Lanjutkan Respons") ketika output AI terpotong akibat timeout atau max_tokens.
 * Pada mode Form Builder, konteks file proyek tetap ditempel pada pesan user ASLI sebelum jawaban
 * parsial assistant (bukan diulang setelah jawaban), sehingga model melihat urutan percakapan yang
 * natural dan tidak bingung / berhalusinasi saat menyambung.
 */
export function buildContinuationPayload(
  config: OpenRouterConfig,
  priorHistory: ChatMessage[],
  partialAssistantContent: string,
  workspaceFiles: WorkspaceFile[],
  attachedPaths: string[]
): BuildPayloadResult {
  const lastLinePreview = partialAssistantContent
    .trimEnd()
    .split('\n')
    .slice(-3)
    .join('\n')
    .slice(-300);

  const openTagReason = getTruncationReason(partialAssistantContent);
  const openTagHintMap: Record<string, string> = {
    file: 'Terdeteksi tag <file> belum ditutup dengan </file>. Jika isi file sudah lengkap, cukup keluarkan </file> pada baris baru.',
    patch: 'Terdeteksi tag <patch> belum ditutup dengan </patch>. Jika isi patch sudah lengkap, cukup keluarkan </patch> pada baris baru.',
    search: 'Terdeteksi tag <search> belum ditutup dengan </search>. Lanjutkan blok lalu tutup </search>, <replace>...</replace>, dan </patch>.',
    replace: 'Terdeteksi tag <replace> belum ditutup dengan </replace>. Lanjutkan blok lalu tutup </replace> dan </patch>.',
    code_fence: 'Terdeteksi blok kode markdown (```) belum ditutup. Tutup dengan ``` pada baris baru jika isinya sudah lengkap.',
  };
  const openTagHint = openTagReason && openTagHintMap[openTagReason] ? openTagHintMap[openTagReason] : '';

  const continuationInstruction = [
    'Jawaban assistant sebelumnya terpotong sebelum selesai.',
    lastLinePreview ? `Baris terakhir yang sudah terkirim: "${lastLinePreview.replace(/"/g, '\\"')}"` : '',
    openTagHint,
    'INSTRUKSI:',
    '1. Langsung LANJUTKAN tepat setelah teks terakhir pesan assistant sebelumnya tanpa mengulang bagian yang sudah ditulis.',
    '2. Jika sedang di dalam <file path="..."> atau <patch path="...">, langsung teruskan isi kode sisanya lalu tutup tagnya. Jangan tulis ulang tag pembuka.',
    '3. Jangan mengeluarkan tag <read_file> atau <search_code> pada giliran lanjutan ini.',
    '4. Jika sebenarnya seluruh isi sudah lengkap dan tidak ada tag yang perlu ditutup, cukup tulis satu kalimat singkat penutup tanpa mengarang isi baru.',
  ]
    .filter(Boolean)
    .join('\n');

  // Mode raw: tetap gunakan alur placeholder lama agar template kustom tetap berjalan.
  if (config.mode === 'raw') {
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

  // Mode Form Builder: parse headers & extraFields lewat buildOpenRouterPayload tanpa melampirkan ulang
  // file di pesan lanjutan; lalu tempelkan konteks workspace ke pesan user ASLI tepat sebelum jawaban parsial.
  const baseResult = buildOpenRouterPayload(
    { ...config, autoIncludeWorkspaceContext: false },
    priorHistory,
    continuationInstruction,
    workspaceFiles,
    []
  );
  if (baseResult.error) return baseResult;

  const sandboxEnabled = config.sandboxIndexMode !== false;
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

  const rawMessages = Array.isArray(baseResult.payload.messages)
    ? ([...baseResult.payload.messages] as Array<{
        role: 'system' | 'user' | 'assistant';
        content: ChatMessageContent;
      }>)
    : [];

  // Pisahkan pesan lanjutan di akhir, selipkan konteks workspace ke pesan user terakhir sebelum lanjutan,
  // lalu pastikan jawaban parsial assistant selalu ikut tepat sebelum instruksi lanjutan.
  const continuationMsg = rawMessages.pop();
  if (combinedWorkspaceContext) {
    let lastUserIdx = -1;
    for (let i = rawMessages.length - 1; i >= 0; i--) {
      if (rawMessages[i].role === 'user') {
        lastUserIdx = i;
        break;
      }
    }
    if (lastUserIdx !== -1) {
      const targetContent = rawMessages[lastUserIdx].content;
      if (typeof targetContent === 'string') {
        rawMessages[lastUserIdx] = {
          ...rawMessages[lastUserIdx],
          content: `${combinedWorkspaceContext}\n\n---\n\nPermintaan pengguna:\n${targetContent}`,
        };
      } else if (Array.isArray(targetContent)) {
        const textPartIdx = targetContent.findIndex((p) => p.type === 'text');
        const nextParts: ChatContentPart[] =
          textPartIdx !== -1
            ? targetContent.map((part, idx) =>
                idx === textPartIdx && part.type === 'text'
                  ? {
                      type: 'text',
                      text: `${combinedWorkspaceContext}\n\n---\n\nPermintaan pengguna:\n${part.text}`,
                    }
                  : part
              )
            : [
                { type: 'text', text: `${combinedWorkspaceContext}\n\n---\n\nPermintaan pengguna:` },
                ...targetContent,
              ];
        rawMessages[lastUserIdx] = {
          ...rawMessages[lastUserIdx],
          content: nextParts,
        };
      }
    } else {
      rawMessages.push({
        role: 'user',
        content: `${combinedWorkspaceContext}\n\n---\n\nLanjutkan jawaban sebelumnya.`,
      });
    }
  }

  rawMessages.push({
    role: 'assistant',
    content: partialAssistantContent,
  });
  if (continuationMsg) {
    rawMessages.push(continuationMsg);
  }

  const nextPayload = { ...baseResult.payload, messages: rawMessages };
  const addedContextTokens =
    (combinedWorkspaceContext ? estimateTokens(combinedWorkspaceContext) + 12 : 0) +
    estimateTokens(partialAssistantContent) +
    4;
  const maxContextTokens = baseResult.contextUsage?.maxContextTokens ?? (config.maxContextTokens || 1_000_000);
  const nextTotal = (baseResult.contextUsage?.totalTokens ?? 0) + addedContextTokens;

  return {
    payload: nextPayload,
    customHeaders: baseResult.customHeaders,
    contextUsage: baseResult.contextUsage
      ? {
          ...baseResult.contextUsage,
          indexTokens: indexText ? estimateTokens(indexText) + 8 : 0,
          filesTokens: filesContextText ? estimateTokens(filesContextText) + 12 : 0,
          historyTokens: baseResult.contextUsage.historyTokens + estimateTokens(partialAssistantContent) + 4,
          totalTokens: nextTotal,
          percentUsed: Math.min(100, (nextTotal / maxContextTokens) * 100),
        }
      : undefined,
  };
}
