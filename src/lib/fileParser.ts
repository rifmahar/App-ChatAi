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
 * Mendeteksi apakah output AI terpotong di tengah jalan (karena batas max_tokens atau tag/blok
 * tingkat-atas yang benar-benar belum ditutup).
 *
 * Menggunakan pemindaian per baris (line-anchored) supaya literal seperti `<search>`, `<replace>`,
 * `<file path="...">`, `<patch path="...">`, atau contoh ``` di dalam kode sumber (mis. fileParser.ts
 * atau README.md) maupun di dalam backtick inline tidak pernah memicu false positive "masih terpotong".
 */
export function detectTruncatedOutput(content: string, finishReason?: string): boolean {
  if (finishReason === 'length' || finishReason === 'max_tokens') {
    return true;
  }
  if (!content.trim()) return false;

  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const openFileRe = /^\s*<file\s+path=["'][^"']+["'][^>]*>\s*$/i;
  const closeFileRe = /^\s*<\/file>\s*$/i;
  const openPatchRe = /^\s*<patch\s+path=["'][^"']+["'][^>]*>\s*$/i;
  const closePatchRe = /^\s*<\/patch>\s*$/i;
  const openSearchRe = /^\s*<search>\s*$/i;
  const closeSearchRe = /^\s*<\/search>\s*$/i;
  const openReplaceRe = /^\s*<replace>\s*$/i;
  const closeReplaceRe = /^\s*<\/replace>\s*$/i;
  const fenceRe = /^\s*```/;

  let inFile = false;
  let inPatch = false;
  let inSearch = false;
  let inReplace = false;
  let inCodeFence = false;
  // Di dalam <file> (mis. README.md), ``` boleh saja muncul sebagai teks file;
  // kita hanya melacak code fence markdown di luar blok <file>/<patch>.
  for (const line of lines) {
    if (inFile) {
      if (closeFileRe.test(line)) {
        inFile = false;
      }
      continue;
    }

    if (inPatch) {
      if (closePatchRe.test(line)) {
        inPatch = false;
        inSearch = false;
        inReplace = false;
      } else if (openSearchRe.test(line)) {
        inSearch = true;
      } else if (closeSearchRe.test(line)) {
        inSearch = false;
      } else if (openReplaceRe.test(line)) {
        inReplace = true;
      } else if (closeReplaceRe.test(line)) {
        inReplace = false;
      }
      continue;
    }

    if (inCodeFence) {
      if (fenceRe.test(line)) {
        inCodeFence = false;
      }
      continue;
    }

    if (openFileRe.test(line)) {
      inFile = true;
      continue;
    }
    if (openPatchRe.test(line)) {
      inPatch = true;
      continue;
    }
    if (fenceRe.test(line)) {
      inCodeFence = true;
    }
  }

  return inFile || inPatch || inSearch || inReplace || inCodeFence;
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

export interface ReadFileRequest {
  path: string;
  startLine?: number;
  endLine?: number;
}

export interface SearchCodeRequest {
  query: string;
  pathPrefix?: string;
}

function parseAttrValue(attrStr: string, names: string[]): string | undefined {
  for (const name of names) {
    const re = new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, 'i');
    const m = re.exec(attrStr);
    if (m && m[1].trim()) return m[1].trim();
  }
  return undefined;
}

function parsePositiveInt(val: string | undefined): number | undefined {
  if (!val) return undefined;
  const n = Number.parseInt(val, 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/**
 * Mengekstrak permintaan baca file lengkap maupun rentang baris dari AI:
 * - <read_file path="src/App.tsx" />
 * - <read_file path="src/App.tsx" start="10" end="120" />
 * - <read_file path="src/App.tsx" lines="10-120" />
 */
export function extractReadFileRequestsDetailed(
  markdown: string,
  validPaths: Set<string>
): ReadFileRequest[] {
  const requested: ReadFileRequest[] = [];
  const seen = new Set<string>();
  const regex = /<read_file\b([^>]*?)\/?>/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(markdown)) !== null) {
    const attrs = match[1] || '';
    const rawPath = parseAttrValue(attrs, ['path', 'file']);
    if (!rawPath) continue;
    const clean = rawPath.replace(/^(?:\.\/|\/)+/, '');
    if (!clean || !validPaths.has(clean)) continue;

    let startLine = parsePositiveInt(parseAttrValue(attrs, ['start', 'start_line', 'startLine', 'from']));
    let endLine = parsePositiveInt(parseAttrValue(attrs, ['end', 'end_line', 'endLine', 'to']));

    if (!startLine && !endLine) {
      const linesAttr = parseAttrValue(attrs, ['lines', 'range']);
      const rangeMatch = linesAttr?.match(/^(\d+)\s*[-:]\s*(\d+)$/);
      if (rangeMatch) {
        startLine = parsePositiveInt(rangeMatch[1]);
        endLine = parsePositiveInt(rangeMatch[2]);
      }
    }

    if (startLine && endLine && endLine < startLine) {
      const tmp = startLine;
      startLine = endLine;
      endLine = tmp;
    }

    const key = `${clean}:${startLine ?? ''}-${endLine ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    requested.push({ path: clean, startLine, endLine });
  }
  return requested;
}

/**
 * Mengekstrak permintaan baca file otomatis (hanya path unik, kompatibel mundur).
 */
export function extractReadFileRequests(markdown: string, validPaths: Set<string>): string[] {
  return Array.from(
    new Set(extractReadFileRequestsDetailed(markdown, validPaths).map((r) => r.path))
  );
}

/**
 * Mengekstrak permintaan pencarian teks lintas file dari AI:
 * - <search_code query="handleLogin" />
 * - <search_code query="fetch(" path="src/hooks/" />
 */
export function extractSearchCodeRequests(markdown: string): SearchCodeRequest[] {
  const requested: SearchCodeRequest[] = [];
  const seen = new Set<string>();
  const regex = /<search_code\b([^>]*?)\/?>/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(markdown)) !== null) {
    const attrs = match[1] || '';
    const query = parseAttrValue(attrs, ['query', 'term', 'pattern', 'q']);
    if (!query || query.length < 2) continue;
    const rawPrefix = parseAttrValue(attrs, ['path', 'folder', 'dir', 'prefix']);
    const pathPrefix = rawPrefix ? rawPrefix.replace(/^(?:\.\/|\/)+/, '').replace(/\/+$/, '') : undefined;
    const key = `${query.toLowerCase()}@@${(pathPrefix || '').toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    requested.push({ query, pathPrefix });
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

Mode Sandbox Aktif: Anda menerima daftar lengkap jalur file proyek beserta ukuran dan jumlah barisnya (indeks sandbox) agar payload tetap ringan.
Tersedia dua alat otomatis (keluarkan tag TANPA mengarang isi file atau membuat blok <file>/<patch> terlebih dahulu):
1. **Cari kode lintas semua file proyek** (paling cepat & hemat token saat mencari bug, fungsi, import, atau pesan error):
<search_code query="kata_kunci" />
Opsional batasi folder/file: <search_code query="kata_kunci" path="src/hooks/" />
2. **Baca isi file lengkap** (atau rentang baris untuk file besar):
<read_file path="path/relatif/file.ext" />
<read_file path="path/relatif/file.ext" start="1" end="180" />
Strategi terbaik mencari bug: gunakan <search_code> terlebih dahulu untuk melacak semua titik terkait, lalu gunakan <read_file> (penuh atau rentang baris) pada file yang paling relevan. Sistem akan otomatis menjalankan pencarian / mengambil isi file dan mengirimkannya di giliran berikutnya.`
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
