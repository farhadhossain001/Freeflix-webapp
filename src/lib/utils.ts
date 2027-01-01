import type { CatalogItem, PreferredQuality, StreamSource } from '../types';

export function normalizeImageUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let url = raw.trim();
  if (!url) return null;
  const lower = url.toLowerCase();
  if (lower === 'null' || lower === 'undefined' || lower === 'none') return null;
  if (url.startsWith('//')) {
    url = `https:${url}`;
  } else if (url.startsWith('/')) {
    url = `https://movies.viraltry.com${url}`;
  } else if (lower.startsWith('http://')) {
    url = `https://${url.slice(7)}`;
  }
  if (!url.startsWith('https://') || !url.includes('.')) return null;
  try {
    const parsed = new URL(url);
    if (!parsed.hostname || !parsed.hostname.includes('.')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

const OSS_IMAGE_HOSTS = new Set(['pbcdnw.aoneroom.com', 'pbcdn.aoneroom.com']);

export function optimizeImageUrl(raw: unknown, width = 360): string | null {
  const normalized = normalizeImageUrl(raw);
  if (!normalized) return null;
  try {
    const parsed = new URL(normalized);
    if (!OSS_IMAGE_HOSTS.has(parsed.hostname.toLowerCase())) {
      return normalized;
    }
    if (parsed.searchParams.has('x-oss-process')) {
      return normalized;
    }
    const safeWidth = Math.max(120, Math.min(1280, Math.round(width)));
    const sep = parsed.search ? '&' : '?';
    return `${normalized}${sep}x-oss-process=image/resize,w_${safeWidth}/format,webp/quality,q_78`;
  } catch {
    return normalized;
  }
}

export function compositeKey(item: Pick<CatalogItem, 'id' | 'type' | 'title'>): string {
  return `${item.type}|${item.id}|${item.title.toLowerCase().trim()}`;
}

/**
 * CRITICAL SERIES ROUTING RULE:
 * Clicking ANY series card anywhere (Home, Category feeds, Browse, Search)
 * MUST ALWAYS open /series/[id] (never jump straight into /watch).
 */
export function getItemHref(item: Pick<CatalogItem, 'id' | 'type' | 'subjectId' | 'title'>): string {
  const params = new URLSearchParams();
  if (item.subjectId) params.set('subjectId', item.subjectId);
  if (item.title) params.set('title', item.title);

  if (item.type === 'series') {
    const qs = params.toString();
    return `/series/${encodeURIComponent(item.id)}${qs ? `?${qs}` : ''}`;
  }

  params.set('movieId', item.id);
  return `/watch?${params.toString()}`;
}

export function getWatchSeriesHref(args: {
  seriesId: string;
  season: number;
  episode: number;
  subjectId?: string | null;
  title?: string;
  episodeTitle?: string;
}): string {
  const params = new URLSearchParams();
  params.set('seriesId', args.seriesId);
  params.set('season', String(args.season));
  params.set('episode', String(args.episode));
  if (args.subjectId) params.set('subjectId', args.subjectId);
  if (args.title) params.set('title', args.title);
  if (args.episodeTitle) params.set('episodeTitle', args.episodeTitle);
  return `/watch?${params.toString()}`;
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (hrs > 0) return `${hrs}:${mm}:${ss}`;
  return `${mm}:${ss}`;
}

export function formatRuntimeMinutes(seconds?: number | null): string | null {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return null;
  const mins = Math.round(seconds / 60);
  if (mins <= 0) return null;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function formatBytes(bytes?: number | null): string | null {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return null;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function srtToVttClient(text: string): string {
  const normalized = text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
  if (normalized.trimStart().startsWith('WEBVTT')) return normalized;
  return `WEBVTT\n\n${normalized.replace(
    /(\d{2}:\d{2}:\d{2}),(\d{3})(\s*-->\s*\d{2}:\d{2}:\d{2}),(\d{3})/g,
    '$1.$2$3.$4'
  )}`;
}

function isHevcStream(s: StreamSource): boolean {
  const c = (s.codec || '').toLowerCase();
  return c.includes('hevc') || c.includes('h265') || c.includes('hev1') || c.includes('hvc1');
}

export function selectPreferredStream(
  streams: StreamSource[],
  pref: PreferredQuality
): StreamSource | null {
  if (streams.length === 0) return null;

  // Prefer progressive MP4 (and non-HEVC) whenever available so desktop & mobile browsers play reliably
  const mp4NonHevc = streams.filter((s) => s.format === 'mp4' && !isHevcStream(s));
  const mp4Any = streams.filter((s) => s.format === 'mp4');
  const pool = mp4NonHevc.length > 0 ? mp4NonHevc : mp4Any.length > 0 ? mp4Any : streams;

  if (pref === 'auto') {
    return [...pool].sort((a, b) => b.resolution - a.resolution)[0];
  }
  const target = Number(pref);
  // 1. Exact match inside browser-safe pool
  const exact = pool.find((s) => s.resolution === target);
  if (exact) return exact;

  // 2. Nearest lower resolution inside pool
  const lower = pool
    .filter((s) => s.resolution > 0 && s.resolution < target)
    .sort((a, b) => b.resolution - a.resolution);
  if (lower.length > 0) return lower[0];

  // 3. Nearest higher resolution inside pool
  const higher = pool
    .filter((s) => s.resolution > target)
    .sort((a, b) => a.resolution - b.resolution);
  if (higher.length > 0) return higher[0];

  return pool[0];
}

export function formatDubLabel(lanName: string, original?: boolean): string {
  const clean = (lanName || '').trim();
  if (!clean) return original ? 'Original Audio' : 'Audio';
  const stripped = clean.replace(/\s+dub$/i, '').trim();
  const base = stripped || clean;
  if (original && !/original/i.test(base)) {
    return `${base} (Original)`;
  }
  return base;
}

export function formatEpCode(season: number, episode: number): string {
  return `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
}

export function shortLanguageLabel(item: CatalogItem): string | null {
  if (item.isMultiAudio) return 'Multi Audio';
  if (item.language && item.language.trim()) {
    const first = item.language.split(/[,/|]/)[0].trim();
    if (first.length <= 12) return first;
  }
  return null;
}

export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}
