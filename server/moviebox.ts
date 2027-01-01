import crypto from 'node:crypto';
import type {
  CaptionTrack,
  CatalogItem,
  DubOption,
  EpisodeItem,
  SeasonInfo,
  SeriesDetailResponse,
  StreamSource,
} from '../src/types.js';
import { captionCache, detailCache, dubCache, streamCache, TTL, catalogCache } from './cache.js';
import {
  decodeHtmlEntities,
  extractYear,
  inferIndustryFromCountry,
  normalizeImageUrl,
  parseRating,
  stripUrlQuery,
} from './utils.js';

export const MOVIEBOX_BASE = 'https://tv.aoneroom.com';
const SIGN_KEY = '76iRl07s0xSN9jqmEWAt79EBJZulIQIsV64FZr2O';
const SIGN_VERSION = '2';
const TV_USER_AGENT =
  'com.community.mbox.tv/50040016 (Linux; U; Android 12; en_US; sdk_google_atv_x86; Build/STTL.240412.001; Cronet/135.0.7012.3)';
const CLIENT_INFO_JSON =
  '{"package_name":"com.community.mbox.tv","version_name":"1.1.10.0901.03","version_code":50040016,"os":"android","os_version":"12","install_ch":"official","install_store":"official","brand":"google","model":"sdk_google_atv_x86","system_language":"en","net":"NETWORK_WIFI","region":"US","timezone":"America/New_York","sp_code":"40401"}';

const RETRY_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);

function safeDecodeComponent(str: string): string {
  try {
    return decodeURIComponent(str);
  } catch {
    return str;
  }
}

function sortedPath(pathWithQuery: string): string {
  const qIdx = pathWithQuery.indexOf('?');
  if (qIdx === -1) return pathWithQuery;
  const path = pathWithQuery.slice(0, qIdx);
  const query = pathWithQuery.slice(qIdx + 1);
  if (!query) return path;

  const pairs: Array<{ key: string; value: string }> = [];
  for (const part of query.split('&')) {
    if (!part) continue;
    const eqIdx = part.indexOf('=');
    const rawKey = eqIdx === -1 ? part : part.slice(0, eqIdx);
    const rawVal = eqIdx === -1 ? '' : part.slice(eqIdx + 1);
    const key = safeDecodeComponent(rawKey.replace(/\+/g, ' '));
    const value = safeDecodeComponent(rawVal.replace(/\+/g, ' '));
    pairs.push({ key, value });
  }

  pairs.sort((a, b) => a.key.localeCompare(b.key));
  if (pairs.length === 0) return path;
  return `${path}?${pairs.map((p) => `${p.key}=${p.value}`).join('&')}`;
}

export function buildSignedHeaders(pathWithQuery: string, timestampMs = Date.now()): Record<string, string> {
  const canonical = [
    'GET',
    'application/json',
    'application/json',
    '',
    String(timestampMs),
    '',
    sortedPath(pathWithQuery),
  ].join('\n');

  const keyBytes = Buffer.from(SIGN_KEY, 'base64');
  const signature = crypto.createHmac('md5', keyBytes).update(canonical, 'utf8').digest('base64');
  const reversedTs = String(timestampMs).split('').reverse().join('');
  const md5Reversed = crypto.createHash('md5').update(reversedTs, 'utf8').digest('hex');
  const tokenNonce = `${timestampMs},${md5Reversed}`;

  return {
    'User-Agent': TV_USER_AGENT,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'x-client-token': tokenNonce,
    'x-tr-signature': `${timestampMs}|${SIGN_VERSION}|${signature}`,
    'x-client-info': CLIENT_INFO_JSON,
    'x-client-status': '0',
  };
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function signedGet<T = Record<string, unknown>>(pathWithQuery: string, timeoutMs = 4500): Promise<T> {
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = buildSignedHeaders(pathWithQuery, Date.now());
      const res = await fetch(`${MOVIEBOX_BASE}${pathWithQuery}`, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });

      if (!res.ok) {
        if (attempt === 0 && RETRY_STATUSES.has(res.status)) {
          await sleep(150);
          continue;
        }
        throw new Error(`MovieBox HTTP ${res.status}`);
      }

      const json = (await res.json()) as { code?: number; message?: string; data?: T };
      if (!json || json.code !== 0 || json.data === undefined) {
        throw new Error(`MovieBox API error code=${json?.code ?? 'unknown'} ${json?.message ?? ''}`.trim());
      }
      return json.data;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt === 0 && lastError.name !== 'AbortError') {
        await sleep(150);
        continue;
      }
      break;
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError ?? new Error('MovieBox request failed');
}

