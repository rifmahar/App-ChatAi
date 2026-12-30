import type { PatchBlock, ProposedFileEdit } from '../types';

function parsePatchBlocksFromInner(inner: string): PatchBlock[] {
  const blocks: PatchBlock[] = [];

  // Format A: <search>...</search> diikuti <replace>...</replace>
  const srRegex = /<search>\r?\n?([\s\S]*?)\r?\n?<\/search>\s*<replace>\r?\n?([\s\S]*?)\r?\n?<\/replace>/gi;
  let match: RegExpExecArray | null;
  while ((match = srRegex.exec(inner)) !== null) {
    blocks.push({
      search: match[1].replace(/\r\n/g, '\n'),
      replace: match[2].replace(/\r\n/g, '\n'),
    });
  }

  // Format B: git-style <<<<<<< SEARCH ... ======= ... >>>>>>> REPLACE di dalam <patch>
  if (blocks.length === 0) {
    const conflictRegex =
      /<<<<<<<\s*SEARCH\r?\n([\s\S]*?)\r?\n=======\r?\n([\s\S]*?)\r?\n>>>>>>>\s*REPLACE/gi;
    while ((match = conflictRegex.exec(inner)) !== null) {
      blocks.push({
        search: match[1].replace(/\r\n/g, '\n'),
        replace: match[2].replace(/\r\n/g, '\n'),
      });
    }
  }

  return blocks;
}

/**
 * Mengekstrak blok perubahan file yang diusulkan AI dari respons Markdown/XML.
 * Format yang didukung:
 * 1. <patch path="src/App.tsx"><search>...</search><replace>...</replace></patch>
 * 2. <file path="src/App.tsx">...</file>
 * 3. <delete path="src/Old.tsx" />
 * 4. ```tsx file="src/App.tsx" atau ```src/App.tsx
 */
