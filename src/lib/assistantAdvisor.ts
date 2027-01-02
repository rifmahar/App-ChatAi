/**
 * assistantAdvisor — lapisan "otak" Asisten Koding.
 *
 * Semua panggilan ke model asisten (provider chat utama / profil tersimpan /
 * endpoint kustom) bermuara di sini. Prinsip:
 * - Asisten adalah REVIEWER independen: ia membaca ringkasan (digest) jawaban
 *   AI utama, bukan seluruh blok kode, agar hemat token.
 * - Setiap runner mengembalikan objek terstruktur yang sudah divalidasi; field
 *   wajib tidak pernah kosong agar UI (ResponseReviewCard, WorkPlanCard, panel
 *   Provider Engine) tidak crash.
 * - Kegagalan dilempar sebagai Error (hook punya fallback lokal 0-token).
 * - API Key hanya dibaca dari memori React / Secret server, tidak dipersist.
 */
import type {
  AIProviderConfig,
  AssistantAiAdvice,
  AssistantAiConfig,
  AssistantAiItemAdvice,
  AssistantArchiveAudit,
  AssistantResponseReview,
  ChatMessage,
  OpenRouterConfig,
} from '../types';
import type { ProposedChangesSummary, TrackedProposedChange } from './changesTracker';
import type { MainAiDigest } from './assistantDigest';
import { buildChatEndpointFromBase, sendOpenRouterPayload } from './providerClient';

// ── Konstanta ────────────────────────────────────────────────
export const DEFAULT_ASSISTANT_AI_CONFIG: AssistantAiConfig = {
  providerSource: '__active__',
  customEndpoint: '',
  apiKey: '',
  model: '',
  autoAnalyzeOnFailure: false,
  autoReviewOnNewEdits: true,
  autoPilot: false,
};

/** Batas token keluaran per fitur — asisten hanya perlu JSON ringkas. */
const MAX_OUTPUT_TOKENS = {
  analysis: 1_400,
  audit: 1_000,
  review: 1_200,
  followUp: 1_200,
} as const;

// ── Resolusi sumber model ────────────────────────────────────
export interface AssistantTarget {
  /** Label manusia → effectiveLabel di panel. */
  label: string;
  /** '' berarti belum terkonfigurasi (runner akan melempar Error). */
  baseUrl: string;
  /** Hanya dari memori React / Secret server. */
  apiKey: string;
  secretEnvName?: string;
  providerId?: string;
  /** Model pilihan user, jika kosong ikut model provider sumber. */
  model: string;
}

export function resolveAssistantTarget(
  config: AssistantAiConfig,
  activeConfig: OpenRouterConfig,
  providers: AIProviderConfig[]
): AssistantTarget {
  const preferredModel = config.model?.trim() || '';

  if (config.providerSource === '__active__') {
    return {
      label: activeConfig.providerName?.trim() || 'Provider Chat Utama',
      baseUrl: activeConfig.endpoint || '',
      apiKey: activeConfig.apiKey || '',
      secretEnvName: activeConfig.secretEnvName,
      providerId: activeConfig.activeProviderId,
      model: preferredModel || activeConfig.model || '',
    };
  }

  if (config.providerSource === '__custom__') {
    return {
      label: 'Endpoint Kustom',
      baseUrl: config.customEndpoint?.trim() || '',
      apiKey: config.apiKey || '',
      secretEnvName: config.secretEnvName,
      model: preferredModel,
    };
  }

  const provider = providers.find((p) => p.id === config.providerSource);
  if (!provider) {
    return {
      label: 'Profil tidak ditemukan',
      baseUrl: '',
      apiKey: '',
      model: preferredModel,
    };
  }

  return {
    label: provider.name,
    baseUrl: provider.baseUrl || '',
    apiKey: provider.apiKey || '',
    secretEnvName: provider.secretEnvName,
    providerId: provider.id,
    model: preferredModel || provider.model || '',
  };
}

// ── Follow-up ────────────────────────────────────────────────
export interface AssistantFollowUpTurn {
  role: 'user' | 'assistant';
  content: string;
}

interface AssistantRunBase {
  assistantConfig: AssistantAiConfig;
  activeConfig: OpenRouterConfig;
  providers: AIProviderConfig[];
  signal: AbortSignal;
}

interface AssistantCallResult {
  content: string;
  model: string;
  totalTokens?: number;
}

