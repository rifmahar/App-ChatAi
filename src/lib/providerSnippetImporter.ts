/**
 * providerSnippetImporter.ts
 * ---------------------------------------------------------------------------
 * Parser MURNI sisi klien untuk menyalin konfigurasi provider dari cuplikan
 * dokumentasi penyedia model (biasanya hanya tersedia sebagai cURL atau SDK
 * Python) menjadi draf konfigurasi provider yang siap dipakai.
 *
 * Prinsip keamanan:
 *  - Teks cuplikan HANYA ditokenisasi & diparse sebagai string. Tidak ada
 *    child_process, eval, Function, atau eksekusi perintah apa pun.
 *  - Nilai kredensial TIDAK pernah dikembalikan dalam bentuk asli; selalu
 *    dimasking. Rekomendasi penyimpanan tetap lewat Secrets (server).
 *  - Input dibatasi ukurannya agar tidak menjadi vektor payload raksasa.
 *
 * Format yang didukung:
 *  1. cURL (bash/zsh/cmd/PowerShell, termasuk lanjutan baris \ ^ `)
 *  2. SDK Python OpenAI-compatible  -> OpenAI()/AsyncOpenAI() + .chat.completions.create()
 *  3. SDK Python Anthropic          -> Anthropic() + .messages.create()
 *  4. SDK Python Gemini             -> google.generativeai / genai.Client()
 *  5. JS/TS fetch atau axios        -> fetch(url, { method, headers, body })
 */

export type SnippetFormat =
  | 'curl'
  | 'python-openai'
  | 'python-anthropic'
  | 'python-gemini'
  | 'js-client'
  | 'unknown';

export type ResponseShape = 'openai' | 'anthropic' | 'gemini' | 'unknown';

export type AuthStyle =
  | 'bearer'
  | 'x-api-key'
  | 'x-goog-api-key'
  | 'query-key'
  | 'basic'
  | 'none'
  | 'unknown';

export interface SnippetWarning {
  level: 'info' | 'warn' | 'error';
  field?: string;
  message: string;
}

export interface SecretHeaderHit {
  name: string;
  masked: string;
}

export interface ApiKeySource {
  kind: 'env' | 'literal' | 'none';
  /** Nama variabel lingkungan bila cuplikan memakai os.environ/process.env. */
  name: string | null;
  /** Nilai ter-masked bila cuplikan memuat key literal. */
  masked: string | null;
}

export interface ProviderSnippetDraft {
  ok: boolean;
  format: SnippetFormat;
  /** Bentuk balikan API — menentukan apakah Form Builder yang ada cukup. */
  responseShape: ResponseShape;
  authStyle: AuthStyle;
  method: string;
  /** Base URL ternormalisasi (tanpa trailing slash), mis. https://api.x.ai/v1 */
  baseUrl: string;
  /** Endpoint chat lengkap hasil turunan. */
  endpoint: string;
  /** Path mentah yang terdeteksi dari cuplikan. */
  detectedPath: string;
  model: string | null;
  /** true bila model pada cuplikan hanyalah placeholder dokumentasi. */
  modelIsPlaceholder: boolean;
  /** Nilai max_tokens mentah seperti tertulis di dokumentasi (untuk info UI). */
  detectedMaxTokens: number | null;
  /** Nilai max_tokens final setelah kebijakan batas umum diterapkan. */
  maxTokens: number | null;
  /** Asal nilai max_tokens: cuplikan, hasil pemangkasan, atau default umum. */
  maxTokensSource: 'snippet' | 'clamped' | 'default' | 'none';
  temperature: number | null;
  topP: number | null;
  stream: boolean | null;
  /** Header non-rahasia yang aman dipersist ke customHeadersJson. */
  headers: Record<string, string>;
  /** Header rahasia yang terdeteksi (hanya masked) — jangan dipersist. */
  secretHeaders: SecretHeaderHit[];
  apiKeySource: ApiKeySource;
  /** Kunci query string yang tampak seperti kredensial (?key=..., ?api-key=...). */
  querySecretKeys: string[];
  /** Kerangka body ternormalisasi (placeholder sudah diganti tanda kurung sulung). */
  bodyTemplate: Record<string, unknown> | null;
  /** true bila skema OpenAI -> bisa langsung memakai mode Form Builder. */
  compatibleWithFormBuilder: boolean;
  warnings: SnippetWarning[];
  notes: string[];
}

export const MAX_SNIPPET_LENGTH = 64_000;

/**
 * Kebijakan Max Tokens.
 * Angka pada dokumentasi penyedia (mis. max_tokens=512 di quickstart) hampir
 * selalu contoh demo, bukan batas produksi. Karena itu nilai dari cuplikan
 * hanya diterima bila berada dalam rentang wajar; di luar rentang diganti
 * dengan batas umum yang aman dipakai lintas penyedia.
 */
export const DEFAULT_MAX_TOKENS = 4096;
export const MIN_USABLE_MAX_TOKENS = 1024;
export const SAFE_MAX_TOKENS_CEILING = 16384;

const SECRET_NAME_PATTERN = /(api[-_]?key|apikey|token|secret|authorization|auth|password|credential)/i;

const HEADER_NAMES_TO_DROP = new Set([
  'host',
  'content-length',
  'connection',
  'accept-encoding',
  'transfer-encoding',
  'user-agent',
  'te',
  'trailer',
  'upgrade',
]);

const IGNORED_CURL_FLAGS = new Set([
  '-s', '-S', '--silent',
  '-L', '--location',
  '-k', '--insecure',
  '-i', '--include',
  '-v', '--verbose',
  '-N', '--no-buffer',
  '-f', '--fail',
  '--compressed',
  '--raw',
  '-o', '--output',
  '--retry',
  '--max-time',
  '--connect-timeout',
  '--tlsv1.2',
  '--http1.1',
  '--http2',
  '-g', '--globoff',
]);

const OPENAI_BODY_KEYS = new Set([
  'model',
  'messages',
  'max_tokens',
  'max_completion_tokens',
  'temperature',
  'top_p',
  'stream',
  'stop',
  'n',
  'seed',
  'presence_penalty',
  'frequency_penalty',
  'response_format',
  'tools',
  'tool_choice',
  'stream_options',
  'reasoning_effort',
]);

const ANTHROPIC_ONLY_KEYS = new Set(['system', 'max_tokens']);

/* ------------------------------------------------------------------ */
/* Utilitas umum                                                       */
/* ------------------------------------------------------------------ */

