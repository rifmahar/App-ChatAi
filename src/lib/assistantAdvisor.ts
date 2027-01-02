/**
 * assistantAdvisor — layanan Reviewer AI otomatis & hemat token untuk
 * Asisten Koding Hybrid di panel Perubahan serta audit Modal Arsip Perbaikan.
 *
 * Fitur utama:
 * 1. Cek lokal (0 token): verifikasi kecocokan `<search>` patch terhadap file lokal
 *    dan ekstraksi relasi impor antar-file.
 * 2. Review AI otomatis sebelum perubahan diterapkan:
 *    - Rangkuman kerja nyata & dampak penerapan
 *    - Estimasi progres rencana kerja (0–100%)
 *    - Deteksi apakah AI koding utama melenceng / berhalusinasi
 *    - Rekomendasi per file: approve (setujui) / review (cek) / reject (tolak/perbaiki)
 * 3. Audit Arsip (`runAssistantArchiveAudit`): mengevaluasi perbaikan yang SUDAH
 *    diterapkan terhadap rencana kerja pengguna.
 */
import type {
  AIProviderConfig,
  AssistantAiAdvice,
  AssistantAiConfig,
  AssistantAiItemAdvice,
  AssistantAlignmentStatus,
  AssistantArchiveAudit,
  AssistantItemVerdict,
  AssistantResponseReview,
  AssistantResponseVerdict,
  ChatMessage,
  OpenRouterConfig,
  WorkspaceFile,
} from '../types';
import type { ProposedChangesSummary, TrackedProposedChange } from './changesTracker';
import { applyPatchBlocksToContent } from './fileParser';
import { buildLintPromptSection, isSensitivePath, runLocalAssistantLint } from './assistantLint';
import { extractMainAiDigest, type MainAiDigest } from './assistantDigest';
import {
  buildChatEndpointFromBase,
  normalizeBaseUrlClient,
  sendOpenRouterPayload,
} from './providerClient';

export const DEFAULT_ASSISTANT_AI_CONFIG: AssistantAiConfig = {
  providerSource: '__active__',
  customEndpoint: '',
  apiKey: '',
  secretEnvName: undefined,
  model: '',
  autoAnalyzeOnFailure: false,
  autoReviewOnNewEdits: true,
};

export interface ResolvedAssistantTarget {
  label: string;
  baseUrl: string;
  endpoint: string;
  apiKey: string;
  secretEnvName?: string;
  providerId?: string;
  model: string;
  customHeaders: Record<string, string>;
}

export function resolveAssistantTarget(
  assistantConfig: AssistantAiConfig,
  activeConfig: OpenRouterConfig,
  providers: AIProviderConfig[]
): ResolvedAssistantTarget {
  const customModel = (assistantConfig.model || '').trim();

  if (assistantConfig.providerSource === '__custom__') {
    const rawEndpoint = (assistantConfig.customEndpoint || '').trim();
    const baseUrl = normalizeBaseUrlClient(rawEndpoint);
    const endpoint = !baseUrl
      ? ''
      : rawEndpoint.match(/\/chat\/completions\/?$/i)
      ? rawEndpoint.replace(/\/+$/, '')
      : buildChatEndpointFromBase(baseUrl);
    return {
      label: baseUrl || 'Endpoint kustom',
      baseUrl,
      endpoint,
      apiKey: (assistantConfig.apiKey || '').trim(),
      secretEnvName: assistantConfig.secretEnvName?.trim() || undefined,
      providerId: undefined,
      model: customModel,
      customHeaders: {},
    };
  }

  if (assistantConfig.providerSource !== '__active__') {
    const profile = providers.find((p) => p.id === assistantConfig.providerSource);
    if (profile) {
      const baseUrl = normalizeBaseUrlClient(profile.baseUrl || '');
      return {
        label: profile.name || 'Provider tersimpan',
        baseUrl,
        endpoint: baseUrl ? buildChatEndpointFromBase(baseUrl) : '',
        apiKey: (profile.apiKey || '').trim(),
        secretEnvName: profile.secretEnvName?.trim() || undefined,
        providerId: profile.id,
        model: customModel || (profile.model || '').trim(),
        customHeaders: {},
      };
    }
  }

  const rawActiveEndpoint = (activeConfig.endpoint || '').trim();
  const baseUrl = normalizeBaseUrlClient(rawActiveEndpoint);
  let customHeaders: Record<string, string> = {};
  if (activeConfig.customHeadersJson?.trim()) {
    try {
      const parsed = JSON.parse(activeConfig.customHeadersJson);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        customHeaders = parsed as Record<string, string>;
      }
    } catch {
      customHeaders = {};
    }
  }

  return {
    label: activeConfig.providerName || 'Provider aktif',
    baseUrl,
    endpoint: rawActiveEndpoint,
    apiKey: (activeConfig.apiKey || '').trim(),
    secretEnvName: activeConfig.secretEnvName?.trim() || undefined,
    providerId: activeConfig.activeProviderId,
    model: customModel || (activeConfig.model || '').trim(),
    customHeaders,
  };
}