export interface MovieBoxRawItem {
  subjectId?: string | number;
  title?: string;
  subjectType?: number;
  releaseDate?: string;
  detailPath?: string;
  cover?: { url?: string; thumbnail?: string };
  description?: string;
  countryName?: string;
  genre?: string;
  imdbRatingValue?: string | number;
  duration?: number;
  hasResource?: boolean;
  totalEpisode?: number;
  currentEpisode?: number;
  isVip?: boolean;
}

export interface MovieBoxSearchResult {
  items: MovieBoxRawItem[];
  hasMore: boolean;
}

export function mapMovieBoxItemToCatalog(raw: MovieBoxRawItem): CatalogItem | null {
  const sid = raw.subjectId !== undefined && raw.subjectId !== null ? String(raw.subjectId).trim() : '';
  const title = decodeHtmlEntities(raw.title || '');
  if (!sid || !title) return null;

  const type = raw.subjectType === 2 ? 'series' : 'movie';
  // CRITICAL: Only use cover.url (or validated cover.thumbnail — never BlurHash strings!)
  const coverUrl = normalizeImageUrl(raw.cover?.url) ?? normalizeImageUrl(raw.cover?.thumbnail);
  const year = extractYear(raw.releaseDate);
  const rating = parseRating(raw.imdbRatingValue);
  const genre = raw.genre ? decodeHtmlEntities(raw.genre) : null;
  const country = raw.countryName ? decodeHtmlEntities(raw.countryName) : null;

  return {
    id: sid,
    subjectId: sid,
    title,
    type,
    year,
    releaseDate: raw.releaseDate || null,
    industry: inferIndustryFromCountry(country, genre),
    country,
    genre,
    rating,
    durationSec: typeof raw.duration === 'number' && raw.duration > 0 ? raw.duration : null,
    overview: raw.description ? decodeHtmlEntities(raw.description) : null,
    posterUrl: coverUrl,
    backdropUrl: coverUrl,
    totalEpisodes: typeof raw.totalEpisode === 'number' ? raw.totalEpisode : null,
    currentEpisode: typeof raw.currentEpisode === 'number' ? raw.currentEpisode : null,
    fallback: true,
    source: 'moviebox',
  };
}

export async function tvSearch(
  keyword: string,
  page = 1,
  perPage = 30,
  subjectType?: 1 | 2
): Promise<MovieBoxSearchResult> {
  const kw = keyword.trim();
  if (!kw) return { items: [], hasMore: false };

  const params = new URLSearchParams();
  params.set('keyword', kw);
  params.set('page', String(Math.max(1, page)));
  params.set('perPage', String(Math.min(50, Math.max(1, perPage))));
  if (subjectType === 1 || subjectType === 2) {
    params.set('subjectType', String(subjectType));
  }

  const path = `/wefeed-tv-bff/search/result?${params.toString()}`;
  const cacheKey = `mb:search:${path}`;
  const cached = catalogCache.get<MovieBoxSearchResult>(cacheKey);
  if (cached) return cached;

  const data = await signedGet<{
    items?: MovieBoxRawItem[];
    pager?: { hasMore?: boolean };
  }>(path, 4500);

  const result: MovieBoxSearchResult = {
    items: Array.isArray(data.items) ? data.items : [],
    hasMore: Boolean(data.pager?.hasMore),
  };

  catalogCache.set(cacheKey, result, TTL.SEARCH_MS);
  return result;
}

