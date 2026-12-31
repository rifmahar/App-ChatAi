import { Router } from 'express';
import type { Request, Response } from 'express';
import {
  extractAppSessionToken,
  getAppSession,
  requireAdminRole,
} from '../appAuth.ts';
import {
  deleteServerDriveChatFile,
  getDriveChatServiceStatus,
  listServerDriveChatFiles,
  readServerDriveChatFile,
  setRuntimeDriveFolderId,
  upsertServerDriveChatFile,
  verifyServerDriveFolderAccess,
} from '../driveChatService.ts';

function getErrorStatus(err: unknown): number {
  const s = (err as { status?: number })?.status;
  return typeof s === 'number' && s >= 400 && s < 600 ? s : 400;
}

export function createDriveChatRouter(): Router {
  const router = Router();

  router.get('/status', (req: Request, res: Response) => {
    const session = getAppSession(extractAppSessionToken(req));
    const status = getDriveChatServiceStatus();
    if (session?.user.role !== 'admin') {
      res.json({
        configured: status.configured,
        missingEnv: [],
      });
      return;
    }
    res.json(status);
  });

  router.put('/config', requireAdminRole, async (req: Request, res: Response) => {
    const rawId = typeof req.body?.folderId === 'string' ? req.body.folderId : '';
    const updated = setRuntimeDriveFolderId(rawId);
    if (!updated.ok) {
      res.status(400).json({ error: updated.error });
      return;
    }
    const status = getDriveChatServiceStatus();
    if (!status.configured) {
      res.json({ ...status, folderName: undefined });
      return;
    }
    try {
      const folder = await verifyServerDriveFolderAccess();
      res.json({ ...status, folderName: folder.name });
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Folder Google Drive tersimpan tetapi gagal diverifikasi.',
      });
    }
  });

  router.get('/files', async (req: Request, res: Response) => {
    const session = getAppSession(extractAppSessionToken(req));
    if (!session) {
      res.status(401).json({ error: 'Sesi login diperlukan.', code: 'APP_AUTH_REQUIRED' });
      return;
    }
    try {
      const includeAllForAdmin = req.query.scope === 'all' && session.user.role === 'admin';
      const files = await listServerDriveChatFiles(session.user, { includeAllForAdmin });
      res.json({ files });
    } catch (err) {
      res.status(getErrorStatus(err)).json({
        error: err instanceof Error ? err.message : 'Gagal membaca daftar file JSON di Google Drive.',
      });
    }
  });

  router.get('/files/:fileId', async (req: Request, res: Response) => {
    const session = getAppSession(extractAppSessionToken(req));
    if (!session) {
      res.status(401).json({ error: 'Sesi login diperlukan.', code: 'APP_AUTH_REQUIRED' });
      return;
    }
    try {
      const record = await readServerDriveChatFile(String(req.params.fileId || ''), session.user);
      res.json(record);
    } catch (err) {
      res.status(getErrorStatus(err)).json({
        error: err instanceof Error ? err.message : 'Gagal memuat riwayat chat dari Google Drive.',
      });
    }
  });

  router.post('/files', async (req: Request, res: Response) => {
    const session = getAppSession(extractAppSessionToken(req));
    if (!session) {
      res.status(401).json({ error: 'Sesi login diperlukan.', code: 'APP_AUTH_REQUIRED' });
      return;
    }
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const entry = await upsertServerDriveChatFile(session.user, body);
      res.status(201).json({ file: entry });
    } catch (err) {
      res.status(getErrorStatus(err)).json({
        error: err instanceof Error ? err.message : 'Gagal menyimpan file JSON ke Google Drive.',
      });
    }
  });

  router.patch('/files/:fileId', async (req: Request, res: Response) => {
    const session = getAppSession(extractAppSessionToken(req));
    if (!session) {
      res.status(401).json({ error: 'Sesi login diperlukan.', code: 'APP_AUTH_REQUIRED' });
      return;
    }
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const entry = await upsertServerDriveChatFile(
        session.user,
        body,
        String(req.params.fileId || '')
      );
      res.json({ file: entry });
    } catch (err) {
      res.status(getErrorStatus(err)).json({
        error: err instanceof Error ? err.message : 'Gagal memperbarui file JSON di Google Drive.',
      });
    }
  });

  router.delete('/files/:fileId', async (req: Request, res: Response) => {
    const session = getAppSession(extractAppSessionToken(req));
    if (!session) {
      res.status(401).json({ error: 'Sesi login diperlukan.', code: 'APP_AUTH_REQUIRED' });
      return;
    }
    try {
      await deleteServerDriveChatFile(String(req.params.fileId || ''), session.user);
      res.json({ ok: true });
    } catch (err) {
      res.status(getErrorStatus(err)).json({
        error: err instanceof Error ? err.message : 'Gagal menghapus file JSON di Google Drive.',
      });
    }
  });

  return router;
}