export function maskSecret(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 10) return `${trimmed.slice(0, 2)}••••`;
  return `${trimmed.slice(0, 6)}••••${trimmed.slice(-4)}`;
}

function looksLikeSecretValue(value: string): boolean {
  const v = value.trim();
  if (!v || v.length < 8) return false;
  if (/^\{\{|\{%|\$\{|<|\.\.\./i.test(v)) return false; // placeholder, bukan key asli
  if (/^(sk|pk|rk|ak)-[A-Za-z0-9_-]{8,}$/.test(v)) return true;
  if (/^AIza[A-Za-z0-9_-]{20,}$/.test(v)) return true;
  if (/^Bearer\s+\S{12,}$/i.test(v)) return true;
  if (/^[A-Za-z0-9_-]{24,}$/.test(v) && /[0-9]/.test(v) && /[A-Za-z]/.test(v)) return true;
  return false;
}

const PLACEHOLDER_MODEL_PATTERNS = [
  /^your[_-]?/i,
  /^(model[-_]?id|model[-_]?name|model|xxx+|todo|changeme|example|sample|isi[-_ ]?sendiri)$/i,
  /^[<{[].*[>}]\]?$/,
  /\.\.\./,
];

/** Mendeteksi nilai model bawaan dokumentasi seperti "YOUR_MODEL_ID" atau "<model-name>". */
export function isPlaceholderModelId(value: string | null): boolean {
  if (!value) return true;
  const v = value.trim().replace(/^models\//i, '');
  if (!v) return true;
  return PLACEHOLDER_MODEL_PATTERNS.some((pattern) => pattern.test(v));
}

export interface MaxTokensResolution {
  value: number;
  source: 'snippet' | 'clamped' | 'default' | 'none';
  note: string | null;
}

/** Menerapkan kebijakan batas umum pada nilai max_tokens dari cuplikan dokumentasi. */
export function resolveMaxTokens(rawDetected: unknown): MaxTokensResolution {
  const numeric = typeof rawDetected === 'number' ? rawDetected : Number.NaN;

  if (!Number.isFinite(numeric) || numeric <= 0) {
    return { value: DEFAULT_MAX_TOKENS, source: 'default', note: null };
  }

  const rounded = Math.round(numeric);

  if (rounded < MIN_USABLE_MAX_TOKENS) {
    return {
      value: DEFAULT_MAX_TOKENS,
      source: 'default',
      note: `Contoh max_tokens=${rounded} pada dokumentasi terlalu kecil untuk dipakai langsung, diganti ${DEFAULT_MAX_TOKENS}. Turunkan manual bila jawaban Anda memang singkat.`,
    };
  }

  if (rounded > SAFE_MAX_TOKENS_CEILING) {
    return {
      value: SAFE_MAX_TOKENS_CEILING,
      source: 'clamped',
      note: `max_tokens=${rounded} melebihi batas aman ${SAFE_MAX_TOKENS_CEILING}, dipangkas agar biaya dan konteks tetap terkendali.`,
    };
  }

  return { value: rounded, source: 'snippet', note: null };
}

function normalizeBaseUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/\/+$/, '');
}

function isPrivateHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80')) return true;
  return false;
}

/* ------------------------------------------------------------------ */
/* Tokenizer shell (untuk cURL)                                        */
/* ------------------------------------------------------------------ */

function tokenizeShell(input: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let started = false;
  let i = 0;

  while (i < input.length) {
    const ch = input[i];

    // Backslash: gabung baris (\ + newline) atau escape karakter berikutnya.
    if (ch === '\\') {
      const next = input[i + 1];
      if (next === '\n' || next === '\r') {
        i += 2;
        continue;
      }
      if (next === undefined) {
        current += '\\';
        i += 1;
        started = true;
        continue;
      }
      current += next;
      i += 2;
      started = true;
      continue;
    }

    // Single quote: literal penuh.
    if (ch === "'") {
      i += 1;
      started = true;
      while (i < input.length && input[i] !== "'") {
        current += input[i];
        i += 1;
      }
      i += 1;
      continue;
    }

    // Double quote: escape terbatas ala POSIX.
    if (ch === '"') {
      i += 1;
      started = true;
      while (i < input.length && input[i] !== '"') {
        const c = input[i];
        if (c === '\\' && ['"', '\\', '$', '`', '\n'].includes(input[i + 1])) {
          current += input[i + 1];
          i += 2;
          continue;
        }
        current += c;
        i += 1;
      }
      i += 1;
      continue;
    }

    // Pemisah whitespace.
    if (/\s/.test(ch)) {
      if (started) {
        tokens.push(current);
        current = '';
        started = false;
      }
      i += 1;
      continue;
    }

    current += ch;
    i += 1;
    started = true;
  }

  if (started) tokens.push(current);
  return tokens;
}

/* ------------------------------------------------------------------ */
/* Utilitas parsing Python / JS                                        */
/* ------------------------------------------------------------------ */

function findClosingParen(text: string, startIndex: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = startIndex; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '#') {
      while (i < text.length && text[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      depth += 1;
      continue;
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
      continue;
    }
  }
  return -1;
}

function findCall(text: string, pattern: RegExp): { args: string; matched: string } | null {
  const match = pattern.exec(text);
  if (!match) return null;
  const start = match.index + match[0].length;
  const end = findClosingParen(text, start);
  if (end < start) return null;
  return { args: text.slice(start, end), matched: match[0] };
}

function splitTopLevelArgs(source: string): string[] {
  const parts: string[] = [];
  let current = '';
  let depth = 0;
  let quote: string | null = null;

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      current += ch;
      if (ch === '\\' && i + 1 < source.length) {
        current += source[i + 1];
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '#' && depth === 0) {
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      depth += 1;
      current += ch;
      continue;
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      depth -= 1;
      current += ch;
      continue;
    }
    if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += ch;
  }

  if (current.trim()) parts.push(current);
  return parts.map((p) => p.trim()).filter((p) => p.length > 0);
}

function parseKeywordArg(arg: string): { key: string; value: string } | null {
  let depth = 0;
  let quote: string | null = null;

  for (let i = 0; i < arg.length; i += 1) {
    const ch = arg[i];
    if (quote) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if ('([{'.includes(ch)) {
      depth += 1;
      continue;
    }
    if (')]}' .includes(ch)) {
      depth -= 1;
      continue;
    }
    if (
      ch === '=' &&
      depth === 0 &&
      arg[i + 1] !== '=' &&
      arg[i - 1] !== '!' &&
      arg[i - 1] !== '<' &&
      arg[i - 1] !== '>' &&
      arg[i - 1] !== '='
    ) {
      const key = arg.slice(0, i).trim();
      const value = arg.slice(i + 1).trim();
      if (/^[A-Za-z_][\w]*$/.test(key)) return { key, value };
      return null;
    }
  }
  return null;
}

function collectKeywords(args: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const part of splitTopLevelArgs(args)) {
    const parsed = parseKeywordArg(part);
    if (parsed) map.set(parsed.key, parsed.value);
  }
  return map;
}

