import express from 'express';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import { clearAllCaches } from './cache.js';
import { pingMovieBox } from './moviebox.js';
import {
  getFacets,
  getMovies,
  getSeries,
  getSeriesDetail,
  getSuggestions,
  pingViralTry,
  resetCircuitBreakers,
  resolvePlay,
} from './viraltry.js';
import { srtToVtt, validateProxyUrl } from './utils.js';

const PROXY_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Vercel Serverless Functions cap single response payloads (~4.5 MB).
// Capping open-ended Range requests to 4 MB lets HTML5 <video> stream large MP4s smoothly chunk-by-chunk.
const VERCEL_MAX_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB

function clampRangeForServerless(rangeHeader: string | undefined, isMediaFile: boolean): string | undefined {
  if (process.env.VERCEL !== '1') return rangeHeader;

  if (!rangeHeader) {
    // Only synthesize a ranged request for binary media files, not manifests
    return isMediaFile ? `bytes=0-${VERCEL_MAX_CHUNK_BYTES - 1}` : undefined;
  }

  const match = rangeHeader.trim().match(/^bytes=(\d+)-(\d*)$/i);
  if (!match) return rangeHeader;

  const start = Number(match[1]);
  if (!Number.isFinite(start) || start < 0) return rangeHeader;

  const endStr = match[2];
  if (!endStr) {
    return `bytes=${start}-${start + VERCEL_MAX_CHUNK_BYTES - 1}`;
  }

  const end = Number(endStr);
  if (!Number.isFinite(end) || end < start) return rangeHeader;

  if (end - start + 1 > VERCEL_MAX_CHUNK_BYTES) {
    return `bytes=${start}-${start + VERCEL_MAX_CHUNK_BYTES - 1}`;
  }

  return rangeHeader;
}

async function proxyMediaRequest(
  req: express.Request,
  res: express.Response,
  targetUrl: URL,
  rawCookie: string
) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type, Accept');
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Content-Length, Content-Range, Accept-Ranges, Content-Type'
  );

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const lowerPath = targetUrl.pathname.toLowerCase();
  const isManifest = lowerPath.endsWith('.mpd') || lowerPath.endsWith('.m3u8');
  const incomingRange = req.headers.range ? String(req.headers.range) : undefined;
  const effectiveRange = clampRangeForServerless(incomingRange, !isManifest);

  const headers: Record<string, string> = {
    'User-Agent': PROXY_UA,
    Accept: '*/*',
  };
  // Intentionally omit Referer to avoid CDN HTTP 429
  if (effectiveRange) {
    headers.Range = effectiveRange;
  }
  if (rawCookie) {
    headers.Cookie = rawCookie;
  }

  const controller = new AbortController();
  // Use res.on('close') instead of req.on('close') so Node does not abort GET streams early
  res.on('close', () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  });

  try {
    const upstream = await fetch(targetUrl.toString(), {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      headers,
      signal: controller.signal,
      redirect: 'follow',
    });

    const finalUrl = upstream.url ? validateProxyUrl(upstream.url) : targetUrl;
    if (!finalUrl) {
      res.status(403).end('Redirect blocked');
      return;
    }

    res.status(upstream.status);
    const forwardHeaders = [
      'content-type',
      'content-length',
      'content-range',
      'accept-ranges',
      'cache-control',
      'etag',
      'last-modified',
    ];
    for (const h of forwardHeaders) {
      const val = upstream.headers.get(h);
      if (val) res.setHeader(h, val);
    }

    // Normalize generic octet-stream for video files and enforce inline playback
    const rawCt = (upstream.headers.get('content-type') || '').toLowerCase();
    if ((!rawCt || rawCt.includes('octet-stream')) && lowerPath.endsWith('.mp4')) {
      res.setHeader('Content-Type', 'video/mp4');
    } else if ((!rawCt || rawCt.includes('octet-stream')) && lowerPath.endsWith('.m4s')) {
      res.setHeader('Content-Type', 'video/iso.segment');
    }
    res.setHeader('Content-Disposition', 'inline');

    if (!upstream.headers.get('accept-ranges')) {
      res.setHeader('Accept-Ranges', 'bytes');
    }

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    // Rewrite DASH .mpd manifests so segments also flow through our /api/dash proxy
    const isMpd = rawCt.includes('dash+xml') || lowerPath.endsWith('.mpd');
    if (isMpd && upstream.ok) {
      const text = await upstream.text();
      res.removeHeader('content-length');
      res.setHeader('Content-Type', 'application/dash+xml; charset=utf-8');

      const toDashProxyBase = (absBase: string): string => {
        const encoded = Buffer.from(absBase, 'utf8').toString('base64url');
        const cookieSuffix = rawCookie ? `?cookie=${encodeURIComponent(rawCookie)}` : '';
        return `/api/dash/${encoded}/${cookieSuffix}`;
      };

      const baseDir = new URL('.', finalUrl.toString()).toString();
      let rewritten = text;
      if (/<BaseURL>/i.test(rewritten)) {
        rewritten = rewritten.replace(/<BaseURL>([^<]+)<\/BaseURL>/gi, (_m, inner: string) => {
          try {
            const resolved = new URL(inner.trim(), baseDir).toString();
            const safe = toDashProxyBase(resolved).replace(/&/g, '&amp;');
            return `<BaseURL>${safe}</BaseURL>`;
          } catch {
            return _m;
          }
        });
      } else {
        const safeBase = toDashProxyBase(baseDir).replace(/&/g, '&amp;');
        rewritten = rewritten.replace(/<MPD([^>]*)>/i, `<MPD$1><BaseURL>${safeBase}</BaseURL>`);
      }

      res.send(rewritten);
      return;
    }

    if (!upstream.body) {
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(upstream.body as unknown as NodeWebReadableStream);
    nodeStream.on('error', () => {
      if (!res.headersSent) res.status(502);
      res.end();
    });
    nodeStream.pipe(res);
  } catch (err) {
    if (!res.headersSent) {
      if (err instanceof Error && err.name === 'AbortError') {
        res.end();
        return;
      }
      res.status(502).json({ error: 'Upstream stream unavailable' });
    } else {
      res.end();
    }
  }
}

