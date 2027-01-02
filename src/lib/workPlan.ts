/**
 * workPlan — Rencana Kerja (Work Plan Tracker, Fase 4):
 * mengekstrak tahapan kerja (Tahap/Fase/Langkah/Step/Part N) dari jawaban AI utama
 * sehingga asisten punya "ingatan rencana kerja" yang bertahan lintas giliran chat.
 * Ekstraksi utama memakai regex (0 token); fallback memakai AI bila regex tidak menemukan apa pun.
 */

export type WorkPlanStepStatus = 'pending' | 'active' | 'done';

export interface WorkPlanStep {
  no: number;
  title: string;
  status: WorkPlanStepStatus;
  /** Epoch saat tahap ini mulai dikerjakan (diisi markStepActive). */
  startedAt?: number;
  /** Epoch saat tahap ini ditandai selesai (diisi markStepDone). */
  completedAt?: number;
}

export interface WorkPlan {
  /** Kunci stabil plan = sourceMessageId — dipakai untuk dedupe popup & reset. */
  id: string;
  sourceMessageId: string;
  createdAt: number;
  steps: WorkPlanStep[];
  /** 'regex' = deteksi lokal 0 token; 'ai' = hasil ekstraksi AI (fallback). */
  source: 'regex' | 'ai';
}

/** Pola baris tahapan: "Tahap 1: judul", "**Fase 2 — judul**", "### Step 3. judul", "Part 4:" */
const STEP_LINE_RE =
  /^\s*(?:#{1,6}\s*)?(?:\*\*)?\s*(?:tahap|fase|langkah|step|part|bagian)\s*#?(\d{1,2})\s*(?::|—|–|-|\.)\s*(.+?)(?:\*\*)?\s*$/i;

const MAX_STEPS = 12;
/** Plan dianggap sah bila punya minimal 2 tahap — satu "tahap" bukan rencana kerja. */
const MIN_STEPS = 2;

/**
 * Ekstraksi rencana kerja dari teks jawaban AI utama (0 token).
 * Mengembalikan null bila tidak ditemukan cukup tahapan.
 */
export function extractWorkPlanFromText(
  text: string,
  sourceMessageId: string
): WorkPlan | null {
  if (!text) return null;
  const byNo = new Map<number, string>();
  for (const rawLine of text.split('\n')) {
    const m = STEP_LINE_RE.exec(rawLine);
    if (!m) continue;
    const no = Number.parseInt(m[1], 10);
    if (!Number.isFinite(no) || no < 1 || no > 99) continue;
    const title = m[2].replace(/[*_`#]+/g, '').trim();
    if (!title && byNo.has(no)) continue;
    if (!byNo.has(no)) byNo.set(no, title || `Tahap ${no}`);
  }
  if (byNo.size < MIN_STEPS) return null;
  const numbers = [...byNo.keys()].sort((a, b) => a - b).slice(0, MAX_STEPS);
  return {
    id: sourceMessageId,
    sourceMessageId,
    createdAt: Date.now(),
    source: 'regex',
    steps: numbers.map((no, idx) => ({
      no,
      title: byNo.get(no) || `Tahap ${no}`,
      status: idx === 0 ? 'active' : 'pending',
    })),
  };
}

/**
 * Parser jawaban fallback AI — asisten diminta menjawab baris "TAHAP N: judul".
 */
export function parseWorkPlanAiResponse(
  content: string,
  sourceMessageId: string
): WorkPlan | null {
  if (!content) return null;
  const byNo = new Map<number, string>();
  for (const rawLine of content.split('\n')) {
    const m = /^\s*(?:[-•*]\s*)?TAHAP\s*#?(\d{1,2})\s*:\s*(.+?)\s*$/i.exec(rawLine);
    if (!m) continue;
    const no = Number.parseInt(m[1], 10);
    if (!Number.isFinite(no) || no < 1 || no > 99) continue;
    if (!byNo.has(no)) byNo.set(no, m[2].trim());
  }
  if (byNo.size < MIN_STEPS) return null;
  const numbers = [...byNo.keys()].sort((a, b) => a - b).slice(0, MAX_STEPS);
  return {
    id: sourceMessageId,
    sourceMessageId,
    createdAt: Date.now(),
    source: 'ai',
    steps: numbers.map((no, idx) => ({
      no,
      title: byNo.get(no) || `Tahap ${no}`,
      status: idx === 0 ? 'active' : 'pending',
    })),
  };
}

/**
 * Perbarui status tahapan berdasarkan jumlah tahap yang dianggap selesai.
 * Tahap > doneCount: pertama menjadi 'active', sisanya 'pending'.
 */
export function applyProgressToPlan(plan: WorkPlan, doneCount: number): WorkPlan {
  const capped = Math.max(0, Math.min(plan.steps.length, Math.round(doneCount)));
  return {
    ...plan,
    steps: plan.steps.map((s, idx) => ({
      ...s,
      status: idx < capped ? 'done' : idx === capped ? 'active' : 'pending',
    })),
  };
}

export function isPlanComplete(plan: WorkPlan): boolean {
  return plan.steps.length > 0 && plan.steps.every((s) => s.status === 'done');
}

/** Tahap berikutnya yang masih pending. */
export function nextPendingStep(plan: WorkPlan): WorkPlanStep | null {
  return plan.steps.find((s) => s.status === 'pending') || null;
}

/**
 * Tahap berikutnya yang perlu dikerjakan = tahap pertama yang BELUM selesai
 * (status 'active' atau 'pending'). Berbeda dari nextPendingStep: tahap pertama
 * yang berstatus 'active' (hasil ekstraksi awal) tidak terlewati — inilah akar
 * bug popup "Mulai Tahap N" yang selalu melompat satu tahap.
 */
export function nextActionableStep(plan: WorkPlan): WorkPlanStep | null {
  return plan.steps.find((s) => s.status !== 'done') || null;
}

/**
 * Tandai `stepNo` sebagai tahap yang sedang dikerjakan (active) TANPA mencoret
 * tahap lain. Pencoretan (done) hanya boleh terjadi lewat markStepDone setelah
 * tahap benar-benar selesai dikerjakan — bukan secara paksa saat tombol diklik.
 */
export function markStepActive(plan: WorkPlan, stepNo: number): WorkPlan {
  return {
    ...plan,
    steps: plan.steps.map((s) =>
      s.no === stepNo
        ? { ...s, status: 'active' as const, startedAt: Date.now() }
        : s.status === 'done'
          ? s
          : { ...s, status: 'pending' as const }
    ),
  };
}

/** Tahap yang sedang dikerjakan (status 'active'), atau null bila plan belum dimulai. */
export function activeStep(plan: WorkPlan): WorkPlanStep | null {
  return plan.steps.find((s) => s.status === 'active') ?? null;
}

/** Tandai tahap `stepNo` selesai (done); tahap belum-done berikutnya menjadi active. */
export function markStepDone(plan: WorkPlan, stepNo: number): WorkPlan {
  const steps = plan.steps.map((s) =>
    s.no === stepNo
      ? { ...s, status: 'done' as const, completedAt: Date.now() }
      : s
  );
  const nextIdx = steps.findIndex((s) => s.status !== 'done');
  return {
    ...plan,
    steps: steps.map((s, idx) =>
      idx === nextIdx ? { ...s, status: 'active' as const } : s
    ),
  };
}