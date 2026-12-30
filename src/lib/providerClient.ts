import type { OpenRouterKeyInfo, OpenRouterModel } from '../types';
import {
  fetchJsonSafe,
  isHtmlPayload,
  mergeAppSessionHeaders,
  notifyAppAuthRequired,
  sleepWithAbort,
} from './httpClient';

export function normalizeBaseUrlClient(raw: string): string {
  return raw
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/models$/i, '')
    .replace(/\/+$/, '');
}

export function buildChatEndpointFromBase(baseUrl: string): string {
  const clean = normalizeBaseUrlClient(baseUrl);
  return clean ? `${clean}/chat/completions` : 'https://openrouter.ai/api/v1/chat/completions';
}

export async function fetchConfiguredSecretNames(): Promise<string[]> {
  try {
    const { ok, data } = await fetchJsonSafe<{ configured?: string[] }>(
      '/api/secrets/status',
      undefined,
      'Gagal memeriksa daftar Secrets server.'
    );
    if (!ok || !Array.isArray(data.configured)) return [];
    return data.configured;
  } catch {
    return [];
  }
}

export async function testProviderConnection(
  baseUrl: string,
  apiKey: string,
  secretEnvName?: string,
  providerId?: string
): Promise<{ keyInfo: OpenRouterKeyInfo; models: OpenRouterModel[] }> {
  const { ok, data } = await fetchJsonSafe<{
    keyInfo?: OpenRouterKeyInfo;
    models?: OpenRouterModel[];
    error?: string;
  }>(
    '/api/provider/test',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        baseUrl: normalizeBaseUrlClient(baseUrl),
        apiKey,
        secretEnvName: secretEnvName?.trim() || undefined,
        providerId: providerId?.trim() || undefined,
      }),
    },
    'Gagal mengetes koneksi provider.'
  );
  if (!ok) {
    throw new Error(data.error || 'Gagal mengetes koneksi provider.');
  }
  return {
    keyInfo: data.keyInfo || { valid: true },
    models: data.models || [],
  };
}

export async function fetchProviderModels(
  baseUrl: string,
  apiKey?: string,
  secretEnvName?: string,
  providerId?: string
): Promise<OpenRouterModel[]> {
  const { ok, data } = await fetchJsonSafe<{ models?: OpenRouterModel[]; error?: string }>(
    '/api/provider/models',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        baseUrl: normalizeBaseUrlClient(baseUrl),
        apiKey: apiKey?.trim() || '',
        secretEnvName: secretEnvName?.trim() || undefined,
        providerId: providerId?.trim() || undefined,
      }),
    },
    'Gagal memuat daftar model provider.'
  );
  if (!ok) {
    throw new Error(data.error || 'Gagal memuat daftar model provider.');
  }
  return data.models || [];
}

export async function validateOpenRouterKey(apiKey: string): Promise<OpenRouterKeyInfo> {
  const { ok, data } = await fetchJsonSafe<OpenRouterKeyInfo & { error?: string }>(
    '/api/openrouter/validate',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey }),
    },
    'Gagal memvalidasi API Key OpenRouter.'
  );
  if (!ok) {
    throw new Error(data.error || 'Gagal memvalidasi API Key OpenRouter.');
  }
  return data;
}

export async function fetchOpenRouterModels(apiKey?: string): Promise<OpenRouterModel[]> {
  const headers: Record<string, string> = {};
  if (apiKey?.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }
  const { ok, data } = await fetchJsonSafe<{ models?: OpenRouterModel[]; error?: string }>(
    '/api/openrouter/models',
    { headers },
    'Gagal memuat daftar model.'
  );
  if (!ok) {
    throw new Error(data.error || 'Gagal memuat daftar model.');
  }
  return data.models || [];
}

export interface StreamCallbacks {
  onChunk: (deltaText: string) => void;
  onReasoning?: (deltaText: string) => void;
  signal?: AbortSignal;
}

export interface OpenRouterResponseResult {
  content: string;
  reasoning?: string;
  model?: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
}

