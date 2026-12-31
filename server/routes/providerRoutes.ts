import type { Express, Request, Response } from 'express';
import { getRefererHeader, parseJsonSafe } from '../httpUtils.ts';
import { resolveSheetApiKeyById } from '../sheetsService.ts';
import {
  resolveProviderBaseUrl,
  resolveProviderChatEndpoint,
} from '../urlGuard.ts';

const OPENROUTER_API_BASE = 'https://openrouter.ai/api/v1';
const SECRET_ENV_NAME_REGEX = /^[A-Z][A-Z0-9_]{2,60}_API_KEY$/;
const DISALLOWED_SECRET_NAMES = new Set(['GEMINI_API_KEY']);

function isAllowedProviderSecretName(name: unknown): name is string {
  if (typeof name !== 'string') return false;
  const trimmed = name.trim();
  return SECRET_ENV_NAME_REGEX.test(trimmed) && !DISALLOWED_SECRET_NAMES.has(trimmed);
}

function getConfiguredProviderSecretNames(): string[] {
  return Object.keys(process.env)
    .filter(
      (k) =>
        isAllowedProviderSecretName(k) &&
        typeof process.env[k] === 'string' &&
        process.env[k]!.trim().length > 0
    )
    .sort((a, b) => a.localeCompare(b));
}

async function resolveProviderApiKey(
  rawKey: unknown,
  rawSecretName: unknown,
  rawProviderId?: unknown
): Promise<{
  apiKey: string;
  source?: 'inline' | 'sheet' | 'secret';
  usedSecretName?: string;
  missingSecretName?: string;
}> {
  const inlineKey = typeof rawKey === 'string' ? rawKey.trim() : '';
  if (inlineKey) {
    return { apiKey: inlineKey, source: 'inline' };
  }
  const providerId = typeof rawProviderId === 'string' ? rawProviderId.trim() : '';
  if (providerId) {
    const sheetKey = await resolveSheetApiKeyById(providerId);
    if (sheetKey) {
      return { apiKey: sheetKey, source: 'sheet' };
    }
  }
  if (isAllowedProviderSecretName(rawSecretName)) {
    const cleanName = rawSecretName.trim();
    const envVal = process.env[cleanName]?.trim() || '';
    if (envVal) {
      return { apiKey: envVal, source: 'secret', usedSecretName: cleanName };
    }
    return { apiKey: '', missingSecretName: cleanName };
  }
  return { apiKey: '' };
}

function extractModelsList(data: Record<string, unknown>, rawArray?: unknown): Array<{
  id: string;
  name: string;
  contextLength?: number;
  promptPrice?: string;
  completionPrice?: string;
}> {
  const list = Array.isArray(rawArray)
    ? rawArray
    : Array.isArray(data.data)
    ? data.data
    : Array.isArray(data.models)
    ? data.models
    : [];

  return list
    .filter((m) => {
      if (!m || typeof m !== 'object') return false;
      const item = m as Record<string, unknown>;
      const arch = (item.architecture || {}) as Record<string, unknown>;
      const outMods = arch.output_modalities;
      if (Array.isArray(outMods) && outMods.length > 0 && !outMods.includes('text')) {
        return false;
      }
      return true;
    })
    .map((m) => {
      const item = m as Record<string, unknown>;
      const pricing = (item.pricing || {}) as Record<string, unknown>;
      const id = String(item.id || item.name || '').trim();
      const name = String(item.display_name || item.name || id).trim();
      const ctx =
        typeof item.context_length === 'number'
          ? item.context_length
          : typeof item.context_window === 'number'
          ? item.context_window
          : undefined;
      return {
        id,
        name: name || id,
        contextLength: ctx,
        promptPrice: typeof pricing.prompt === 'string' ? pricing.prompt : undefined,
        completionPrice: typeof pricing.completion === 'string' ? pricing.completion : undefined,
      };
    })
    .filter((m) => m.id.length > 0)
    .sort((a, b) => a.id.localeCompare(b.id));
}