export async function tvDubInfo(subjectId: string): Promise<DubOption[]> {
  const sid = subjectId.trim();
  if (!sid) return [];

  const cacheKey = `mb:dub:${sid}`;
  const cached = dubCache.get<DubOption[]>(cacheKey);
  if (cached) return cached;

  try {
    const params = new URLSearchParams({ subjectId: sid });
    const data = await signedGet<{
      items?: Array<{
        subjectId?: string | number;
        lanName?: string;
        lanCode?: string;
        original?: boolean;
      }>;
    }>(`/wefeed-tv-bff/subject/dub-info?${params.toString()}`, 4000);

    const dubs: DubOption[] = (Array.isArray(data.items) ? data.items : [])
      .map((item) => ({
        subjectId: String(item.subjectId ?? '').trim(),
        lanName: decodeHtmlEntities(item.lanName || item.lanCode || 'Default'),
        lanCode: String(item.lanCode || '').toLowerCase(),
        original: Boolean(item.original),
      }))
      .filter((d) => Boolean(d.subjectId));

    dubCache.set(cacheKey, dubs, TTL.DUB_MS);
    return dubs;
  } catch {
    return [];
  }
}

export async function tvSubjectGet(subjectId: string): Promise<MovieBoxRawItem | null> {
  const sid = subjectId.trim();
  if (!sid) return null;

  const cacheKey = `mb:subject:${sid}`;
  const cached = detailCache.get<MovieBoxRawItem>(cacheKey);
  if (cached) return cached;

  try {
    const params = new URLSearchParams({ subjectId: sid });
    const data = await signedGet<MovieBoxRawItem & { subject?: MovieBoxRawItem }>(
      `/wefeed-tv-bff/subject/get?${params.toString()}`,
      4000
    );
    const subject = data?.subject ?? data;
    if (!subject || (!subject.subjectId && !subject.title)) return null;
    detailCache.set(cacheKey, subject, TTL.DETAIL_MS);
    return subject;
  } catch {
    return null;
  }
}

export async function tvSeasonInfo(subjectId: string): Promise<SeasonInfo[]> {
  const sid = subjectId.trim();
  if (!sid) return [];

  const cacheKey = `mb:season:${sid}`;
  const cached = detailCache.get<SeasonInfo[]>(cacheKey);
  if (cached) return cached;

  try {
    const params = new URLSearchParams({ subjectId: sid });
    const data = await signedGet<{
      seasons?: Array<{
        se?: number;
        maxEp?: number;
        allEp?: number[] | string;
      }>;
    }>(`/wefeed-tv-bff/subject/season-info?${params.toString()}`, 4000);

    const rawSeasons = Array.isArray(data.seasons) ? data.seasons : [];
    const seasons: SeasonInfo[] = rawSeasons
      .map((s) => {
        const seasonNum = Number(s.se ?? 0);
        const maxEp = Number(s.maxEp ?? 0);
        let epNumbers: number[] = [];

        if (Array.isArray(s.allEp) && s.allEp.length > 0) {
          epNumbers = s.allEp
            .map((n) => Number(n))
            .filter((n) => Number.isFinite(n) && n >= 0)
            .sort((a, b) => a - b);
        } else if (typeof s.allEp === 'string' && s.allEp.trim()) {
          epNumbers = s.allEp
            .split(',')
            .map((part) => Number(part.trim()))
            .filter((n) => Number.isFinite(n) && n >= 0)
            .sort((a, b) => a - b);
        } else if (maxEp > 0) {
          epNumbers = Array.from({ length: maxEp }, (_, idx) => idx + 1);
        }

        if (epNumbers.length === 0 && maxEp <= 0 && seasonNum <= 0) {
          epNumbers = [1];
        }

        const episodes: EpisodeItem[] = epNumbers.map((ep) => ({
          season: seasonNum > 0 ? seasonNum : 1,
          episode: ep > 0 ? ep : 1,
          title: `Episode ${ep > 0 ? ep : 1}`,
          subjectId: sid,
        }));

        return {
          season: seasonNum > 0 ? seasonNum : 1,
          maxEp: maxEp > 0 ? maxEp : episodes.length,
          episodes,
        };
      })
      .filter((s) => s.episodes.length > 0)
      .sort((a, b) => a.season - b.season);

    // Deduplicate identical season numbers
    const deduped = new Map<number, SeasonInfo>();
    for (const s of seasons) {
      const existing = deduped.get(s.season);
      if (!existing || s.episodes.length > existing.episodes.length) {
        deduped.set(s.season, s);
      }
    }

    const result = Array.from(deduped.values()).sort((a, b) => a.season - b.season);
    detailCache.set(cacheKey, result, TTL.DETAIL_MS);
    return result;
  } catch {
    return [];
  }
}