// ── Utilitas ─────────────────────────────────────────────────
function clampPct(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function clampText(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function clampStringArray(value: unknown, max = 6): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is string => typeof v === 'string' && Boolean(v.trim()))
    .map((v) => v.trim())
    .slice(0, max);
}

/**
 * Ekstrak objek JSON dari keluaran model yang mungkin dibungkus pagar markdown,
 * teks pembuka, atau catatan penutup. Mengambil dari '{' pertama ke '}' terakhir.
 */
function extractJsonObject(raw: string): Record<string, unknown> {
  const text = raw.replace(/```(?:json)?/gi, '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) {
    throw new Error('Model tidak mengembalikan JSON yang valid.');
  }
  try {
    return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    throw new Error('JSON dari model tidak dapat diurai.');
  }
}

/** Ekor pesan assistant terakhir sebagai konteks mentah (dipotong agar hemat token). */
function tailOfLastAssistantMessage(messages: ChatMessage[], limit = 1_200): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === 'assistant' && m.content.trim()) {
      const text = m.content.trim();
      return text.length > limit ? `${text.slice(0, limit)}\n…(dipotong)` : text;
    }
  }
  return '';
}

/** Ringkasan antrean perubahan untuk konteks prompt. */
function buildQueueContext(summary: ProposedChangesSummary): string {
  const lines = summary.items.slice(0, 12).map((item) => {
    const edit = item.edit;
    const patchInfo =
      edit.action === 'patch'
        ? `patch (${edit.patches?.length || 0} blok)`
        : edit.action === 'delete'
          ? 'hapus file'
          : 'tulis/ubah penuh';
    const failInfo =
      item.status === 'partial'
        ? ` — sebagian gagal (${edit.failedPatchCount ?? 0} blok tidak cocok)`
        : item.status === 'failed'
          ? ` — gagal: ${edit.applyError || 'tanpa pesan'}`
          : '';
    return `#${item.order} [${item.status}] ${edit.path} · ${patchInfo}${failInfo}`;
  });
  return [
    `Total usulan: ${summary.total} (menunggu ${summary.pendingCount}, gagal ${summary.failedCount}, sebagian ${summary.partialCount}, diterapkan ${summary.appliedCount}, ditolak ${summary.rejectedCount}).`,
    lines.length > 0 ? 'Daftar:' : 'Daftar: (kosong)',
    ...lines,
  ].join('\n');
}

/**
 * Susun payload ringkas dari digest jawaban AI utama.
 * Hanya memakai field MainAiDigest yang stabil, sehingga tidak rapuh terhadap
 * perubahan internal digest.
 */
function buildDigestPrompt(digest: MainAiDigest, messages: ChatMessage[]): string {
  const parts: string[] = [
    `Jenis jawaban: ${digest.kind}`,
    `Inti: ${digest.headline}`,
  ];
  if (digest.keyPoints.length > 0) {
    parts.push('Poin penting:', ...digest.keyPoints.map((p) => `- ${p}`));
  }
  if (digest.confirmationQuestion) {
    parts.push(`Konfirmasi/pertanyaan AI: ${digest.confirmationQuestion}`);
  }
  if (digest.mentionedFiles.length > 0) {
    parts.push(`File terkait: ${digest.mentionedFiles.join(', ')}`);
  }
  if (digest.missingFileMentions.length > 0) {
    parts.push(`PERINGATAN path tidak ditemukan di workspace: ${digest.missingFileMentions.join(', ')}`);
  }
  if (digest.proposedEditCount > 0) {
    parts.push(`Jumlah usulan edit file: ${digest.proposedEditCount}`);
  }
  const tail = tailOfLastAssistantMessage(messages);
  if (tail) {
    parts.push('--- Cuplikan jawaban AI utama ---', tail);
  }
  return parts.join('\n');
}

// ── Inti panggilan model ─────────────────────────────────────
async function callAssistant(
  args: AssistantRunBase & {
    system: string;
    user: string;
    maxTokens: number;
  }
): Promise<AssistantCallResult> {
  const { assistantConfig, activeConfig, providers, signal } = args;
  const target = resolveAssistantTarget(assistantConfig, activeConfig, providers);

  if (!target.baseUrl) {
    throw new Error(
      'Sumber model Asisten belum terkonfigurasi. Pilih provider chat utama, profil tersimpan, atau isi endpoint kustom.'
    );
  }
  if (!target.model) {
    throw new Error('Model Asisten belum dipilih. Isi nama model pada pengaturan Asisten Koding.');
  }

  const payload: Record<string, unknown> = {
    model: target.model,
    messages: [
      { role: 'system', content: args.system },
      { role: 'user', content: args.user },
    ],
    temperature: 0.2,
    max_tokens: args.maxTokens,
    stream: false,
  };

  const res = await sendOpenRouterPayload(
    target.apiKey,
    buildChatEndpointFromBase(target.baseUrl),
    payload,
    {},
    { onChunk: () => {}, signal },
    target.secretEnvName,
    target.providerId,
    activeConfig.serverTimeoutSec
  );

  return {
    content: res.content,
    model: res.model || target.model,
    totalTokens: res.usage?.totalTokens,
  };
}

