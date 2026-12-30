import type { AIProviderConfig } from '../types';
import { fetchJsonSafe, normalizeBaseUrlClient } from './api';

export type SheetKeyIntegrity =
  | 'verified'
  | 'mismatch'
  | 'plaintext'
  | 'decrypt_error'
  | 'none';

export type EncryptionSource = 'env_key' | 'admin_password' | 'missing';

export interface GlobalSheetsStatus {
  configured: boolean;
  spreadsheetId?: string;
  spreadsheetIdSource?: 'runtime' | 'env' | 'missing';
  serviceAccountEmail?: string;
  missingEnv: string[];
  encryptionReady?: boolean;
  encryptionSource?: EncryptionSource;
}

export interface SpreadsheetMetadata {
  spreadsheetId: string;
  title: string;
  tabName: string;
  tabs: string[];
  existingRowCount: number;
}

export interface LoadedSheetProvider {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  hasSheetApiKey: boolean;
  sheetApiKeyMask?: string;
  sheetKeyEncrypted?: boolean;
  sheetKeyIntegrity?: SheetKeyIntegrity;
  secretEnvName?: string;
  active: boolean;
}

export interface SavedKeyMeta {
  hasSheetApiKey: boolean;
  sheetApiKeyMask?: string;
  sheetKeyEncrypted?: boolean;
  sheetKeyIntegrity?: SheetKeyIntegrity;
}

export interface LoadedProvidersResult {
  metadata: SpreadsheetMetadata;
  providers: LoadedSheetProvider[];
  activeProviderId: string | null;
  skippedCount: number;
}

export async function getGlobalSheetsStatus(): Promise<GlobalSheetsStatus> {
  const { ok, data } = await fetchJsonSafe<GlobalSheetsStatus & { error?: string }>(
    '/api/sheets/status',
    undefined,
    'Gagal memeriksa status Google Sheets global.'
  );
  if (!ok) {
    return { configured: false, missingEnv: ['GOOGLE_SHEETS_SPREADSHEET_ID'] };
  }
  return data;
}

export async function updateGlobalSpreadsheetId(
  spreadsheetId: string
): Promise<GlobalSheetsStatus> {
  const { ok, data } = await fetchJsonSafe<GlobalSheetsStatus & { error?: string }>(
    '/api/sheets/config',
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ spreadsheetId }),
    },
    'Gagal menyimpan ID Google Sheet.',
    0
  );
  if (!ok) {
    throw new Error(data.error || 'Gagal menyimpan ID Google Sheet.');
  }
  return data;
}

export async function getGlobalSheetMetadata(): Promise<SpreadsheetMetadata> {
  const { ok, data } = await fetchJsonSafe<SpreadsheetMetadata & { error?: string }>(
    '/api/sheets/metadata',
    { method: 'POST' },
    'Gagal memeriksa metadata Google Sheets global.'
  );
  if (!ok) {
    throw new Error(data.error || 'Gagal memeriksa metadata Google Sheets global.');
  }
  return data;
}

export async function loadGlobalProvidersFromSheet(): Promise<LoadedProvidersResult> {
  const { ok, data } = await fetchJsonSafe<LoadedProvidersResult & { error?: string }>(
    '/api/sheets/providers',
    undefined,
    'Gagal memuat provider dari Google Sheets global.'
  );
  if (!ok) {
    throw new Error(data.error || 'Gagal memuat provider dari Google Sheets global.');
  }
  return data;
}

export async function saveGlobalProvidersToSheet(
  providers: AIProviderConfig[],
  activeProviderId: string
): Promise<{
  spreadsheetId: string;
  title: string;
  tabName: string;
  updatedRows: number;
  savedKeyMeta: Record<string, SavedKeyMeta>;
}> {
  const payload = {
    activeProviderId,
    providers: providers.map((p) => ({
      id: p.id,
      name: p.name,
      baseUrl: normalizeBaseUrlClient(p.baseUrl),
      model: p.model,
      apiKey: p.apiKey.trim(),
      preserveSheetApiKey: !p.clearSheetApiKey,
      clearSheetApiKey: Boolean(p.clearSheetApiKey),
      secretEnvName: p.secretEnvName,
      active: p.id === activeProviderId,
    })),
  };

  const { ok, data } = await fetchJsonSafe<{
    spreadsheetId?: string;
    title?: string;
    tabName?: string;
    updatedRows?: number;
    savedKeyMeta?: Record<string, SavedKeyMeta>;
    error?: string;
  }>(
    '/api/sheets/providers',
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    'Gagal menyimpan provider ke Google Sheets global.',
    0
  );
  if (!ok) {
    throw new Error(data.error || 'Gagal menyimpan provider ke Google Sheets global.');
  }
  return {
    spreadsheetId: data.spreadsheetId || '',
    title: data.title || 'Spreadsheet Global',
    tabName: data.tabName || 'Providers',
    updatedRows: data.updatedRows ?? providers.length,
    savedKeyMeta: data.savedKeyMeta || {},
  };
}