export async function tvSubjectDetail(subjectId: string): Promise<SeriesDetailResponse | null> {
  const sid = subjectId.trim();
  if (!sid) return null;

  const [subject, seasons, dubs] = await Promise.all([
    tvSubjectGet(sid),
    tvSeasonInfo(sid),
    tvDubInfo(sid),
  ]);
  if (!subject && seasons.length === 0) return null;

  const title = decodeHtmlEntities(subject?.title || 'Untitled Series');
  const coverUrl = normalizeImageUrl(subject?.cover?.url) ?? normalizeImageUrl(subject?.cover?.thumbnail);
  const genre = subject?.genre ? decodeHtmlEntities(subject.genre) : null;
  const country = subject?.countryName ? decodeHtmlEntities(subject.countryName) : null;
  const matchedDub = dubs.find((d) => d.subjectId === sid);
  const bracketLang = (title.match(/\[([^\]]+)\]/g) || [])
    .map((m) => m.slice(1, -1).trim())
    .find((t) => /hindi|english|tamil|telugu|malayalam|kannada|bengali|bangla|punjabi|spanish|korean|japanese|chinese|arabic|french/i.test(t));
  const language = matchedDub?.lanName || bracketLang || null;

  const populatedSeasons: SeasonInfo[] =
    seasons.length > 0
      ? seasons.map((s) => ({
          ...s,
          episodes: s.episodes.map((ep) => ({
            ...ep,
            thumbnailUrl: ep.thumbnailUrl ?? coverUrl,
            subjectId: sid,
          })),
        }))
      : [
          {
            season: 1,
            maxEp: 1,
            episodes: [
              {
                season: 1,
                episode: 1,
                title: 'Episode 1',
                thumbnailUrl: coverUrl,
                subjectId: sid,
              },
            ],
          },
        ];

  return {
    id: sid,
    subjectId: sid,
    title,
    overview: subject?.description ? decodeHtmlEntities(subject.description) : null,
    year: extractYear(subject?.releaseDate),
    releaseDate: subject?.releaseDate || null,
    industry: inferIndustryFromCountry(country, genre),
    language,
    genre,
    rating: parseRating(subject?.imdbRatingValue),
    posterUrl: coverUrl,
    backdropUrl: coverUrl,
    seasons: populatedSeasons,
    source: 'moviebox',
    fallback: true,
  };
}

interface RawPlayResource {
  id?: string | number;
  resourceId?: string | number;
  url?: string;
  resolution?: number | string;
  resolutions?: string;
  size?: number | string;
  duration?: number;
  format?: string;
  codecName?: string;
  codec?: string;
  se?: number;
  ep?: number;
  signCookie?: string;
}

interface RawPlayInfoData {
  resources?: RawPlayResource[];
  streams?: RawPlayResource[];
}

function parseResolutionNumber(raw: number | string | undefined, fallbackLabel?: string): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return Math.round(raw);
  if (typeof raw === 'string') {
    const nums = raw.match(/\d{3,4}/g);
    if (nums && nums.length > 0) {
      return Math.max(...nums.map(Number).filter((n) => n >= 144 && n <= 4320));
    }
  }
  if (fallbackLabel) {
    const m = fallbackLabel.match(/(\d{3,4})p?/i);
    if (m) return parseInt(m[1], 10);
  }
  return 0;
}

function buildStreamProxyUrl(url: string, signCookie?: string | null): string {
  const params = new URLSearchParams({ url });
  if (signCookie && signCookie.trim()) {
    params.set('cookie', signCookie.trim());
  }
  return `/api/stream?${params.toString()}`;
}