const SYSTEM_REVIEWER =
  'Anda adalah Asisten Koding KodeSync: reviewer independen yang kritis, ringkas, dan berbasis bukti. ' +
  'Anda TIDAK menulis kode dan TIDAK mengusulkan perubahan file. Tugas Anda menilai pekerjaan AI koding utama. ' +
  'Jangan mengarang nama file, fungsi, atau hasil yang tidak ada pada konteks. ' +
  'Selalu balas dengan SATU objek JSON valid saja, tanpa teks lain dan tanpa pagar markdown.';

// ── 1. Analisa antrean perubahan ─────────────────────────────
export async function runAssistantAiAnalysis(
  args: AssistantRunBase & {
    summary: ProposedChangesSummary;
    workspaceFiles: { path: string }[];
    messages: ChatMessage[];
  }
): Promise<AssistantAiAdvice> {
  const knownPaths = args.workspaceFiles.map((f) => f.path).join(', ') || '(workspace kosong)';
  const user = [
    'Tugaskan: analisa antrean usulan perubahan AI koding utama dan tentukan langkah berikutnya.',
    '',
    buildQueueContext(args.summary),
    '',
    `Path yang tersedia di workspace: ${knownPaths}`,
    '',
    'Balas dengan JSON persis berformat ini:',
    JSON.stringify({
      summary: 'rangkuman 1 kalimat',
      workSummary: 'apa yang dikerjakan AI utama',
      impactSummary: 'dampak teknis perubahan',
      planProgressPct: 0,
      planProgressNote: 'catatan progres 1 kalimat',
      alignmentStatus: 'on_track | partial_drift | hallucinating',
      hallucinationWarning: 'kosongkan bila tidak ada; sebutkan path/kontradiksi mencurigakan bila ada',
      recommendedOrder: [1],
      nextFocusOrder: 1,
      nextReason: 'alasan singkat',
      nextAction: 'apply | fix_ai | fix_all | apply_all',
      items: [
        { order: 1, tip: 'saran per item', risk: 'low | medium | high', verdict: 'approve | review | reject' },
      ],
    }),
  ].join('\n');

  const result = await callAssistant({
    assistantConfig: args.assistantConfig,
    activeConfig: args.activeConfig,
    providers: args.providers,
    signal: args.signal,
    system: SYSTEM_REVIEWER,
    user,
    maxTokens: MAX_OUTPUT_TOKENS.analysis,
  });

  const parsed = extractJsonObject(result.content);
  const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
  const items: AssistantAiItemAdvice[] = rawItems
    .map((raw): AssistantAiItemAdvice | null => {
      const o = raw as Record<string, unknown>;
      const order = Number(o.order);
      if (!Number.isFinite(order)) return null;
      const risk = String(o.risk);
      const verdict = String(o.verdict);
      return {
        order: Math.round(order),
        tip: clampText(o.tip, 'Tinjau manual sebelum diterapkan.'),
        risk: risk === 'high' || risk === 'medium' ? risk : 'low',
        verdict:
          verdict === 'approve' || verdict === 'reject' ? verdict : 'review',
      };
    })
    .filter((v): v is AssistantAiItemAdvice => v !== null);

  const nextFocus = Number(parsed.nextFocusOrder);
  const nextAction = String(parsed.nextAction);

  return {
    summary: clampText(parsed.summary, 'Analisa antrean selesai.'),
    workSummary: clampText(parsed.workSummary, clampText(parsed.summary, 'Tidak ada ringkasan.')),
    impactSummary: clampText(parsed.impactSummary),
    planProgressPct: clampPct(parsed.planProgressPct),
    planProgressNote: clampText(parsed.planProgressNote),
    alignmentStatus:
      parsed.alignmentStatus === 'hallucinating' || parsed.alignmentStatus === 'partial_drift'
        ? parsed.alignmentStatus
        : 'on_track',
    hallucinationWarning: clampText(parsed.hallucinationWarning),
    recommendedOrder: clampStringArray(parsed.recommendedOrder)
      .map((v) => Number(v))
      .filter((v) => Number.isFinite(v))
      .map((v) => Math.round(v)),
    nextFocusOrder: Number.isFinite(nextFocus) ? Math.round(nextFocus) : null,
    nextReason: clampText(parsed.nextReason),
    nextAction:
      nextAction === 'fix_ai' || nextAction === 'fix_all' || nextAction === 'apply_all'
        ? nextAction
        : 'apply',
    items,
    model: result.model,
    promptTokens: undefined,
    completionTokens: undefined,
    totalTokens: result.totalTokens,
    analyzedAt: Date.now(),
  };
}

