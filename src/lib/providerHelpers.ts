/**
 * providerHelpers — helper bersama untuk validasi Base URL, nama Secret server,
 * tes koneksi gateway, dan filter daftar model (dipakai oleh modal Edit Provider
 * Gateway maupun Tab Provider Asisten Koding).
 */
import type { OpenRouterKeyInfo, OpenRouterModel } from '../types';
import { normalizeBaseUrlClient, testProviderConnection } from './providerClient';

const SECRET_NAME_RE = /^[A-Z][A-Z0-9_]{2,60}_API_KEY$/;

export function normalizeSecretEnvName(raw: string): string {
  return raw.trim().toUpperCase();
}

export function isValidSecretEnvName(cleanName: string): boolean {
  if (!cleanName) return true;
  return SECRET_NAME_RE.test(cleanName) && cleanName !== 'GEMINI_API_KEY';
}

export function isFreeModel(model: OpenRouterModel): boolean {
  return (
    model.id.toLowerCase().includes(':free') ||
    (model.promptPrice === '0' && model.completionPrice === '0')
  );
}

export function filterProviderModels(
  models: OpenRouterModel[],
  query: string,
  freeOnly: boolean
): OpenRouterModel[] {
  const q = query.trim().toLowerCase();
  return models.filter((m) => {
    if (freeOnly && !isFreeModel(m)) return false;
    if (!q) return true;
    return m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q);
  });
}

export function validateGatewayBaseUrl(
  rawUrl: string
): { ok: true; cleanUrl: string } | { ok: false; error: string } {
  const cleanUrl = normalizeBaseUrlClient(rawUrl);
  if (!cleanUrl) {
    return { ok: false, error: 'Isi Base URL terlebih dahulu.' };
  }
  if (!cleanUrl.startsWith('https://')) {
    return { ok: false, error: 'Base URL harus diawali dengan https://' };
  }
  return { ok: true, cleanUrl };
}

export interface GatewayConnectionTestParams {
  baseUrl: string;
  apiKey: string;
  secretEnvName?: string;
  providerId?: string;
  configuredSecrets: string[];
  hasActiveSheetKey?: boolean;
}

export interface GatewayConnectionTestResult {
  ok: boolean;
  cleanUrl: string;
  keyInfo: OpenRouterKeyInfo | null;
  models: OpenRouterModel[];
  message: string;
}

export async function runGatewayConnectionTest(
  params: GatewayConnectionTestParams
): Promise<GatewayConnectionTestResult> {
  const urlCheck = validateGatewayBaseUrl(params.baseUrl);
  if (!urlCheck.ok) {
    return {
      ok: false,
      cleanUrl: '',
      keyInfo: null,
      models: [],
      message: urlCheck.error,
    };
  }

  const cleanSecretName = normalizeSecretEnvName(params.secretEnvName || '');
  if (!isValidSecretEnvName(cleanSecretName)) {
    return {
      ok: false,
      cleanUrl: urlCheck.cleanUrl,
      keyInfo: null,
      models: [],
      message:
        'Nama Secret harus huruf besar berakhiran _API_KEY (contoh: GROQ_API_KEY) dan tidak boleh GEMINI_API_KEY.',
    };
  }

  const isSecretConfigured =
    Boolean(cleanSecretName) && params.configuredSecrets.includes(cleanSecretName);
  const trimmedKey = params.apiKey.trim();

  if (!trimmedKey && !params.hasActiveSheetKey && !isSecretConfigured) {
    return {
      ok: false,
      cleanUrl: urlCheck.cleanUrl,
      keyInfo: null,
      models: [],
      message:
        'Masukkan API Key atau pilih nama Secret server yang sudah tersedia terlebih dahulu.',
    };
  }

  try {
    const result = await testProviderConnection(
      urlCheck.cleanUrl,
      trimmedKey,
      cleanSecretName || undefined,
      params.hasActiveSheetKey ? params.providerId : undefined
    );
    return {
      ok: true,
      cleanUrl: urlCheck.cleanUrl,
      keyInfo: result.keyInfo,
      models: result.models,
      message:
        result.models.length > 0
          ? `Terhubung! ${result.models.length} model dimuat ke dropdown.`
          : 'Koneksi berhasil, tetapi endpoint tidak mengembalikan daftar model (ketik ID model manual).',
    };
  } catch (err) {
    return {
      ok: false,
      cleanUrl: urlCheck.cleanUrl,
      keyInfo: null,
      models: [],
      message:
        err instanceof Error ? err.message : 'Tes koneksi gagal. Periksa Base URL dan API Key.',
    };
  }
}
