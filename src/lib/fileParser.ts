import type { ProposedFileEdit } from '../types';

/**
 * Mengekstrak blok file yang diusulkan AI dari respons Markdown/XML.
 * Format yang didukung:
 * 1. <file path="src/App.tsx">...</file>
 * 2. <delete path="src/Old.tsx" />
 * 3. ```tsx file="src/App.tsx" atau ```src/App.tsx
 */
export function extractProposedEdits(markdown: string): ProposedFileEdit[] {
  const edits: ProposedFileEdit[] = [];
  const seenPaths = new Map<string, number>();

  const pushOrReplace = (edit: ProposedFileEdit): void => {
    const cleanPath = edit.path.trim().replace(/^(?:\.\/|\/)+/, '');
    if (!cleanPath || cleanPath.includes('..') || cleanPath.includes('\\')) return;
    const normalized: ProposedFileEdit = { ...edit, path: cleanPath };
    const existingIdx = seenPaths.get(cleanPath);
    if (existingIdx !== undefined) {
      edits[existingIdx] = normalized;
    } else {
      seenPaths.set(cleanPath, edits.length);
      edits.push(normalized);
    }
  };

  // Format 1: <file path="...">...</file>
  const fileTagRegex = /<file\s+path=["']([^"']+)["'][^>]*>\r?\n?([\s\S]*?)\r?\n?<\/file>/gi;
  let match: RegExpExecArray | null;
  while ((match = fileTagRegex.exec(markdown)) !== null) {
    const path = match[1];
    const body = match[2];
    pushOrReplace({
      id: `edit-${Date.now()}-${edits.length}-${Math.random().toString(36).slice(2, 6)}`,
      path,
      content: body.replace(/\r\n/g, '\n'),
      action: 'upsert',
    });
  }

  // Format 2: <delete path="..." />
  const deleteTagRegex = /<delete\s+path=["']([^"']+)["']\s*\/?>/gi;
  while ((match = deleteTagRegex.exec(markdown)) !== null) {
    pushOrReplace({
      id: `del-${Date.now()}-${edits.length}-${Math.random().toString(36).slice(2, 6)}`,
      path: match[1],
      content: '',
      action: 'delete',
    });
  }

  // Format 3: ```lang path="src/foo.ts" atau ```lang file="src/foo.ts" atau ```path:src/foo.ts
  if (edits.length === 0) {
    const fenceRegex = /```([^\n`]+)\n([\s\S]*?)```/g;
    while ((match = fenceRegex.exec(markdown)) !== null) {
      const header = match[1].trim();
      const body = match[2];
      const attrMatch = header.match(/(?:file|path)=["']?([^\s"']+)["']?/i);
      const colonMatch = header.match(/^(?:[a-zA-Z0-9_+-]+:)?([\w./-]+\.[a-zA-Z0-9]+)$/);
      const candidatePath = attrMatch?.[1] || (colonMatch && colonMatch[1].includes('/') ? colonMatch[1] : undefined);
      if (candidatePath) {
        pushOrReplace({
          id: `fence-${Date.now()}-${edits.length}-${Math.random().toString(36).slice(2, 6)}`,
          path: candidatePath,
          content: body.replace(/\r\n/g, '\n').replace(/\n$/, ''),
          action: 'upsert',
        });
      }
    }
  }

  return edits;
}

/**
 * Mengekstrak permintaan baca file otomatis dari AI dalam format:
 * <read_file path="src/App.tsx" />
 */
export function extractReadFileRequests(markdown: string, validPaths: Set<string>): string[] {
  const requested: string[] = [];
  const seen = new Set<string>();
  const regex = /<read_file\s+path=["']([^"']+)["'][^>]*\/?>/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(markdown)) !== null) {
    const clean = match[1].trim().replace(/^(?:\.\/|\/)+/, '');
    if (clean && validPaths.has(clean) && !seen.has(clean)) {
      seen.add(clean);
      requested.push(clean);
    }
  }
  return requested;
}

/**
 * Mengekstrak catatan memori proyek otomatis dari tag <memory_note>...</memory_note>.
 */
export function extractMemoryNotes(markdown: string): { cleanContent: string; notes: string[] } {
  const notes: string[] = [];
  const seen = new Set<string>();
  const regex = /<memory_note>([\s\S]*?)<\/memory_note>/gi;
  const cleanContent = markdown
    .replace(regex, (_full, inner: string) => {
      const cleaned = inner.replace(/\s+/g, ' ').trim();
      if (cleaned && !seen.has(cleaned.toLowerCase())) {
        seen.add(cleaned.toLowerCase());
        notes.push(cleaned);
      }
      return '';
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { cleanContent, notes };
}

export function buildSystemPromptWithInstructions(
  basePrompt: string,
  sandboxEnabled = true,
  memoryLevel: 1 | 2 | 3 = 2
): string {
  const sandboxGuide = sandboxEnabled
    ? `

Mode Sandbox Aktif: Anda menerima daftar lengkap jalur file proyek (indeks sandbox) agar payload tetap ringan.
Jika Anda perlu membaca isi file lain yang belum dilampirkan secara penuh sebelum menjawab atau mengedit, cukup keluarkan tag berikut (boleh beberapa tag sekaligus) TANPA mengarang isi file atau membuat blok <file> terlebih dahulu:
<read_file path="path/relatif/file.ext" />
Sistem akan otomatis mengambil isi file tersebut dari workspace dan mengirimkannya kepada Anda di giliran berikutnya.`
    : '';

  const memoryGuide =
    memoryLevel === 3
      ? `

Context Memory Level 3 (Auto-Ingat) Aktif:
Jika dalam percakapan muncul keputusan arsitektur penting, aturan coding pengguna, bug yang disepakati, atau preferensi proyek yang harus diingat untuk giliran berikutnya maupun sesi baru, catat secara ringkas (1 baris per poin) dengan tag:
<memory_note>ringkasan fakta atau aturan penting</memory_note>
Jangan mengulangi poin yang sudah ada di bagian [Memori Proyek Tersimpan].`
      : '';

  return `${basePrompt.trim()}${sandboxGuide}${memoryGuide}

Saat Anda mengusulkan perubahan kode atau membuat file baru untuk repositori pengguna, bungkus setiap file menggunakan format XML berikut agar tombol "Terapkan ke Workspace" otomatis tersedia:

<file path="path/relatif/file.ext">
isi lengkap file di sini
</file>

Jika suatu file perlu dihapus, gunakan:
<delete path="path/relatif/file.ext" />

Berikan penjelasan singkat dalam bahasa Indonesia sebelum atau sesudah blok file. Pastikan isi file selalu lengkap tanpa memotong bagian penting dengan komentar "// ...existing code".`;
}

export function estimateCharCount(text: string): number {
  return text.length;
}