function buildLocalDependencyHints(
  items: TrackedProposedChange[],
  workspaceFiles: WorkspaceFile[]
): string[] {
  const fileByPath = new Map<string, WorkspaceFile>();
  for (const f of workspaceFiles) {
    if (!f.deleted) fileByPath.set(f.path, f);
  }
  const trackedPaths = new Map<string, number>();
  for (const item of items) trackedPaths.set(item.edit.path, item.order);

  const normalizeJoined = (fromPath: string, relSpec: string): string => {
    const dirParts = fromPath.split('/').slice(0, -1);
    for (const part of relSpec.split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') dirParts.pop();
      else dirParts.push(part);
    }
    return dirParts.join('/');
  };

  const hints: string[] = [];
  const importRe = /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"](\.[^'"]+)['"]/g;

  for (const item of items) {
    const file = fileByPath.get(item.edit.path);
    if (!file) continue;
    const deps = new Set<string>();
    let match: RegExpExecArray | null;
    importRe.lastIndex = 0;
    while ((match = importRe.exec(file.content)) !== null) {
      const base = normalizeJoined(item.edit.path, match[1]);
      const candidates = [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        `${base}.js`,
        `${base}.jsx`,
        `${base}/index.ts`,
        `${base}/index.tsx`,
      ];
      for (const c of candidates) {
        const depOrder = trackedPaths.get(c);
        if (depOrder && depOrder !== item.order) {
          deps.add(`#${depOrder}(${c})`);
          break;
        }
      }
    }
    if (deps.size > 0) {
      hints.push(`#${item.order} ${item.edit.path} imports -> ${Array.from(deps).join(', ')}`);
    }
  }
  return hints;
}

function buildPlanGoalContext(
  messages: ChatMessage[],
  workspaceFiles: WorkspaceFile[]
): string {
  const userGoals = messages
    .filter((m) => m.role === 'user' && m.content.trim())
    .slice(-3)
    .map(
      (m, idx) =>
        `Permintaan user ${idx + 1}: ${m.content.replace(/\s+/g, ' ').trim().slice(0, 320)}`
    );

  const lastAssistant = [...messages]
    .reverse()
    .find((m) => m.role === 'assistant' && m.content.trim());
  const assistantClaim = lastAssistant
    ? `Ringkasan jawaban AI utama terakhir:\n${extractMainAiDigest(lastAssistant, workspaceFiles).compactText.slice(0, 700)}`
    : '';

  return [...userGoals, assistantClaim].filter(Boolean).join('\n');
}

function summarizeEditSnippet(item: TrackedProposedChange, fileMap: Map<string, WorkspaceFile>): string {
  const ws = fileMap.get(item.edit.path);
  if (item.edit.action === 'delete') {
    return ws ? `HAPUS file (${ws.content.split('\n').length} baris)` : 'HAPUS file (tidak ada di lokal)';
  }
  if (item.edit.action === 'patch') {
    const patches = item.edit.patches || [];
    let preCheck = '';
    if (item.status === 'pending' && ws) {
      const check = applyPatchBlocksToContent(ws.content, patches);
      preCheck =
        check.failedCount > 0
          ? `[PRE-CHECK LOKAL: ${check.appliedCount}/${patches.length} cocok, ${check.failedCount} GAGAL (${check.firstError || 'search tidak ditemukan'})]`
          : `[PRE-CHECK LOKAL: ${check.appliedCount}/${patches.length} blok cocok]`;
    } else if (item.status === 'pending' && !ws) {
      preCheck = '[PRE-CHECK LOKAL: file belum ada di workspace!]';
    }
    const sample = patches
      .slice(0, 2)
      .map(
        (p, i) =>
          `  blok${i + 1}: -(${p.search.replace(/\s+/g, ' ').slice(0, 110)}) => +(${p.replace
            .replace(/\s+/g, ' ')
            .slice(0, 110)})`
      )
      .join('\n');
    return `${preCheck}\n${sample}`.trim();
  }
  const preview = item.edit.content.replace(/\s+/g, ' ').slice(0, 180);
  return ws
    ? `SIMPAN penuh (${ws.content.split('\n').length} -> ${item.edit.content.split('\n').length} baris): ${preview}`
    : `FILE BARU (${item.edit.content.split('\n').length} baris): ${preview}`;
}