async function handleProviderChatProxy(req: Request, res: Response): Promise<void> {
  try {
    const resolvedKey = await resolveProviderApiKey(
      req.body?.apiKey,
      req.body?.secretEnvName,
      req.body?.providerId
    );
    const payload = req.body?.payload;
    const customHeaders = req.body?.customHeaders;
    let targetUrl: string;
    let isOpenRouter = false;

    try {
      const resolved = await resolveProviderChatEndpoint(req.body?.endpoint, req.body?.baseUrl);
      targetUrl = resolved.chatUrl;
      isOpenRouter = resolved.isOpenRouter;
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : 'Endpoint tidak valid.' });
      return;
    }

    if (!resolvedKey.apiKey) {
      res.status(400).json({
        error: resolvedKey.missingSecretName
          ? `API Key belum tersedia di Google Sheet dan Secret "${resolvedKey.missingSecretName}" belum diatur.`
          : 'Masukkan API Key provider atau simpan di kolom ApiKey Google Sheet global terlebih dahulu.',
      });
      return;
    }

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      res.status(400).json({ error: 'Payload harus berupa objek JSON yang valid.' });
      return;
    }

    const payloadObj = payload as Record<string, unknown>;
    if (typeof payloadObj.model !== 'string' || !payloadObj.model.trim()) {
      res.status(400).json({ error: 'Field "model" wajib ada di dalam payload JSON.' });
      return;
    }

    if (!Array.isArray(payloadObj.messages) || payloadObj.messages.length === 0) {
      res.status(400).json({ error: 'Field "messages" wajib berupa array non-kosong di dalam payload JSON.' });
      return;
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${resolvedKey.apiKey}`,
      'Content-Type': 'application/json',
    };
    if (isOpenRouter) {
      headers['HTTP-Referer'] = getRefererHeader(req);
      headers['X-Title'] = 'KodeSync Studio';
    }

    // Izinkan hanya header tambahan yang aman untuk provider
    const disallowedHeaderNames = new Set([
      'authorization', 'host', 'content-length', 'connection', 'cookie', 'set-cookie',
    ]);
    if (customHeaders && typeof customHeaders === 'object' && !Array.isArray(customHeaders)) {
      for (const [k, v] of Object.entries(customHeaders as Record<string, unknown>)) {
        const lower = k.toLowerCase().trim();
        if (lower && !disallowedHeaderNames.has(lower) && typeof v === 'string') {
          headers[k.trim()] = v;
        }
      }
    }

    const wantsStream = payloadObj.stream === true;
    const rawTimeoutSec = Number(req.body?.timeoutSec);
    const serverTimeoutSec = Number.isFinite(rawTimeoutSec)
      ? Math.max(60, Math.min(600, Math.round(rawTimeoutSec)))
      : 300;
    const timeoutMs = serverTimeoutSec * 1000;

    req.setTimeout(timeoutMs + 15_000);
    res.setTimeout(timeoutMs + 15_000);

    const upstreamController = new AbortController();
    let timedOut = false;
    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      upstreamController.abort();
    }, timeoutMs);

    const onClientClose = (): void => {
      if (!res.writableFinished) {
        upstreamController.abort();
      }
    };
    res.on('close', onClientClose);

    if (wantsStream) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();
      res.write(': connected\n\n');

      const heartbeat = setInterval(() => {
        if (!res.writableEnded) {
          res.write(': waiting\n\n');
        }
      }, 4500);

      try {
        const upstream = await fetch(targetUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify(payloadObj),
          signal: upstreamController.signal,
          redirect: 'error',
        });

        clearInterval(heartbeat);

        if (!upstream.ok) {
          const errData = await parseJsonSafe(upstream);
          const errObj = errData.error as { message?: string } | undefined;
          let errMsg =
            errObj?.message ||
            (typeof errData.message === 'string'
              ? errData.message
              : `OpenRouter error (${upstream.status})`);
          if (upstream.status === 404) {
            errMsg = `Endpoint/model tidak ditemukan di provider (404). Coba kirim ulang atau pilih model lain. (${errMsg})`;
          } else if (upstream.status === 413) {
            errMsg = `Payload terlalu besar untuk model/endpoint ini (413). Lepas beberapa file atau gunakan Mode Sandbox Ringan. (${errMsg})`;
          } else if (upstream.status === 429) {
            errMsg = `Batas pemakaian/rate limit model OpenRouter tercapai (429). Coba kurangi file lampiran atau pilih model lain. (${errMsg})`;
          }
          if (!res.writableEnded) {
            res.write(`data: ${JSON.stringify({ error: { message: errMsg, status: upstream.status } })}\n\n`);
            res.write('data: [DONE]\n\n');
          }
          return;
        }

        if (!upstream.body) {
          const data = await parseJsonSafe(upstream);
          if (!res.writableEnded) {
            res.write(`data: ${JSON.stringify(data)}\n\n`);
            res.write('data: [DONE]\n\n');
          }
          return;
        }

        const reader = upstream.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && !res.writableEnded) {
            res.write(Buffer.from(value));
          }
        }
      } catch (streamErr) {
        clearInterval(heartbeat);
        if (!res.writableEnded) {
          const msg = timedOut
            ? `Waktu tunggu respons habis (${serverTimeoutSec} detik). Jika sebagian kode sudah tampil, klik "Lanjutkan Respons", naikkan batas waktu hingga 600 detik, atau gunakan edit parsial (<patch>).`
            : streamErr instanceof Error && streamErr.name === 'AbortError'
            ? 'Permintaan streaming dibatalkan.'
            : streamErr instanceof Error
            ? streamErr.message
            : 'Gagal membaca stream respons dari provider.';
          res.write(`data: ${JSON.stringify({ error: { message: msg } })}\n\n`);
          res.write('data: [DONE]\n\n');
        }
      } finally {
        clearInterval(heartbeat);
        clearTimeout(timeoutTimer);
        res.off('close', onClientClose);
        if (!res.writableEnded) {
          res.end();
        }
      }
      return;
    }

    try {
      const upstream = await fetch(targetUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(payloadObj),
        signal: upstreamController.signal,
        redirect: 'error',
      });

      if (!upstream.ok) {
        const errData = await parseJsonSafe(upstream);
        const errObj = errData.error as { message?: string; metadata?: Record<string, unknown> } | undefined;
        res.status(upstream.status).json({
          error:
            errObj?.message ||
            (typeof errData.message === 'string'
              ? errData.message
              : `OpenRouter error (${upstream.status})`),
          details: errObj?.metadata || undefined,
        });
        return;
      }

      const data = await parseJsonSafe(upstream);
      res.json(data);
    } finally {
      clearTimeout(timeoutTimer);
      res.off('close', onClientClose);
    }
  } catch (err) {
    if (!res.headersSent) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal mengirim payload ke provider.',
      });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
}

export function mountProviderRoutes(app: Express): void {
  app.post('/api/openrouter/validate', async (req: Request, res: Response) => {
    try {
      const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
      if (!apiKey) {
        res.status(400).json({ error: 'API Key OpenRouter wajib diisi.' });
        return;
      }

      const upstream = await fetch(`${OPENROUTER_API_BASE}/key`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'HTTP-Referer': getRefererHeader(req),
          'X-Title': 'KodeSync Studio',
        },
      });

      const data = await parseJsonSafe(upstream);
      if (!upstream.ok) {
        const errObj = data.error as { message?: string } | undefined;
        res.status(upstream.status).json({
          error:
            errObj?.message ||
            (typeof data.message === 'string'
              ? data.message
              : 'API Key tidak valid atau ditolak OpenRouter.'),
        });
        return;
      }

      const keyData = (data.data || {}) as Record<string, unknown>;
      res.json({
        valid: true,
        label: typeof keyData.label === 'string' ? keyData.label : undefined,
        usage: typeof keyData.usage === 'number' ? keyData.usage : undefined,
        limit: typeof keyData.limit === 'number' ? keyData.limit : null,
        isFreeTier: Boolean(keyData.is_free_tier),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal memvalidasi API Key ke OpenRouter.',
      });
    }
  });

  app.get('/api/openrouter/models', async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization;
      const headers: Record<string, string> = {
        'HTTP-Referer': getRefererHeader(req),
        'X-Title': 'KodeSync Studio',
      };
      if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
        headers.Authorization = authHeader;
      }

      const upstream = await fetch(`${OPENROUTER_API_BASE}/models`, { headers });
      const data = await parseJsonSafe(upstream);
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: 'Gagal memuat daftar model OpenRouter.' });
        return;
      }

      const rawModels = Array.isArray(data.data) ? data.data : [];
      const models = extractModelsList(data, rawModels);

      res.json({ models });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Tidak dapat terhubung ke katalog model OpenRouter.',
      });
    }
  });

  // Mengembalikan hanya NAMA variabel *_API_KEY yang aktif di server Secrets (tanpa nilai rahasia)
  app.get('/api/secrets/status', (_req: Request, res: Response) => {
    res.json({
      configured: getConfiguredProviderSecretNames(),
    });
  });

  // Multi-Provider: Ambil daftar model dari Base URL OpenAI-compatible manapun (dengan guard SSRF)
  app.post('/api/provider/models', async (req: Request, res: Response) => {
    try {
      const resolvedKey = await resolveProviderApiKey(
        req.body?.apiKey,
        req.body?.secretEnvName,
        req.body?.providerId
      );
      const { baseUrl, isOpenRouter } = await resolveProviderBaseUrl(req.body?.baseUrl);

      const headers: Record<string, string> = {
        Accept: 'application/json',
      };
      if (resolvedKey.apiKey) {
        headers.Authorization = `Bearer ${resolvedKey.apiKey}`;
      }
      if (isOpenRouter) {
        headers['HTTP-Referer'] = getRefererHeader(req);
        headers['X-Title'] = 'KodeSync Studio';
      }

      const upstream = await fetch(`${baseUrl}/models`, {
        method: 'GET',
        headers,
        redirect: 'error',
      });
      const text = await upstream.text();
      let data: Record<string, unknown> = {};
      let parsedArray: unknown = undefined;
      if (text) {
        try {
          const parsed = JSON.parse(text) as unknown;
          if (Array.isArray(parsed)) parsedArray = parsed;
          else if (parsed && typeof parsed === 'object') data = parsed as Record<string, unknown>;
        } catch {
          data = { message: text.slice(0, 300) };
        }
      }

      if (!upstream.ok) {
        const errObj = data.error as { message?: string } | undefined;
        res.status(upstream.status).json({
          error:
            errObj?.message ||
            (typeof data.message === 'string'
              ? data.message
              : `Gagal memuat daftar model (${upstream.status}).`),
        });
        return;
      }

      const models = extractModelsList(data, parsedArray);
      res.json({ models });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Gagal terhubung ke endpoint model provider.',
      });
    }
  });

  // Multi-Provider: Tes koneksi API Key + Base URL + langsung tarik daftar model
  app.post('/api/provider/test', async (req: Request, res: Response) => {
    try {
      const resolvedKey = await resolveProviderApiKey(
        req.body?.apiKey,
        req.body?.secretEnvName,
        req.body?.providerId
      );
      const { baseUrl, isOpenRouter } = await resolveProviderBaseUrl(req.body?.baseUrl);
      if (!resolvedKey.apiKey) {
        res.status(400).json({
          error: resolvedKey.missingSecretName
            ? `API Key belum tersedia di Google Sheet dan Secret "${resolvedKey.missingSecretName}" belum diatur.`
            : 'API Key wajib diisi atau disimpan di kolom ApiKey Google Sheet global.',
        });
        return;
      }

      const headers: Record<string, string> = {
        Accept: 'application/json',
        Authorization: `Bearer ${resolvedKey.apiKey}`,
      };
      if (isOpenRouter) {
        headers['HTTP-Referer'] = getRefererHeader(req);
        headers['X-Title'] = 'KodeSync Studio';
      }

      let keyInfo: {
        valid: boolean;
        label?: string;
        usage?: number;
        limit?: number | null;
        isFreeTier?: boolean;
      } = { valid: true };

      if (isOpenRouter) {
        const keyRes = await fetch(`${baseUrl}/key`, {
          method: 'GET',
          headers,
          redirect: 'error',
        });
        const keyBody = await parseJsonSafe(keyRes);
        if (!keyRes.ok) {
          const errObj = keyBody.error as { message?: string } | undefined;
          res.status(keyRes.status).json({
            error:
              errObj?.message ||
              (typeof keyBody.message === 'string'
                ? keyBody.message
                : 'API Key tidak valid atau ditolak OpenRouter.'),
          });
          return;
        }
        const keyData = (keyBody.data || {}) as Record<string, unknown>;
        keyInfo = {
          valid: true,
          label: typeof keyData.label === 'string' ? keyData.label : undefined,
          usage: typeof keyData.usage === 'number' ? keyData.usage : undefined,
          limit: typeof keyData.limit === 'number' ? keyData.limit : null,
          isFreeTier: Boolean(keyData.is_free_tier),
        };
      }

      const modelsRes = await fetch(`${baseUrl}/models`, {
        method: 'GET',
        headers,
        redirect: 'error',
      });
      const modelsText = await modelsRes.text();
      let modelsData: Record<string, unknown> = {};
      let parsedArray: unknown = undefined;
      if (modelsText) {
        try {
          const parsed = JSON.parse(modelsText) as unknown;
          if (Array.isArray(parsed)) parsedArray = parsed;
          else if (parsed && typeof parsed === 'object') modelsData = parsed as Record<string, unknown>;
        } catch {
          modelsData = { message: modelsText.slice(0, 300) };
        }
      }

      if (!modelsRes.ok) {
        if (isOpenRouter) {
          // Key valid meskipun katalog model sementara gagal dimuat
          res.json({ keyInfo, models: [] });
          return;
        }
        const errObj = modelsData.error as { message?: string } | undefined;
        res.status(modelsRes.status).json({
          error:
            errObj?.message ||
            (typeof modelsData.message === 'string'
              ? modelsData.message
              : `Tes koneksi gagal (${modelsRes.status}). Periksa Base URL dan API Key.`),
        });
        return;
      }

      const models = extractModelsList(modelsData, parsedArray);
      res.json({ keyInfo, models });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Gagal mengetes koneksi ke provider.',
      });
    }
  });

  app.post('/api/openrouter/chat', handleProviderChatProxy);
  app.post('/api/provider/chat', handleProviderChatProxy);
}
