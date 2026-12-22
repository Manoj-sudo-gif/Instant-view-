import crypto from 'crypto';
import type { IncomingMessage, ServerResponse } from 'http';

interface VercelRequest extends IncomingMessage {
  body?: unknown;
  method?: string;
}

interface VercelResponse extends ServerResponse {
  status?: (code: number) => VercelResponse;
  json?: (data: unknown) => void;
}

function sha256Buffer(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

function sendJson(res: VercelResponse, statusCode: number, payload: unknown): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    res.status(statusCode).json(payload);
    return;
  }
  res.statusCode = statusCode;
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req: VercelRequest): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object') {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string') {
    try {
      const parsed = JSON.parse(req.body);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += String(chunk);
      if (raw.length > 16 * 1024) {
        resolve({});
      }
    });
    req.on('end', () => {
      try {
        const parsed = JSON.parse(raw || '{}');
        resolve(parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {});
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const expected = (process.env.SALES_UPLOAD_PASSWORD || '').trim();
  if (!expected) {
    sendJson(res, 503, {
      error: 'Sales Report password is not configured on the server (SALES_UPLOAD_PASSWORD).',
    });
    return;
  }

  const body = await readJsonBody(req);
  const rawPassword = body.password;
  const candidate = typeof rawPassword === 'string' ? rawPassword.trim() : '';
  if (!candidate || candidate.length > 128) {
    sendJson(res, 400, { error: 'Please enter a valid password.' });
    return;
  }

  const matched = crypto.timingSafeEqual(sha256Buffer(expected), sha256Buffer(candidate));
  if (!matched) {
    sendJson(res, 401, { error: 'Incorrect password. Please try again.' });
    return;
  }

  sendJson(res, 200, { ok: true });
}
