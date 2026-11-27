import express from 'express';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import {
  getStoredMedia,
  isAllowedCdnHost,
  resolveInstagramMedia,
  safeFetch,
} from './server/instagram.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const MAX_VIDEO_BYTES = 250 * 1024 * 1024;
const MAX_IMAGE_BYTES = 35 * 1024 * 1024;
const MAX_THUMB_BYTES = 15 * 1024 * 1024;

// Parse TRUST_PROXY env var (supports "true", "false", or hop count like "2" for Cloudflare + reverse proxy)
function parseTrustProxy(raw: string | undefined): boolean | number {
  if (!raw || !raw.trim()) return 1;
  const val = raw.trim().toLowerCase();
  if (val === 'true') return true;
  if (val === 'false' || val === '0') return false;
  const num = Number(val);
  return Number.isInteger(num) && num > 0 ? num : 1;
}

const TRUST_PROXY_SETTING = parseTrustProxy(process.env.TRUST_PROXY);

// Per-IP rate limiting for /api/resolve
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 35;
const rateBucket = new Map<string, { count: number; resetAt: number }>();

function getClientIp(req: express.Request): string {
  if (TRUST_PROXY_SETTING !== false) {
    const cfIp = req.headers['cf-connecting-ip'];
    if (typeof cfIp === 'string' && net.isIP(cfIp.trim()) !== 0) {
      return cfIp.trim();
    }
  }
  return req.ip || 'unknown';
}

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = rateBucket.get(ip);
  if (!entry || entry.resetAt <= now) {
    if (rateBucket.size > 5000) {
      for (const [k, v] of rateBucket) {
        if (v.resetAt <= now) rateBucket.delete(k);
      }
    }
    rateBucket.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  if (entry.count >= RATE_MAX_REQUESTS) {
    return false;
  }
  entry.count += 1;
  return true;
}

function sanitizeHeaderFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'NirnayDown_media';
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', TRUST_PROXY_SETTING);
  app.use(express.json({ limit: '16kb' }));

  // Banner / maintenance status endpoint (controllable via optional env vars if needed)
  app.get('/api/banner', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const maint = process.env.MAINTENANCE_MODE === 'true';
    res.json({
      on: false,
      maint,
      hard: maint,
      msg: maint ? process.env.MAINTENANCE_MESSAGE || 'Back shortly.' : '',
      admin_maint: false,
    });
  });

  // Resolve public Instagram reel, post, or carousel URL into server-registered media items
  app.post('/api/resolve', async (req, res) => {
    const clientIp = getClientIp(req);
    if (!checkRateLimit(clientIp)) {
      res.status(429).json({ error: 'Too many requests. Wait a moment and try again.' });
      return;
    }

    const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
    if (!rawUrl.trim() || rawUrl.length > 2048) {
      res.status(400).json({ error: 'Paste a valid public Instagram reel or post link.' });
      return;
    }

    try {
      const result = await resolveInstagramMedia(rawUrl);
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Couldn’t download from that link. Make sure it is a public Instagram reel or post.';
      res.status(422).json({ error: message });
    }
  });

  // Stream downloadable media directly from verified Instagram CDN using opaque server token
  app.get('/api/download/:id', async (req, res) => {
    const entry = getStoredMedia(req.params.id);
    if (!entry) {
      res.status(404).json({ error: 'Download link expired. Paste the Instagram link again.' });
      return;
    }

    try {
      const upstream = await safeFetch(entry.mediaUrl, isAllowedCdnHost, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: '*/*',
        },
        timeoutMs: 30000,
      });

      if (!upstream.ok || !upstream.body) {
        res.status(502).json({ error: 'Could not download file from Instagram CDN.' });
        return;
      }

      const contentType =
        upstream.headers.get('content-type') ||
        (entry.isVideo ? 'video/mp4' : 'image/jpeg');
      const contentLengthHeader = upstream.headers.get('content-length');
      const maxBytes = entry.isVideo ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;

      if (contentLengthHeader) {
        const parsedLen = Number(contentLengthHeader);
        if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
          res.status(413).json({ error: 'Media file exceeds maximum supported size.' });
          return;
        }
        if (Number.isFinite(parsedLen) && parsedLen > 0) {
          res.setHeader('Content-Length', String(parsedLen));
        }
      }

      const safeName = sanitizeHeaderFilename(entry.filename);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=300');

      const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
      let transferred = 0;
      nodeStream.on('data', (chunk: Buffer) => {
        transferred += chunk.length;
        if (transferred > maxBytes) {
          nodeStream.destroy(new Error('File size limit exceeded'));
        }
      });
      nodeStream.on('error', () => {
        if (!res.headersSent) {
          res.status(502).end();
        } else {
          res.end();
        }
      });
      res.on('close', () => {
        nodeStream.destroy();
      });

      nodeStream.pipe(res);
    } catch {
      if (!res.headersSent) {
        res.status(502).json({ error: 'Failed to stream media file.' });
      }
    }
  });

  // Stream inline thumbnail preview for carousel picker items using opaque server token
  app.get('/api/thumb/:id', async (req, res) => {
    const entry = getStoredMedia(req.params.id);
    if (!entry) {
      res.status(404).end();
      return;
    }

    try {
      const upstream = await safeFetch(entry.thumbUrl, isAllowedCdnHost, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'image/*,*/*;q=0.8',
        },
        timeoutMs: 15000,
      });

      if (!upstream.ok || !upstream.body) {
        res.status(502).end();
        return;
      }

      const contentType = upstream.headers.get('content-type') || 'image/jpeg';
      if (!contentType.toLowerCase().startsWith('image/')) {
        res.status(415).end();
        return;
      }

      const contentLengthHeader = upstream.headers.get('content-length');
      if (contentLengthHeader) {
        const parsedLen = Number(contentLengthHeader);
        if (Number.isFinite(parsedLen) && parsedLen > MAX_THUMB_BYTES) {
          res.status(413).end();
          return;
        }
        if (Number.isFinite(parsedLen) && parsedLen > 0) {
          res.setHeader('Content-Length', String(parsedLen));
        }
      }

      res.setHeader('Content-Type', contentType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=600');

      const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
      let transferred = 0;
      nodeStream.on('data', (chunk: Buffer) => {
        transferred += chunk.length;
        if (transferred > MAX_THUMB_BYTES) {
          nodeStream.destroy(new Error('Thumbnail size limit exceeded'));
        }
      });
      nodeStream.on('error', () => {
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      res.on('close', () => nodeStream.destroy());

      nodeStream.pipe(res);
    } catch {
      if (!res.headersSent) res.status(502).end();
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NirnayDown server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
