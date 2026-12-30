import type { DiffLine, FileChangeSummary, WorkspaceFile } from '../types';

/**
 * Menghitung diff baris berbasis LCS untuk tampilan side-by-side / unified yang akurat.
 * Untuk file sangat besar, otomatis menggunakan fallback perbandingan prefix/suffix cepat.
 */
export function computeLineDiff(oldText: string, newText: string): DiffLine[] {
  const oldLines = oldText === '' ? [] : oldText.split('\n');
  const newLines = newText === '' ? [] : newText.split('\n');

  if (oldLines.length === 0 && newLines.length === 0) {
    return [];
  }

  // Optimasi prefix dan suffix yang identik
  let prefixLen = 0;
  while (
    prefixLen < oldLines.length &&
    prefixLen < newLines.length &&
    oldLines[prefixLen] === newLines[prefixLen]
  ) {
    prefixLen++;
  }

  let suffixLen = 0;
  while (
    suffixLen < oldLines.length - prefixLen &&
    suffixLen < newLines.length - prefixLen &&
    oldLines[oldLines.length - 1 - suffixLen] === newLines[newLines.length - 1 - suffixLen]
  ) {
    suffixLen++;
  }

  const result: DiffLine[] = [];

  for (let i = 0; i < prefixLen; i++) {
    result.push({
      type: 'context',
      content: oldLines[i],
      oldLineNo: i + 1,
      newLineNo: i + 1,
    });
  }

  const midOld = oldLines.slice(prefixLen, oldLines.length - suffixLen);
  const midNew = newLines.slice(prefixLen, newLines.length - suffixLen);

  // Jika bagian tengah terlalu besar (>450x450), pakai diff langsung untuk menjaga performa 60fps
  if (midOld.length * midNew.length > 200_000) {
    midOld.forEach((line, idx) => {
      result.push({
        type: 'remove',
        content: line,
        oldLineNo: prefixLen + idx + 1,
        newLineNo: null,
      });
    });
    midNew.forEach((line, idx) => {
      result.push({
        type: 'add',
        content: line,
        oldLineNo: null,
        newLineNo: prefixLen + idx + 1,
      });
    });
  } else if (midOld.length > 0 || midNew.length > 0) {
    const m = midOld.length;
    const n = midNew.length;
    const dp: Int32Array[] = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));

    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midOld[i] === midNew[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midOld[i] === midNew[j]) {
        result.push({
          type: 'context',
          content: midOld[i],
          oldLineNo: prefixLen + i + 1,
          newLineNo: prefixLen + j + 1,
        });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        result.push({
          type: 'remove',
          content: midOld[i],
          oldLineNo: prefixLen + i + 1,
          newLineNo: null,
        });
        i++;
      } else {
        result.push({
          type: 'add',
          content: midNew[j],
          oldLineNo: null,
          newLineNo: prefixLen + j + 1,
        });
        j++;
      }
    }
    while (i < m) {
      result.push({
        type: 'remove',
        content: midOld[i],
        oldLineNo: prefixLen + i + 1,
        newLineNo: null,
      });
      i++;
    }
    while (j < n) {
      result.push({
        type: 'add',
        content: midNew[j],
        oldLineNo: null,
        newLineNo: prefixLen + j + 1,
      });
      j++;
    }
  }

  const oldSuffixStart = oldLines.length - suffixLen;
  const newSuffixStart = newLines.length - suffixLen;
  for (let s = 0; s < suffixLen; s++) {
    result.push({
      type: 'context',
      content: oldLines[oldSuffixStart + s],
      oldLineNo: oldSuffixStart + s + 1,
      newLineNo: newSuffixStart + s + 1,
    });
  }

  return result;
}

export function getFileChanges(files: WorkspaceFile[]): FileChangeSummary[] {
  const summaries: FileChangeSummary[] = [];

  for (const file of files) {
    if (file.deleted) {
      if (file.baseContent !== null) {
        const deletions = file.baseContent ? file.baseContent.split('\n').length : 0;
        summaries.push({
          path: file.path,
          status: 'deleted',
          additions: 0,
          deletions,
        });
      }
      continue;
    }

    if (file.baseContent === null) {
      summaries.push({
        path: file.path,
        status: 'added',
        additions: file.content ? file.content.split('\n').length : 0,
        deletions: 0,
      });
      continue;
    }

    if (file.content !== file.baseContent) {
      const diff = computeLineDiff(file.baseContent, file.content);
      let additions = 0;
      let deletions = 0;
      for (const line of diff) {
        if (line.type === 'add') additions++;
        if (line.type === 'remove') deletions++;
      }
      summaries.push({
        path: file.path,
        status: 'modified',
        additions,
        deletions,
      });
    }
  }

  return summaries.sort((a, b) => a.path.localeCompare(b.path));
}

export function detectLanguageFromPath(filePath: string): string {
  const ext = filePath.split('.').pop()?.toLowerCase() || '';
  switch (ext) {
    case 'ts':
    case 'tsx':
      return 'TypeScript';
    case 'js':
    case 'jsx':
    case 'mjs':
    case 'cjs':
      return 'JavaScript';
    case 'json':
      return 'JSON';
    case 'css':
    case 'scss':
      return 'CSS';
    case 'html':
      return 'HTML';
    case 'md':
      return 'Markdown';
    case 'py':
      return 'Python';
    case 'go':
      return 'Go';
    case 'rs':
      return 'Rust';
    case 'yml':
    case 'yaml':
      return 'YAML';
    case 'sh':
    case 'bash':
      return 'Shell';
    case 'sql':
      return 'SQL';
    default:
      return 'Teks';
  }
}
