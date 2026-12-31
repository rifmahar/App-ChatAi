import { sendOpenRouterPayload } from './providerClient';
import type { OpenRouterConfig, WorkspaceFile } from '../types';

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

export function findPrdFile(workspaceFiles: WorkspaceFile[]): WorkspaceFile | null {
  return (
    workspaceFiles.find((f) => !f.deleted && f.path === PRD_PATH) ??
    workspaceFiles.find((f) => !f.deleted && f.path.toLowerCase().endsWith('/prd.md')) ??
    workspaceFiles.find((f) => !f.deleted && f.path.toLowerCase() === 'prd.md') ??
    null
  );
}

export function extractPrdForContext(
  workspaceFiles: WorkspaceFile[],
  maxChars = 2600
): string {
  const prdFile = findPrdFile(workspaceFiles);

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

export function buildCompactPrdMemorySummary(title: string, prdMarkdown: string): string {
  const cleanTitle = title.trim() || 'Proyek Build';
  const excerpt = prdMarkdown
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('```') && !l.startsWith('|---'))
    .slice(0, 10)
    .join('\n');
  return `[PRD TUJUAN]\nJudul: ${cleanTitle}\nAcuan: ${PRD_PATH}\n${excerpt}`.slice(0, 1200);
}

export function buildPromptWithPrdReference(title: string, buildPrompt: string): string {
  const cleanTitle = title.trim() || 'Build Aplikasi';
  const cleanBuild = buildPrompt.trim();
  return [
    `Kerjakan build **"${cleanTitle}"** dengan mengacu pada **\`${PRD_PATH}\`** sebagai source of truth.`,
    '',
    '## Instruksi Build Utama',
    cleanBuild || 'Ikuti seluruh spesifikasi, fitur inti, dan Definition of Done yang tercantum di docs/PRD.md.',
    '',
    '## Aturan Eksekusi Berbasis PRD',
    `1. Baca dan patuhi tujuan, non-tujuan, serta Acceptance Criteria di \`${PRD_PATH}\`.`,
    '2. Gunakan `<search_code>` / `<read_file>` bila perlu memeriksa kode terkait.',
    '3. Gunakan `<patch>` untuk mengubah file yang sudah ada (>60 baris) dan `<file>` hanya untuk file baru atau file kecil.',
    '4. Tutup respons dengan ringkasan: `PRD Check: ✅/⚠️ ...` dan `Acceptance: ...`.',
  ].join('\n');
}

export function buildFallbackPrdMarkdown(params: {
  title: string;
  buildPrompt: string;
  presetLabel?: string;
  categoryLabel?: string;
}): string {
  const title = params.title.trim() || 'Proyek Baru';
  const scopeLabel = params.presetLabel || params.categoryLabel || 'Build Aplikasi';
  const rawPrompt = params.buildPrompt.trim();
  const promptLines = rawPrompt
    ? rawPrompt
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, 12)
        .map((l) => (l.startsWith('-') || /^\d+\./.test(l) ? l : `- ${l}`))
        .join('\n')
    : '- Implementasi fitur utama sesuai kebutuhan pengguna.';

  return `# PRD — ${title}

> Acuan resmi (source of truth) untuk build **${scopeLabel}**. Perbarui dokumen ini bila ada perubahan cakupan fitur.

## 1. Tujuan Produk

${title} dikembangkan untuk memenuhi kebutuhan berikut:

${promptLines}

## 2. Non-Tujuan

- Tidak menambah fitur di luar daftar cakupan MVP sebelum fitur inti selesai dan terverifikasi.
- Tidak menyimpan API key, token, atau secret di sisi frontend maupun \`localStorage\`.
- Tidak merusak alur aplikasi yang sudah berjalan sebelumnya.

## 3. Fitur Inti & Acceptance Criteria

| Fitur | Acceptance Criteria |
|---|---|
| Alur Utama (${scopeLabel}) | Berjalan tanpa error, input tervalidasi, dan menampilkan feedback jelas. |
| Antarmuka & Responsivitas | Tampilan rapi pada mobile & desktop, mendukung mode terang/gelap bila relevan. |
| Keamanan & Konfigurasi | Variabel lingkungan terdokumentasi di \`.env.example\` tanpa secret asli. |
| Penanganan Error | State kosong, loading, dan gagal tertangani dengan pesan bahasa Indonesia yang jelas. |

## 4. Arsitektur & Constraint

- Ikuti struktur folder dan konvensi kode yang sudah ada di repositori saat ini.
- Gunakan komponen modular agar mudah dirawat dan dikembangkan.
- Pastikan perintah build/start sesuai dengan \`package.json\` proyek.

## 5. Metode PRD (Wajib untuk AI saat membangun)

1. Baca \`${PRD_PATH}\` sebagai acuan utama sebelum mengubah kode.
2. Petakan setiap perubahan ke bagian **Tujuan** / **Fitur Inti**; tandai bila ada permintaan di luar scope.
3. Gunakan \`<search_code>\` terlebih dahulu untuk melacak lokasi kode, lalu \`<read_file>\` pada file relevan.
4. Utamakan **Edit Parsial** (\`<patch>\`) untuk file existing / >60 baris, dan \`<file>\` hanya untuk file baru atau rewrite kecil.
5. Tutup setiap respons perubahan dengan:
   - \`PRD Check: ✅ mendukung <tujuan/fitur> | ⚠️ <jika ada dampak di luar scope>\`
   - \`Acceptance: <kriteria yang terpenuhi>\`

## 6. Definition of Done

- Semua fitur pada bagian **Fitur Inti & Acceptance Criteria** terpenuhi.
- Tidak ada error TypeScript / lint / build.
- Tidak ada secret atau kredensial yang terekspos di sisi klien.
- Dokumentasi instalasi/build diperbarui bila ada perubahan skrip atau konfigurasi.
`;
}

