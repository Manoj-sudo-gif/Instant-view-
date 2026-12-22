import 'dotenv/config';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

function sha256Buffer(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

  // Simple, fast server-side password check (password stays strictly in server env)
  app.post('/api/sales-upload/verify', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');

    const expected = (process.env.SALES_UPLOAD_PASSWORD || '').trim();
    if (!expected) {
      res.status(503).json({
        error: 'Sales Report password is not configured on the server (SALES_UPLOAD_PASSWORD).',
      });
      return;
    }

    const rawPassword = req.body?.password;
    const candidate = typeof rawPassword === 'string' ? rawPassword.trim() : '';
    if (!candidate || candidate.length > 128) {
      res.status(400).json({ error: 'Please enter a valid password.' });
      return;
    }

    const matched = crypto.timingSafeEqual(sha256Buffer(expected), sha256Buffer(candidate));
    if (!matched) {
      res.status(401).json({ error: 'Incorrect password. Please try again.' });
      return;
    }

    res.json({ ok: true });
  });

  // Return clean JSON 404 for unknown /api routes
  app.all('/api/*', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).json({ error: 'API route not found.' });
  });

  // Always return JSON for body-parser or unexpected /api errors
  app.use(
    (err: { status?: number; type?: string }, req: Request, res: Response, next: NextFunction) => {
      if (!req.path.startsWith('/api/')) {
        next(err);
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      if (err?.type === 'entity.parse.failed') {
        res.status(400).json({ error: 'Invalid JSON request body.' });
        return;
      }
      if (err?.type === 'entity.too.large') {
        res.status(413).json({ error: 'Request payload too large.' });
        return;
      }
      res.status(err?.status && err.status >= 400 && err.status < 600 ? err.status : 500).json({
        error: 'Server error while processing request.',
      });
    }
  );

  if (isProduction) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Instant View server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
