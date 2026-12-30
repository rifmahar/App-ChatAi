import { Router } from 'express';
import type { Request, Response } from 'express';
import {
  extractAppSessionToken,
  getAppSession,
  requireAdminRole,
} from '../appAuth.ts';
import {
  fetchGlobalSheetMetadata,
  getGlobalSheetsStatus,
  readGlobalProvidersFromSheet,
  setRuntimeSpreadsheetId,
  writeGlobalProvidersToSheet,
  type SheetProviderInput,
} from '../sheetsService.ts';

export function createSheetsRouter(): Router {
  const router = Router();

  router.get('/status', (req: Request, res: Response) => {
    const session = getAppSession(extractAppSessionToken(req));
    const status = getGlobalSheetsStatus();
    if (session?.user.role !== 'admin') {
      res.json({
        configured: status.configured,
        missingEnv: [],
        encryptionReady: status.encryptionReady,
        encryptionSource: status.encryptionSource,
      });
      return;
    }
    res.json(status);
  });

  router.put('/config', requireAdminRole, (req: Request, res: Response) => {
    const rawId = typeof req.body?.spreadsheetId === 'string' ? req.body.spreadsheetId : '';
    const result = setRuntimeSpreadsheetId(rawId);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json(getGlobalSheetsStatus());
  });

  router.post('/metadata', requireAdminRole, async (_req: Request, res: Response) => {
    try {
      const metadata = await fetchGlobalSheetMetadata();
      res.json(metadata);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Gagal memeriksa metadata Google Sheets global.',
      });
    }
  });

  router.get('/providers', async (_req: Request, res: Response) => {
    try {
      const data = await readGlobalProvidersFromSheet();
      res.json(data);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Gagal membaca provider dari Google Sheets global.',
      });
    }
  });

  router.put('/providers', requireAdminRole, async (req: Request, res: Response) => {
    try {
      const rawProviders = Array.isArray(req.body?.providers) ? req.body.providers : null;
      if (!rawProviders) {
        res.status(400).json({ error: 'Format daftar provider tidak valid.' });
        return;
      }
      const sanitized: SheetProviderInput[] = rawProviders
        .filter((p: unknown) => p && typeof p === 'object')
        .map((p: Record<string, unknown>) => ({
          id: typeof p.id === 'string' ? p.id : '',
          name: typeof p.name === 'string' ? p.name : '',
          baseUrl: typeof p.baseUrl === 'string' ? p.baseUrl : '',
          model: typeof p.model === 'string' ? p.model : '',
          apiKey: typeof p.apiKey === 'string' ? p.apiKey : '',
          preserveSheetApiKey: p.preserveSheetApiKey !== false,
          clearSheetApiKey: Boolean(p.clearSheetApiKey),
          secretEnvName: typeof p.secretEnvName === 'string' ? p.secretEnvName : undefined,
          active: Boolean(p.active),
        }));
      const activeProviderId =
        typeof req.body?.activeProviderId === 'string' ? req.body.activeProviderId : '';
      const saved = await writeGlobalProvidersToSheet(sanitized, activeProviderId);
      res.json(saved);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Gagal menyimpan provider ke Google Sheets global.',
      });
    }
  });

  return router;
}
