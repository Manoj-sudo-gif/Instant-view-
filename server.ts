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

// Server-side password & session state (never sent to the browser)
let claimedPasswordRecord: { salt: string; hashHex: string } | null = null;

// In-memory upload unlock tokens (TTL: 2 hours)
const TOKEN_TTL_MS = 2 * 60 * 60 * 1000;
const activeTokens = new Map<string, number>();

// Lightweight IP rate limiter for password attempts
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 10;
const failedAttempts = new Map<string, { count: number; resetAt: number }>();

function getEnvPassword(): string {
  return (process.env.SALES_UPLOAD_PASSWORD || '').trim();
}

function sha256Buffer(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

function hashWithScrypt(password: string, saltHex: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, saltHex, 64, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

function cleanupExpiredState(): void {
  const now = Date.now();
  for (const [token, expiresAt] of activeTokens.entries()) {
    if (expiresAt <= now) activeTokens.delete(token);
  }
  for (const [ip, entry] of failedAttempts.entries()) {
    if (entry.resetAt <= now) failedAttempts.delete(ip);
  }
}

function issueUploadToken(): string {
  cleanupExpiredState();
  const token = crypto.randomBytes(32).toString('hex');
  activeTokens.set(token, Date.now() + TOKEN_TTL_MS);
  return token;
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== 'string') return null;
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  return token || null;
}

function isTokenValid(token: string | null): boolean {
  if (!token) return false;
  cleanupExpiredState();
  const expiresAt = activeTokens.get(token);
  if (!expiresAt || expiresAt <= Date.now()) {
    if (token) activeTokens.delete(token);
    return false;
  }
  return true;
}

function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function isRateLimited(ip: string): boolean {
  cleanupExpiredState();
  const entry = failedAttempts.get(ip);
  if (!entry) return false;
  return entry.count >= MAX_FAILED_ATTEMPTS;
}

function recordFailedAttempt(ip: string): void {
  const now = Date.now();
  const existing = failedAttempts.get(ip);
  if (!existing || existing.resetAt <= now) {
    failedAttempts.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
  } else {
    existing.count += 1;
  }
}

function clearFailedAttempts(ip: string): void {
  failedAttempts.delete(ip);
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

  // Check whether the Sales Report upload password is configured on the server
  app.get('/api/sales-upload/status', (_req: Request, res: Response) => {
    const envSet = getEnvPassword().length > 0;
    const configured = envSet || claimedPasswordRecord !== null;
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      configured,
      source: envSet ? 'env' : claimedPasswordRecord ? 'setup' : 'none',
    });
  });

  // One-time first-run password setup when SALES_UPLOAD_PASSWORD env var is not configured yet
  app.post('/api/sales-upload/setup', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');

    if (getEnvPassword().length > 0 || claimedPasswordRecord !== null) {
      res.status(409).json({
        error: 'Sales Report password is already configured on the server.',
      });
      return;
    }

    const { password } = req.body ?? {};
    if (typeof password !== 'string') {
      res.status(400).json({ error: 'Password must be text.' });
      return;
    }

    const cleaned = password.trim();
    if (cleaned.length < 6 || cleaned.length > 128) {
      res.status(400).json({
        error: 'Password must be between 6 and 128 characters.',
      });
      return;
    }

    try {
      const salt = crypto.randomBytes(16).toString('hex');
      const derived = await hashWithScrypt(cleaned, salt);

      // Re-check atomically after async hash
      if (getEnvPassword().length > 0 || claimedPasswordRecord !== null) {
        res.status(409).json({
          error: 'Sales Report password is already configured on the server.',
        });
        return;
      }

      claimedPasswordRecord = { salt, hashHex: derived.toString('hex') };
      const token = issueUploadToken();
      res.status(201).json({ ok: true, token });
    } catch {
      res.status(500).json({ error: 'Could not configure password right now.' });
    }
  });

  // Verify the submitted Sales Report upload password strictly on the server
  app.post('/api/sales-upload/verify', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const ip = getClientIp(req);

    if (isRateLimited(ip)) {
      res.status(429).json({
        error: 'Too many failed attempts. Please wait 15 minutes and try again.',
      });
      return;
    }

    const { password } = req.body ?? {};
    const trimmedPassword = typeof password === 'string' ? password.trim() : '';
    if (!trimmedPassword || trimmedPassword.length > 128) {
      res.status(400).json({ error: 'Please enter a valid password.' });
      return;
    }

    const envPassword = getEnvPassword();
    let matched = false;

    try {
      if (envPassword.length > 0) {
        // Configured env var always overrides any fallback hash
        const expectedDigest = sha256Buffer(envPassword);
        const receivedDigest = sha256Buffer(trimmedPassword);
        matched = crypto.timingSafeEqual(expectedDigest, receivedDigest);
      } else if (claimedPasswordRecord) {
        const expectedHash = Buffer.from(claimedPasswordRecord.hashHex, 'hex');
        const candidateHash = await hashWithScrypt(trimmedPassword, claimedPasswordRecord.salt);
        if (candidateHash.length === expectedHash.length) {
          matched = crypto.timingSafeEqual(candidateHash, expectedHash);
        }
      } else {
        res.status(409).json({
          error: 'Password is not set up yet. Please set a password first.',
          needsSetup: true,
        });
        return;
      }
    } catch {
      res.status(500).json({ error: 'Unable to verify password right now.' });
      return;
    }

    if (!matched) {
      recordFailedAttempt(ip);
      res.status(401).json({ error: 'Incorrect password. Please try again.' });
      return;
    }

    clearFailedAttempts(ip);
    const token = issueUploadToken();
    res.json({ ok: true, token });
  });

  // Verify an existing in-memory Bearer token
  app.get('/api/sales-upload/session', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const token = extractBearerToken(req);
    if (!isTokenValid(token)) {
      res.status(401).json({ unlocked: false });
      return;
    }
    res.json({ unlocked: true });
  });

  // Revoke an active session token on Clear
  app.post('/api/sales-upload/logout', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const token = extractBearerToken(req);
    if (token) {
      activeTokens.delete(token);
    }
    res.json({ ok: true });
  });

  // Return clean JSON 404 for any unknown /api route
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