function buildCompactReviewPrompt(
  summary: ProposedChangesSummary,
  workspaceFiles: WorkspaceFile[],
  messages: ChatMessage[]
): string {
  const fileMap = new Map<string, WorkspaceFile>();
  for (const f of workspaceFiles) {
    if (!f.deleted) fileMap.set(f.path, f);
  }

  const lines: string[] = [];
  const goalContext = buildPlanGoalContext(messages, workspaceFiles);
  if (goalContext) {
    lines.push('KONTEKS RENCANA / PERMINTAAN USER:', goalContext, '');
  }

  lines.push(
    `STATUS ANTREAN: total=${summary.total}, arsip_selesai=${summary.appliedCount}, belum=${summary.pendingCount}, sebagian=${summary.partialCount}, gagal=${summary.failedCount}, ditolak=${summary.rejectedCount}`,
    '',
    'DETAIL PERUBAHAN (cek sebelum diterapkan):'
  );

  for (const item of summary.items.slice(0, 14)) {
    const errPart = item.edit.applyError
      ? ` | err="${item.edit.applyError.replace(/\s+/g, ' ').slice(0, 140)}"`
      : '';
    const guardrail = isSensitivePath(item.edit.path)
      ? ' [GUARDRAIL: FILE SENSITIF — server/.env/dependensi, WAJIB konfirmasi eksplisit user]'
      : '';
    lines.push(
      `#${item.order} [${item.status}] ${item.edit.action} ${item.edit.path}${guardrail}${errPart}`
    );
    if (item.status !== 'rejected') {
      lines.push(`   ${summarizeEditSnippet(item, fileMap)}`);
    }
  }

  const deps = buildLocalDependencyHints(summary.items, workspaceFiles);
  if (deps.length > 0) {
    lines.push('', 'RELASI IMPOR ANTAR FILE (deteksi lokal):', ...deps);
  }

  const lintLines = buildLintPromptSection(runLocalAssistantLint(summary.items, workspaceFiles));
  if (lintLines.length > 0) {
    lines.push('', ...lintLines);
  }

  return lines.join('\n');
}

function normalizeAlignment(raw: unknown): AssistantAlignmentStatus {
  if (raw === 'hallucinating' || raw === 'partial_drift' || raw === 'on_track') {
    return raw;
  }
  return 'on_track';
}