export function normalizeStreams(
  data: RawPlayInfoData | null | undefined,
  target?: { se?: number; ep?: number; isSeries?: boolean }
): StreamSource[] {
  if (!data) return [];

  const mp4Map = new Map<string, StreamSource>();
  const dashMap = new Map<string, StreamSource>();

  const matchesTargetEpisode = (item: RawPlayResource): boolean => {
    if (!target?.isSeries || !target.se || !target.ep) return true;
    const itemSe = typeof item.se === 'number' ? item.se : 0;
    const itemEp = typeof item.ep === 'number' ? item.ep : 0;
    if (itemSe === 0 && itemEp === 0) return true;
    return itemSe === target.se && itemEp === target.ep;
  };

  const registerMp4 = (item: RawPlayResource) => {
    const url = typeof item.url === 'string' ? item.url.trim() : '';
    if (!url || !/^https?:\/\//i.test(url)) return;
    const baseKey = stripUrlQuery(url);
    const res = parseResolutionNumber(item.resolution, item.resolutions);
    const sizeBytes = item.size !== undefined ? Number(item.size) : null;
    const durationSec = typeof item.duration === 'number' && item.duration > 0 ? item.duration : null;
    const resourceId = item.id ?? item.resourceId;
    const signCookie = item.signCookie?.trim() || null;

    const entry: StreamSource = {
      id: `mp4-${baseKey}-${res || 'auto'}`,
      url,
      format: 'mp4',
      quality: res > 0 ? `${res}p` : 'Auto',
      resolution: res,
      sizeBytes: Number.isFinite(sizeBytes) && (sizeBytes ?? 0) > 0 ? sizeBytes : null,
      durationSec,
      codec: (item.codecName || item.codec || '').trim().toLowerCase() || null,
      signCookie,
      resourceId: resourceId !== undefined && resourceId !== null ? String(resourceId) : null,
      needsProxy: true,
      proxyUrl: buildStreamProxyUrl(url, signCookie),
    };

    const existing = mp4Map.get(baseKey);
    if (!existing) {
      mp4Map.set(baseKey, entry);
    } else {
      // CRITICAL: If same file path maps to two quality labels, keep the LOWER resolution label!
      const keepRes =
        existing.resolution > 0 && entry.resolution > 0
          ? Math.min(existing.resolution, entry.resolution)
          : existing.resolution || entry.resolution;
      mp4Map.set(baseKey, {
        ...existing,
        resolution: keepRes,
        quality: keepRes > 0 ? `${keepRes}p` : 'Auto',
        codec: existing.codec ?? entry.codec,
        sizeBytes: existing.sizeBytes ?? entry.sizeBytes,
        durationSec: existing.durationSec ?? entry.durationSec,
        resourceId: existing.resourceId ?? entry.resourceId,
        signCookie: existing.signCookie ?? entry.signCookie,
        needsProxy: true,
        proxyUrl: buildStreamProxyUrl(existing.url, existing.signCookie ?? entry.signCookie),
      });
    }
  };

  const registerDash = (item: RawPlayResource) => {
    const url = typeof item.url === 'string' ? item.url.trim() : '';
    if (!url || !/^https?:\/\//i.test(url)) return;
    const baseKey = stripUrlQuery(url);
    const res = parseResolutionNumber(item.resolution, item.resolutions);
    const sizeBytes = item.size !== undefined ? Number(item.size) : null;
    const durationSec = typeof item.duration === 'number' && item.duration > 0 ? item.duration : null;
    const resourceId = item.id ?? item.resourceId;
    const signCookie = item.signCookie?.trim() || null;

    const entry: StreamSource = {
      id: `dash-${baseKey}`,
      url,
      format: 'dash',
      quality: res > 0 ? `${res}p Adaptive` : 'Auto Adaptive',
      resolution: res,
      sizeBytes: Number.isFinite(sizeBytes) && (sizeBytes ?? 0) > 0 ? sizeBytes : null,
      durationSec,
      codec: (item.codecName || item.codec || '').trim().toLowerCase() || null,
      signCookie,
      resourceId: resourceId !== undefined && resourceId !== null ? String(resourceId) : null,
      needsProxy: true,
      proxyUrl: buildStreamProxyUrl(url, signCookie),
    };

    const existing = dashMap.get(baseKey);
    if (!existing) {
      dashMap.set(baseKey, entry);
    } else {
      const preferNew =
        (!existing.signCookie && Boolean(entry.signCookie)) ||
        (Boolean(existing.signCookie) === Boolean(entry.signCookie) && entry.resolution > existing.resolution);
      if (preferNew) {
        dashMap.set(baseKey, entry);
      }
    }
  };

  const allRaw = [
    ...(Array.isArray(data.resources) ? data.resources : []),
    ...(Array.isArray(data.streams) ? data.streams : []),
  ];
  const episodeMatched = allRaw.filter(matchesTargetEpisode);
  // Use strict episode matches whenever any exist, otherwise keep raw entries (mini-series / se=0 ep=0)
  const itemsToProcess = episodeMatched.length > 0 ? episodeMatched : allRaw;

  for (const r of itemsToProcess) {
    const fmt = String(r.format || '').toUpperCase();
    const pathPart = stripUrlQuery(String(r.url || '')).toLowerCase();
    if (fmt === 'DASH' || pathPart.endsWith('.mpd')) {
      registerDash(r);
    } else {
      registerMp4(r);
    }
  }

  const combined = [...mp4Map.values(), ...dashMap.values()];

  const isHevc = (s: StreamSource) => {
    const c = (s.codec || '').toLowerCase();
    return c.includes('hevc') || c.includes('h265') || c.includes('hev1') || c.includes('hvc1');
  };

  combined.sort((a, b) => {
    // 1. Always prefer progressive MP4 over DASH so every desktop/mobile browser plays cleanly
    if (a.format !== b.format) return a.format === 'mp4' ? -1 : 1;
    // 2. Prefer broadly compatible codecs (H.264) over HEVC/H.265
    const aHevc = isHevc(a);
    const bHevc = isHevc(b);
    if (aHevc !== bHevc) return aHevc ? 1 : -1;
    // 3. Highest numeric resolution first
    if (b.resolution !== a.resolution) return b.resolution - a.resolution;
    // 4. Longer duration
    const durDiff = (b.durationSec ?? 0) - (a.durationSec ?? 0);
    if (durDiff !== 0) return durDiff;
    // 5. Larger size
    return (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0);
  });

  return combined;
}

async function fetchPlayInfoVersion(
  versionPath: '/wefeed-tv-bff/subject/play-info' | '/wefeed-tv-bff/subject/play-info/v2',
  subjectId: string,
  se?: number,
  ep?: number,
  isSeries?: boolean
): Promise<StreamSource[]> {
  const params = new URLSearchParams({ subjectId });
  if (typeof se === 'number' && se > 0) params.set('se', String(se));
  if (typeof ep === 'number' && ep > 0) params.set('ep', String(ep));

  const data = await signedGet<RawPlayInfoData>(`${versionPath}?${params.toString()}`, 5000);
  return normalizeStreams(data, { se, ep, isSeries });
}

export async function tvPlayInfo(
  subjectId: string,
  options: { season?: number; episode?: number; fresh?: boolean; isSeries?: boolean } = {}
): Promise<StreamSource[]> {
  const sid = subjectId.trim();
  if (!sid) return [];

  const se = options.isSeries ? Math.max(0, options.season ?? 1) : 0;
  const ep = options.isSeries ? Math.max(0, options.episode ?? 1) : 0;
  const cacheKey = `mb:play:${sid}:${se}:${ep}`;

  if (!options.fresh) {
    const cached = streamCache.get<StreamSource[]>(cacheKey);
    if (cached) return cached;
  }

  let streams: StreamSource[] = [];

  // CRITICAL: Always try v1 FIRST! Only fall back to v2 if v1 returns zero resources (or only DASH streams).
  try {
    streams = await fetchPlayInfoVersion('/wefeed-tv-bff/subject/play-info', sid, se, ep, options.isSeries);
  } catch {
    streams = [];
  }

  // Fallback for series S01E01 -> se=0, ep=0 (mini-series / single-part)
  if (streams.length === 0 && options.isSeries && se === 1 && ep === 1) {
    try {
      streams = await fetchPlayInfoVersion('/wefeed-tv-bff/subject/play-info', sid, 0, 0, false);
    } catch {
      streams = [];
    }
  }

  // Fall back to v2 if v1 returned zero resources OR only DASH streams (so we can find an MP4 if available)
  const hasMp4 = streams.some((s) => s.format === 'mp4');
  if (!hasMp4) {
    try {
      const v2Streams = await fetchPlayInfoVersion(
        '/wefeed-tv-bff/subject/play-info/v2',
        sid,
        se,
        ep,
        options.isSeries
      );
      if (v2Streams.length > 0) {
        const seenUrls = new Set(streams.map((s) => stripUrlQuery(s.url)));
        streams = [
          ...streams,
          ...v2Streams.filter((s) => !seenUrls.has(stripUrlQuery(s.url))),
        ];
        streams.sort((a, b) => {
          if (a.format !== b.format) return a.format === 'mp4' ? -1 : 1;
          return b.resolution - a.resolution;
        });
      }
    } catch {
      // keep existing v1 streams if any
    }
  }

  if (streams.length === 0 && options.isSeries && se === 1 && ep === 1) {
    try {
      streams = await fetchPlayInfoVersion('/wefeed-tv-bff/subject/play-info/v2', sid, 0, 0, false);
    } catch {
      streams = [];
    }
  }

  if (streams.length > 0) {
    streamCache.set(cacheKey, streams, TTL.STREAM_MS);
  }

  return streams;
}

function inferCaptionFormat(url: string, rawFormat?: string): string {
  if (rawFormat && rawFormat.trim()) return rawFormat.trim().toLowerCase();
  const pathPart = stripUrlQuery(url).toLowerCase();
  if (pathPart.endsWith('.vtt')) return 'vtt';
  if (pathPart.endsWith('.ass')) return 'ass';
  return 'srt';
}

export async function tvExtCaptions(subjectId: string, streams: StreamSource[]): Promise<CaptionTrack[]> {
  const sid = subjectId.trim();
  if (!sid) return [];

  const resourceIds = Array.from(
    new Set(
      streams
        .filter((s) => s.format === 'mp4' && s.resourceId)
        .map((s) => s.resourceId as string)
    )
  );

  if (resourceIds.length === 0) return [];

  const cacheKey = `mb:cap:${sid}:${resourceIds[0]}`;
  const cached = captionCache.get<CaptionTrack[]>(cacheKey);
  if (cached) return cached;

  const seen = new Set<string>();
  const collected: CaptionTrack[] = [];

  for (const resourceId of resourceIds) {
    try {
      const params = new URLSearchParams({ subjectId: sid, resourceId });
      const data = await signedGet<{
        extCaptions?: Array<{
          id?: string | number;
          captionId?: string | number;
          lanName?: string;
          language?: string;
          lan?: string;
          languageCode?: string;
          url?: string;
          format?: string;
        }>;
        captions?: Array<{
          id?: string | number;
          captionId?: string | number;
          lanName?: string;
          language?: string;
          lan?: string;
          languageCode?: string;
          url?: string;
          format?: string;
        }>;
      }>(`/wefeed-tv-bff/subject/ext-captions?${params.toString()}`, 4000);

      const list = Array.isArray(data.extCaptions)
        ? data.extCaptions
        : Array.isArray(data.captions)
        ? data.captions
        : [];

      for (const c of list) {
        const rawUrl = typeof c.url === 'string' ? c.url.trim() : '';
        if (!/^https?:\/\//i.test(rawUrl)) continue;
        const language = decodeHtmlEntities(c.lanName || c.language || c.lan || c.languageCode || 'Subtitle');
        const languageCode = String(c.languageCode || c.lan || '').toLowerCase();
        const dedupeKey = `${language.toLowerCase()}|${stripUrlQuery(rawUrl)}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);

        const captionId = String(c.captionId ?? c.id ?? dedupeKey);
        const format = inferCaptionFormat(rawUrl, c.format);

        collected.push({
          captionId,
          language,
          languageCode,
          url: rawUrl,
          format,
          proxyUrl: `/api/captions?url=${encodeURIComponent(rawUrl)}`,
        });
      }

      if (collected.length > 0) break;
    } catch {
      // Try next resourceId
    }
  }

  // Sort English first, then alphabetically
  collected.sort((a, b) => {
    const aEn = a.languageCode === 'en' || a.language.toLowerCase().startsWith('english');
    const bEn = b.languageCode === 'en' || b.language.toLowerCase().startsWith('english');
    if (aEn !== bEn) return aEn ? -1 : 1;
    return a.language.localeCompare(b.language);
  });

  if (collected.length > 0) {
    captionCache.set(cacheKey, collected, TTL.CAPTION_MS);
  }
  return collected;
}

export async function pingMovieBox(): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const start = Date.now();
  try {
    await tvSearch('2025', 1, 1, 1);
    return { ok: true, latencyMs: Date.now() - start };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
