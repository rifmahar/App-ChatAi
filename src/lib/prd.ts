import type { WorkspaceFile } from '../types';

export const PRD_PATH = 'docs/PRD.md';

export const PRD_COMPACT = `[PRD TUJUAN]
Tujuan: Chatbox coding multi-provider (OpenRouter default + Gemini server-side di AI Studio) dengan Sandbox Index (<search_code>/<read_file>), usulan <patch>/<file>/<delete> + tombol Terapkan, serta sinkronisasi GitHub, Google Sheets, dan Drive.
Non-tujuan: bukan SPA statis murni (Express wajib hidup), bukan IDE penuh, API key/secret tidak pernah disimpan di localStorage atau frontend.
Aturan keras: <patch> untuk file existing >60 baris dengan <search> persis + 2-3 baris konteks; <file> hanya untuk file baru/rewrite; APP_URL konsisten; dukung streaming SSE panjang; secret hanya di server/.env atau inject AI Studio.
Metode PRD: sebelum ubah kode, petakan permintaan ke docs/PRD.md; jika di luar scope, tanya/flag dulu; setiap usulan sertakan "PRD Check: ✅/⚠️ ..." dan "Acceptance: ...".`;

const PRD_PREFERRED_HEADINGS = [
  'Tujuan Produk',
  'Non-Tujuan',
  'Fitur Inti',
  'Arsitektur',
  'Metode PRD',
  'Definition of Done',
];

export function extractPrdForContext(
  workspaceFiles: WorkspaceFile[],
  maxChars = 2600
): string {
  const prdFile =
    workspaceFiles.find((f) => f.path === PRD_PATH) ??
    workspaceFiles.find((f) => f.path.endsWith('/PRD.md'));

  const raw = prdFile?.content?.trim();
  if (!raw) return PRD_COMPACT;
  if (raw.length <= maxChars) return raw;

  const picked: string[] = [];
  let inPreferred = false;

  for (const line of raw.split('\n')) {
    if (/^#{1,3}\s+/.test(line)) {
      const heading = line.replace(/^#{1,3}\s+/, '').trim().toLowerCase();
      inPreferred = PRD_PREFERRED_HEADINGS.some((h) =>
        heading.includes(h.toLowerCase())
      );
    }
    if (inPreferred) picked.push(line);
  }

  const compact = picked.join('\n').trim();
  const source = compact && compact.length <= maxChars ? compact : raw;

  return source.length <= maxChars
    ? source
    : `${source.slice(0, maxChars)}\n…[PRD dipotong; baca docs/PRD.md lengkap via <read_file>]`;
}