export function extractProposedEdits(markdown: string): ProposedFileEdit[] {
  const edits: ProposedFileEdit[] = [];
  const seenPaths = new Map<string, number>();

  const pushOrMerge = (edit: ProposedFileEdit): void => {
    const cleanPath = edit.path.trim().replace(/^(?:\.\/|\/)+/, '');
    if (!cleanPath || cleanPath.includes('..') || cleanPath.includes('\\')) return;
    const normalized: ProposedFileEdit = { ...edit, path: cleanPath };
    const existingIdx = seenPaths.get(cleanPath);
    if (existingIdx !== undefined) {
      const existing = edits[existingIdx];
      if (existing.action === 'patch' && normalized.action === 'patch') {
        edits[existingIdx] = {
          ...existing,
          patches: [...(existing.patches || []), ...(normalized.patches || [])],
        };
        return;
      }
      edits[existingIdx] = normalized;
    } else {
      seenPaths.set(cleanPath, edits.length);
      edits.push(normalized);
    }
  };

  // Format 1: <patch path="...">...</patch> (edit parsial hemat token)
  const patchTagRegex = /<patch\s+path=["']([^"']+)["'][^>]*>\r?\n?([\s\S]*?)\r?\n?<\/patch>/gi;
  let match: RegExpExecArray | null;
  while ((match = patchTagRegex.exec(markdown)) !== null) {
    const path = match[1];
    const inner = match[2];
    const patches = parsePatchBlocksFromInner(inner);
    if (patches.length > 0) {
      pushOrMerge({
        id: `patch-${Date.now()}-${edits.length}-${Math.random().toString(36).slice(2, 6)}`,
        path,
        content: '',
        action: 'patch',
        patches,
      });
    }
  }

  // Format 2: <file path="...">...</file> (file baru atau tulis ulang penuh)
  const fileTagRegex = /<file\s+path=["']([^"']+)["'][^>]*>\r?\n?([\s\S]*?)\r?\n?<\/file>/gi;
  while ((match = fileTagRegex.exec(markdown)) !== null) {
    const path = match[1];
    const body = match[2];
    pushOrMerge({
      id: `edit-${Date.now()}-${edits.length}-${Math.random().toString(36).slice(2, 6)}`,
      path,
      content: body.replace(/\r\n/g, '\n'),
      action: 'upsert',
    });
  }

  // Format 3: <delete path="..." />
  const deleteTagRegex = /<delete\s+path=["']([^"']+)["']\s*\/?>/gi;
  while ((match = deleteTagRegex.exec(markdown)) !== null) {
    pushOrMerge({
      id: `del-${Date.now()}-${edits.length}-${Math.random().toString(36).slice(2, 6)}`,
      path: match[1],
      content: '',
      action: 'delete',
    });
  }

  // Format 4: ```lang path="src/foo.ts" atau ```lang file="src/foo.ts" atau ```path:src/foo.ts
  if (edits.length === 0) {
    const fenceRegex = /```([^\n`]+)\n([\s\S]*?)```/g;
    while ((match = fenceRegex.exec(markdown)) !== null) {
      const header = match[1].trim();
      const body = match[2];
      const attrMatch = header.match(/(?:file|path)=["']?([^\s"']+)["']?/i);
      const colonMatch = header.match(/^(?:[a-zA-Z0-9_+-]+:)?([\w./-]+\.[a-zA-Z0-9]+)$/);
      const candidatePath =
        attrMatch?.[1] || (colonMatch && colonMatch[1].includes('/') ? colonMatch[1] : undefined);
      if (candidatePath) {
        pushOrMerge({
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

export interface ApplyPatchResult {
  content: string;
  appliedCount: number;
  failedCount: number;
  firstError?: string;
}

/**
 * Menerapkan daftar PatchBlock (<search>/<replace>) ke isi file sumber secara aman.
 * Mendukung pencocokan persis lebih dulu, lalu fallback toleran spasi akhir baris.
 */
export function applyPatchBlocksToContent(
  originalContent: string,
  patches: PatchBlock[]
): ApplyPatchResult {
  let working = originalContent.replace(/\r\n/g, '\n');
  let appliedCount = 0;
  let failedCount = 0;
  let firstError: string | undefined;

  for (let idx = 0; idx < patches.length; idx++) {
    const patch = patches[idx];
    const searchNorm = patch.search.replace(/\r\n/g, '\n');
    const replaceNorm = patch.replace.replace(/\r\n/g, '\n');

    if (!searchNorm) {
      if (working.length === 0) {
        working = replaceNorm;
        appliedCount++;
      } else {
        failedCount++;
        if (!firstError) {
          firstError = `Blok patch #${idx + 1} memiliki bagian <search> kosong.`;
        }
      }
      continue;
    }

    // 1. Pencocokan persis (paling aman)
    const exactPos = working.indexOf(searchNorm);
    if (exactPos !== -1) {
      working =
        working.slice(0, exactPos) + replaceNorm + working.slice(exactPos + searchNorm.length);
      appliedCount++;
      continue;
    }

    // 2. Fallback: abaikan spasi/tab di ujung baris
    const workingLines = working.split('\n');
    const searchLines = searchNorm.split('\n');
    const workingTrimEnd = workingLines.map((l) => l.trimEnd());
    const searchTrimEnd = searchLines.map((l) => l.trimEnd());

    let matchedLineIdx = -1;
    if (searchTrimEnd.length > 0 && searchTrimEnd.length <= workingTrimEnd.length) {
      for (let i = 0; i <= workingTrimEnd.length - searchTrimEnd.length; i++) {
        let allMatch = true;
        for (let j = 0; j < searchTrimEnd.length; j++) {
          if (workingTrimEnd[i + j] !== searchTrimEnd[j]) {
            allMatch = false;
            break;
          }
        }
        if (allMatch) {
          matchedLineIdx = i;
          break;
        }
      }
    }

    if (matchedLineIdx !== -1) {
      const replaceLines = replaceNorm.split('\n');
      workingLines.splice(matchedLineIdx, searchLines.length, ...replaceLines);
      working = workingLines.join('\n');
      appliedCount++;
      continue;
    }

    // 3. Fallback: abaikan indentasi awal & spasi akhir per baris (jika baris unik cukup jelas)
    const workingTrimBoth = workingLines.map((l) => l.trim());
    const searchTrimBoth = searchLines.map((l) => l.trim());
    let matchedLooseIdx = -1;
    const hasNonEmptySearch = searchTrimBoth.some((l) => l.length > 0);
    if (hasNonEmptySearch && searchTrimBoth.length > 0 && searchTrimBoth.length <= workingTrimBoth.length) {
      for (let i = 0; i <= workingTrimBoth.length - searchTrimBoth.length; i++) {
        let allMatch = true;
        for (let j = 0; j < searchTrimBoth.length; j++) {
          if (workingTrimBoth[i + j] !== searchTrimBoth[j]) {
            allMatch = false;
            break;
          }
        }
        if (allMatch) {
          matchedLooseIdx = i;
          break;
        }
      }
    }

    if (matchedLooseIdx !== -1) {
      const replaceLines = replaceNorm.split('\n');
      workingLines.splice(matchedLooseIdx, searchLines.length, ...replaceLines);
      working = workingLines.join('\n');
      appliedCount++;
      continue;
    }

    failedCount++;
    if (!firstError) {
      const previewLine = searchNorm.split('\n').find((l) => l.trim())?.trim().slice(0, 60) || '';
      firstError = `Blok patch #${idx + 1} tidak ditemukan di file${previewLine ? ` ("${previewLine}...")` : ''}.`;
    }
  }

  return {
    content: working,
    appliedCount,
    failedCount,
    firstError,
  };
}

