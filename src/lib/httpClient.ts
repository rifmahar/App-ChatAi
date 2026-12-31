// Token sesi login pribadi hanya disimpan di memori JS aktif (tidak pernah di localStorage/sessionStorage).
let appSessionToken = '';
let appSessionEpoch = 0;
let authRequiredCallback: (() => void) | null = null;

export function setAppSessionToken(token: string): void {
  const next = token.trim();
  if (next !== appSessionToken) {
    appSessionToken = next;
    appSessionEpoch += 1;
  }
}

export function getAppSessionToken(): string {
  return appSessionToken;
}

export function getAppSessionEpoch(): number {
  return appSessionEpoch;
}

export function clearAppSessionToken(): void {
  if (appSessionToken) {
    appSessionToken = '';
    appSessionEpoch += 1;
  }
}

export function notifyAppAuthRequired(failedToken?: string, failedEpoch?: number): void {
  // Abaikan 401 dari request sesi sebelumnya atau request yang terlanjur berjalan sebelum login ulang selesai
  if (failedEpoch !== undefined && failedEpoch !== appSessionEpoch) {
    return;
  }
  if (failedToken !== undefined && failedToken !== appSessionToken) {
    return;
  }
  // Jangan tampilkan error "Sesi login telah berakhir" jika saat ini memang belum ada token sesi aktif
  if (!appSessionToken) {
    return;
  }
  appSessionToken = '';
  appSessionEpoch += 1;
  authRequiredCallback?.();
}

export function onAppAuthRequired(cb: (() => void) | null): void {
  authRequiredCallback = cb;
}

export function isHtmlPayload(contentType: string, text: string): boolean {
  const ct = contentType.toLowerCase();
  if (ct.includes('text/html')) return true;
  const trimmed = text.trimStart().slice(0, 80).toLowerCase();
  return trimmed.startsWith('<!doctype') || trimmed.startsWith('<html');
}

export function isRedirectResponse(res: Response): boolean {
  return res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400);
}

export function isProxyMethodDowngrade404(
  method: string,
  status: number,
  bodyText: string
): boolean {
  return (
    method.toUpperCase() !== 'GET' &&
    status === 404 &&
    bodyText.includes('Endpoint API tidak ditemukan (GET ')
  );
}

export async function warmupProxySession(signal?: AbortSignal): Promise<void> {
  try {
    await fetch('/api/app-auth/status', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: mergeAppSessionHeaders(),
      signal,
    });
  } catch {
    // Abaikan kegagalan sementara saat warmup; percobaan ulang request utama akan menanganinya
  }
}

export function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function mergeAppSessionHeaders(initHeaders?: HeadersInit): Record<string, string> {
  const merged: Record<string, string> = {};
  if (initHeaders instanceof Headers) {
    initHeaders.forEach((v, k) => {
      merged[k] = v;
    });
  } else if (Array.isArray(initHeaders)) {
    for (const [k, v] of initHeaders) {
      merged[k] = v;
    }
  } else if (initHeaders) {
    Object.assign(merged, initHeaders);
  }
  if (appSessionToken) {
    merged['X-App-Session'] = appSessionToken;
  }
  return merged;
}

export async function fetchJsonSafe<T>(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  fallbackError: string,
  maxHtmlRetries = 2
): Promise<{ status: number; ok: boolean; data: T }> {
  let attempt = 0;
  const urlStr = typeof input === 'string' ? input : input.toString();
  const isPublicAppAuth = urlStr.startsWith('/api/app-auth/');
  const method = (init?.method || 'GET').toUpperCase();
  // Untuk POST/PUT/DELETE, pastikan 3xx dari proxy tidak diam-diam menurunkan method menjadi GET
  const effectiveTransportRetries = Math.max(2, maxHtmlRetries);

  const startEpoch = appSessionEpoch;

  while (true) {
    if (!isPublicAppAuth && appSessionEpoch !== startEpoch) {
      throw new Error('Permintaan dibatalkan karena status sesi login telah berubah.');
    }
    const attemptToken = appSessionToken;
    const attemptEpoch = appSessionEpoch;

    let res: Response;
    try {
      res = await fetch(input, {
        ...init,
        credentials: init?.credentials ?? 'include',
        redirect: init?.redirect ?? (method === 'GET' ? 'follow' : 'manual'),
        headers: mergeAppSessionHeaders(init?.headers),
      });
    } catch (err) {
      if (
        attempt < effectiveTransportRetries &&
        !(err instanceof DOMException && err.name === 'AbortError')
      ) {
        attempt += 1;
        await warmupProxySession(init?.signal ?? undefined);
        await sleepWithAbort(350 * attempt, init?.signal ?? undefined);
        continue;
      }
      throw err;
    }

    if (isRedirectResponse(res)) {
      if (attempt < effectiveTransportRetries) {
        attempt += 1;
        await warmupProxySession(init?.signal ?? undefined);
        await sleepWithAbort(350 * attempt, init?.signal ?? undefined);
        continue;
      }
      throw new Error(
        'Koneksi proxy sempat mengalihkan permintaan. Silakan ulangi perintah Anda.'
      );
    }

    const contentType = res.headers.get('content-type') || '';
    const rawText = await res.text();

    if (
      isHtmlPayload(contentType, rawText) ||
      isProxyMethodDowngrade404(method, res.status, rawText)
    ) {
      if (attempt < effectiveTransportRetries) {
        attempt += 1;
        await warmupProxySession(init?.signal ?? undefined);
        await sleepWithAbort(450 * attempt, init?.signal ?? undefined);
        continue;
      }
      throw new Error(
        isHtmlPayload(contentType, rawText)
          ? 'Server sedang bersiap atau mengembalikan halaman HTML, bukan JSON. Coba muat ulang perintah.'
          : 'Permintaan sempat dialihkan oleh proxy sebelum sampai ke server. Silakan coba lagi.'
      );
    }

    if (!rawText.trim()) {
      if (!res.ok) {
        throw new Error(`${fallbackError} (${res.status})`);
      }
      return { status: res.status, ok: res.ok, data: {} as T };
    }

    try {
      const parsed = JSON.parse(rawText) as T;
      if (
        !isPublicAppAuth &&
        res.status === 401 &&
        parsed &&
        typeof parsed === 'object' &&
        (parsed as { code?: string }).code === 'APP_AUTH_REQUIRED'
      ) {
        notifyAppAuthRequired(attemptToken, attemptEpoch);
      }
      return { status: res.status, ok: res.ok, data: parsed };
    } catch {
      throw new Error(
        !res.ok
          ? `${fallbackError} (${res.status}): ${rawText.slice(0, 180)}`
          : 'Respons server bukan format JSON yang valid. Coba ulangi beberapa saat lagi.'
      );
    }
  }
}