// ── 2. Audit arsip perubahan diterapkan ───────────────────────
export async function runAssistantArchiveAudit(
  args: AssistantRunBase & {
    appliedItems: TrackedProposedChange[];
    summary: ProposedChangesSummary;
    workspaceFiles: { path: string }[];
    messages: ChatMessage[];
  }
): Promise<AssistantArchiveAudit> {
  const appliedLines = args.appliedItems
    .slice(0, 12)
    .map((i) => `#${i.order} ${i.edit.path} (${i.edit.action})`)
    .join('\n');
  const user = [
    'Tugaskan: audit arsip perubahan yang SUDAH diterapkan ke workspace.',
    'Nilai konsistensi, risiko regresi, dan apakah masih ada pekerjaan tersisa.',
    '',
    appliedLines || '(arsip kosong)',
    '',
    `Sisa antrean: ${args.summary.unresolvedItems.length} item belum tuntas.`,
    '',
    'Balas dengan JSON persis berformat ini:',
    JSON.stringify({
      summary: 'rangkuman audit 1-2 kalimat',
      impactSummary: 'dampak jangka panjang',
      planProgressPct: 0,
      planProgressNote: 'catatan progres',
      alignmentStatus: 'on_track | partial_drift | hallucinating',
      hallucinationWarning: 'kosongkan bila tidak ada',
      followUpSuggestions: ['saran lanjutan konkret'],
    }),
  ].join('\n');

  const result = await callAssistant({
    assistantConfig: args.assistantConfig,
    activeConfig: args.activeConfig,
    providers: args.providers,
    signal: args.signal,
    system: SYSTEM_REVIEWER,
    user,
    maxTokens: MAX_OUTPUT_TOKENS.audit,
  });

  const parsed = extractJsonObject(result.content);
  return {
    summary: clampText(parsed.summary, 'Audit arsip selesai.'),
    impactSummary: clampText(parsed.impactSummary),
    planProgressPct: clampPct(parsed.planProgressPct),
    planProgressNote: clampText(parsed.planProgressNote),
    alignmentStatus:
      parsed.alignmentStatus === 'hallucinating' || parsed.alignmentStatus === 'partial_drift'
        ? parsed.alignmentStatus
        : 'on_track',
    hallucinationWarning: clampText(parsed.hallucinationWarning),
    followUpSuggestions: clampStringArray(parsed.followUpSuggestions, 4),
    model: result.model,
    totalTokens: result.totalTokens,
    analyzedAt: Date.now(),
  };
}

