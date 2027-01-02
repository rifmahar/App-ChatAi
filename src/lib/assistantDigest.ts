/**
 * assistantDigest — ekstraktor lokal (0 token) untuk memadatkan jawaban panjang
 * dari AI koding utama menjadi ringkasan inti (rangkuman, poin penting, konfirmasi,
 * dan file terkait) agar payload ke Asisten AI selalu ringan, fokus, dan tidak bertele-tele.
 */
import type {
  AssistantResponseKind,
  AssistantResponseReview,
  ChatMessage,
  WorkspaceFile,
} from '../types';
import {
  detectPendingAiAction,
  extractMentionedWorkspaceFiles,
  type PendingAiAction,
} from './pendingActionDetector';
import type { WorkPlan } from './workPlan';

export interface MainAiDigest {
  messageId: string;
  kind: AssistantResponseKind;
  headline: string;
  keyPoints: string[];
  confirmationQuestion: string;
  pendingAction: PendingAiAction | null;
  mentionedFiles: string[];
  missingFileMentions: string[];
  proposedEditCount: number;
  codeBlocksStripped: number;
  originalChars: number;
  digestChars: number;
  compactText: string;
}

const KEY_LINE_CUES =
  /(?:\b(?:rencana|langkah|tahap|ringkasan|rangkuman|kesimpulan|tujuan|masalah|penyebab|solusi|perbaikan|perubahan|dampak|risiko|catatan|penting|peringatan|konfirmasi|apakah|boleh|setuju|lanjut|berikut|akan|saya akan|selesai|summary|plan|steps?|impact|risk|note|important|warning|next|confirm|proceed)\b)/i;

const QUESTION_CUE_RE =
  /(?:\?|\b(?:apakah|boleh|mau|ingin|setuju|lanjut|konfirmasi|pilih|opsi|silakan tentukan|shall i|would you like|do you want|confirm|proceed)\b)/i;

const FILLER_PREFIX_RE =
  /^(?:baik(?:lah)?|oke|ok|siap|tentu|halo|hai|terima kasih|bagus|pertanyaan bagus|dengan senang hati|sure|great|certainly|got it)[!,.\s—-]*/i;

const MAX_COMPACT_CHARS = 1600;
const MAX_KEY_POINTS = 6;

function cleanMarkdownInline(text: string): string {
  return text
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripHeavyBlocks(raw: string): { cleaned: string; strippedCount: number } {
  let strippedCount = 0;

  let cleaned = raw.replace(
    /<(?:file|patch|edit|delete|read_file|search_code)\b[^>]*>[\s\S]*?<\/(?:file|patch|edit|delete|read_file|search_code)>/gi,
    () => {
      strippedCount++;
      return '\n';
    }
  );
  // Bersihkan tag pembuka yang mungkin terpotong di akhir
  cleaned = cleaned.replace(/<(?:file|patch|edit|delete|read_file|search_code)\b[\s\S]*$/i, () => {
    strippedCount++;
    return '\n';
  });

  // Hapus blok kode panjang ```...``` (kecuali yang sangat pendek)
  cleaned = cleaned.replace(/```[\s\S]*?```/g, (block) => {
    strippedCount++;
    const lines = block.split('\n').length;
    if (lines <= 3 && block.length <= 120) {
      return '';
    }
    return '\n';
  });

  return { cleaned, strippedCount };
}

function extractMissingFileReferences(
  cleanedText: string,
  workspaceFiles: WorkspaceFile[]
): string[] {
  const existing = new Set(workspaceFiles.filter((f) => !f.deleted).map((f) => f.path.toLowerCase()));
  const existingNames = new Set(
    workspaceFiles
      .filter((f) => !f.deleted)
      .map((f) => (f.path.split('/').pop() || f.path).toLowerCase())
  );
  const pathLikeRe = /(?:^|[\s`"'(])((?:src|app|lib|server|components|pages|hooks|utils|types|data|public)\/[A-Za-z0-9._/-]+\.[A-Za-z0-9]{1,8})(?=$|[\s`"'),.;:?!])/g;
  const missing: string[] = [];
  const seen = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = pathLikeRe.exec(cleanedText)) !== null) {
    const p = m[1].replace(/^\.?\//, '');
    const lower = p.toLowerCase();
    const base = (p.split('/').pop() || p).toLowerCase();
    if (!existing.has(lower) && !existingNames.has(base) && !seen.has(p)) {
      seen.add(p);
      missing.push(p);
    }
  }
  return missing.slice(0, 4);
}

function extractConfirmationQuestion(
  cleanedText: string,
  pendingAction: PendingAiAction | null
): string {
  const lines = cleanedText
    .split('\n')
    .map((l) => cleanMarkdownInline(l.replace(/^[-*•\d.)]+\s*/, '')))
    .filter((l) => l.length >= 12 && l.length <= 260);

  // Cari kalimat tanya paling akhir (biasanya konfirmasi sebelum menulis kode)
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 8); i--) {
    const line = lines[i];
    if (line.includes('?') || (QUESTION_CUE_RE.test(line) && /konfirmasi|setuju|lanjut|mulai|tulis|ubah|kerjakan|terapkan/i.test(line))) {
      return line.slice(0, 220);
    }
  }

  // Fallback jika kalimat tanya ada di dalam paragraf terakhir
  const sentences = cleanedText
    .split(/(?<=[.!?])\s+/)
    .map((s) => cleanMarkdownInline(s))
    .filter((s) => s.length >= 12);
  for (let i = sentences.length - 1; i >= Math.max(0, sentences.length - 5); i--) {
    if (sentences[i].endsWith('?')) {
      return sentences[i].slice(0, 220);
    }
  }

  return pendingAction ? pendingAction.headline : '';
}