/**
 * Mendeteksi apakah output AI terpotong di tengah jalan (karena batas max_tokens atau tag belum ditutup).
 */
export function detectTruncatedOutput(content: string, finishReason?: string): boolean {
  if (finishReason === 'length' || finishReason === 'max_tokens') {
    return true;
  }
  if (!content.trim()) return false;

  const checkUnclosedPair = (openRe: RegExp, closeRe: RegExp): boolean => {
    const opens = (content.match(openRe) || []).length;
    const closes = (content.match(closeRe) || []).length;
    return opens > closes;
  };

  if (checkUnclosedPair(/<file\s+path=["'][^"']+["'][^>]*>/gi, /<\/file>/gi)) return true;
  if (checkUnclosedPair(/<patch\s+path=["'][^"']+["'][^>]*>/gi, /<\/patch>/gi)) return true;
  if (checkUnclosedPair(/<search>/gi, /<\/search>/gi)) return true;
  if (checkUnclosedPair(/<replace>/gi, /<\/replace>/gi)) return true;

  // Cek code fence markdown yang terbuka tanpa penutup
  const fenceLines = content.match(/^```/gm);
  if (fenceLines && fenceLines.length % 2 === 1) {
    return true;
  }

  return false;
}

/**
 * Menggabungkan teks hasil "Lanjutkan Respons" ke pesan sebelumnya dengan menghindari duplikasi baris sambungan.
 */
export function stitchContinuedOutput(existing: string, continuation: string): string {
  if (!existing) return continuation;
  if (!continuation) return existing;

  const maxOverlap = Math.min(350, existing.length, continuation.length);
  for (let len = maxOverlap; len >= 16; len--) {
    const suffix = existing.slice(-len);
    if (continuation.startsWith(suffix)) {
      return existing + continuation.slice(len);
    }
  }

  // Cek juga jika AI mengulang beberapa baris terakhir atau menambahkan leading newline
  const trimmedCont = continuation.replace(/^\r?\n+/, '');
  const maxOverlapTrimmed = Math.min(350, existing.length, trimmedCont.length);
  for (let len = maxOverlapTrimmed; len >= 16; len--) {
    const suffix = existing.slice(-len);
    if (trimmedCont.startsWith(suffix)) {
      return existing + trimmedCont.slice(len);
    }
  }

  return existing + continuation;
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
Jika Anda perlu membaca isi file lain yang belum dilampirkan secara penuh sebelum menjawab atau mengedit, cukup keluarkan tag berikut (boleh beberapa tag sekaligus) TANPA mengarang isi file atau membuat blok <file>/<patch> terlebih dahulu:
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

Saat mengusulkan perubahan kode ke repositori pengguna, pilih metode yang paling efisien agar tombol "Terapkan" otomatis tersedia:

1. **Edit Parsial (SANGAT DISARANKAN untuk file yang sudah ada / >60 baris)** — jauh lebih cepat dan hemat token:
<patch path="path/relatif/file.ext">
<search>
baris kode asli yang persis ada di file saat ini (sertakan 2-3 baris konteks sekitar agar unik)
</search>
<replace>
baris kode pengganti yang baru
</replace>
</patch>
Anda boleh menyertakan beberapa pasang <search>...</search><replace>...</replace> di dalam satu <patch path="..."> untuk beberapa lokasi perubahan sekaligus.

2. **File Baru atau Tulis Ulang Penuh** (gunakan hanya jika membuat file baru, file sangat kecil, atau perubahan menyeluruh):
<file path="path/relatif/file.ext">
isi lengkap file di sini
</file>

3. **Hapus File**:
<delete path="path/relatif/file.ext" />

Berikan penjelasan singkat dalam bahasa Indonesia sebelum atau sesudah blok perubahan. Pastikan bagian <search> selalu sama persis dengan kode di file sumber, dan jika memakai <file>, isinya harus lengkap tanpa memotong bagian penting dengan komentar "// ...existing code".`;
}

export function estimateCharCount(text: string): number {
  return text.length;
}