export async function generatePrdDocument(params: {
  config: OpenRouterConfig;
  title: string;
  buildPrompt: string;
  presetLabel?: string;
  categoryLabel?: string;
  workspaceFiles?: WorkspaceFile[];
  signal?: AbortSignal;
}): Promise<{ markdown: string; usedAi: boolean }> {
  const { config, title, buildPrompt, presetLabel, categoryLabel, workspaceFiles = [], signal } = params;
  const cleanTitle = title.trim() || presetLabel || 'Build Aplikasi';
  const cleanPrompt = buildPrompt.trim();

  const hasAuth =
    Boolean(config.apiKey.trim()) || Boolean(config.hasSheetApiKey) || Boolean(config.secretEnvName);

  if (hasAuth) {
    const fileHints = workspaceFiles
      .filter((f) => !f.deleted)
      .slice(0, 35)
      .map((f) => `- ${f.path}`)
      .join('\n');

    const instruction = [
      'Anda adalah Product Manager & Software Architect senior.',
      `Susun dokumen **PRD.md** lengkap, ringkas, dan siap dijadikan source of truth untuk pengembangan berikut:`,
      `- **Judul PRD:** ${cleanTitle}`,
      presetLabel ? `- **Preset / Target:** ${presetLabel}${categoryLabel ? ` (${categoryLabel})` : ''}` : '',
      `- **Prompt / Kebutuhan Build dari Pengguna:**\n"""\n${cleanPrompt || 'Buat aplikasi sesuai judul PRD.'}\n"""`,
      fileHints ? `- **Daftar sebagian file proyek di sandbox saat ini:**\n${fileHints}` : '',
      '',
      'Gunakan struktur heading Markdown ini persis berurutan:',
      `# PRD — ${cleanTitle}`,
      '## 1. Tujuan Produk',
      '## 2. Non-Tujuan',
      '## 3. Fitur Inti & Acceptance Criteria (dalam tabel Markdown: Fitur | Acceptance Criteria)',
      '## 4. Arsitektur & Constraint',
      '## 5. Metode PRD (Wajib untuk AI saat membangun)',
      '## 6. Definition of Done',
      '',
      'Aturan output:',
      '1. Keluarkan HANYA isi Markdown PRD (tanpa pengantar atau penutup di luar dokumen).',
      '2. Gunakan bahasa Indonesia yang jelas, konkret, dan langsung bisa dieksekusi oleh AI developer.',
      '3. Jangan mengarang API key/secret; catat aturan keamanan tidak menyimpan secret di frontend.',
    ]
      .filter(Boolean)
      .join('\n');

    const payload = {
      model: config.model || 'google/gemini-2.5-flash',
      temperature: 0.35,
      max_tokens: 3000,
      stream: false,
      messages: [
        {
          role: 'system',
          content: 'Anda menyusun dokumen PRD.md teknis yang presisi dan langsung bisa dipakai tim developer maupun AI coding.',
        },
        { role: 'user', content: instruction },
      ],
    };

    try {
      let accumulated = '';
      const result = await sendOpenRouterPayload(
        config.apiKey.trim(),
        config.endpoint,
        payload,
        {},
        {
          onChunk: (delta) => {
            accumulated += delta;
          },
          signal,
        },
        config.secretEnvName,
        config.activeProviderId,
        90
      );
      const md = (result.content || accumulated).trim();
      // Validasi struktur ketat sesuai kontrak output: harus diawali heading
      // level-1 (# PRD ...) dan memuat minimal satu heading bagian (## ...).
      // Cek longgar seperti md.includes('#') bisa lolos oleh teks biasa yang
      // mengandung '#fff' / '#tag' dan menyimpan PRD rusak.
      const isValidPrd =
        md.length > 0 &&
        md.startsWith('#') &&
        /^#{1,2}\s/m.test(md) &&
        /\n##\s/.test(md);
      if (isValidPrd) {
        return { markdown: md, usedAi: true };
      }
    } catch {
      // Jatuh ke template terstruktur lokal jika API gagal;
      // pembatalan (abort) tetap dilempar ulang agar UI tahu proses dihentikan pengguna.
      if (signal?.aborted) {
        throw new DOMException('Proses PRD dibatalkan.', 'AbortError');
      }
    }
  }

  return {
    markdown: buildFallbackPrdMarkdown({
      title: cleanTitle,
      buildPrompt: cleanPrompt,
      presetLabel,
      categoryLabel,
    }),
    usedAi: false,
  };
}