function detectResponseKind(
  msg: ChatMessage,
  pendingAction: PendingAiAction | null,
  confirmationQuestion: string,
  cleanedText: string
): AssistantResponseKind {
  if (msg.error) return 'error';
  if (msg.proposedEdits && msg.proposedEdits.length > 0) return 'proposed_edits';
  if (pendingAction || confirmationQuestion) return 'confirmation';
  if (
    /(?:^\s*#{1,3}\s+.*(?:rencana|plan|langkah|tahap|arsitektur)|^\s*\d+[.)]\s+)/im.test(
      cleanedText
    )
  ) {
    return 'plan';
  }
  return 'explanation';
}

export function extractMainAiDigest(
  msg: ChatMessage,
  workspaceFiles: WorkspaceFile[]
): MainAiDigest {
  const raw = (msg.content || '').trim();
  const originalChars = raw.length;
  const proposedEditPaths = (msg.proposedEdits || []).map((e) => e.path);

  const { cleaned, strippedCount } = stripHeavyBlocks(raw);
  const pendingAction = detectPendingAiAction(msg, workspaceFiles);
  const mentionedFromText = extractMentionedWorkspaceFiles(cleaned, workspaceFiles);
  const mentionedFiles = Array.from(new Set([...proposedEditPaths, ...mentionedFromText])).slice(
    0,
    8
  );
  const missingFileMentions = extractMissingFileReferences(cleaned, workspaceFiles);
  const confirmationQuestion = extractConfirmationQuestion(cleaned, pendingAction);
  const kind = detectResponseKind(msg, pendingAction, confirmationQuestion, cleaned);

  const rawLines = cleaned
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 8 && !/^[-=_*]{3,}$/.test(l));

  // Ambil headline paling bermakna (lewati basa-basi pembuka)
  let headline = '';
  for (const line of rawLines.slice(0, 6)) {
    const plain = cleanMarkdownInline(line.replace(/^#{1,6}\s*/, '').replace(/^[-*•]\s*/, ''));
    const withoutFiller = plain.replace(FILLER_PREFIX_RE, '').trim();
    const candidate = withoutFiller.length >= 16 ? withoutFiller : plain;
    if (candidate.length >= 16) {
      headline = candidate.slice(0, 200);
      break;
    }
  }
  if (!headline) {
    if (proposedEditPaths.length > 0) {
      headline = `AI mengusulkan perubahan pada ${proposedEditPaths.length} file.`;
    } else if (confirmationQuestion) {
      headline = confirmationQuestion;
    } else {
      headline = cleanMarkdownInline(cleaned).slice(0, 180) || 'Respons kosong.';
    }
  }

  // Beri skor tiap baris untuk mengambil poin inti (bukan basa-basi berulang)
  const scored: Array<{ text: string; score: number; idx: number }> = [];
  const seenKey = new Set<string>([headline.toLowerCase().slice(0, 48)]);

  rawLines.forEach((line, idx) => {
    const isHeading = /^#{1,4}\s+/.test(line);
    const isList = /^(?:[-*•]|\d+[.)])\s+/.test(line);
    const plain = cleanMarkdownInline(line.replace(/^#{1,6}\s*/, '').replace(/^(?:[-*•]|\d+[.)])\s*/, ''));
    if (plain.length < 14 || plain.length > 260) return;

    const dedupeKey = plain.toLowerCase().slice(0, 48);
    if (seenKey.has(dedupeKey)) return;

    // Lewati baris yang sudah persis jadi pertanyaan konfirmasi
    if (confirmationQuestion && plain.toLowerCase().includes(confirmationQuestion.toLowerCase().slice(0, 36))) {
      return;
    }

    let score = 0;
    if (isHeading) score += 4;
    if (isList) score += 3;
    if (/\*\*[^*]+\*\*/.test(line)) score += 2;
    if (KEY_LINE_CUES.test(plain)) score += 3;
    if (mentionedFiles.some((f) => plain.includes(f) || plain.includes(f.split('/').pop() || f))) {
      score += 2;
    }
    if (idx === 0 || idx === rawLines.length - 1) score += 1;
    // Kurangi skor kalimat sangat umum / basa-basi
    if (/^(?:semoga membantu|jika ada pertanyaan|let me know|beritahu saya)/i.test(plain)) {
      score -= 5;
    }

    if (score >= 2) {
      seenKey.add(dedupeKey);
      scored.push({
        text: plain.length > 180 ? `${plain.slice(0, 177)}...` : plain,
        score,
        idx,
      });
    }
  });

  const keyPoints = scored
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .slice(0, MAX_KEY_POINTS)
    .sort((a, b) => a.idx - b.idx)
    .map((s) => s.text);

  // Jika teks berbentuk paragraf polos tanpa list/heading, ambil beberapa kalimat penting
  if (keyPoints.length === 0 && cleaned.trim()) {
    const sentences = cleaned
      .split(/(?<=[.!?])\s+/)
      .map((s) => cleanMarkdownInline(s))
      .filter((s) => s.length >= 22 && s.length <= 220 && s !== headline);
    for (const s of sentences) {
      if (keyPoints.length >= 4) break;
      if (KEY_LINE_CUES.test(s) || keyPoints.length < 2) {
        keyPoints.push(s);
      }
    }
  }

  const parts: string[] = [];
  parts.push(`JENIS: ${kind}`);
  parts.push(`INTI: ${headline}`);
  if (keyPoints.length > 0) {
    parts.push('POIN PENTING:');
    for (const p of keyPoints) {
      parts.push(`- ${p}`);
    }
  }
  if (confirmationQuestion) {
    parts.push(`KONFIRMASI/PERTANYAAN AI: ${confirmationQuestion}`);
  }
  if (mentionedFiles.length > 0) {
    parts.push(`FILE TERKAIT: ${mentionedFiles.join(', ')}`);
  }
  if (missingFileMentions.length > 0) {
    parts.push(`PERINGATAN FILE TIDAK DITEMUKAN DI WORKSPACE: ${missingFileMentions.join(', ')}`);
  }
  if (proposedEditPaths.length > 0) {
    parts.push(`USULAN EDIT FILE: ${proposedEditPaths.length} file (${proposedEditPaths.slice(0, 6).join(', ')})`);
  }

  let compactText = parts.join('\n');
  if (compactText.length > MAX_COMPACT_CHARS) {
    compactText = `${compactText.slice(0, MAX_COMPACT_CHARS - 3)}...`;
  }

  return {
    messageId: msg.id,
    kind,
    headline,
    keyPoints,
    confirmationQuestion,
    pendingAction,
    mentionedFiles,
    missingFileMentions,
    proposedEditCount: proposedEditPaths.length,
    codeBlocksStripped: strippedCount,
    originalChars,
    digestChars: compactText.length,
    compactText,
  };
}

/** Progres rencana kerja yang sudah dihitung (dipakai panel & kartu review). */
export interface WorkPlanProgress {
  /** Persentase tahap selesai (0-100), dibulatkan. */
  pct: number;
  /** Jumlah tahap berstatus 'done'. */
  doneCount: number;
  totalSteps: number;
  /** Label manusia, mis. "Tahap 2/4 · sedang: Wiring UI". */
  note: string;
}

/**
 * Hitung progres AKTUAL dari Work Plan (0 token). Ini menggantikan estimasi
 * hardcoded 60/25/40 yang membuat persentase "mentok" di angka tebakan.
 * Mengembalikan null bila belum ada rencana kerja yang valid.
 */
export function computeWorkPlanProgress(plan: WorkPlan | null | undefined): WorkPlanProgress | null {
  if (!plan || plan.steps.length === 0) return null;
  const totalSteps = plan.steps.length;
  const doneCount = plan.steps.filter((s) => s.status === 'done').length;
  const active = plan.steps.find((s) => s.status === 'active') || null;
  const pct = Math.round((doneCount / totalSteps) * 100);
  const note = active
    ? `Tahap ${active.no}/${totalSteps} selesai ${doneCount} · sedang: ${active.title}`
    : doneCount >= totalSteps
      ? `Seluruh ${totalSteps} tahap rencana kerja selesai.`
      : `Tahap ${doneCount}/${totalSteps} selesai · belum ada tahap yang dimulai.`;
  return { pct, doneCount, totalSteps, note };
}

/**
 * Membangun ulasan lokal (0 token) instan agar panel Asisten Koding selalu aktif
 * dan informatif bahkan sebelum/tanpa panggilan API AI.
 *
 * `workPlan` opsional: bila diberikan, progres dihitung dari status tahapan yang
 * nyata (done/total), bukan heuristik jenis jawaban.
 */
export function buildLocalResponseReview(
  digest: MainAiDigest,
  workPlan?: WorkPlan | null
): AssistantResponseReview {
  const hasMissing = digest.missingFileMentions.length > 0;
  const isConfirm = digest.kind === 'confirmation';
  const isEdits = digest.kind === 'proposed_edits';

  let verdict: AssistantResponseReview['verdict'] = 'proceed';
  let recommendation = 'Ringkasan lokal siap. Klik Analisa AI untuk pengecekan kritis & cek halu.';
  let alignmentStatus: AssistantResponseReview['alignmentStatus'] = 'on_track';
  let hallucinationWarning = '';

  if (hasMissing) {
    verdict = 'caution';
    alignmentStatus = 'partial_drift';
    hallucinationWarning = `AI menyebut path yang tidak ditemukan di workspace: ${digest.missingFileMentions.join(', ')}. Pastikan file tersebut memang baru atau cek kembali.`;
    recommendation = 'Periksa dulu nama file yang disebut AI sebelum menyetujui langkah berikutnya.';
  } else if (isConfirm) {
    verdict = 'clarify';
    recommendation = digest.pendingAction
      ? 'AI utama menunggu konfirmasi Anda sebelum menulis kode. Tinjau poin inti & file target di bawah, lalu tekan Setujui & Lanjutkan bila sudah sesuai.'
      : 'AI utama mengajukan pertanyaan/konfirmasi sebelum melanjutkan. Baca inti permintaannya sebelum membalas.';
  } else if (isEdits) {
    verdict = 'proceed';
    recommendation = `AI utama mengusulkan perubahan pada ${digest.proposedEditCount} file. Tinjau laporan perubahan & Diff sebelum menyetujui.`;
  }

  // Sumber progres: Work Plan nyata (done/total) bila ada; heuristik jenis
  // jawaban hanya fallback agar panel tidak kosong sebelum rencana dibuat.
  const planProgress = computeWorkPlanProgress(workPlan);

  return {
    sourceMessageId: digest.messageId,
    mode: 'local',
    kind: digest.kind,
    summary: digest.headline,
    confirmationPrompt: digest.confirmationQuestion,
    verdict,
    recommendation,
    alignmentStatus,
    hallucinationWarning,
    planProgressPct: planProgress
      ? planProgress.pct
      : isEdits
        ? 60
        : isConfirm
          ? 25
          : 40,
    planProgressNote: planProgress
      ? planProgress.note
      : 'Estimasi awal lokal (aktifkan/hubungkan AI Asisten untuk skor akurat).',
    suggestedReply: digest.pendingAction?.suggestedPrompt || '',
    keyPoints: digest.keyPoints,
    originalChars: digest.originalChars,
    digestChars: digest.digestChars,
    model: 'Ringkas Lokal (0 token)',
    analyzedAt: Date.now(),
  };
}