function clampPct(raw: unknown, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function extractJsonObject(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const braceStart = candidate.indexOf('{');
  const braceEnd = candidate.lastIndexOf('}');
  const jsonText =
    braceStart >= 0 && braceEnd > braceStart ? candidate.slice(braceStart, braceEnd + 1) : candidate;
  try {
    const parsed = JSON.parse(jsonText);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function parseAdviceJson(
  rawText: string,
  summary: ProposedChangesSummary
): Omit<
  AssistantAiAdvice,
  'model' | 'promptTokens' | 'completionTokens' | 'totalTokens' | 'analyzedAt'
> {
  const validOrders = new Set(summary.items.map((i) => i.order));
  const fallbackOrder = summary.unresolvedItems.map((i) => i.order);
  const fallbackNext = summary.nextActionItem?.order ?? null;
  const fallbackPct =
    summary.total > 0 ? Math.round((summary.appliedCount / summary.total) * 100) : 0;

  const parsed = extractJsonObject(rawText);
  if (!parsed) {
    const cleanText = rawText.trim().slice(0, 280) || 'Review selesai.';
    return {
      summary: cleanText,
      workSummary: cleanText,
      impactSummary: 'Periksa tab Diff pada masing-masing file sebelum menyetujui.',
      planProgressPct: fallbackPct,
      planProgressNote: `${summary.appliedCount} dari ${summary.total} file sudah masuk arsip selesai.`,
      alignmentStatus: summary.failedItems.length > 0 ? 'partial_drift' : 'on_track',
      hallucinationWarning:
        summary.failedItems.length > 0
          ? 'Ada patch yang gagal cocok dengan isi file lokal — periksa sebelum diterapkan.'
          : '',
      recommendedOrder: fallbackOrder,
      nextFocusOrder: fallbackNext,
      nextReason: 'Lanjutkan dari perubahan paling atas yang belum selesai.',
      nextAction:
        summary.pendingItems.length > 0
          ? 'apply'
          : summary.failedItems.length > 1
          ? 'fix_all'
          : 'fix_ai',
      items: [],
    };
  }

  const recOrder = Array.isArray(parsed.recommendedOrder)
    ? parsed.recommendedOrder
        .map((n) => Number(n))
        .filter((n, idx, arr) => Number.isInteger(n) && validOrders.has(n) && arr.indexOf(n) === idx)
    : fallbackOrder;

  const nextFocusRaw = Number(parsed.nextFocusOrder);
  const nextFocusOrder =
    Number.isInteger(nextFocusRaw) && validOrders.has(nextFocusRaw)
      ? nextFocusRaw
      : recOrder[0] ?? fallbackNext;

  const actionRaw = typeof parsed.nextAction === 'string' ? parsed.nextAction : '';
  const nextAction: AssistantAiAdvice['nextAction'] =
    actionRaw === 'apply' ||
    actionRaw === 'fix_ai' ||
    actionRaw === 'fix_all' ||
    actionRaw === 'apply_all'
      ? actionRaw
      : summary.pendingItems.length > 0
      ? 'apply'
      : summary.failedItems.length > 1
      ? 'fix_all'
      : 'fix_ai';

  const items: AssistantAiItemAdvice[] = Array.isArray(parsed.items)
    ? parsed.items
        .map((entry): AssistantAiItemAdvice | null => {
          if (!entry || typeof entry !== 'object') return null;
          const e = entry as { order?: unknown; tip?: unknown; risk?: unknown; verdict?: unknown };
          const order = Number(e.order);
          if (!Number.isInteger(order) || !validOrders.has(order)) return null;
          const risk: AssistantAiItemAdvice['risk'] =
            e.risk === 'high' || e.risk === 'medium' || e.risk === 'low' ? e.risk : 'low';
          const verdict: AssistantItemVerdict =
            e.verdict === 'approve' || e.verdict === 'review' || e.verdict === 'reject'
              ? e.verdict
              : risk === 'high'
              ? 'reject'
              : risk === 'medium'
              ? 'review'
              : 'approve';
          const tip = typeof e.tip === 'string' ? e.tip.trim().slice(0, 180) : '';
          if (!tip) return null;
          return { order, tip, risk, verdict };
        })
        .filter((x): x is AssistantAiItemAdvice => x !== null)
    : [];

  const workSummary =
    typeof parsed.workSummary === 'string' && parsed.workSummary.trim()
      ? parsed.workSummary.trim()
      : typeof parsed.summary === 'string' && parsed.summary.trim()
      ? parsed.summary.trim()
      : 'Perubahan siap ditinjau sebelum diterapkan.';

  const impactSummary =
    typeof parsed.impactSummary === 'string' && parsed.impactSummary.trim()
      ? parsed.impactSummary.trim()
      : 'Periksa kesesuaian tiap file di tab Diff sebelum menerapkan.';

  const alignmentStatus = normalizeAlignment(parsed.alignmentStatus);
  const hallucinationWarning =
    typeof parsed.hallucinationWarning === 'string' ? parsed.hallucinationWarning.trim() : '';

  return {
    summary: workSummary,
    workSummary,
    impactSummary,
    planProgressPct: clampPct(parsed.planProgressPct, fallbackPct),
    planProgressNote:
      typeof parsed.planProgressNote === 'string' ? parsed.planProgressNote.trim() : '',
    alignmentStatus,
    hallucinationWarning,
    recommendedOrder: recOrder.length > 0 ? recOrder : fallbackOrder,
    nextFocusOrder,
    nextReason:
      typeof parsed.nextReason === 'string' && parsed.nextReason.trim()
        ? parsed.nextReason.trim()
        : 'Dahulukan file ini agar file lain yang bergantung padanya tidak bentrok.',
    nextAction,
    items,
  };
}

export async function runAssistantAiAnalysis(opts: {
  assistantConfig: AssistantAiConfig;
  activeConfig: OpenRouterConfig;
  providers: AIProviderConfig[];
  summary: ProposedChangesSummary;
  workspaceFiles: WorkspaceFile[];
  messages: ChatMessage[];
  signal?: AbortSignal;
}): Promise<AssistantAiAdvice> {
  const target = resolveAssistantTarget(opts.assistantConfig, opts.activeConfig, opts.providers);

  if (!target.endpoint) {
    throw new Error('Endpoint Asisten AI belum diisi.');
  }
  if (!target.model) {
    throw new Error('Model Asisten AI belum ditentukan.');
  }

  const systemPrompt = [
    'Anda adalah Asisten Koding & Code Reviewer independen yang kritis, jujur, dan ringkas.',
    'Tugas Anda: periksa hasil kerja AI koding SEBELUM diterapkan ke proyek user:',
    '1. Rangkum apa yang sebenarnya diubah (workSummary) dan dampaknya ke aplikasi (impactSummary).',
    '2. Perkirakan berapa persen (0-100) rencana/permintaan user sudah berhasil dikerjakan (planProgressPct) beserta alasan singkat (planProgressNote).',
    '3. Cek apakah AI koding utama melenceng atau berhalusinasi (misal: klaim selesai padahal kode kurang, menyentuh file tak relevan, impor/file fiktif, atau PRE-CHECK LOKAL GAGAL). Isi alignmentStatus: "on_track" | "partial_drift" | "hallucinating" dan beri peringatan jujur di hallucinationWarning bila tidak on_track.',
    '4. Untuk tiap file aktif (belum diterapkan / gagal), beri verdict: "approve" (aman disetujui), "review" (perlu dicek user), atau "reject" (tolak/minta perbaiki), plus risk dan tip singkat <=18 kata.',
    '5. Tentukan recommendedOrder (file tipe/helper/hook lebih dulu sebelum komponen UI).',
    '6. File bertanda [GUARDRAIL] adalah file sensitif (server/.env/package.json/lockfile): JANGAN beri verdict "approve" — gunakan "review" atau "reject" dan jelaskan risikonya. Temuan LINT LOKAL ber-severity ERROR hampir pasti berarti "reject".',
    'Balas HANYA dalam JSON valid bahasa Indonesia:',
    '{"workSummary":"...","impactSummary":"...","planProgressPct":60,"planProgressNote":"...","alignmentStatus":"on_track|partial_drift|hallucinating","hallucinationWarning":"","recommendedOrder":[1,2],"nextFocusOrder":1,"nextReason":"...","nextAction":"apply|fix_ai|fix_all|apply_all","items":[{"order":1,"verdict":"approve|review|reject","risk":"low|medium|high","tip":"..."}]}',
  ].join('\n');

  const userPrompt = buildCompactReviewPrompt(opts.summary, opts.workspaceFiles, opts.messages);

  const payload: Record<string, unknown> = {
    model: target.model,
    stream: false,
    temperature: 0.15,
    max_tokens: 950,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
  };

  const result = await sendOpenRouterPayload(
    target.apiKey,
    target.endpoint,
    payload,
    target.customHeaders,
    { onChunk: () => {}, signal: opts.signal },
    target.secretEnvName,
    target.providerId,
    60
  );

  const parsed = parseAdviceJson(result.content, opts.summary);
  return {
    ...parsed,
    model: result.model || target.model,
    promptTokens: result.usage?.promptTokens,
    completionTokens: result.usage?.completionTokens,
    totalTokens: result.usage?.totalTokens,
    analyzedAt: Date.now(),
  };
}

/**
 * Audit khusus untuk bagian Arsip Perbaikan (file yang SUDAH diterapkan ke workspace).
 */
export async function runAssistantArchiveAudit(opts: {
  assistantConfig: AssistantAiConfig;
  activeConfig: OpenRouterConfig;
  providers: AIProviderConfig[];
  appliedItems: TrackedProposedChange[];
  summary: ProposedChangesSummary;
  workspaceFiles: WorkspaceFile[];
  messages: ChatMessage[];
  signal?: AbortSignal;
}): Promise<AssistantArchiveAudit> {
  const target = resolveAssistantTarget(opts.assistantConfig, opts.activeConfig, opts.providers);

  if (!target.endpoint) throw new Error('Endpoint Asisten AI belum diisi.');
  if (!target.model) throw new Error('Model Asisten AI belum ditentukan.');

  const fileMap = new Map<string, WorkspaceFile>();
  for (const f of opts.workspaceFiles) {
    if (!f.deleted) fileMap.set(f.path, f);
  }

  const lines: string[] = [];
  const goalContext = buildPlanGoalContext(opts.messages, opts.workspaceFiles);
  if (goalContext) {
    lines.push('RENCANA / PERMINTAAN USER:', goalContext, '');
  }
  lines.push(
    `ARSIP PERBAIKAN YANG SUDAH DITERAPKAN (${opts.appliedItems.length} file, total usulan ${opts.summary.total}, masih belum=${opts.summary.pendingCount}, gagal=${opts.summary.failedCount}, ditolak=${opts.summary.rejectedCount}):`
  );
  for (const item of opts.appliedItems.slice(0, 14)) {
    lines.push(`- #${item.order} [${item.edit.action}] ${item.edit.path}`);
    lines.push(`  ${summarizeEditSnippet(item, fileMap)}`);
  }

  const systemPrompt = [
    'Anda adalah Asisten Koding yang mengaudit arsip perubahan yang SUDAH diterapkan ke proyek.',
    'Berikan evaluasi jujur dalam JSON valid bahasa Indonesia:',
    '{"summary":"rangkuman perubahan yang sudah diterapkan","impactSummary":"dampak ke proyek","planProgressPct":75,"planProgressNote":"alasan progres %","alignmentStatus":"on_track|partial_drift|hallucinating","hallucinationWarning":"peringatan bila ada yang melenceng/kurang/halu","followUpSuggestions":["saran tindak lanjut 1","saran tindak lanjut 2"]}',
  ].join('\n');

  const result = await sendOpenRouterPayload(
    target.apiKey,
    target.endpoint,
    {
      model: target.model,
      stream: false,
      temperature: 0.15,
      max_tokens: 750,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: lines.join('\n') },
      ],
    },
    target.customHeaders,
    { onChunk: () => {}, signal: opts.signal },
    target.secretEnvName,
    target.providerId,
    60
  );

  const parsed = extractJsonObject(result.content);
  const fallbackPct =
    opts.summary.total > 0
      ? Math.round((opts.appliedItems.length / opts.summary.total) * 100)
      : 100;

  return {
    summary:
      typeof parsed?.summary === 'string' && parsed.summary.trim()
        ? parsed.summary.trim()
        : result.content.trim().slice(0, 300) || 'Audit arsip selesai.',
    impactSummary:
      typeof parsed?.impactSummary === 'string' && parsed.impactSummary.trim()
        ? parsed.impactSummary.trim()
        : 'Seluruh perubahan di arsip sudah diterapkan ke workspace.',
    planProgressPct: clampPct(parsed?.planProgressPct, fallbackPct),
    planProgressNote:
      typeof parsed?.planProgressNote === 'string' ? parsed.planProgressNote.trim() : '',
    alignmentStatus: normalizeAlignment(parsed?.alignmentStatus),
    hallucinationWarning:
      typeof parsed?.hallucinationWarning === 'string'
        ? parsed.hallucinationWarning.trim()
        : '',
    followUpSuggestions: Array.isArray(parsed?.followUpSuggestions)
      ? parsed.followUpSuggestions
          .filter((s): s is string => typeof s === 'string' && Boolean(s.trim()))
          .slice(0, 5)
      : [],
    model: result.model || target.model,
    totalTokens: result.usage?.totalTokens,
    analyzedAt: Date.now(),
  };
}

function normalizeResponseVerdict(raw: unknown, hasMissing: boolean, isConfirm: boolean): AssistantResponseVerdict {
  if (raw === 'proceed' || raw === 'caution' || raw === 'clarify' || raw === 'halt') {
    return raw;
  }
  if (hasMissing) return 'caution';
  if (isConfirm) return 'clarify';
  return 'proceed';
}

/**
 * Menganalisa ringkasan inti (hasil distilasi lokal) dari jawaban AI koding utama,
 * termasuk mendeteksi konfirmasi sebelum menulis kode dan potensi halu/melenceng.
 */
export async function runAssistantResponseReview(opts: {
  assistantConfig: AssistantAiConfig;
  activeConfig: OpenRouterConfig;
  providers: AIProviderConfig[];
  digest: MainAiDigest;
  messages: ChatMessage[];
  signal?: AbortSignal;
}): Promise<AssistantResponseReview> {
  const target = resolveAssistantTarget(opts.assistantConfig, opts.activeConfig, opts.providers);

  if (!target.endpoint) {
    throw new Error('Endpoint Asisten AI belum diisi.');
  }
  if (!target.model) {
    throw new Error('Model Asisten AI belum ditentukan.');
  }

  const userGoals = opts.messages
    .filter((m) => m.role === 'user' && m.content.trim())
    .slice(-2)
    .map((m, i) => `Permintaan user ${i + 1}: ${m.content.replace(/\s+/g, ' ').trim().slice(0, 320)}`);

  const lines: string[] = [];
  if (userGoals.length > 0) {
    lines.push('TUJUAN USER TERAKHIR:', ...userGoals, '');
  }
  lines.push(
    `RINGKASAN JAWABAN AI UTAMA (dipadatkan dari ${opts.digest.originalChars} menjadi ${opts.digest.digestChars} karakter):`,
    opts.digest.compactText
  );

  const systemPrompt = [
    'Anda adalah Asisten Koding independen yang membaca RINGKASAN jawaban AI koding utama dan memberi laporan jujur, padat, & langsung ke inti untuk user.',
    'Tugas Anda:',
    '1. Jelaskan secara singkat apa maksud/jawaban AI utama (summary, max 2 kalimat).',
    '2. Jika AI utama meminta konfirmasi sebelum menulis kode atau bertanya, tuliskan inti pertanyaannya di confirmationPrompt.',
    '3. Beri verdict: "proceed" (aman dilanjutkan), "caution" (hati-hati/ada risiko), "clarify" (perlu perjelas dulu), atau "halt" (hentikan karena salah arah/halu).',
    '4. Tulis recommendation konkret untuk user (1-2 kalimat) apa yang sebaiknya dilakukan sekarang.',
    '5. Deteksi apakah AI utama melenceng, berputar-putar, mengada-ada, atau menyebut file yang tidak ada: alignmentStatus ("on_track"|"partial_drift"|"hallucinating") + hallucinationWarning jika tidak on_track.',
    '6. Perkirakan progres dari rencana user (planProgressPct 0-100) + alasan singkat (planProgressNote).',
    '7. Jika AI menunggu konfirmasi & verdict="proceed"|"caution", isi suggestedReply singkat siap kirim (mis. "Setuju, lanjutkan..."), selain itu kosong "".',
    'Balas HANYA dalam JSON valid bahasa Indonesia:',
    '{"summary":"...","confirmationPrompt":"","verdict":"proceed|caution|clarify|halt","recommendation":"...","alignmentStatus":"on_track|partial_drift|hallucinating","hallucinationWarning":"","planProgressPct":40,"planProgressNote":"...","suggestedReply":""}',
  ].join('\n');

  const result = await sendOpenRouterPayload(
    target.apiKey,
    target.endpoint,
    {
      model: target.model,
      stream: false,
      temperature: 0.15,
      max_tokens: 550,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: lines.join('\n') },
      ],
    },
    target.customHeaders,
    { onChunk: () => {}, signal: opts.signal },
    target.secretEnvName,
    target.providerId,
    45
  );

  const parsed = extractJsonObject(result.content);
  const hasMissing = opts.digest.missingFileMentions.length > 0;
  const isConfirm = opts.digest.kind === 'confirmation';
  const fallbackPct = opts.digest.kind === 'proposed_edits' ? 65 : isConfirm ? 25 : 45;

  const summary =
    typeof parsed?.summary === 'string' && parsed.summary.trim()
      ? parsed.summary.trim()
      : result.content.trim().slice(0, 260) || opts.digest.headline;

  const confirmationPrompt =
    typeof parsed?.confirmationPrompt === 'string' && parsed.confirmationPrompt.trim()
      ? parsed.confirmationPrompt.trim()
      : opts.digest.confirmationQuestion;

  const recommendation =
    typeof parsed?.recommendation === 'string' && parsed.recommendation.trim()
      ? parsed.recommendation.trim()
      : isConfirm
      ? 'Periksa rencana AI di atas lalu tekan Setujui & Lanjutkan bila sudah sesuai.'
      : 'Lanjutkan sesuai rencana jika penjelasan AI utama sudah cocok dengan kebutuhan Anda.';

  const alignmentStatus = normalizeAlignment(parsed?.alignmentStatus);
  const hallucinationWarning =
    typeof parsed?.hallucinationWarning === 'string'
      ? parsed.hallucinationWarning.trim()
      : hasMissing
      ? `Path tidak ditemukan di workspace: ${opts.digest.missingFileMentions.join(', ')}.`
      : '';

  return {
    sourceMessageId: opts.digest.messageId,
    mode: 'ai',
    kind: opts.digest.kind,
    summary,
    confirmationPrompt,
    verdict: normalizeResponseVerdict(parsed?.verdict, hasMissing, isConfirm),
    recommendation,
    alignmentStatus,
    hallucinationWarning,
    planProgressPct: clampPct(parsed?.planProgressPct, fallbackPct),
    planProgressNote:
      typeof parsed?.planProgressNote === 'string' ? parsed.planProgressNote.trim() : '',
    suggestedReply:
      typeof parsed?.suggestedReply === 'string' && parsed.suggestedReply.trim()
        ? parsed.suggestedReply.trim()
        : opts.digest.pendingAction?.suggestedPrompt || '',
    keyPoints: opts.digest.keyPoints,
    originalChars: opts.digest.originalChars,
    digestChars: opts.digest.digestChars,
    model: result.model || target.model,
    totalTokens: result.usage?.totalTokens,
    analyzedAt: Date.now(),
  };
}