export async function sendOpenRouterPayload(
  apiKey: string,
  endpoint: string,
  payload: Record<string, unknown>,
  customHeaders: Record<string, string>,
  callbacks: StreamCallbacks,
  secretEnvName?: string,
  providerId?: string
): Promise<OpenRouterResponseResult> {
  let res: Response | null = null;
  let contentType = '';
  let bufferedBodyText: string | null = null;

  for (let attempt = 0; attempt <= 2; attempt++) {
    res = await fetch('/api/provider/chat', {
      method: 'POST',
      headers: mergeAppSessionHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        apiKey,
        secretEnvName: secretEnvName?.trim() || undefined,
        providerId: providerId?.trim() || undefined,
        endpoint,
        payload,
        customHeaders,
      }),
      signal: callbacks.signal,
    });

    contentType = res.headers.get('content-type') || '';

    if (res.ok && contentType.includes('text/event-stream') && res.body) {
      bufferedBodyText = null;
      break;
    }

    bufferedBodyText = await res.text();
    if (isHtmlPayload(contentType, bufferedBodyText)) {
      if (attempt < 2) {
        await sleepWithAbort(500 * (attempt + 1), callbacks.signal);
        continue;
      }
      throw new Error(
        'Server proxy sedang bersiap atau mengembalikan halaman HTML, bukan respons AI. Silakan klik "Muat Ulang Perintah".'
      );
    }
    break;
  }

  if (!res) {
    throw new Error('Tidak dapat menghubungi server chat.');
  }

  if (!res.ok) {
    const errText = bufferedBodyText ?? (await res.text());
    let msg = `OpenRouter error (${res.status})`;
    try {
      const parsed = JSON.parse(errText) as { error?: string; code?: string };
      if (parsed.error) msg = parsed.error;
      if (res.status === 401 && parsed.code === 'APP_AUTH_REQUIRED') {
        notifyAppAuthRequired();
      }
    } catch {
      if (errText) msg = errText.slice(0, 300);
    }
    throw new Error(msg);
  }

  if (contentType.includes('text/event-stream') && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let fullContent = '';
    let fullReasoning = '';
    let resolvedModel = typeof payload.model === 'string' ? payload.model : undefined;
    let usage: OpenRouterResponseResult['usage'] = undefined;

    const processLine = (rawLine: string): void => {
      const line = rawLine.trim();
      if (!line || line.startsWith(':') || !line.startsWith('data:')) return;
      const dataStr = line.slice(5).trim();
      if (dataStr === '[DONE]') return;

      let parsed: {
        model?: string;
        error?: { message?: string };
        choices?: Array<{
          finish_reason?: string;
          delta?: {
            content?: string | null;
            reasoning?: string | null;
            reasoning_content?: string | null;
          };
          message?: {
            content?: string | null;
            reasoning?: string | null;
            reasoning_content?: string | null;
          };
        }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };
      try {
        parsed = JSON.parse(dataStr) as typeof parsed;
      } catch {
        return;
      }

      if (parsed.error?.message) {
        throw new Error(parsed.error.message);
      }
      if (parsed.model) resolvedModel = parsed.model;
      if (parsed.usage) {
        usage = {
          promptTokens: parsed.usage.prompt_tokens,
          completionTokens: parsed.usage.completion_tokens,
          totalTokens: parsed.usage.total_tokens,
        };
      }

      const choice = parsed.choices?.[0];
      const reasoningDelta =
        choice?.delta?.reasoning ??
        choice?.delta?.reasoning_content ??
        choice?.message?.reasoning ??
        choice?.message?.reasoning_content ??
        '';
      if (reasoningDelta) {
        fullReasoning += reasoningDelta;
        callbacks.onReasoning?.(reasoningDelta);
      }

      const delta = choice?.delta?.content ?? choice?.message?.content ?? '';
      if (delta) {
        fullContent += delta;
        callbacks.onChunk(delta);
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const rawLine of lines) {
        processLine(rawLine);
      }
    }

    if (buffer.trim()) {
      processLine(buffer);
    }

    if (!fullContent.trim()) {
      if (fullReasoning.trim()) {
        fullContent = fullReasoning;
        callbacks.onChunk(fullReasoning);
      } else {
        throw new Error(
          'Model tidak mengirimkan teks jawaban (respons kosong). Jika payload besar atau memakai model :free, coba aktifkan Mode Sandbox Ringan atau pilih model lain.'
        );
      }
    }

    return {
      content: fullContent,
      reasoning: fullReasoning || undefined,
      model: resolvedModel,
      usage,
    };
  }

  // Non-streaming JSON response (parsed safely from buffered text)
  const rawNonStream = bufferedBodyText ?? (await res.text());
  let data: {
    model?: string;
    error?: { message?: string };
    choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  };
  try {
    data = JSON.parse(rawNonStream) as typeof data;
  } catch {
    throw new Error(
      'Respons model tidak berbentuk JSON/SSE yang valid. Silakan klik "Muat Ulang Perintah".'
    );
  }

  if (data.error?.message) {
    throw new Error(data.error.message);
  }

  const rawMsg = data.choices?.[0]?.message?.content;
  let content = '';
  if (typeof rawMsg === 'string') {
    content = rawMsg;
  } else if (Array.isArray(rawMsg)) {
    content = rawMsg.map((part) => part.text || '').join('');
  } else {
    content = JSON.stringify(data, null, 2);
  }

  callbacks.onChunk(content);

  return {
    content,
    model: data.model || (typeof payload.model === 'string' ? payload.model : undefined),
    usage: data.usage
      ? {
          promptTokens: data.usage.prompt_tokens,
          completionTokens: data.usage.completion_tokens,
          totalTokens: data.usage.total_tokens,
        }
      : undefined,
  };
}
