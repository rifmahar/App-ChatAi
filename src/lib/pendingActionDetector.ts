/**
 * pendingActionDetector — mendeteksi ketika respons AI berhenti di tengah alur kerja
 * (mis. "Rencana disetujui. Saya baca dulu file xxx", "Baik. Saya lacak dulu file xxx",
 * atau menunggu konfirmasi langkah berikutnya), mengekstrak daftar file yang dimaksud AI,
 * serta menyiapkan tombol konfirmasi cepat ala Antigravity ("Oke / Next").
 */
import type { ChatMessage, WorkspaceFile } from '../types';

export interface PendingAiAction {
  kind: 'read_files' | 'trace_files' | 'approve_plan' | 'question';
  headline: string;
  targetFiles: string[];
  suggestedPrompt: string;
  buttonLabel: string;
}

const READ_INTENT_RE =
  /(?:\b(?:saya|kita|ai)\s+(?:akan\s+|ingin\s+|mau\s+|perlu\s+)?(?:membaca|baca|mengecek|cek|memeriksa|periksa|melihat|lihat|membuka|buka|mempelajari|pelajari)(?:\s+dulu|\s+terlebih\s+dahulu)?\b|\b(?:baca|cek|periksa|lihat|buka)\s+dulu\s+(?:file|kode|isi|berkas)\b|\b(?:let\s+me|i['’]?ll|i\s+will)\s+(?:read|check|inspect|open|examine)\b)/i;

const TRACE_INTENT_RE =
  /(?:\b(?:saya|kita|ai)\s+(?:akan\s+|ingin\s+|mau\s+|perlu\s+)?(?:melacak|lacak|menelusuri|telusuri|mencari|cari|menganalisis|analisis|menganalisa|analisa)(?:\s+dulu|\s+terlebih\s+dahulu)?\b|\b(?:lacak|telusuri|cari)\s+dulu\b|\b(?:let\s+me|i['’]?ll|i\s+will)\s+(?:trace|search|locate|track|investigate)\b)/i;

const PLAN_APPROVAL_RE =
  /(?:\brencana\s+disetujui\b|\brencana\s+(?:kerja|implementasi|perbaikan|eksekusi)\b|\blangkah\s+(?:pertama|berikutnya|selanjutnya)\b|\btahap\s+(?:pertama|berikutnya|selanjutnya)\b|\b(?:apakah|boleh)\s+(?:anda|kamu|saya|kita)\s+(?:setuju|ingin|lanjut)\b|\bsiap\s+(?:untuk\s+)?(?:melanjutkan|lanjut|eksekusi)\b|\bklik\s+(?:next|oke|lanjut)\b|\bplan\s+approved\b|\bshall\s+(?:i|we)\s+proceed\b|\bready\s+to\s+proceed\b)/i;

const NON_FILE_EXTENSION_SUFFIXES = new Set([
  'com',
  'org',
  'net',
  'io',
  'id',
  'dev',
  'app',
  'ai',
  'co',
  'vs',
  'eg',
  'ie',
]);

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function extractMentionedWorkspaceFiles(
  content: string,
  workspaceFiles: WorkspaceFile[]
): string[] {
  const activePaths = workspaceFiles
    .filter((f) => !f.deleted)
    .map((f) => f.path);

  if (activePaths.length === 0 || !content.trim()) {
    return [];
  }

  const hits: Array<{ path: string; index: number }> = [];
  const seen = new Set<string>();

  const pushHit = (path: string, index: number) => {
    if (seen.has(path)) return;
    seen.add(path);
    hits.push({ path, index });
  };

  // 1. Cocokkan path relatif penuh terlebih dahulu (diurutkan terpanjang agar subpath tidak salah tangkap)
  const pathsByLen = [...activePaths].sort((a, b) => b.length - a.length);
  for (const fullPath of pathsByLen) {
    const re = new RegExp(
      `(?:^|[\\s\`"'(\\[/:,])${escapeRegExp(fullPath)}(?=$|[\\s\`"')\\],.;:?!])`,
      'i'
    );
    const m = re.exec(content);
    if (m) {
      pushHit(fullPath, m.index);
    }
  }

  // 2. Cocokkan nama file dengan ekstensi (mis. "ChatPanel.tsx" -> "src/components/ChatPanel.tsx") jika unik
  const basenameMap = new Map<string, string[]>();
  const stemMap = new Map<string, string[]>();
  for (const fullPath of activePaths) {
    const fileName = fullPath.split('/').pop() || fullPath;
    const fileLower = fileName.toLowerCase();
    const list = basenameMap.get(fileLower) || [];
    list.push(fullPath);
    basenameMap.set(fileLower, list);

    const dotIdx = fileName.lastIndexOf('.');
    if (dotIdx > 0) {
      const stem = fileName.slice(0, dotIdx).toLowerCase();
      if (stem.length >= 3) {
        const stemList = stemMap.get(stem) || [];
        stemList.push(fullPath);
        stemMap.set(stem, stemList);
      }
    }
  }

  const fileTokenRe = /(?:^|[\s`"'(/:])([A-Za-z0-9_-]+\.[A-Za-z0-9]{1,10})(?=$|[\s`"'),.;:?!])/g;
  let tokMatch: RegExpExecArray | null;
  while ((tokMatch = fileTokenRe.exec(content)) !== null) {
    const token = tokMatch[1];
    const ext = token.split('.').pop()?.toLowerCase() || '';
    if (NON_FILE_EXTENSION_SUFFIXES.has(ext) || /^\d+\.\d+$/.test(token)) {
      continue;
    }
    const candidates = basenameMap.get(token.toLowerCase());
    if (!candidates || candidates.length === 0) continue;
    // Tambahkan jika unik, atau jika belum ada path penuh yang sudah masuk untuk nama file ini
    const alreadyCovered = candidates.some((c) => seen.has(c));
    if (!alreadyCovered && candidates.length === 1) {
      pushHit(candidates[0], tokMatch.index);
    }
  }

  // 3. Tangkap penyebutan tanpa ekstensi tepat setelah "file"/"berkas" (termasuk daftar "dan ...", ",")
  // serta nama berkas CamelCase/snake_case unik di workspace.
  const bareListRe = /\b(?:file|berkas)\s+([^\n.;!?]{2,120})/gi;
  let listMatch: RegExpExecArray | null;
  while ((listMatch = bareListRe.exec(content)) !== null) {
    const segment = listMatch[1];
    const words = segment.match(/[A-Za-z0-9_-]{3,50}/g) || [];
    for (const w of words) {
      const candidates = stemMap.get(w.toLowerCase());
      if (candidates && candidates.length === 1 && !seen.has(candidates[0])) {
        pushHit(candidates[0], listMatch.index);
      }
    }
  }

  const camelOrSnakeRe = /\b([A-Z][A-Za-z0-9]{2,40}|[a-z]+_[a-z0-9_]{2,40}|use[A-Z][A-Za-z0-9]{2,40})\b/g;
  let csMatch: RegExpExecArray | null;
  while ((csMatch = camelOrSnakeRe.exec(content)) !== null) {
    const candidates = stemMap.get(csMatch[1].toLowerCase());
    if (candidates && candidates.length === 1 && !seen.has(candidates[0])) {
      pushHit(candidates[0], csMatch.index);
    }
  }

  hits.sort((a, b) => a.index - b.index);
  return hits.slice(0, 6).map((h) => h.path);
}

export function detectPendingAiAction(
  msg: ChatMessage,
  workspaceFiles: WorkspaceFile[]
): PendingAiAction | null {
  if (msg.role !== 'assistant' || msg.error || msg.truncated) {
    return null;
  }
  if (msg.proposedEdits && msg.proposedEdits.length > 0) {
    return null;
  }

  const content = msg.content.trim();
  if (!content) {
    return null;
  }

  const hasReadIntent = READ_INTENT_RE.test(content);
  const hasTraceIntent = TRACE_INTENT_RE.test(content);
  const hasPlanIntent = PLAN_APPROVAL_RE.test(content);
  const endsWithQuestion = content.endsWith('?') && content.length < 1800;

  const targetFiles = extractMentionedWorkspaceFiles(content, workspaceFiles);
  const isShortFileMention = targetFiles.length > 0 && content.length < 600;

  if (!hasReadIntent && !hasTraceIntent && !hasPlanIntent && !endsWithQuestion && !isShortFileMention) {
    return null;
  }

  if (targetFiles.length > 0) {
    const isTrace = hasTraceIntent && !hasReadIntent;
    const fileLabelList = targetFiles.map((f) => `\`${f}\``).join(', ');
    const countLabel = targetFiles.length === 1 ? 'File' : `${targetFiles.length} File`;

    return {
      kind: isTrace ? 'trace_files' : 'read_files',
      headline: isTrace
        ? 'AI berhenti untuk melacak file berikut:'
        : 'AI berhenti untuk membaca file berikut:',
      targetFiles,
      buttonLabel: isTrace
        ? `Oke, Lacak ${countLabel} & Lanjut`
        : `Oke, Baca ${countLabel} & Lanjut`,
      suggestedPrompt:
        `Oke, lanjutkan. File yang Anda minta sudah saya lampirkan ke konteks: ${fileLabelList}. ` +
        'Silakan langsung baca dan kerjakan langkah berikutnya hingga tuntas (jika butuh file tambahan, langsung keluarkan tag <read_file path="..." /> atau <search_code query="..." /> pada respons yang sama tanpa berhenti menunggu konfirmasi lagi).',
    };
  }

  return {
    kind: endsWithQuestion && !hasPlanIntent ? 'question' : 'approve_plan',
    headline:
      endsWithQuestion && !hasPlanIntent
        ? 'AI menunggu konfirmasi Anda untuk melanjutkan:'
        : 'AI berhenti di tahap rencana dan siap dilanjutkan:',
    targetFiles: [],
    buttonLabel: 'Oke, Lanjutkan',
    suggestedPrompt:
      'Oke, disetujui. Silakan langsung lanjutkan langkah berikutnya dan kerjakan hingga selesai (jika perlu membaca atau melacak isi file proyek, langsung keluarkan tag <read_file path="..." /> atau <search_code query="..." /> dalam respons yang sama).',
  };
}
