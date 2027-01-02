import type { FailedPatchBlockInfo, PatchBlock, ProposedFileEdit } from '../types';

function unwrapInnerCodeFence(raw: string): string {
  const normalized = raw.replace(/\r\n/g, '\n');
  const trimmed = normalized.trim();
  const fenceWrap = trimmed.match(/^(`{3,})[a-zA-Z0-9_+-]*\n([\s\S]*?)\n\1$/);
  if (fenceWrap && !fenceWrap[2].includes(fenceWrap[1])) {
    return fenceWrap[2];
  }
  return normalized;
}

function pairXmlTagBlocks(
  inner: string,
  searchNames: string[],
  replaceNames: string[]
): PatchBlock[] {
  const allNames = [...searchNames, ...replaceNames];
  const tokenRegex = new RegExp(
    `<(${allNames.join('|')})\\b[^>]*>\\r?\\n?([\\s\\S]*?)\\r?\\n?<\\/\\1>`,
    'gi'
  );
  const searchSet = new Set(searchNames.map((n) => n.toLowerCase()));
  const blocks: PatchBlock[] = [];
  let pendingSearch: string | null = null;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(inner)) !== null) {
    const tagName = match[1].toLowerCase();
    const body = match[2];
    if (searchSet.has(tagName)) {
      pendingSearch = body;
    } else if (pendingSearch !== null) {
      blocks.push({
        search: unwrapInnerCodeFence(pendingSearch),
        replace: unwrapInnerCodeFence(body),
      });
      pendingSearch = null;
    }
  }
  return blocks;
}

function extractDiffHeaderPath(
  diffText: string,
  validWorkspacePaths?: Set<string>
): string | null {
  const lines = diffText.replace(/\r\n/g, '\n').split('\n').slice(0, 12);
  for (const line of lines) {
    const m = line.match(/^(?:\+\+\+|---)\s+(?:[ab]\/)?([^\t\r\n]+?)(?:\s|$)/);
    if (!m) continue;
    const raw = m[1].trim();
    if (!raw || raw === '/dev/null') continue;
    const resolved = resolveCandidateEditPath(raw, validWorkspacePaths, false);
    if (resolved) return resolved;
  }
  return null;
}

function parseUnifiedDiffToPatches(diffText: string): PatchBlock[] {
  const normalized = diffText.replace(/\r\n/g, '\n');
  if (!/^@@\s+-\d+/m.test(normalized)) return [];

  const lines = normalized.split('\n');
  const blocks: PatchBlock[] = [];
  let inHunk = false;
  let searchLines: string[] = [];
  let replaceLines: string[] = [];
  let hasChange = false;

  const flushHunk = (): void => {
    if (!inHunk) return;
    if (hasChange && searchLines.some((l) => l.length > 0)) {
      blocks.push({
        search: searchLines.join('\n'),
        replace: replaceLines.join('\n'),
      });
    }
    inHunk = false;
    searchLines = [];
    replaceLines = [];
    hasChange = false;
  };

  for (const line of lines) {
    if (/^@@\s+-\d+/.test(line)) {
      flushHunk();
      inHunk = true;
      continue;
    }
    if (!inHunk) {
      continue;
    }
    if (/^(?:diff --git|index |--- |\+\+\+ )/.test(line)) {
      flushHunk();
      continue;
    }
    if (line.startsWith('\\ No newline at end of file')) {
      continue;
    }
    if (line.startsWith('-')) {
      searchLines.push(line.slice(1));
      hasChange = true;
    } else if (line.startsWith('+')) {
      replaceLines.push(line.slice(1));
      hasChange = true;
    } else if (line.startsWith(' ')) {
      const ctx = line.slice(1);
      searchLines.push(ctx);
      replaceLines.push(ctx);
    } else if (line === '') {
      searchLines.push('');
      replaceLines.push('');
    } else {
      flushHunk();
    }
  }
  flushHunk();
  return blocks;
}

function parsePatchBlocksFromInner(inner: string): PatchBlock[] {
  // Format A: <search ...>...</search> diikuti <replace ...>...</replace>
  const srBlocks = pairXmlTagBlocks(inner, ['search'], ['replace']);
  if (srBlocks.length > 0) return srBlocks;

  // Format B: tag alternatif (<old>/<new>, <find>/<replace>, <before>/<after>, <original>/<updated>)
  const altBlocks = pairXmlTagBlocks(
    inner,
    ['old', 'find', 'before', 'original'],
    ['new', 'replace', 'after', 'updated']
  );
  if (altBlocks.length > 0) return altBlocks;

  // Format C: git-style <<<<<<< SEARCH ... ======= ... >>>>>>> REPLACE (3–12 simbol)
  const conflictBlocks: PatchBlock[] = [];
  const conflictRegex =
    /<{3,12}\s*(?:SEARCH|ORIGINAL|OLD|BEFORE)[^\n]*\r?\n([\s\S]*?)\r?\n={3,12}[^\n]*\r?\n([\s\S]*?)\r?\n>{3,12}\s*(?:REPLACE|UPDATED|NEW|AFTER)[^\n]*/gi;
  let match: RegExpExecArray | null;
  while ((match = conflictRegex.exec(inner)) !== null) {
    conflictBlocks.push({
      search: match[1].replace(/\r\n/g, '\n'),
      replace: match[2].replace(/\r\n/g, '\n'),
    });
  }
  if (conflictBlocks.length > 0) return conflictBlocks;

  // Format D: unified diff (@@ -a,b +c,d @@)
  return parseUnifiedDiffToPatches(inner);
}

const NON_FILE_FENCE_LANGS = new Set([
  'diff',
  'patch',
  'bash',
  'sh',
  'shell',
  'zsh',
  'fish',
  'console',
  'terminal',
  'powershell',
  'ps1',
  'cmd',
  'bat',
  'output',
  'text',
  'plaintext',
  'txt',
  'log',
  'mermaid',
  'csv',
]);

const ERROR_REPORT_CONTEXT_RE =
  /(?:teks\s*`?<search>`?\s*yang\s+dicari|perubahan\s*`?<replace>`?\s*yang\s+diinginkan|yang\s+dicari\s*\(tidak\s+ditemukan\)|sebelumnya\s*\(error\)|detail\s+blok\s+patch\s+yang\s+gagal)/i;

const TEMPLATE_PLACEHOLDER_PATH_RE =
  /^(?:path\/relatif\/file\.ext|path\/to\/file\.ext|folder\/file\.ext)$/i;

const CODE_PATH_EXT_RE = /\.[a-zA-Z0-9]{1,8}$/;

function unwrapSingleCodeFence(body: string): string {
  const normalized = body.replace(/\r\n/g, '\n');
  const trimmed = normalized.trim();
  const fenceWrap = trimmed.match(/^(`{3,})[^\n`]*\n([\s\S]*?)\n\1$/);
  if (fenceWrap && !fenceWrap[2].includes(fenceWrap[1])) {
    return fenceWrap[2];
  }
  return normalized;
}

function normalizeCandidatePath(raw: string): string {
  return raw
    .trim()
    .replace(/^[`"'([{<]+/, '')
    .replace(/[`"')\]}>:;,]+$/, '')
    .replace(/^(?:\.\/|\/)+/, '');
}

function resolveCandidateEditPath(
  raw: string,
  validWorkspacePaths?: Set<string>,
  requireKnownOrSlash = false
): string | null {
  const clean = normalizeCandidatePath(raw);
  if (!clean || clean.includes('..') || clean.includes('\\') || /\s/.test(clean)) return null;
  if (!CODE_PATH_EXT_RE.test(clean)) return null;
  if (/^\d+\.\d+$/.test(clean)) return null;
  if (/^https?:/i.test(clean)) return null;
  if (TEMPLATE_PLACEHOLDER_PATH_RE.test(clean)) return null;

  if (validWorkspacePaths && validWorkspacePaths.size > 0) {
    const resolved = resolveValidWorkspacePath(clean, validWorkspacePaths);
    if (resolved) return resolved;
  }

  if (requireKnownOrSlash && !clean.includes('/')) {
    return null;
  }
  return clean;
}

function extractPathFromPrecedingLines(
  textBeforeFence: string,
  validWorkspacePaths?: Set<string>
): string | null {
  const rawLines = textBeforeFence.split('\n');
  const nonEmptyLines: string[] = [];
  for (let i = rawLines.length - 1; i >= 0 && nonEmptyLines.length < 8; i--) {
    const line = rawLines[i].trim();
    if (!line) continue;
    if (/^(?:```|~~~|<\/(?:patch|file|edit|edit_file|patch_file|write_file|create_file|update_file)>)/i.test(line)) {
      break;
    }
    nonEmptyLines.push(line);
  }
  if (nonEmptyLines.length === 0) return null;

  for (const line of nonEmptyLines) {
    if (ERROR_REPORT_CONTEXT_RE.test(line)) {
      return null;
    }

    // 1. Inline backticks: ### `src/App.tsx` atau **File:** `server.ts`
    const backtickMatches = Array.from(line.matchAll(/`([^`\s]+\.[a-zA-Z0-9]{1,8})`/g));
    for (const m of backtickMatches) {
      const resolved = resolveCandidateEditPath(m[1], validWorkspacePaths, true);
      if (resolved) return resolved;
    }

    // 2. Pola label file atau heading langsung (boleh bernomor / bullet / catatan di akhir):
    //    "### 1. src/App.tsx", "**server.ts**:", "File: src/App.tsx (Perbaikan)"
    const cleanedLine = line
      .replace(/^#{1,6}\s+/, '')
      .replace(/^(?:\d+\.|[-*•])\s+/, '')
      .trim();
    const labelMatch = cleanedLine.match(
      /^(?:\*\*|__)?(?:(?:file|berkas|path|ubah|edit|perbaiki|update|buat)\s*(?:\d+\s*)?[:\-–—]?\s*)?([\w./-]+\.[a-zA-Z0-9]{1,8})(?:\*\*|__)?(?:\s*[:\-–—(].*)?$/i
    );
    if (labelMatch) {
      const resolved = resolveCandidateEditPath(labelMatch[1], validWorkspacePaths, false);
      if (resolved) return resolved;
    }

    // 3. Token path di dalam kalimat pendek (termasuk file root yg ada di workspace, mis. server.ts)
    if (line.length <= 180) {
      const pathTokens = line.match(/\b[\w./-]+\.[a-zA-Z0-9]{1,8}\b/g) || [];
      for (const tok of pathTokens) {
        const resolved = resolveCandidateEditPath(tok, validWorkspacePaths, true);
        if (resolved) return resolved;
      }
    }
  }

  return null;
}

function extractPathFromFirstCommentLine(
  body: string,
  validWorkspacePaths?: Set<string>
): string | null {
  const lines = body.replace(/^\r?\n+/, '').split('\n').slice(0, 2);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const commentMatch = line.match(
      /^(?:\/\/|\/\*+|#|<!--)\s*(?:(?:file|path|berkas)\s*[:\-–—]?\s*)?([\w./-]+\.[a-zA-Z0-9]{1,8})(?:\s*(?:\*\/|-->|[-–—(].*))?\s*$/i
    );
    if (commentMatch) {
      const resolved = resolveCandidateEditPath(commentMatch[1], validWorkspacePaths, true);
      if (resolved) return resolved;
    }
  }
  return null;
}

function isInsideRanges(pos: number, ranges: Array<[number, number]>): boolean {
  for (const [start, end] of ranges) {
    if (pos >= start && pos < end) return true;
  }
  return false;
}

/**
 * Mengekstrak blok perubahan file yang diusulkan AI dari respons Markdown/XML.
 * Format yang didukung:
 * 1. <patch path="..."> / <edit path="..."> / <edit_file path="..."> / <patch_file path="...">
 * 2. <file path="..."> / <write_file path="..."> / <create_file path="..."> / <update_file path="...">
 * 3. <delete path="..." /> / <delete_file path="..." />
 * 4. Blok markdown ```lang path="src/..." atau heading/komentar path di atas/baris pertama kode
 * 5. Blok <<<<<<< SEARCH ... ======= ... >>>>>>> REPLACE dan unified diff (```diff)
 * 6. Blok <search>...</search><replace>...</replace> atau SEARCH/REPLACE mandiri di luar XML/fence
 */
export function extractProposedEdits(
  markdown: string,
  validWorkspacePaths?: Set<string>
): ProposedFileEdit[] {
  const edits: ProposedFileEdit[] = [];
  const seenPaths = new Map<string, number>();
  const consumedRanges: Array<[number, number]> = [];

  const pushOrMerge = (edit: ProposedFileEdit): void => {
    const cleanPath = normalizeCandidatePath(edit.path);
    if (!cleanPath || cleanPath.includes('..') || cleanPath.includes('\\')) return;
    if (TEMPLATE_PLACEHOLDER_PATH_RE.test(cleanPath)) return;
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

  const makeId = (prefix: string): string =>
    `${prefix}-${Date.now()}-${edits.length}-${Math.random().toString(36).slice(2, 6)}`;

  const attrNames = ['path', 'file', 'filepath', 'file_path', 'target', 'filename', 'name', 'src'];

  // Format 1: <patch|edit|edit_file|patch_file|replace_file|modify_file|change ...>...</...>
  const patchTagRegex =
    /<(patch|edit|edit_file|patch_file|replace_file|modify_file|change)(?:\s+([^>]*))?>\r?\n?([\s\S]*?)\r?\n?<\/\1>/gi;
  let match: RegExpExecArray | null;
  while ((match = patchTagRegex.exec(markdown)) !== null) {
    const attrStr = match[2] || '';
    const inner = match[3];
    const patches = parsePatchBlocksFromInner(inner);
    if (patches.length === 0) continue;

    const rawPath =
      parseAttrValue(attrStr, attrNames) ||
      attrStr.match(/\b(?:path|file|filepath|file_path|target|filename|name|src)\s*=\s*([^\s"'>`]+)/i)?.[1] ||
      extractDiffHeaderPath(inner, validWorkspacePaths) ||
      extractPathFromPrecedingLines(
        markdown.slice(Math.max(0, match.index - 900), match.index),
        validWorkspacePaths
      );
    if (!rawPath) continue;
    const resolved = resolveCandidateEditPath(rawPath, validWorkspacePaths, false);
    if (!resolved) continue;

    consumedRanges.push([match.index, match.index + match[0].length]);
    pushOrMerge({
      id: makeId('patch'),
      path: resolved,
      content: '',
      action: 'patch',
      patches,
    });
  }

  // Format 2: <file|write_file|create_file|update_file|new_file ...>...</...>
  const fileTagRegex =
    /<(file|write_file|create_file|update_file|new_file)(?:\s+([^>]*))?>\r?\n?([\s\S]*?)\r?\n?<\/\1>/gi;
  while ((match = fileTagRegex.exec(markdown)) !== null) {
    if (isInsideRanges(match.index, consumedRanges)) continue;
    const attrStr = match[2] || '';
    const body = match[3];
    const rawPath =
      parseAttrValue(attrStr, attrNames) ||
      attrStr.match(/\b(?:path|file|filepath|file_path|target|filename|name|src)\s*=\s*([^\s"'>`]+)/i)?.[1] ||
      extractPathFromFirstCommentLine(body, validWorkspacePaths) ||
      extractPathFromPrecedingLines(
        markdown.slice(Math.max(0, match.index - 900), match.index),
        validWorkspacePaths
      );
    if (!rawPath) continue;
    const resolved = resolveCandidateEditPath(rawPath, validWorkspacePaths, false);
    if (!resolved) continue;

    consumedRanges.push([match.index, match.index + match[0].length]);
    // Pastikan body tidak terbungkus ulang satu pasang code fence ```...```
    pushOrMerge({
      id: makeId('edit'),
      path: resolved,
      content: unwrapSingleCodeFence(body),
      action: 'upsert',
    });
  }

  // Format 3: <delete|delete_file path|file="..." />
  const deleteTagRegex = /<(?:delete|delete_file)\s+([^>]+?)\s*\/?>/gi;
  while ((match = deleteTagRegex.exec(markdown)) !== null) {
    if (isInsideRanges(match.index, consumedRanges)) continue;
    const attrStr = match[1];
    const rawPath = (
      parseAttrValue(attrStr, attrNames) ||
      attrStr.match(/\b(?:path|file|filepath|file_path|target|filename|name|src)\s*=\s*([^\s"'>`]+)/i)?.[1] ||
      ''
    ).replace(/\/+$/, '');
    if (!rawPath) continue;
    const resolved = resolveCandidateEditPath(rawPath, validWorkspacePaths, false);
    if (!resolved) continue;

    consumedRanges.push([match.index, match.index + match[0].length]);
    pushOrMerge({
      id: makeId('del'),
      path: resolved,
      content: '',
      action: 'delete',
    });
  }

  // Format 4 & 5: Code fences (mendukung 3+ backtick, unified diff, SEARCH/REPLACE mandiri,
  // header path/file=, komentar path, atau heading path hingga 8 baris di atas blok kode).
  const fenceRegex = /(`{3,})([^\n`]*)\n([\s\S]*?)\1/g;
  while ((match = fenceRegex.exec(markdown)) !== null) {
    const matchIndex = match.index;
    const matchEnd = matchIndex + match[0].length;
    if (isInsideRanges(matchIndex, consumedRanges)) continue;

    const header = match[2].trim();
    const body = match[3];
    const textBefore = markdown.slice(Math.max(0, matchIndex - 900), matchIndex);

    // Jika fence membungkus tag <patch>/<file> yang valid dan belum tertangkap di atas (mis. lupa tag penutup)
    const innerTagAttrMatch = body.match(
      /<(?:patch|edit|edit_file|patch_file|replace_file|file|write_file|create_file|update_file)\s+([^>]+)>/i
    );
    const innerXmlPath = innerTagAttrMatch
      ? parseAttrValue(innerTagAttrMatch[1], attrNames)
      : undefined;

    const langToken = header.split(/\s+/)[0]?.split(':')[0]?.toLowerCase() || '';
    const attrMatch = header.match(/(?:file|path|filepath|file_path|filename)\s*=\s*["'`]?([^\s"'`]+)["'`]?/i);
    const colonMatch = header.match(/^(?:[a-zA-Z0-9_+-]+:)?([\w./-]+\.[a-zA-Z0-9]{1,8})$/);
    const explicitSpacePath = header.match(/^[a-zA-Z0-9_+-]+\s+([\w./-]+\.[a-zA-Z0-9]{1,8})$/);

    const explicitPathRaw = innerXmlPath || attrMatch?.[1] || colonMatch?.[1] || explicitSpacePath?.[1];
    const hasExplicitHeaderPath = Boolean(explicitPathRaw);

    let candidatePath: string | null = explicitPathRaw
      ? resolveCandidateEditPath(
          explicitPathRaw,
          validWorkspacePaths,
          !attrMatch && !innerXmlPath && !colonMatch?.[1]?.includes('/')
        )
      : null;

    const patchBlocks = parsePatchBlocksFromInner(body);
    const isDiffOrPatch = langToken === 'diff' || langToken === 'patch';

    if (!candidatePath) {
      if (isDiffOrPatch) {
        candidatePath =
          extractDiffHeaderPath(body, validWorkspacePaths) ||
          extractPathFromFirstCommentLine(body, validWorkspacePaths) ||
          extractPathFromPrecedingLines(textBefore, validWorkspacePaths);
      } else {
        if (NON_FILE_FENCE_LANGS.has(langToken) && !hasExplicitHeaderPath && patchBlocks.length === 0) {
          continue;
        }
        const prevLine = textBefore
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
          .pop();
        if (prevLine && ERROR_REPORT_CONTEXT_RE.test(prevLine)) {
          continue;
        }
        candidatePath =
          extractDiffHeaderPath(body, validWorkspacePaths) ||
          extractPathFromFirstCommentLine(body, validWorkspacePaths) ||
          extractPathFromPrecedingLines(textBefore, validWorkspacePaths);
      }
    }

    if (!candidatePath) continue;

    // Jika fence berisi blok patch (<search>/<replace>, <<< SEARCH, atau unified diff),
    // selalu parsing sebagai patch & gabungkan meski file sudah pernah muncul.
    if (patchBlocks.length > 0) {
      consumedRanges.push([matchIndex, matchEnd]);
      pushOrMerge({
        id: makeId('patch'),
        path: candidatePath,
        content: '',
        action: 'patch',
        patches: patchBlocks,
      });
      continue;
    }

    // Untuk fence diff/patch tanpa hunk/SEARCH valid, jangan timpa seluruh file.
    if (isDiffOrPatch && !hasExplicitHeaderPath) {
      continue;
    }

    if (seenPaths.has(candidatePath)) continue;

    // Jika fence membungkus tag <file ...> tanpa penutup </file>, kupas wrapper XML-nya.
    const wrappedFileTagMatch = body.match(
      /^\s*<(?:file|write_file|create_file|update_file|new_file)\s+[^>]*>\r?\n?([\s\S]*?)(?:\r?\n?<\/(?:file|write_file|create_file|update_file|new_file)>\s*)?$/i
    );
    const effectiveBody = wrappedFileTagMatch ? wrappedFileTagMatch[1] : body;

    // Abaikan jika isinya sebenarnya membungkus tag <patch>/<file> mentah tanpa blok valid
    if (
      /<\/?(?:patch|edit|edit_file|patch_file|replace_file|modify_file|change|file|write_file|create_file|update_file|new_file)\b/i.test(
        effectiveBody
      )
    ) {
      continue;
    }

    // Hindari menangkap snippet contoh 1-baris sebagai pengganti file penuh
    const trimmedBody = effectiveBody.replace(/\r\n/g, '\n').replace(/\n$/, '');
    const lineCount = trimmedBody.split('\n').length;
    if (!hasExplicitHeaderPath && lineCount < 2 && trimmedBody.trim().length < 25) {
      continue;
    }
    // Abaikan snippet yang terlihat jelas berisi fragmen patch parsial tak lengkap
    if (
      !hasExplicitHeaderPath &&
      /^(?:\/\/\s*\.\.\.|\/\*\s*\.\.\.|#\s*\.\.\.)/.test(trimmedBody.trim())
    ) {
      continue;
    }

    consumedRanges.push([matchIndex, matchEnd]);
    pushOrMerge({
      id: makeId('fence'),
      path: candidatePath,
      content: trimmedBody,
      action: 'upsert',
    });
  }

  // Format 6: Blok <search>...</search><replace>...</replace> atau SEARCH/REPLACE mandiri
  // di luar tag XML dan di luar code fence.
  const standalonePatchRegex =
    /(?:<search\b[^>]*>\r?\n?[\s\S]*?\r?\n?<\/search>[\s\S]{0,160}?<replace\b[^>]*>\r?\n?[\s\S]*?\r?\n?<\/replace>|<{3,12}\s*(?:SEARCH|ORIGINAL|OLD|BEFORE)[^\n]*\r?\n[\s\S]*?\r?\n={3,12}[^\n]*\r?\n[\s\S]*?\r?\n>{3,12}\s*(?:REPLACE|UPDATED|NEW|AFTER)[^\n]*)/gi;
  while ((match = standalonePatchRegex.exec(markdown)) !== null) {
    if (isInsideRanges(match.index, consumedRanges)) continue;
    const rawBlock = match[0];
    const patches = parsePatchBlocksFromInner(rawBlock);
    if (patches.length === 0) continue;

    const textBefore = markdown.slice(Math.max(0, match.index - 900), match.index);
    const candidatePath = extractPathFromPrecedingLines(textBefore, validWorkspacePaths);
    if (!candidatePath) continue;

    consumedRanges.push([match.index, match.index + rawBlock.length]);
    pushOrMerge({
      id: makeId('patch'),
      path: candidatePath,
      content: '',
      action: 'patch',
      patches,
    });
  }

  return edits;
}

export interface ApplyPatchResult {
  content: string;
  appliedCount: number;
  failedCount: number;
  firstError?: string;
  failedBlocks: FailedPatchBlockInfo[];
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
  const failedBlocks: FailedPatchBlockInfo[] = [];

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
        const reason = `Blok patch #${idx + 1} memiliki bagian <search> kosong.`;
        failedBlocks.push({ index: idx + 1, reason, search: searchNorm, replace: replaceNorm });
        if (!firstError) {
          firstError = reason;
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
    const previewLine = searchNorm.split('\n').find((l) => l.trim())?.trim().slice(0, 60) || '';
    const reason = `Blok patch #${idx + 1} tidak ditemukan di file${previewLine ? ` ("${previewLine}...")` : ''}.`;
    failedBlocks.push({ index: idx + 1, reason, search: searchNorm, replace: replaceNorm });
    if (!firstError) {
      firstError = reason;
    }
  }

  return {
    content: working,
    appliedCount,
    failedCount,
    firstError,
    failedBlocks,
  };
}

function truncateSnippet(text: string, maxChars = 600): string {
  const clean = text.trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars)}\n... (dipotong)`;
}

/**
 * Menyusun instruksi perbaikan patch yang spesifik dan presisi untuk dikirim ulang ke AI.
 */
export function buildFixFailedPatchPrompt(
  edit: ProposedFileEdit,
  overrideFailedBlocks?: FailedPatchBlockInfo[]
): string {
  const blocks =
    overrideFailedBlocks && overrideFailedBlocks.length > 0
      ? overrideFailedBlocks
      : edit.failedBlocks || [];

  const headerLines = [
    `Patch pada file \`${edit.path}\` gagal diterapkan${
      edit.partialApplied && typeof edit.appliedPatchCount === 'number'
        ? ` (${edit.appliedPatchCount} blok sudah berhasil diterapkan, ${blocks.length || edit.failedPatchCount || 1} blok gagal).`
        : '.'
    }`,
    '',
  ];

  if (blocks.length > 0) {
    headerLines.push('Detail blok patch yang gagal:');
    for (const block of blocks) {
      headerLines.push(`\n### Blok patch #${block.index}`);
      headerLines.push(`Alasan: ${block.reason}`);
      if (block.search.trim()) {
        headerLines.push('Teks <search> yang dicari (tidak ditemukan):');
        headerLines.push('```');
        headerLines.push(truncateSnippet(block.search));
        headerLines.push('```');
      }
      if (block.replace.trim()) {
        headerLines.push('Perubahan <replace> yang diinginkan:');
        headerLines.push('```');
        headerLines.push(truncateSnippet(block.replace));
        headerLines.push('```');
      }
    }
  } else {
    headerLines.push(`Alasan gagal: ${edit.applyError || 'Blok kode tidak cocok dengan isi file saat ini.'}`);
  }

  headerLines.push(
    '',
    'Instruksi perbaikan:',
    `1. Gunakan isi terbaru file \`${edit.path}\` yang sudah dilampirkan (atau panggil \`<read_file path="${edit.path}" />\` jika perlu memastikan baris tertentu).`,
    `2. Kirim ulang HANYA blok \`<patch path="${edit.path}">\` untuk memperbaiki blok yang gagal di atas${
      edit.partialApplied ? ' (jangan ulangi blok yang sudah berhasil diterapkan)' : ''
    }.`,
    '3. Pastikan isi `<search>` sama persis dengan kode yang ada di file saat ini (termasuk indentasi dan 2–3 baris konteks di sekitar perubahan).'
  );

  return headerLines.join('\n');
}

/**
 * Menyusun satu instruksi perbaikan gabungan untuk beberapa file patch yang gagal/sebagian gagal sekaligus.
 */
export function buildFixFailedPatchesBatchPrompt(edits: ProposedFileEdit[]): string {
  const uniqueEdits = edits.filter(
    (edit, idx, arr) => arr.findIndex((x) => x.path === edit.path) === idx
  );
  if (uniqueEdits.length === 1) {
    return buildFixFailedPatchPrompt(uniqueEdits[0]);
  }

  const lines: string[] = [
    `Terdapat ${uniqueEdits.length} file perubahan yang gagal diterapkan. Tolong perbaiki semuanya sekaligus dalam satu respons:`,
    '',
  ];

  uniqueEdits.forEach((edit, idx) => {
    const blocks = edit.failedBlocks || [];
    lines.push(
      `## ${idx + 1}. File \`${edit.path}\`${
        edit.partialApplied && typeof edit.appliedPatchCount === 'number'
          ? ` (sebagian: ${edit.appliedPatchCount} sukses, ${blocks.length || edit.failedPatchCount || 1} gagal)`
          : ' (gagal diterapkan)'
      }`
    );
    if (blocks.length > 0) {
      for (const block of blocks) {
        lines.push(`- Blok #${block.index}: ${block.reason}`);
        if (block.search.trim()) {
          lines.push('  Teks <search> yang tidak ditemukan:');
          lines.push('  ```');
          lines.push(truncateSnippet(block.search, 380));
          lines.push('  ```');
        }
        if (block.replace.trim()) {
          lines.push('  Perubahan <replace> yang diinginkan:');
          lines.push('  ```');
          lines.push(truncateSnippet(block.replace, 380));
          lines.push('  ```');
        }
      }
    } else {
      lines.push(`- Alasan gagal: ${edit.applyError || 'Blok kode tidak cocok dengan isi file saat ini.'}`);
    }
    lines.push('');
  });

  lines.push(
    'Instruksi perbaikan:',
    '1. Gunakan isi terbaru setiap file di atas yang sudah dilampirkan (atau panggil `<read_file path="..." />` jika perlu memastikan baris tertentu).',
    '2. Kirim ulang `<patch path="...">` untuk SETIAP file yang gagal di atas (hanya blok yang gagal jika sebelumnya berstatus sebagian).',
    '3. Pastikan isi `<search>` sama persis dengan kode di file sumber saat ini (termasuk indentasi dan 2–3 baris konteks sekitar).'
  );

  return lines.join('\n');
}

/**
 * Mengecek apakah respons AI terlihat mengandung blok kode/perbaikan substansial
 * namun belum berhasil masuk ke panel "Perubahan file diusulkan".
 */
export function hasLikelyUnparsedFixBlock(content: string): boolean {
  if (!content || content.length < 80) return false;
  if (/<<<<<<<\s*SEARCH|<(?:patch|file|edit_file|write_file|update_file)\b/i.test(content)) {
    return true;
  }
  const fenceRegex = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  while ((m = fenceRegex.exec(content)) !== null) {
    const lang = (m[1] || '').toLowerCase();
    const body = (m[2] || '').trim();
    if (NON_FILE_FENCE_LANGS.has(lang) && lang !== 'diff' && lang !== 'patch') continue;
    if (body.split('\n').length >= 4 && body.length >= 90) {
      return true;
    }
  }
  return false;
}

export type TruncationReason =
  | 'max_tokens'
  | 'file'
  | 'patch'
  | 'search'
  | 'replace'
  | 'code_fence'
  | null;

/**
 * Mengembalikan alasan spesifik mengapa output AI dianggap terpotong, atau `null` jika lengkap.
 * Menggunakan pemindaian per baris agar literal di dalam blok `<file>` atau contoh kode tidak memicu
 * false positive, namun tetap mengenali tag penutup yang menempel di baris yang sama
 * (mis. `code</file>` atau `</replace></patch>`) dan mengabaikan tag self-closing (`<file ... />`).
 */
export function getTruncationReason(content: string, finishReason?: string): TruncationReason {
  if (finishReason === 'length' || finishReason === 'max_tokens') {
    return 'max_tokens';
  }
  if (!content.trim()) return null;

  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const openFileRe = /^\s*<file\s+path=["'][^"']+["'][^>]*>\s*$/i;
  const openFileSameLineCloseRe = /^\s*<file\s+path=["'][^"']+["'][^>]*>.*<\/file>/i;
  const closeFileRe = /<\/file>/i;
  const openPatchRe = /^\s*<patch\s+path=["'][^"']+["'][^>]*>\s*$/i;
  const openPatchSameLineCloseRe = /^\s*<patch\s+path=["'][^"']+["'][^>]*>.*<\/patch>/i;
  const closePatchRe = /<\/patch>/i;
  const selfClosingRe = /\/>\s*$/;
  const openSearchRe = /<search>/i;
  const closeSearchRe = /<\/search>/i;
  const openReplaceRe = /<replace>/i;
  const closeReplaceRe = /<\/replace>/i;
  const fenceStartRe = /^\s*```/;

  let inFile = false;
  let inPatch = false;
  let inSearch = false;
  let inReplace = false;
  let inCodeFence = false;

  for (const line of lines) {
    if (inFile) {
      if (closeFileRe.test(line)) {
        inFile = false;
      }
      continue;
    }

    if (inPatch) {
      if (openSearchRe.test(line) && !closeSearchRe.test(line)) {
        inSearch = true;
      } else if (closeSearchRe.test(line)) {
        inSearch = false;
      }
      if (openReplaceRe.test(line) && !closeReplaceRe.test(line)) {
        inReplace = true;
      } else if (closeReplaceRe.test(line)) {
        inReplace = false;
      }
      if (closePatchRe.test(line)) {
        inPatch = false;
        inSearch = false;
        inReplace = false;
      }
      continue;
    }

    if (inCodeFence) {
      if (fenceStartRe.test(line) || /```\s*$/.test(line)) {
        inCodeFence = false;
      }
      continue;
    }

    if (openFileSameLineCloseRe.test(line)) {
      continue;
    }
    if (openFileRe.test(line) && !selfClosingRe.test(line)) {
      inFile = true;
      continue;
    }
    if (openPatchSameLineCloseRe.test(line)) {
      continue;
    }
    if (openPatchRe.test(line) && !selfClosingRe.test(line)) {
      inPatch = true;
      continue;
    }
    if (fenceStartRe.test(line)) {
      const rest = line.replace(/^\s*```/, '');
      // Abaikan code fence satu baris seperti ```contoh```
      if (!/```/.test(rest)) {
        inCodeFence = true;
      }
    }
  }

  if (inReplace) return 'replace';
  if (inSearch) return 'search';
  if (inPatch) return 'patch';
  if (inFile) return 'file';
  if (inCodeFence) return 'code_fence';
  return null;
}

/**
 * Mendeteksi apakah output AI terpotong di tengah jalan (karena batas max_tokens atau tag/blok
 * tingkat-atas yang benar-benar belum ditutup).
 */
export function detectTruncatedOutput(content: string, finishReason?: string): boolean {
  return getTruncationReason(content, finishReason) !== null;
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
    const re = new RegExp(`\\b${name}\\s*=\\s*["'\`]([^"'\`]+)["'\`]`, 'i');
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
function resolveValidWorkspacePath(rawClean: string, validPaths: Set<string>): string | null {
  if (!rawClean) return null;
  if (validPaths.has(rawClean)) return rawClean;
  const lower = rawClean.toLowerCase();
  const suffix = `/${lower}`;
  let exactCiMatch: string | null = null;
  const suffixMatches: string[] = [];
  for (const p of validPaths) {
    const pLower = p.toLowerCase();
    if (pLower === lower) {
      exactCiMatch = p;
      break;
    }
    if (pLower.endsWith(suffix)) {
      suffixMatches.push(p);
    }
  }
  if (exactCiMatch) return exactCiMatch;
  if (suffixMatches.length === 1) return suffixMatches[0];
  return null;
}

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
    const stripped = rawPath.replace(/^(?:\.\/|\/)+/, '');
    const clean = resolveValidWorkspacePath(stripped, validPaths);
    if (!clean) continue;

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
Strategi terbaik mencari bug: gunakan <search_code> terlebih dahulu untuk melacak semua titik terkait, lalu gunakan <read_file> (penuh atau rentang baris) pada file yang paling relevan. Sistem akan otomatis menjalankan pencarian / mengambil isi file dan mengirimkannya di giliran berikutnya.
PENTING: Jangan berhenti hanya dengan menulis kalimat seperti "Rencana disetujui. Saya baca dulu file ..." atau "Baik. Saya lacak dulu file ..." tanpa tag alat. Jika ingin membaca/melacak file, WAJIB langsung keluarkan tag <read_file path="..." /> atau <search_code query="..." /> pada respons yang sama agar sistem langsung mengambil isinya untuk Anda.`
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