function unquoteString(raw: string): string {
  const v = raw.trim();
  const tripleDouble = /^f?"""([\s\S]*?)"""$/.exec(v);
  if (tripleDouble) return tripleDouble[1];
  const tripleSingle = /^f?'''([\s\S]*?)'''$/.exec(v);
  if (tripleSingle) return tripleSingle[1];
  const double = /^f?"((?:\\.|[^"\\])*)"$/.exec(v);
  if (double) return double[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  const single = /^f?'((?:\\.|[^'\\])*)'$/.exec(v);
  if (single) return single[1].replace(/\\'/g, "'").replace(/\\\\/g, '\\');
  return v;
}

function jsonishFromPythonLiteral(raw: string): unknown {
  const v = raw.trim();
  if (!v) return null;
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if (/^(True|true)$/i.test(v)) return true;
  if (/^(False|false)$/i.test(v)) return false;
  if (/^(None|null)$/i.test(v)) return null;
  if (v.startsWith('"') || v.startsWith("'")) return unquoteString(v);
  if (v.startsWith('[') || v.startsWith('{')) {
    const converted = v
      .replace(/'/g, '"')
      .replace(/\bTrue\b/g, 'true')
      .replace(/\bFalse\b/g, 'false')
      .replace(/\bNone\b/g, 'null')
      .replace(/,\s*([}\]])/g, '$1');
    try {
      return JSON.parse(converted);
    } catch {
      return null;
    }
  }
  return unquoteString(v);
}

