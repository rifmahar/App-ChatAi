import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { requireAppAuth } from './server/appAuth.ts';
import { isAllowedRequestOrigin } from './server/oauthHelpers.ts';
import { createAppAuthRouter } from './server/routes/appAuthRoutes.ts';
import { createSheetsRouter } from './server/routes/sheetsRoutes.ts';
import { createDriveChatRouter } from './server/routes/driveChatRoutes.ts';
import { mountProviderRoutes } from './server/routes/providerRoutes.ts';
import {
  mountGitHubApiRoutes,
  mountGitHubOAuthCallbackRoute,
} from './server/routes/githubRoutes.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '25mb' }));

// Header keamanan dasar untuk preview iFrame & API
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
  }
  next();
});

// Preflight CORS same-origin untuk /api/* sebelum pengecekan sesi
app.options('/api/*', (req: Request, res: Response) => {
  if (isAllowedRequestOrigin(req) && typeof req.headers.origin === 'string') {
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-App-Session');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.status(204).end();
});

// Rute publik: autentikasi akun aplikasi & callback redirect GitHub OAuth
app.use('/api/app-auth', createAppAuthRouter());
mountGitHubOAuthCallbackRoute(app);

// Proteksi wajib untuk seluruh endpoint API lain (Sheets, Multi-Provider, Secrets, GitHub)
app.use('/api', requireAppAuth);

// Rute API terproteksi per domain
app.use('/api/sheets', createSheetsRouter());
app.use('/api/drive-chat', createDriveChatRouter());
mountProviderRoutes(app);
mountGitHubApiRoutes(app);

// Pastikan endpoint /api/* yang tidak dikenal selalu mengembalikan JSON (bukan HTML)
app.use('/api', (req: Request, res: Response) => {
  res.status(404).json({ error: `Endpoint API tidak ditemukan (${req.method} ${req.path}).` });
});

app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  if (req.path.startsWith('/api/')) {
    const status =
      typeof (err as { status?: number })?.status === 'number'
        ? (err as { status: number }).status
        : 500;
    const message =
      status === 413
        ? 'Ukuran payload melebihi batas server (25 MB). Aktifkan Mode Sandbox Ringan atau kurangi file lampiran.'
        : err instanceof Error
        ? err.message
        : 'Terjadi kesalahan internal server.';
    res.status(status).json({ error: message });
    return;
  }
  next(err);
});

async function startServer(): Promise<void> {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build tidak ditemukan. Jalankan npm run build terlebih dahulu.');
      }
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`KodeSync Studio berjalan di http://localhost:${PORT}`);
  });
  server.requestTimeout = 650_000;
}

startServer().catch((err) => {
  console.error('Gagal memulai server:', err);
  process.exit(1);
});
