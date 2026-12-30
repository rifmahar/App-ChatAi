import dns from 'node:dns/promises';
import net from 'node:net';

function isPrivateOrBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 192 && b === 0) return true; // 192.0.0.0/24
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmark range
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateOrBlockedIpv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::' || normalized === '::1') return true;
  if (normalized.startsWith('::ffff:')) {
    const mapped = normalized.slice(7);
    if (net.isIPv4(mapped)) return isPrivateOrBlockedIpv4(mapped);
    return true;
  }
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA fc00::/7
  if (
    normalized.startsWith('fe8') ||
    normalized.startsWith('fe9') ||
    normalized.startsWith('fea') ||
    normalized.startsWith('feb')
  ) {
    return true; // link-local fe80::/10
  }
  if (normalized.startsWith('ff')) return true; // multicast
  return false;
}

function isBlockedIpAddress(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return isPrivateOrBlockedIpv4(ip);
  if (family === 6) return isPrivateOrBlockedIpv6(ip);
  return true;
}

function isBlockedHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower) return true;
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === 'metadata.google.internal' ||
    lower === 'metadata'
  ) {
    return true;
  }
  return false;
}

export function normalizeBaseUrlString(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('Base URL provider wajib diisi.');
  }
  return trimmed.replace(/\/chat\/completions$/i, '').replace(/\/models$/i, '').replace(/\/+$/, '');
}

async function assertSafePublicHttpsUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Format Base URL tidak valid. Contoh: https://openrouter.ai/api/v1');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Demi keamanan, endpoint provider harus menggunakan HTTPS (https://...).');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Base URL tidak boleh mengandung kredensial username/password.');
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
  if (isBlockedHostname(hostname)) {
    throw new Error('Host lokal atau internal tidak diizinkan.');
  }

  if (net.isIP(hostname) !== 0) {
    if (isBlockedIpAddress(hostname)) {
      throw new Error('Alamat IP lokal/privat tidak diizinkan.');
    }
    return parsed;
  }

  try {
    const records = await dns.lookup(hostname, { all: true, verbatim: true });
    if (records.length === 0) {
      throw new Error('Domain provider tidak dapat diresolusi.');
    }
    for (const rec of records) {
      if (isBlockedIpAddress(rec.address)) {
        throw new Error('Domain provider mengarah ke alamat IP privat/internal yang diblokir.');
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('diblokir')) {
      throw err;
    }
    if (err instanceof Error && err.message.includes('diresolusi')) {
      throw err;
    }
    throw new Error(`Tidak dapat memverifikasi domain "${hostname}". Periksa kembali Base URL Anda.`);
  }

  return parsed;
}

export async function resolveProviderBaseUrl(rawBaseUrl: unknown): Promise<{
  baseUrl: string;
  hostname: string;
  isOpenRouter: boolean;
}> {
  if (typeof rawBaseUrl !== 'string' || !rawBaseUrl.trim()) {
    throw new Error('Base URL provider wajib diisi.');
  }
  const normalized = normalizeBaseUrlString(rawBaseUrl);
  const parsed = await assertSafePublicHttpsUrl(normalized);
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const baseUrl = `${parsed.origin}${cleanPath}`;
  const hostname = parsed.hostname.toLowerCase();
  return {
    baseUrl,
    hostname,
    isOpenRouter: hostname === 'openrouter.ai' || hostname.endsWith('.openrouter.ai'),
  };
}

export async function resolveProviderChatEndpoint(rawEndpoint: unknown): Promise<{
  chatUrl: string;
  hostname: string;
  isOpenRouter: boolean;
}> {
  const fallback = 'https://openrouter.ai/api/v1/chat/completions';
  const raw =
    typeof rawEndpoint === 'string' && rawEndpoint.trim() ? rawEndpoint.trim() : fallback;
  const parsed = await assertSafePublicHttpsUrl(raw);
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const finalPath = cleanPath.endsWith('/chat/completions')
    ? cleanPath
    : `${cleanPath}/chat/completions`;
  const hostname = parsed.hostname.toLowerCase();
  return {
    chatUrl: `${parsed.origin}${finalPath}`,
    hostname,
    isOpenRouter: hostname === 'openrouter.ai' || hostname.endsWith('.openrouter.ai'),
  };
}