function extractEnvVarName(raw: string): string | null {
  const patterns = [
    /os\.environ\s*\[\s*['"]([^'"]+)['"]\s*\]/,
    /os\.environ\.get\s*\(\s*['"]([^'"]+)['"]/ ,
    /os\.getenv\s*\(\s*['"]([^'"]+)['"]/,
    /process\.env\.([A-Z0-9_]+)/i,
    /process\.env\s*\[\s*['"]([^'"]+)['"]\s*\]/,
    /\{\{\s*([A-Z0-9_]+)\s*\}\}/,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(raw);
    if (match) return match[1];
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Parser cURL                                                         */
/* ------------------------------------------------------------------ */

function parseCurlSnippet(
  text: string,
  ctx: { draft: ProviderSnippetDraft; push: (w: SnippetWarning) => void }
): void {
  const body = text.replace(/^\s*(?:\\n)*\s*/, '').replace(/\bset\s+-[a-z]+\b/gi, '');
  const tokens = tokenizeShell(body);
  const curlIndex = tokens.findIndex((t) => t === 'curl' || t.endsWith('/curl'));
  const args = curlIndex >= 0 ? tokens.slice(curlIndex + 1) : tokens;

  let method = 'POST';
  let url = '';
  const headers: Record<string, string> = {};
  const dataChunks: string[] = [];

  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];

    if (token === '-X' || token === '--request') {
      method = (args[i + 1] || 'POST').toUpperCase();
      i += 1;
      continue;
    }
    if (token === '-H' || token === '--header') {
      const rawHeader = args[i + 1] || '';
      i += 1;
      const sep = rawHeader.indexOf(':');
      if (sep > 0) {
        const name = rawHeader.slice(0, sep).trim();
        const value = rawHeader.slice(sep + 1).trim();
        if (name) headers[name] = value;
      }
      continue;
    }
    if (
      token === '-d' ||
      token === '--data' ||
      token === '--data-raw' ||
      token === '--data-binary' ||
      token === '--data-urlencode' ||
      token === '-F' ||
      token === '--form'
    ) {
      const value = args[i + 1] ?? '';
      i += 1;
      if (value.startsWith('@')) {
        ctx.push({
          level: 'warn',
          field: 'body',
          message: `Body dibaca dari berkas (${value}). Salin isi JSON-nya secara manual ke kotak di atas.`,
        });
        continue;
      }
      dataChunks.push(value);
      continue;
    }
    if (token === '-b' || token === '--cookie') {
      headers['Cookie'] = args[i + 1] ?? '';
      i += 1;
      continue;
    }
    if (token === '-u' || token === '--user') {
      headers['Authorization'] = `Basic ${args[i + 1] ?? ''}`;
      i += 1;
      continue;
    }
    if (token === '--url') {
      url = args[i + 1] ?? '';
      i += 1;
      continue;
    }
    if (token.startsWith('-')) {
      const flagBase = token.split('=')[0];
      if (!IGNORED_CURL_FLAGS.has(flagBase)) {
        ctx.push({ level: 'info', message: `Flag dilewati: ${token}` });
      }
      continue;
    }
    if (!url && /^https?:\/\//i.test(token)) url = token;
  }

  if (!url) {
    ctx.push({ level: 'error', message: 'URL tidak ditemukan pada cuplikan cURL.' });
    return;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    ctx.push({ level: 'error', message: `URL tidak valid: ${url}` });
    return;
  }

  ctx.draft.method = method;
  ctx.draft.detectedPath = parsedUrl.pathname;
  ctx.draft.baseUrl = normalizeBaseUrl(`${parsedUrl.origin}${parsedUrl.pathname}`);

  // Kredensial di header
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (HEADER_NAMES_TO_DROP.has(lower)) continue;
    if (SECRET_NAME_PATTERN.test(lower) || looksLikeSecretValue(value)) {
      ctx.draft.secretHeaders.push({ name, masked: maskSecret(value) });
      if (lower === 'authorization') ctx.draft.authStyle = value.toLowerCase().startsWith('basic') ? 'basic' : 'bearer';
      else if (lower === 'x-api-key') ctx.draft.authStyle = 'x-api-key';
      else if (lower === 'x-goog-api-key') ctx.draft.authStyle = 'x-goog-api-key';
      continue;
    }
    ctx.draft.headers[name] = value;
  }

  // Kredensial di query string
  for (const [key, value] of parsedUrl.searchParams.entries()) {
    if (SECRET_NAME_PATTERN.test(key)) {
      ctx.draft.querySecretKeys.push(key);
      ctx.draft.authStyle = 'query-key';
      ctx.push({
        level: 'warn',
        field: key,
        message: `Parameter "${key}" pada URL tampak seperti kredensial dan harus dipindah ke Secrets.`,
      });
    } else if (looksLikeSecretValue(value)) {
      ctx.draft.querySecretKeys.push(key);
    }
  }

  // Body
  if (dataChunks.length > 0) {
    const joined = dataChunks.join(',');
    try {
      const parsedBody = JSON.parse(joined) as Record<string, unknown>;
      ctx.draft.bodyTemplate = parsedBody;
      if (typeof parsedBody.model === 'string') ctx.draft.model = parsedBody.model;
      const detectedMaxTokens =
        typeof parsedBody.max_completion_tokens === 'number'
          ? parsedBody.max_completion_tokens
          : parsedBody.max_tokens;
      if (detectedMaxTokens !== undefined) {
        const resolved = resolveMaxTokens(detectedMaxTokens);
        ctx.draft.detectedMaxTokens =
          typeof detectedMaxTokens === 'number' && Number.isFinite(detectedMaxTokens)
            ? detectedMaxTokens
            : null;
        ctx.draft.maxTokens = resolved.value;
        ctx.draft.maxTokensSource = resolved.source;
        if (resolved.note) {
          ctx.push({ level: 'info', field: 'maxTokens', message: resolved.note });
        }
      }
      if (typeof parsedBody.temperature === 'number') ctx.draft.temperature = parsedBody.temperature;
      if (typeof parsedBody.top_p === 'number') ctx.draft.topP = parsedBody.top_p;
      if (typeof parsedBody.stream === 'boolean') ctx.draft.stream = parsedBody.stream;
    } catch {
      ctx.push({
        level: 'warn',
        field: 'body',
        message: 'Body bukan JSON yang valid (kemungkinan form-encoded). Hanya URL & header yang diambil.',
      });
    }
  }

  if (ctx.draft.authStyle === 'unknown' && ctx.draft.secretHeaders.length === 0) {
    ctx.draft.authStyle = 'none';
  }
  ctx.draft.responseShape = inferShapeFromPath(ctx.draft.detectedPath, 'curl');
}

/* ------------------------------------------------------------------ */
/* Parser Python (OpenAI / Anthropic / Gemini)                         */
/* ------------------------------------------------------------------ */

function parsePythonSnippet(
  text: string,
  ctx: { draft: ProviderSnippetDraft; push: (w: SnippetWarning) => void }
): void {
  const hasGemini = /google\.generativeai|generativelanguage|genai\.Client|GenerativeModel/i.test(text);
  const hasAnthropic = /\bAnthropic\s*\(|@anthropic-ai\/sdk|anthropic\.Anthropic/i.test(text);
  const hasOpenAi = /\b(Async)?OpenAI\s*\(|from openai import|import openai/i.test(text);

  if (hasGemini) {
    ctx.draft.format = 'python-gemini';
    ctx.draft.responseShape = 'gemini';
  } else if (hasAnthropic) {
    ctx.draft.format = 'python-anthropic';
    ctx.draft.responseShape = 'anthropic';
  } else if (hasOpenAi) {
    ctx.draft.format = 'python-openai';
    ctx.draft.responseShape = 'openai';
  } else {
    ctx.push({ level: 'error', message: 'Pola SDK Python tidak dikenali.' });
    return;
  }

  // --- Konstruksi client: cari base_url / api_key ---
  const clientCalls = [
    findCall(text, /(?:^|[^\w.$])(?:Async)?OpenAI\s*\(/gm),
    findCall(text, /(?:^|[^\w.$])Anthropic\s*\(/gm),
    findCall(text, /(?:^|[^\w.$])genai\.Client\s*\(/gm),
    findCall(text, /(?:^|[^\w.$])GoogleAIStudio\s*\(/gm),
  ].filter((c): c is { args: string; matched: string } => c !== null);

  for (const call of clientCalls) {
    const keywords = collectKeywords(call.args);

    const baseUrlRaw = keywords.get('base_url') ?? keywords.get('http_options') ?? keywords.get('api_endpoint');
    if (baseUrlRaw) {
      const resolved = resolvePythonString(baseUrlRaw, ctx);
      if (resolved) ctx.draft.baseUrl = normalizeBaseUrl(resolved);
    }

    const apiKeyRaw = keywords.get('api_key') ?? keywords.get('apiKey');
    if (apiKeyRaw) {
      const envName = extractEnvVarName(apiKeyRaw);
      if (envName) {
        ctx.draft.apiKeySource = { kind: 'env', name: envName, masked: null };
        ctx.push({
          level: 'info',
          field: 'apiKeySource',
          message: `API Key dibaca dari variabel lingkungan ${envName}. Simpan nama ini di kolom Secrets provider.`,
        });
      } else {
        const literal = unquoteString(apiKeyRaw);
        ctx.draft.apiKeySource = { kind: 'literal', name: null, masked: maskSecret(literal) };
        ctx.push({
          level: 'warn',
          field: 'apiKeySource',
          message: 'API Key tertulis langsung di cuplikan. Jangan salin nilainya — pindahkan ke Secrets.',
        });
      }
    }

    const defaultHeaders = keywords.get('default_headers');
    if (defaultHeaders) {
      const parsed = jsonishFromPythonLiteral(defaultHeaders);
      if (parsed && typeof parsed === 'object') {
        for (const [name, value] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof value !== 'string') continue;
          if (SECRET_NAME_PATTERN.test(name) || looksLikeSecretValue(value)) {
            ctx.draft.secretHeaders.push({ name, masked: maskSecret(value) });
          } else {
            ctx.draft.headers[name] = value;
          }
        }
      }
    }
  }

  // Fallback: genai.configure(api_key=...)
  const configureCall = findCall(text, /(?:^|[^\w.$])configure\s*\(/gm);
  if (configureCall && !ctx.draft.apiKeySource.kind.includes('env')) {
    const keywords = collectKeywords(configureCall.args);
    const apiKeyRaw = keywords.get('api_key');
    if (apiKeyRaw) {
      const envName = extractEnvVarName(apiKeyRaw);
      if (envName) ctx.draft.apiKeySource = { kind: 'env', name: envName, masked: null };
    }
  }

  // --- Panggilan pembuatan konten ---
  const createPatterns: Array<{ re: RegExp; shape: ResponseShape }> = [
    { re: /\.chat\.completions\.create\s*\(/gm, shape: 'openai' },
    { re: /\.completions\.create\s*\(/gm, shape: 'openai' },
    { re: /\.messages\.create\s*\(/gm, shape: 'anthropic' },
    { re: /\.generate_content(?:_async)?\s*\(/gm, shape: 'gemini' },
  ];

  for (const { re, shape } of createPatterns) {
    const call = findCall(text, re);
    if (!call) continue;
    if (shape === 'anthropic') ctx.draft.responseShape = 'anthropic';
    const keywords = collectKeywords(call.args);

    const modelRaw = keywords.get('model');
    if (modelRaw) {
      const resolved = resolvePythonString(modelRaw, ctx);
      if (resolved) ctx.draft.model = resolved;
    }

    const maxTokensRaw = keywords.get('max_tokens') ?? keywords.get('max_output_tokens');
    if (maxTokensRaw) {
      const value = jsonishFromPythonLiteral(maxTokensRaw);
      if (typeof value === 'number') {
        const resolved = resolveMaxTokens(value);
        ctx.draft.detectedMaxTokens = value;
        ctx.draft.maxTokens = resolved.value;
        ctx.draft.maxTokensSource = resolved.source;
        if (resolved.note) {
          ctx.push({ level: 'info', field: 'maxTokens', message: resolved.note });
        }
      }
    }

    const temperatureRaw = keywords.get('temperature');
    if (temperatureRaw) {
      const value = jsonishFromPythonLiteral(temperatureRaw);
      if (typeof value === 'number') ctx.draft.temperature = value;
    }

    const topPRaw = keywords.get('top_p');
    if (topPRaw) {
      const value = jsonishFromPythonLiteral(topPRaw);
      if (typeof value === 'number') ctx.draft.topP = value;
    }

    const streamRaw = keywords.get('stream');
    if (streamRaw) {
      const value = jsonishFromPythonLiteral(streamRaw);
      if (typeof value === 'boolean') ctx.draft.stream = value;
    }

    // Kumpulkan parameter lain menjadi kerangka body.
    const template: Record<string, unknown> = {};
    for (const [key, raw] of keywords.entries()) {
      if (['model', 'max_tokens', 'max_output_tokens', 'temperature', 'top_p', 'stream'].includes(key)) continue;
      const value = jsonishFromPythonLiteral(raw);
      if (value !== null) template[key] = value;
    }
    if (Object.keys(template).length > 0) ctx.draft.bodyTemplate = template;

    if (keywords.has('system') && shape === 'anthropic') {
      ctx.push({
        level: 'info',
        field: 'system',
        message: 'Penyedia ini memakai parameter "system" terpisah (bukan pesan role system).',
      });
    }
    break;
  }

  // --- Gemini: model sering disebut lewat GenerativeModel("models/gemini-...") ---
  if (ctx.draft.format === 'python-gemini' && !ctx.draft.model) {
    const modelCall = findCall(text, /GenerativeModel\s*\(/gm);
    if (modelCall) {
      const first = splitTopLevelArgs(modelCall.args)[0];
      if (first) {
        const resolved = resolvePythonString(first, ctx);
        if (resolved) ctx.draft.model = resolved.replace(/^models\//, '');
      }
    }
  }

  if (ctx.draft.authStyle === 'unknown') {
    ctx.draft.authStyle = ctx.draft.apiKeySource.kind === 'none' ? 'none' : 'bearer';
  }

  // --- Turunkan baseUrl dari pola dokumentasi bila belum ada ---
  if (!ctx.draft.baseUrl) {
    if (ctx.draft.format === 'python-gemini') {
      ctx.draft.baseUrl = 'https://generativelanguage.googleapis.com/v1beta';
      ctx.push({
        level: 'info',
        field: 'baseUrl',
        message: 'Tidak ada base_url eksplisit; dipakai endpoint resmi Google AI.',
      });
    } else {
      ctx.push({
        level: 'warn',
        field: 'baseUrl',
        message: 'Cuplikan tidak memuat base_url. Isi Base URL provider secara manual.',
      });
    }
  }

  if (ctx.draft.baseUrl) {
    let pathname = '/v1';
    try {
      pathname = new URL(ctx.draft.baseUrl).pathname || '/v1';
    } catch {
      ctx.push({ level: 'warn', field: 'baseUrl', message: `Base URL tidak valid: ${ctx.draft.baseUrl}` });
    }
    ctx.draft.detectedPath = pathname;
    ctx.draft.method = 'POST';
  }
}

function resolvePythonString(
  raw: string,
  ctx: { draft: ProviderSnippetDraft; push: (w: SnippetWarning) => void }
): string | null {
  const v = raw.trim();
  const envName = extractEnvVarName(v);
  if (envName) {
    ctx.push({
      level: 'warn',
      message: `Nilai "${envName}" berasal dari variabel lingkungan dan tidak dapat diekspansi di sini. Isi manual.`,
    });
    return null;
  }
  if (v.startsWith('f"') || v.startsWith("f'")) {
    ctx.push({ level: 'warn', message: 'f-string tidak dapat dievaluasi secara statis. Isi manual.' });
    return null;
  }
  const unquoted = unquoteString(v);
  return unquoted || null;
}

/* ------------------------------------------------------------------ */
/* Parser JS / fetch                                                   */
/* ------------------------------------------------------------------ */

function parseJsSnippet(
  text: string,
  ctx: { draft: ProviderSnippetDraft; push: (w: SnippetWarning) => void }
): void {
  ctx.draft.format = 'js-client';
  ctx.draft.method = 'POST';

  const fetchCall = findCall(text, /\bfetch\s*\(/gm);
  if (fetchCall) {
    const args = splitTopLevelArgs(fetchCall.args);
    const urlRaw = args[0];
    if (urlRaw) {
      const resolved = resolveJsString(urlRaw, ctx);
      if (resolved) {
        try {
          const parsedUrl = new URL(resolved);
          ctx.draft.detectedPath = parsedUrl.pathname;
          ctx.draft.baseUrl = normalizeBaseUrl(`${parsedUrl.origin}${parsedUrl.pathname}`);
        } catch {
          ctx.push({ level: 'warn', field: 'baseUrl', message: `URL fetch tidak valid: ${resolved}` });
        }
      }
    }

    const optionsArg = args[1];
    if (optionsArg) {
      const methodMatch = /method\s*:\s*['"]([A-Za-z]+)['"]/.exec(optionsArg);
      if (methodMatch) ctx.draft.method = methodMatch[1].toUpperCase();

      const headersBlock = /headers\s*:\s*\{/.exec(optionsArg);
      if (headersBlock) {
        const start = optionsArg.indexOf('{', headersBlock.index);
        const end = findClosingBrace(optionsArg, start);
        const block = end > start ? optionsArg.slice(start + 1, end) : '';
        for (const line of block.split(',')) {
          const colon = line.indexOf(':');
          if (colon <= 0) continue;
          const name = line.slice(0, colon).replace(/['"]/g, '').trim();
          const value = line.slice(colon + 1).replace(/['"]/g, '').trim();
          if (!name || !value) continue;
          if (SECRET_NAME_PATTERN.test(name) || looksLikeSecretValue(value)) {
            ctx.draft.secretHeaders.push({ name, masked: maskSecret(value) });
          } else {
            ctx.draft.headers[name] = value;
          }
        }
      }

      const bodyMatch = /JSON\.stringify\s*\(/.exec(optionsArg);
      if (bodyMatch) {
        const start = optionsArg.indexOf('(', bodyMatch.index);
        const end = findClosingParen(optionsArg, start);
        const inner = end > start ? optionsArg.slice(start + 1, end) : '';
        try {
          const parsedBody = JSON.parse(inner.replace(/'/g, '"')) as Record<string, unknown>;
          ctx.draft.bodyTemplate = parsedBody;
          if (typeof parsedBody.model === 'string') ctx.draft.model = parsedBody.model;
        } catch {
          ctx.push({
            level: 'warn',
            field: 'body',
            message: 'Body fetch memakai variabel dinamis; hanya URL & header yang diambil.',
          });
        }
      }
    }
  }

  // Pola SDK JS: new OpenAI({ baseURL: "...", apiKey: "..." })
  const sdkCall = findCall(text, /new\s+(?:OpenAI|Anthropic|Groq| Mistral)?\w*\s*\(\s*\{/gm);
  if (sdkCall) {
    const keywords = collectKeywords(sdkCall.args);
    const baseUrlRaw = keywords.get('baseURL') ?? keywords.get('baseUrl');
    if (baseUrlRaw) {
      const resolved = resolveJsString(baseUrlRaw, ctx);
      if (resolved) ctx.draft.baseUrl = normalizeBaseUrl(resolved);
    }
    const apiKeyRaw = keywords.get('apiKey') ?? keywords.get('api_key');
    if (apiKeyRaw) {
      const envName = extractEnvVarName(apiKeyRaw);
      if (envName) ctx.draft.apiKeySource = { kind: 'env', name: envName, masked: null };
      else ctx.draft.apiKeySource = { kind: 'literal', name: null, masked: maskSecret(unquoteString(apiKeyRaw)) };
    }
  }

  if (/anthropic/i.test(text)) ctx.draft.responseShape = 'anthropic';
  if (ctx.draft.authStyle === 'unknown') {
    ctx.draft.authStyle = ctx.draft.secretHeaders.length > 0 ? 'bearer' : 'none';
  }
}

function findClosingBrace(text: string, startIndex: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = startIndex; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '{') depth += 1;
    if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function resolveJsString(raw: string, ctx: { draft: ProviderSnippetDraft; push: (w: SnippetWarning) => void }): string | null {
  const v = raw.trim();
  const envName = extractEnvVarName(v);
  if (envName) {
    ctx.push({
      level: 'warn',
      message: `Nilai "${envName}" berasal dari environment dan tidak diekspansi. Isi manual.`,
    });
    return null;
  }
  const unquoted = unquoteString(v);
  return unquoted.startsWith('http') ? unquoted : null;
}

/* ------------------------------------------------------------------ */
/* Inferensi bentuk respons                                            */
/* ------------------------------------------------------------------ */

function inferShapeFromPath(pathname: string, format: SnippetFormat): ResponseShape {
  const p = pathname.toLowerCase();
  if (p.includes(':generatecontent') || p.includes('generativelanguage')) return 'gemini';
  if (p.includes('/messages') || p.includes('/v1/complete')) return 'anthropic';
  if (p.includes('/chat/completions') || p.includes('/completions') || p.includes('/responses')) return 'openai';
  if (format === 'python-openai') return 'openai';
  return 'unknown';
}

/* ------------------------------------------------------------------ */
/* Entry point                                                         */
/* ------------------------------------------------------------------ */

export function detectSnippetFormat(text: string): SnippetFormat {
  const trimmed = text.trim();
  if (!trimmed) return 'unknown';
  if (/^\s*curl\b|^curl\s/m.test(trimmed) || /\bcurl\s+(-[A-Za-z]|--)/.test(trimmed)) return 'curl';
  if (/\b(import|from)\s+(openai|anthropic|google\.generativeai)\b/i.test(trimmed) || /\b(OpenAI|Anthropic|genai\.Client)\s*\(/.test(trimmed)) {
    if (/generativeai|genai\.Client|GenerativeModel/i.test(trimmed)) return 'python-gemini';
    if (/Anthropic/i.test(trimmed)) return 'python-anthropic';
    return 'python-openai';
  }
  if (/\bfetch\s*\(|axios\.|new\s+\w*OpenAI\s*\(/.test(trimmed)) return 'js-client';
  return 'unknown';
}

export function parseProviderSnippet(input: string): ProviderSnippetDraft {
  const warnings: SnippetWarning[] = [];
  const push = (warning: SnippetWarning): void => {
    warnings.push(warning);
  };

  const draft: ProviderSnippetDraft = {
    ok: false,
    format: 'unknown',
    responseShape: 'unknown',
    authStyle: 'unknown',
    method: 'POST',
    baseUrl: '',
    endpoint: '',
    detectedPath: '',
    model: null,
    modelIsPlaceholder: false,
    detectedMaxTokens: null,
    maxTokens: null,
    maxTokensSource: 'none',
    temperature: null,
    topP: null,
    stream: null,
    headers: {},
    secretHeaders: [],
    apiKeySource: { kind: 'none', name: null, masked: null },
    querySecretKeys: [],
    bodyTemplate: null,
    compatibleWithFormBuilder: false,
    warnings,
    notes: [],
  };

  const text = (input ?? '').slice(0, MAX_SNIPPET_LENGTH);
  if (!text.trim()) {
    push({ level: 'error', message: 'Teks cuplikan masih kosong.' });
    return draft;
  }
  if ((input ?? '').length > MAX_SNIPPET_LENGTH) {
    push({ level: 'warn', message: `Cuplikan dipotong pada ${MAX_SNIPPET_LENGTH} karakter pertama.` });
  }

  const format = detectSnippetFormat(text);
  draft.format = format;

  const ctx = { draft, push };
  try {
    if (format === 'curl') parseCurlSnippet(text, ctx);
    else if (format === 'python-openai' || format === 'python-anthropic' || format === 'python-gemini') {
      parsePythonSnippet(text, ctx);
    } else if (format === 'js-client') parseJsSnippet(text, ctx);
    else push({ level: 'error', message: 'Format tidak dikenali. Mulai cuplikan dengan "curl ..." atau impor SDK Python.' });
  } catch {
    push({ level: 'error', message: 'Gagal mengurai cuplikan. Periksa kembali teks yang ditempel.' });
    return draft;
  }

  // ---- Validasi akhir & penurunan endpoint ----
  if (draft.baseUrl) {
    try {
      const parsed = new URL(draft.baseUrl);
      if (parsed.protocol !== 'https:') {
        if (isPrivateHostname(parsed.hostname)) {
          push({
            level: 'warn',
            field: 'baseUrl',
            message: `Host privat (${parsed.hostname}) akan ditolak guard SSRF server. Provider lokal perlu dukungan jaringan privat terlebih dahulu.`,
          });
        } else {
          push({
            level: 'warn',
            field: 'baseUrl',
            message: 'Skema http:// tidak diizinkan untuk permintaan produksi. Gunakan https.',
          });
        }
      }
      if (parsed.search) {
        push({
          level: 'warn',
          field: 'endpoint',
          message: 'Query string pada endpoint saat ini dibuang oleh server. Pindahkan parameternya ke header/body.',
        });
      }
    } catch {
      push({ level: 'error', field: 'baseUrl', message: `Base URL tidak valid: ${draft.baseUrl}` });
    }
  }

  // Model bawaan dokumentasi (YOUR_MODEL_ID, <model-name>) tidak boleh dipakai.
  if (draft.model && isPlaceholderModelId(draft.model)) {
    draft.modelIsPlaceholder = true;
    push({
      level: 'warn',
      field: 'model',
      message: `"${draft.model}" hanyalah placeholder dokumentasi. Pilih model asli lewat tombol Muat Daftar Model setelah provider tersimpan.`,
    });
    draft.model = null;
  }

  // Terapkan kebijakan batas umum walau cuplikan tidak menyebut max_tokens sama sekali.
  if (draft.maxTokens === null) {
    const resolved = resolveMaxTokens(null);
    draft.maxTokens = resolved.value;
    draft.maxTokensSource = 'default';
  }

  draft.endpoint = buildEndpointFromDraft(draft);
  draft.compatibleWithFormBuilder = draft.responseShape === 'openai' && Boolean(draft.baseUrl);
  draft.ok = Boolean(draft.baseUrl) && warnings.every((w) => w.level !== 'error');

  if (draft.secretHeaders.length > 0) {
    push({
      level: 'warn',
      field: 'headers',
      message: 'Header kredensial tidak disalin. Isi melalui kolom ApiKey/Secrets agar tidak tersimpan di peramban.',
    });
  }
  if (draft.apiKeySource.kind === 'env' && draft.apiKeySource.name) {
    draft.notes.push(`Sarankan Secret Env Name: ${draft.apiKeySource.name}`);
  }
  if (draft.responseShape === 'anthropic') {
    draft.notes.push('Skema Anthropic: perlu adapter respons sebelum streaming berfungsi.');
  }
  if (draft.responseShape === 'gemini') {
    draft.notes.push('Skema Gemini: perlu adapter respons dan penempatan model pada path URL.');
  }
  if (draft.compatibleWithFormBuilder) {
    draft.notes.push('Skema OpenAI-compatible: bisa langsung memakai mode Form Builder yang ada.');
  }

  return draft;
}

function buildEndpointFromDraft(draft: ProviderSnippetDraft): string {
  if (!draft.baseUrl) return '';
  const path = draft.detectedPath || '/v1';

  if (draft.responseShape === 'gemini') {
    const modelPart = draft.model ? `models/${draft.model}:generateContent` : 'models/{MODEL}:generateContent';
    return `${draft.baseUrl}/${modelPart}`;
  }
  if (draft.responseShape === 'anthropic') {
    return path.includes('/messages') ? `${draft.baseUrl}` : `${draft.baseUrl}/v1/messages`;
  }
  if (/\/chat\/completions$/.test(path)) return `${draft.baseUrl}`;
  if (/\/responses$/.test(path)) return `${draft.baseUrl}`;
  return `${draft.baseUrl}/chat/completions`;
}

/** Kerangka body siap tempel ke kolom Raw Payload Template. */
export function buildRawPayloadTemplate(draft: ProviderSnippetDraft): string {
  const shape = draft.responseShape;
  // Selalu pakai nilai hasil kebijakan batas umum, bukan angka demo dokumentasi.
  const maxTokens = draft.maxTokens ?? DEFAULT_MAX_TOKENS;

  if (shape === 'anthropic') {
    // Anthropic mewajibkan max_tokens, jadi nilainya selalu diisi.
    return JSON.stringify(
      {
        model: '{{MODEL}}',
        max_tokens: maxTokens,
        system: '{{SYSTEM_PROMPT}}',
        messages: ['{{CHAT_HISTORY}}', { role: 'user', content: '{{USER_MESSAGE}}' }],
        stream: true,
      },
      null,
      2
    );
  }
  if (shape === 'gemini') {
    return JSON.stringify(
      {
        contents: [{ role: 'user', parts: [{ text: '{{USER_MESSAGE}}' }] }],
        systemInstruction: { parts: [{ text: '{{SYSTEM_PROMPT}}' }] },
      },
      null,
      2
    );
  }

  const template: Record<string, unknown> = {
    model: '{{MODEL}}',
    messages: [
      { role: 'system', content: '{{SYSTEM_PROMPT}}' },
      '{{CHAT_HISTORY}}',
      { role: 'user', content: '{{USER_MESSAGE}}' },
    ],
    max_tokens: maxTokens,
    stream: draft.stream ?? true,
  };
  if (draft.temperature !== null) template.temperature = draft.temperature;
  if (draft.topP !== null) template.top_p = draft.topP;

  // Pertahankan kunci tambahan yang dikenali dari cuplikan.
  if (draft.bodyTemplate) {
    for (const [key, value] of Object.entries(draft.bodyTemplate)) {
      if (template[key] !== undefined) continue;
      if (OPENAI_BODY_KEYS.has(key) || ANTHROPIC_ONLY_KEYS.has(key)) continue;
      template[key] = value;
    }
  }

  return JSON.stringify(template, null, 2);
}

/** Ringkasan satu baris untuk ditampilkan di UI hasil impor. */
export function summarizeSnippetDraft(draft: ProviderSnippetDraft): string {
  const parts: string[] = [];
  if (draft.baseUrl) parts.push(`Base URL: ${draft.baseUrl}`);
  if (draft.model) parts.push(`Model: ${draft.model}`);
  if (draft.maxTokens !== null) {
    const suffix =
      draft.maxTokensSource === 'snippet'
        ? 'dari cuplikan'
        : draft.maxTokensSource === 'clamped'
          ? 'dipangkas ke batas aman'
          : 'batas umum';
    parts.push(`Max tokens: ${draft.maxTokens} (${suffix})`);
  }
  if (draft.modelIsPlaceholder) parts.push('Model masih placeholder — pilih manual');
  if (draft.responseShape !== 'unknown') parts.push(`Skema: ${draft.responseShape}`);
  if (draft.authStyle !== 'unknown' && draft.authStyle !== 'none') parts.push(`Auth: ${draft.authStyle}`);
  if (draft.secretHeaders.length > 0) parts.push(`${draft.secretHeaders.length} header rahasia terdeteksi`);
  if (draft.apiKeySource.kind === 'env' && draft.apiKeySource.name) {
    parts.push(`Env key: ${draft.apiKeySource.name}`);
  }
  return parts.join(' · ') || 'Tidak ada detail yang dapat diekstrak.';
}

/* ------------------------------------------------------------------ */
/* Deteksi otomatis dari Base URL saja (tanpa menempel cuplikan)       */
/* ------------------------------------------------------------------ */

export interface ProviderProfileGuess {
  ok: boolean;
  baseUrl: string;
  endpoint: string;
  responseShape: ResponseShape;
  confidence: 'high' | 'medium' | 'low';
  notes: string[];
}

/** Host yang bentuk balasannya sudah pasti OpenAI-compatible. */
const KNOWN_OPENAI_COMPATIBLE_HOSTS = [
  'api.openai.com',
  'openrouter.ai',
  'api.groq.com',
  'api.together.xyz',
  'api.mistral.ai',
  'api.deepseek.com',
  'api.x.ai',
  'api.fireworks.ai',
  'api.perplexity.ai',
  'integrate.api.nvidia.com',
];

/**
 * Menebak profil provider HANYA dari Base URL.
 * Dipakai agar pengguna cukup menempel Base URL (mis. https://api.weizerouter.com/v1)
 * dan aplikasi langsung tahu endpoint chat + bentuk responsnya.
 */
export function inferProviderProfileFromBaseUrl(rawBaseUrl: string): ProviderProfileGuess {
  const notes: string[] = [];
  const trimmed = (rawBaseUrl ?? '').trim();

  if (!trimmed) {
    return {
      ok: false,
      baseUrl: '',
      endpoint: '',
      responseShape: 'unknown',
      confidence: 'low',
      notes: ['Base URL masih kosong.'],
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      baseUrl: '',
      endpoint: '',
      responseShape: 'unknown',
      confidence: 'low',
      notes: [`Base URL tidak valid: ${trimmed}`],
    };
  }

  const baseUrl = normalizeBaseUrl(parsed.origin + parsed.pathname);
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname.toLowerCase();

  if (parsed.protocol !== 'https:') {
    notes.push('Skema http:// akan ditolak guard SSRF server. Gunakan https.');
  }
  if (isPrivateHostname(host)) {
    notes.push(
      `Host privat (${host}) diblokir guard SSRF server. Penyedia lokal (Ollama/LM Studio) perlu dukungan jaringan privat terlebih dahulu.`
    );
  }
  if (parsed.search) {
    notes.push('Query string dibuang oleh server. Pindahkan parameternya ke header/body.');
  }

  let responseShape: ResponseShape = 'unknown';
  let confidence: ProviderProfileGuess['confidence'] = 'low';

  if (path.includes(':generatecontent') || host.includes('generativelanguage.googleapis.com')) {
    responseShape = 'gemini';
    confidence = 'high';
  } else if (path.includes('/messages') || host === 'api.anthropic.com') {
    responseShape = 'anthropic';
    confidence = 'high';
  } else if (path.includes('/chat/completions') || path.includes('/responses')) {
    responseShape = 'openai';
    confidence = 'high';
  } else if (KNOWN_OPENAI_COMPATIBLE_HOSTS.includes(host)) {
    responseShape = 'openai';
    confidence = 'high';
  } else if (/\/v\d+[a-z]?\//.test(path) || /\/v\d+[a-z]?$/.test(path) || path.endsWith('/openai')) {
    // Mayoritas router pihak ketiga memakai penamaan ala OpenAI pada /v1.
    responseShape = 'openai';
    confidence = 'medium';
    notes.push('Skema OpenAI ditebak dari pola path /v1. Bila streaming gagal, buka Raw Payload Template.');
  } else {
    responseShape = 'openai';
    confidence = 'low';
    notes.push('Tidak dapat memastikan bentuk respons. Diasumsikan OpenAI-compatible.');
  }

  let endpoint: string;
  if (responseShape === 'gemini') {
    endpoint = `${baseUrl}/models/{MODEL}:generateContent`;
  } else if (responseShape === 'anthropic') {
    endpoint = path.includes('/messages') ? baseUrl : `${baseUrl}/v1/messages`;
  } else if (/\/chat\/completions$/.test(path)) {
    endpoint = baseUrl;
  } else {
    endpoint = `${baseUrl}/chat/completions`;
  }

  const ok = parsed.protocol === 'https:' && !isPrivateHostname(host) && !parsed.search;

  return { ok, baseUrl, endpoint, responseShape, confidence, notes };
}