/**
 * assistantLint — pemeriksaan statis lokal (0 token) untuk usulan edit AI
 * sebelum diterapkan ke workspace:
 * 1. Import relatif yang menunjuk file yang TIDAK ada di workspace maupun antrean usulan.
 * 2. File baru yang diimpor tapi tidak pernah dibuat/diubah di antrean.
 * 3. Duplikat nama export dalam satu usulan file penuh (upsert).
 * Plus guardrail path sensitif (server, .env, package.json, lockfile) untuk
 * konfirmasi dua lapis di UI dan penandaan [GUARDRAIL] di prompt review AI.
 *
 * Semua pemeriksaan berjalan murni di browser — tanpa panggilan API, tanpa biaya token.
 */
import type { WorkspaceFile } from '../types';
import type { TrackedProposedChange } from './changesTracker';
import { applyPatchBlocksToContent } from './fileParser';

export interface LocalLintFinding {
  order: number;
  path: string;
  severity: 'error' | 'warning';
  message: string;
}

const SENSITIVE_EXACT_PATHS = new Set([
  'package.json',
  'bun.lock',
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
]);

/** True bila path termasuk file sensitif yang wajib konfirmasi dua lapis sebelum diterapkan. */
export function isSensitivePath(path: string): boolean {
  const p = path.replace(/^\.?\//, '');
  if (SENSITIVE_EXACT_PATHS.has(p)) return true;
  if (/(^|\/)server\//i.test(p)) return true; // server, server/routes, dll.
  if (/(^|\/)\.env(\.[^/]+)?$/i.test(p)) return true; // .env, .env.localLanjutkan isi `src/lib/assistantLint.ts` dari baris terakhir:

  return false;
}

/** Label singkat untuk badge UI (mis. "Server", "Secret", "Dependencies"). */
export function sensitivePathLabel(path: string): string {
  const p = path.replace(/^\.?\//, '');
  if (/(^|\/)server\//i.test(p)) return 'Server';
  if (/(^|\/)\.env/i.test(p)) return 'Secret';
  if (p === 'package.json') return 'Dependencies';
  return 'Lockfile';
}

const REL_IMPORT_RE = /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"](\.[^'"]+)['"]/g;
const EXPORT_NAME_RE =
  /\bexport\s+(?:default\s+)?(?:const|let|var|function|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/g;

function resolveRelativeImport(fromPath: string, relSpec: string): string {
  const dirParts = fromPath.split('/').slice(0, -1);
  for (const part of relSpec.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') dirParts.pop();
    else dirParts.push(part);
  }
  return dirParts.join('/');
}

function importCandidatePaths(base: string): string[] {
  return [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.jsx`,
    `${base}.css`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
  ];
}

/** Konten file SETELAH usulan diterapkan (untuk upsert & patch yang cocok). */
function computeResultingContent(
  item: TrackedProposedChange,
  fileMap: Map<string, WorkspaceFile>
): string | null {
  if (item.edit.action === 'upsert') return item.edit.content;
  if (item.edit.action === 'patch') {
    const ws = fileMap.get(item.edit.path);
    if (!ws) return null;
    const res = applyPatchBlocksToContent(ws.content, item.edit.patches || []);
    return res.appliedCount > 0 ? res.content : null;
  }
  return null; // delete — tidak ada impor untuk diperiksa
}

const MAX_FINDINGS_PER_ITEM = 4;

/**
 * Menjalankan seluruh pemeriksaan lokal (0 token) atas antrean usulan:
 * - Impor relatif yang menunjuk file yang tidak akan ada setelah penerapan.
 * - Duplikat nama export pada usulan file penuh (upsert).
 * Path yang diimpor dianggap "akan ada" bila ada di workspace ATAU dibuat oleh
 * usulan lain dalam antrean yang sama (sehingga batch multi-file tidak salah alarm).
 */
export function runLocalAssistantLint(
  items: TrackedProposedChange[],
  workspaceFiles: WorkspaceFile[]
): LocalLintFinding[] {
  const fileMap = new Map<string, WorkspaceFile>();
  for (const f of workspaceFiles) {
    if (!f.deleted) fileMap.set(f.path, f);
  }
  const postApplyPaths = new Set<string>(fileMap.keys());
  for (const item of items) {
    if (item.edit.action === 'delete') postApplyPaths.delete(item.edit.path);
    else postApplyPaths.add(item.edit.path);
  }

  const findings: LocalLintFinding[] = [];

  for (const item of items) {
    if (item.status === 'applied' || item.status === 'rejected') continue;
    let perItemCount = 0;

    const content = computeResultingContent(item, fileMap);
    if (content) {
      // 1) Impor relatif yang menunjuk file yang tidak akan ada setelah penerapan.
      REL_IMPORT_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      const checked = new Set<string>();
      while ((m = REL_IMPORT_RE.exec(content)) !== null && perItemCount < MAX_FINDINGS_PER_ITEM) {
        const base = resolveRelativeImport(item.edit.path, m[1]);
        if (checked.has(base)) continue;
        checked.add(base);
        const exists = importCandidatePaths(base).some((c) => postApplyPaths.has(c));
        if (!exists) {
          findings.push({
            order: item.order,
            path: item.edit.path,
            severity: 'error',
            message: `Impor "${m[1]}" tidak ditemukan di workspace maupun antrean usulan (file kemungkinan lupa dibuat).`,
          });
          perItemCount++;
        }
      }

      // 2) Duplikat nama export pada usulan file penuh (upsert).
      if (item.edit.action === 'upsert' && perItemCount < MAX_FINDINGS_PER_ITEM) {
        const names = new Map<string, number>();
        EXPORT_NAME_RE.lastIndex = 0;
        let e: RegExpExecArray | null;
        while ((e = EXPORT_NAME_RE.exec(content)) !== null) {
          names.set(e[1], (names.get(e[1]) || 0) + 1);
        }
        for (const [name, count] of names) {
          if (count > 1 && perItemCount < MAX_FINDINGS_PER_ITEM) {
            findings.push({
              order: item.order,
              path: item.edit.path,
              severity: 'warning',
              message: `Export "${name}" dideklarasikan ${count}x dalam satu file — akan menyebabkan error kompilasi.`,
            });
            perItemCount++;
          }
        }
      }
    }
  }

  return findings;
}

/** True bila item punya temuan lint ber-severity "error". */
export function hasBlockingLintFinding(findings: LocalLintFinding[], order: number): boolean {
  return findings.some((f) => f.order === order && f.severity === 'error');
}

/** Bagian prompt untuk review AI — temuan lokal disisipkan agar AI memeriksanya lebih kritis. */
export function buildLintPromptSection(findings: LocalLintFinding[]): string[] {
  if (findings.length === 0) return [];
  const lines = ['TEMUAN LINT LOKAL (0 token — WAJIB dipertimbangkan dalam verdict):'];
  for (const f of findings.slice(0, 12)) {
    lines.push(`- #${f.order} ${f.path} [${f.severity.toUpperCase()}] ${f.message}`);
  }
  return lines;
}