export function createApiApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  // Restore original /api/* path when Vercel rewrites /api/(.*) -> /api/index.js?__ff_path=/api/$1
  app.use((req, _res, next) => {
    try {
      const parsed = new URL(req.url, 'http://localhost');
      const ffPath = parsed.searchParams.get('__ff_path');
      let restoredPath: string | null = null;

      if (ffPath && ffPath.startsWith('/api/')) {
        restoredPath = ffPath;
        parsed.searchParams.delete('__ff_path');
      } else if (parsed.pathname === '/api/index.js' || parsed.pathname === '/api/index') {
        const hdrPath =
          req.headers['x-vercel-original-path'] ||
          req.headers['x-invoke-path'] ||
          req.headers['x-matched-path'];
        const candidate = Array.isArray(hdrPath) ? hdrPath[0] : hdrPath;
        if (
          typeof candidate === 'string' &&
          candidate.startsWith('/api/') &&
          candidate !== '/api/index.js' &&
          candidate !== '/api/index'
        ) {
          restoredPath = candidate.split('?')[0];
        }
      }

      if (restoredPath) {
        const qs = parsed.searchParams.toString();
        req.url = `${restoredPath}${qs ? `?${qs}` : ''}`;
        req.originalUrl = req.url;
      }
    } catch {
      // Leave req.url untouched on malformed input
    }
    next();
  });

  app.get('/api/facets', async (_req, res) => {
    try {
      const industries = await getFacets();
      res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400');
      res.json({ industries });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load facets' });
    }
  });

  app.get('/api/movies', async (req, res) => {
    try {
      const page = Number(req.query.page || 1) || 1;
      const limit = Number(req.query.limit || 30) || 30;
      const q = String(req.query.q || '');
      const industry = String(req.query.industry || 'All');
      const sort = String(req.query.sort || 'new');
      const data = await getMovies({ page, limit, query: q, industry, sort });
      res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=1800');
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load movies' });
    }
  });

  app.get('/api/series', async (req, res) => {
    try {
      const page = Number(req.query.page || 1) || 1;
      const limit = Number(req.query.limit || 30) || 30;
      const q = String(req.query.q || '');
      const industry = String(req.query.industry || 'All');
      const sort = String(req.query.sort || 'new');
      const data = await getSeries({ page, limit, query: q, industry, sort });
      res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=1800');
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load series' });
    }
  });

  app.get('/api/search/suggestions', async (req, res) => {
    try {
      const q = String(req.query.q || '').trim();
      const limit = Math.min(25, Math.max(1, Number(req.query.limit || 12) || 12));
      if (!q) {
        res.setHeader('Cache-Control', 'public, max-age=300');
        res.json({ suggestions: [] });
        return;
      }
      const suggestions = await getSuggestions(q, limit);
      res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=120, stale-while-revalidate=600');
      res.json({ suggestions });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load suggestions' });
    }
  });

  app.get('/api/series/:id', async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const subjectId = String(req.query.subjectId || '').trim();
      const title = String(req.query.title || '').trim();
      if (!id) {
        res.status(400).json({ error: 'Series id is required' });
        return;
      }
      const detail = await getSeriesDetail(id, {
        subjectId: subjectId || undefined,
        title: title || undefined,
      });
      if (!detail) {
        res.status(404).json({ error: 'Series not found' });
        return;
      }
      res.setHeader('Cache-Control', 'public, max-age=120, s-maxage=600, stale-while-revalidate=3600');
      res.json(detail);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load series detail' });
    }
  });

  app.get('/api/play', async (req, res) => {
    try {
      const movieId = String(req.query.movieId || '').trim() || undefined;
      const seriesId = String(req.query.seriesId || '').trim() || undefined;
      const season = req.query.season ? Number(req.query.season) : undefined;
      const episode = req.query.episode ? Number(req.query.episode) : undefined;
      const subjectId = String(req.query.subjectId || '').trim() || undefined;
      const title = String(req.query.title || '').trim() || undefined;
      const fresh = req.query.fresh === '1' || req.query.fresh === 'true';

      if (!movieId && !seriesId && !subjectId && !title) {
        res.status(400).json({ error: 'Missing media identifier' });
        return;
      }

      const payload = await resolvePlay({
        movieId,
        seriesId,
        season,
        episode,
        subjectId,
        title,
        fresh,
      });
      res.setHeader(
        'Cache-Control',
        fresh ? 'no-store' : 'public, max-age=20, s-maxage=30, stale-while-revalidate=15'
      );
      res.json(payload);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to resolve playable stream' });
    }
  });

  app.get('/api/captions', async (req, res) => {
    const rawUrl = String(req.query.url || '').trim();
    const targetUrl = validateProxyUrl(rawUrl);
    if (!targetUrl) {
      res.status(400).json({ error: 'Invalid caption URL' });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const upstream = await fetch(targetUrl.toString(), {
        method: 'GET',
        headers: {
          'User-Agent': PROXY_UA,
          Accept: 'text/vtt, text/plain, */*',
        },
        signal: controller.signal,
      });

      if (!upstream.ok) {
        res.status(upstream.status).send('Caption fetch failed');
        return;
      }

      const text = await upstream.text();
      const vtt = srtToVtt(text);
      res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=1800');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.send(vtt);
    } catch {
      res.status(502).send('Failed to fetch caption');
    } finally {
      clearTimeout(timer);
    }
  });

  app.all('/api/stream', async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
      res.status(405).end();
      return;
    }
    const rawUrl = String(req.query.url || '').trim();
    const targetUrl = validateProxyUrl(rawUrl);
    if (!targetUrl) {
      res.status(400).json({ error: 'Invalid stream URL' });
      return;
    }
    const rawCookie = String(req.query.cookie || '').replace(/[\r\n]/g, '').trim();
    await proxyMediaRequest(req, res, targetUrl, rawCookie);
  });

  app.all('/api/dash/:encodedBase/*', async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
      res.status(405).end();
      return;
    }
    const encodedBase = String(req.params.encodedBase || '');
    const relPath = String((req.params as Record<string, string>)[0] || '');
    if (!encodedBase || !relPath) {
      res.status(400).json({ error: 'Invalid DASH segment request' });
      return;
    }

    let baseStr = '';
    try {
      baseStr = Buffer.from(encodedBase, 'base64url').toString('utf8');
    } catch {
      res.status(400).json({ error: 'Invalid DASH base encoding' });
      return;
    }

    const baseUrl = validateProxyUrl(baseStr);
    if (!baseUrl) {
      res.status(400).json({ error: 'Invalid DASH base URL' });
      return;
    }

    let targetUrl: URL | null = null;
    try {
      const resolved = new URL(relPath, baseUrl.toString());
      if (resolved.origin !== baseUrl.origin) {
        res.status(403).json({ error: 'Cross-origin segment blocked' });
        return;
      }
      targetUrl = validateProxyUrl(resolved.toString());
    } catch {
      res.status(400).json({ error: 'Invalid DASH segment path' });
      return;
    }

    if (!targetUrl) {
      res.status(400).json({ error: 'Invalid DASH segment URL' });
      return;
    }

    const rawCookie = String(req.query.cookie || '').replace(/[\r\n]/g, '').trim();
    await proxyMediaRequest(req, res, targetUrl, rawCookie);
  });

  app.get('/api/health', async (_req, res) => {
    const [viraltry, moviebox] = await Promise.all([pingViralTry(), pingMovieBox()]);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: viraltry.ok || moviebox.ok,
      viraltry,
      moviebox,
      timestamp: new Date().toISOString(),
    });
  });

  app.post('/api/cache/clear', (_req, res) => {
    clearAllCaches();
    resetCircuitBreakers();
    res.json({ ok: true, message: 'Server caches cleared' });
  });

  app.all('/api/*', (req, res) => {
    res.status(404).json({
      error: 'API route not found',
      path: req.path,
    });
  });

  return app;
}

const vercelApp = createApiApp();
export default vercelApp;
