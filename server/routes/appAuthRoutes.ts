import { Router } from 'express';
import type { Request, Response } from 'express';
import {
  authenticateUserAccount,
  checkLoginRateLimit,
  clearLoginRateLimit,
  createAppSession,
  extractAppSessionToken,
  getAuthStatusSummary,
  recordFailedLogin,
  registerUserAccount,
  revokeAppSession,
} from '../appAuth.ts';

export function createAppAuthRouter(): Router {
  const router = Router();

  router.get('/status', async (req: Request, res: Response) => {
    const token = extractAppSessionToken(req);
    const status = await getAuthStatusSummary(token);
    res.json(status);
  });

  router.post('/register', async (req: Request, res: Response) => {
    const ipKey = req.ip || req.socket.remoteAddress || 'unknown';
    const rate = checkLoginRateLimit(ipKey);
    if (!rate.allowed) {
      res.status(429).json({
        error: `Terlalu banyak percobaan. Coba lagi dalam ${rate.retryAfterSec} detik.`,
      });
      return;
    }

    const username = typeof req.body?.username === 'string' ? req.body.username : '';
    const name = typeof req.body?.name === 'string' ? req.body.name : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const confirmPassword =
      typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword : password;

    const result = await registerUserAccount({ username, name, password, confirmPassword });
    if (!result.ok) {
      recordFailedLogin(ipKey);
      res.status(result.status).json({ error: result.error });
      return;
    }

    clearLoginRateLimit(ipKey);
    const session = createAppSession(result.user);
    res.status(201).json({
      authenticated: true,
      storage: result.storage,
      user: result.user,
      token: session.token,
      expiresAt: session.expiresAt,
    });
  });

  router.post('/login', async (req: Request, res: Response) => {
    const ipKey = req.ip || req.socket.remoteAddress || 'unknown';
    const rate = checkLoginRateLimit(ipKey);
    if (!rate.allowed) {
      res.status(429).json({
        error: `Terlalu banyak percobaan gagal. Coba lagi dalam ${rate.retryAfterSec} detik.`,
      });
      return;
    }

    const username = typeof req.body?.username === 'string' ? req.body.username : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    const result = await authenticateUserAccount(username, password);
    if (!result.ok) {
      recordFailedLogin(ipKey);
      res.status(result.status).json({ error: result.error });
      return;
    }

    clearLoginRateLimit(ipKey);
    const session = createAppSession(result.user);
    res.json({
      authenticated: true,
      storage: result.storage,
      user: result.user,
      token: session.token,
      expiresAt: session.expiresAt,
    });
  });

  router.post('/logout', (req: Request, res: Response) => {
    const token = extractAppSessionToken(req);
    revokeAppSession(token);
    res.json({ ok: true });
  });

  // Cegah request method yang salah pada /api/app-auth/* jatuh ke error sesi login
  router.use((req: Request, res: Response) => {
    res.status(405).json({
      error: `Metode permintaan autentikasi tidak didukung (${req.method} ${req.path || '/'}).`,
    });
  });

  return router;
}