export interface AssistantFollowUpTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface AssistantFollowUpResult {
  content: string;
  model: string;
  totalTokens?: number;
}

/**
 * Tanya-jawab follow-up di dalam Laporan Review AI: user bertanya "kenapa #4
 * ditolak?" atau minta perbaikan — asisten MENJELASKAN (bukan menulis kode).
 * Konteks dikirim hemat: laporan review terakhir + digest jawaban utama +
 * maksimal 6 giliran percakapan sebelumnya. Bukan JSON — jawaban teks biasa;
 * jika user minta perbaikan, asisten mengakhiri dengan baris "PROMPT: ..."
 * yang bisa dikirim user ke chat utama lewat satu klik.
 */
export async function runAssistantFollowUp(opts: {
  assistantConfig: AssistantAiConfig;
  activeConfig: OpenRouterConfig;
  providers: AIProviderConfig[];
  question: string;
  itemOrder?: number;
  advice: AssistantAiAdvice | null;
  digest: MainAiDigest | null;
  history: AssistantFollowUpTurn[];
  queueStats: { total: number; pending: number; failed: number; applied: number; rejected: number };
  signal?: AbortSignal;
}): Promise<AssistantFollowUpResult> {
  const target = resolveAssistantTarget(opts.assistantConfig, opts.activeConfig, opts.providers);
  if (!target.endpoint) throw new Error('Endpoint Asisten AI belum diisi.');
  if (!target.model) throw new Error('Model Asisten AI belum ditentukan.');

  const q = opts.queueStats;
  const lines: string[] = [
    `STATUS ANTREAN: total=${q.total}, menunggu=${q.pending}, gagal=${q.failed}, diterapkan=${q.applied}, ditolak=${q.rejected}`,
  ];

  if (opts.advice) {
    lines.push(
      '',
      'LAPORAN REVIEW TERAKHIR:',
      `- Ringkasan: ${opts.advice.workSummary}`,
      `- Dampak: ${opts.advice.impactSummary}`,
      `- Progres rencana: ${opts.advice.planProgressPct}% (${opts.advice.planProgressNote})`,
      `- Status: ${opts.advice.alignmentStatus}${
        opts.advice.hallucinationWarning ? ` — ${opts.advice.hallucinationWarning}` : ''
      }`,
      `- Langkah berikutnya: ${opts.advice.nextReason}`
    );
    if (opts.advice.items.length > 0) {
      lines.push('Verdict per file:');
      for (const it of opts.advice.items) {
        lines.push(`- #${it.order}: ${it.verdict} (risiko ${it.risk}) — ${it.tip}`);
      }
    }
  }

  if (opts.digest) {
    lines.push('', 'RINGKASAN JAWABAN AI UTAMA TERAKHIR:', opts.digest.compactText.slice(0, 900));
  }

  if (opts.itemOrder != null) {
    lines.push('', `FOKUS PERTANYAAN: item #${opts.itemOrder} — jawab langsung tentang item ini.`);
  }

  if (opts.history.length > 0) {
    lines.push('', 'RIWAYAT TANYA-JAWAB SEBELUMNYA (maks 6 giliran terakhir):');
    for (const t of opts.history) {
      lines.push(
        `${t.role === 'user' ? 'User' : 'Asisten'}: ${t.content.replace(/\s+/g, ' ').slice(0, 240)}`
      );
    }
  }

  lines.push('', `PERTANYAAN USER: ${opts.question}`);

  const systemPrompt = [
    'Anda adalah Asisten Koding (reviewer) yang menjawab pertanyaan user tentang laporan review, verdict per file, dan hasil kerja AI koding utama.',
    'Aturan WAJIB:',
    '1. Jawab dalam bahasa Indonesia, maksimal 120 kata, padat dan langsung ke inti.',
    '2. Peran Anda menjelaskan & menyarankan — JANGAN menghasilkan blok file/patch/kode besar; menulis kode adalah tugas AI koding utama.',
    '3. Jujur: bila data tidak cukup untuk menjawab, katakan apa yang perlu user periksa (mis. buka tab Diff pada file terkait).',
    '4. Jika user meminta perbaikan pada file tertentu, AKHIRI jawaban dengan SATU baris berformat:',
    '   PROMPT: <perintah singkat siap dikirim ke AI koding utama, sebutkan path file & masalahnya>',
    '   Selain untuk kasus permintaan perbaikan itu, JANGAN menulis baris PROMPT:.',
  ].join('\n');

  const result = await sendOpenRouterPayload(
    target.apiKey,
    target.endpoint,
    {
      model: target.model,
      stream: false,
      temperature: 0.3,
      max_tokens: 400,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: lines.join('\n') },
      ],
    },
    target.customHeaders,
    { onChunk: () => {}, signal: opts.signal },
    target.secretEnvName,
    target.providerId,
    45
  );

  return {
    content: result.content.trim(),
    model: result.model || target.model,
    totalTokens: result.usage?.totalTokens,
  };
}