// ── 3. Tanya-jawab follow-up ─────────────────────────────────
export async function runAssistantFollowUp(
  args: AssistantRunBase & {
    question: string;
    itemOrder?: number;
    advice: AssistantAiAdvice | null;
    digest: MainAiDigest | null;
    history: AssistantFollowUpTurn[];
    queueStats: {
      total: number;
      pending: number;
      failed: number;
      applied: number;
      rejected: number;
    };
  }
): Promise<AssistantCallResult> {
  const contextLines: string[] = [
    `Antrean: total ${args.queueStats.total}, menunggu ${args.queueStats.pending}, gagal ${args.queueStats.failed}, diterapkan ${args.queueStats.applied}, ditolak ${args.queueStats.rejected}.`,
  ];
  if (args.itemOrder) contextLines.push(`Pertanyaan menyangkut item #${args.itemOrder}.`);
  if (args.advice) {
    contextLines.push(
      `Analisa terakhir: ${args.advice.workSummary} (progres ${args.advice.planProgressPct}%).`
    );
  }
  if (args.digest) {
    contextLines.push(`Jawaban AI utama terakhir: ${args.digest.headline}`);
  }

  const historyBlock = args.history
    .map((t) => `${t.role === 'user' ? 'User' : 'Asisten'}: ${t.content}`)
    .join('\n');

  const user = [
    'Jawab pertanyaan pengguna tentang pekerjaan koding ini secara ringkas dan praktis.',
    'Boleh memberi langkah konkret, tetapi JANGAN menulis blok kode lengkap atau mengusulkan file.',
    '',
    contextLines.join('\n'),
    historyBlock ? `\nRiwayat percakapan:\n${historyBlock}` : '',
    `\nPertanyaan: ${args.question}`,
  ]
    .filter(Boolean)
    .join('\n');

  return callAssistant({
    assistantConfig: args.assistantConfig,
    activeConfig: args.activeConfig,
    providers: args.providers,
    signal: args.signal,
    system:
      'Anda adalah Asisten Koding KodeSync. Jawab ringkas, spesifik, berbasis konteks yang diberikan. ' +
      'Jangan mengarang. Jawab dalam Bahasa Indonesia, tanpa pagar markdown kecuali benar-benar perlu.',
    user,
    maxTokens: MAX_OUTPUT_TOKENS.followUp,
  });
}

// ── 4. Review jawaban AI utama ───────────────────────────────
export async function runAssistantResponseReview(
  args: AssistantRunBase & {
    digest: MainAiDigest;
    messages: ChatMessage[];
  }
): Promise<AssistantResponseReview> {
  const user = [
    'Tugaskan: review jawaban AI koding utama di bawah ini.',
    'Nilai apakah jawabannya tepat sasaran, konsisten dengan konteks, dan bebas halusinasi.',
    '',
    buildDigestPrompt(args.digest, args.messages),
    '',
    'Balas dengan JSON persis berformat ini:',
    JSON.stringify({
      summary: 'ringkasan penilaian 1 kalimat',
      verdict: 'proceed | caution | clarify | halt',
      recommendation: 'SARAN KONKRET 1-2 kalimat: apa yang harus dilakukan user sekarang.',
      alignmentStatus: 'on_track | partial_drift | hallucinating',
      hallucinationWarning: 'kosongkan bila tidak ada',
      planProgressPct: 0,
      planProgressNote: 'catatan progres 1 kalimat',
      keyPoints: ['poin inti jawaban AI utama'],
      suggestedReply: 'draf balasan singkat untuk AI utama bila ia sedang menunggu konfirmasi',
    }),
  ].join('\n');

  const result = await callAssistant({
    assistantConfig: args.assistantConfig,
    activeConfig: args.activeConfig,
    providers: args.providers,
    signal: args.signal,
    system: SYSTEM_REVIEWER,
    user,
    maxTokens: MAX_OUTPUT_TOKENS.review,
  });

  const parsed = extractJsonObject(result.content);
  const verdict = String(parsed.verdict);

  return {
    sourceMessageId: args.digest.messageId,
    // WAJIB 'ai': tombol "Kirim saran ke AI utama" di ResponseReviewCard
    // di-gate pada mode ini. Jangan pernah mengembalikan 'local' di sini.
    mode: 'ai',
    kind: args.digest.kind,
    summary: clampText(parsed.summary, args.digest.headline),
    confirmationPrompt: args.digest.confirmationQuestion,
    verdict:
      verdict === 'caution' || verdict === 'clarify' || verdict === 'halt'
        ? verdict
        : 'proceed',
    // WAJIB non-empty: tombol kirim saran juga di-gate pada recommendation.trim().
    recommendation: clampText(
      parsed.recommendation,
      'Tinjau poin inti jawaban AI utama, lalu terapkan perubahan yang aman lebih dahulu.'
    ),
    alignmentStatus:
      parsed.alignmentStatus === 'hallucinating' || parsed.alignmentStatus === 'partial_drift'
        ? parsed.alignmentStatus
        : 'on_track',
    hallucinationWarning: clampText(parsed.hallucinationWarning),
    planProgressPct: clampPct(parsed.planProgressPct),
    planProgressNote: clampText(parsed.planProgressNote),
    suggestedReply: clampText(parsed.suggestedReply),
    keyPoints: clampStringArray(parsed.keyPoints, 6),
    originalChars: args.digest.originalChars,
    digestChars: args.digest.digestChars,
    model: result.model,
    totalTokens: result.totalTokens,
    analyzedAt: Date.now(),
  };
}