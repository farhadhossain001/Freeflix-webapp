import type {
  CatalogItem,
  CatalogResponse,
  DubOption,
  EpisodeItem,
  PlayResponse,
  SeasonInfo,
  SeriesDetailResponse,
  SuggestionItem,
} from '../src/types.js';
import { DEFAULT_INDUSTRIES } from '../src/types.js';
import { catalogCache, detailCache, TTL } from './cache.js';
import {
  mapMovieBoxItemToCatalog,
  type MovieBoxRawItem,
  tvDubInfo,
  tvExtCaptions,
  tvPlayInfo,
  tvSearch,
  tvSubjectDetail,
  tvSubjectGet,
} from './moviebox.js';
import {
  decodeHtmlEntities,
  dedupeAndMergeMultiAudio,
  extractBalancedJson,
  extractNextFlightPayload,
  extractYear,
  fallbackKeywordsFor,
  languageCodeFromText,
  normalizeBaseTitle,
  normalizeImageUrl,
  parseRating,
  VIRALTRY_BASE,
} from './utils.js';

const PAGE_SIZE = 30;
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Circuit breakers
let browseDisabledUntilMs = 0;
let ssrDisabledUntilMs = 0;

export function resetCircuitBreakers(): void {
  browseDisabledUntilMs = 0;
  ssrDisabledUntilMs = 0;
}

function shouldTripCircuit(status?: number): boolean {
  if (status === undefined) return true;
  return status === 408 || status === 429 || status >= 500;
}

async function fetchJsonWithTimeout<T>(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 1800
): Promise<{ status: number; data: T }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    if (!res.ok) {
      return { status: res.status, data: null as T };
    }
    const data = (await res.json()) as T;
    return { status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTextWithTimeout(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 1800
): Promise<{ status: number; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    if (!res.ok) {
      return { status: res.status, text: '' };
    }
    const text = await res.text();
    return { status: res.status, text };
  } finally {
    clearTimeout(timer);
  }
}

interface RawViralTryItem {
  id?: string | number;
  _id?: string | number;
  slug?: string;
  subjectId?: string | number;
  title?: string;
  name?: string;
  originalTitle?: string;
  original_title?: string;
  type?: string;
  mediaType?: string;
  year?: number | string;
  releaseYear?: number | string;
  releaseDate?: string;
  release_date?: string;
  industry?: string;
  category?: string;
  language?: string;
  languages?: string[];
  genre?: string | string[];
  genres?: string | string[];
  country?: string;
  rating?: number | string;
  imdbRating?: number | string;
  voteAverage?: number | string;
  duration?: number;
  runtime?: number;
  overview?: string;
  description?: string;
  synopsis?: string;
  poster?: string;
  posterUrl?: string;
  poster_url?: string;
  backdrop?: string;
  backdropUrl?: string;
  backdrop_url?: string;
  cover?: string | { url?: string };
  totalEpisodes?: number;
  episodesCount?: number;
}

function mapViralTryItem(raw: RawViralTryItem, forcedType?: 'movie' | 'series'): CatalogItem | null {
  const id = String(raw.id ?? raw._id ?? raw.slug ?? raw.subjectId ?? '').trim();
  const title = decodeHtmlEntities(raw.title ?? raw.name ?? '');
  if (!id || !title) return null;

  const detectedType: 'movie' | 'series' =
    forcedType ??
    (raw.type === 'series' ||
    raw.type === 'tv' ||
    raw.mediaType === 'series' ||
    raw.mediaType === 'tv'
      ? 'series'
      : 'movie');

  const coverObjUrl = typeof raw.cover === 'object' && raw.cover ? raw.cover.url : raw.cover;
  const posterUrl =
    normalizeImageUrl(raw.posterUrl) ??
    normalizeImageUrl(raw.poster_url) ??
    normalizeImageUrl(raw.poster) ??
    normalizeImageUrl(coverObjUrl);

  const backdropUrl =
    normalizeImageUrl(raw.backdropUrl) ??
    normalizeImageUrl(raw.backdrop_url) ??
    normalizeImageUrl(raw.backdrop) ??
    posterUrl;

  const genreRaw = raw.genre ?? raw.genres;
  const genre = Array.isArray(genreRaw)
    ? genreRaw.filter(Boolean).join(', ')
    : genreRaw
    ? decodeHtmlEntities(String(genreRaw))
    : null;

  const year = extractYear(raw.year ?? raw.releaseYear ?? raw.releaseDate ?? raw.release_date);
  const rating = parseRating(raw.rating ?? raw.imdbRating ?? raw.voteAverage);
  const durationVal = raw.duration ?? raw.runtime;
  const durationSec =
    typeof durationVal === 'number' && durationVal > 0
      ? durationVal < 400
        ? durationVal * 60
        : durationVal
      : null;

  const sid = raw.subjectId !== undefined && raw.subjectId !== null ? String(raw.subjectId).trim() : null;

  return {
    id,
    subjectId: sid || null,
    title,
    originalTitle: raw.originalTitle ?? raw.original_title ?? undefined,
    type: detectedType,
    year,
    releaseDate: raw.releaseDate ?? raw.release_date ?? null,
    industry: raw.industry ?? raw.category ?? null,
    language: raw.language ?? (Array.isArray(raw.languages) ? raw.languages[0] : null) ?? null,
    languages: Array.isArray(raw.languages) ? raw.languages : undefined,
    genre,
    country: raw.country ?? null,
    rating,
    durationSec,
    overview: raw.overview ?? raw.description ?? raw.synopsis ?? null,
    posterUrl,
    backdropUrl,
    totalEpisodes: raw.totalEpisodes ?? raw.episodesCount ?? null,
    fallback: false,
    source: 'viraltry',
  };
}

async function movieBoxFallbackList(
  type: 'movie' | 'series',
  page: number,
  limit: number,
  query: string,
  industry: string
): Promise<CatalogResponse> {
  const keywords = fallbackKeywordsFor(query, industry);
  const subjectType: 1 | 2 = type === 'series' ? 2 : 1;

  // Fetch up to 2 keywords in parallel when empty query for rich catalog
  const selectedKeywords = query.trim() ? [keywords[0]] : keywords.slice(0, 2);
  const results = await Promise.all(
    selectedKeywords.map((kw) =>
      tvSearch(kw, page, limit, subjectType).catch(() => ({ items: [], hasMore: false }))
    )
  );

  const rawItems: CatalogItem[] = [];
  let hasMore = false;
  for (const res of results) {
    if (res.hasMore) hasMore = true;
    for (const r of res.items) {
      const mapped = mapMovieBoxItemToCatalog(r);
      if (mapped) {
        if (industry && industry !== 'All') mapped.industry = industry;
        rawItems.push(mapped);
      }
    }
  }

  const deduped = dedupeAndMergeMultiAudio(rawItems);
  return {
    items: deduped.slice(0, limit),
    page,
    limit,
    total: deduped.length,
    hasMore,
    source: 'moviebox',
    industry,
  };
}

export async function getMovies(options: {
  page?: number;
  limit?: number;
  query?: string;
  industry?: string;
  sort?: string;
}): Promise<CatalogResponse> {
  const page = Math.max(1, options.page ?? 1);
  const limit = Math.min(50, Math.max(1, options.limit ?? PAGE_SIZE));
  const query = (options.query ?? '').trim();
  const industry = (options.industry ?? 'All').trim() || 'All';
  const sort = (options.sort ?? 'new').trim() === 'trending' ? 'trending' : 'new';

  const cacheKey = `vt:movies:${page}:${limit}:${query}:${industry}:${sort}`;
  const cached = catalogCache.get<CatalogResponse>(cacheKey);
  if (cached) return cached;

  // 1. Try ViralTry JSON browse API if circuit breaker is closed
  let skipSsr = false;
  if (Date.now() >= browseDisabledUntilMs) {
    try {
      const params = new URLSearchParams();
      if (query) params.set('q', query);
      if (industry && industry !== 'All') params.set('industry', industry);
      params.set('sort', sort);
      params.set('limit', String(limit));
      params.set('offset', String((page - 1) * limit));

      const { status, data: json } = await fetchJsonWithTimeout<{
        movies?: RawViralTryItem[];
        items?: RawViralTryItem[];
        total?: number;
      }>(
        `${VIRALTRY_BASE}/api/catalog/browse?${params.toString()}`,
        { Accept: 'application/json', 'User-Agent': BROWSER_UA },
        1800
      );

      if (status < 200 || status >= 300 || !json) {
        if (shouldTripCircuit(status)) {
          browseDisabledUntilMs = Date.now() + 60_000;
          skipSsr = true;
        }
      } else {
        const list = Array.isArray(json.movies)
          ? json.movies
          : Array.isArray(json.items)
          ? json.items
          : [];
        if (list.length > 0) {
          const mapped = list
            .map((it) => mapViralTryItem(it, 'movie'))
            .filter((it): it is CatalogItem => it !== null);
          const merged = dedupeAndMergeMultiAudio(mapped);
          const total = typeof json.total === 'number' ? json.total : merged.length;
          const result: CatalogResponse = {
            items: merged,
            page,
            limit,
            total,
            hasMore: (page - 1) * limit + list.length < total || list.length >= limit,
            source: 'viraltry',
            industry,
          };
          catalogCache.set(cacheKey, result, TTL.CATALOG_MS);
          return result;
        }
      }
    } catch {
      browseDisabledUntilMs = Date.now() + 60_000;
      ssrDisabledUntilMs = Date.now() + 45_000;
      skipSsr = true;
    }
  }

  // 2. Fall back to ViralTry Next.js SSR HTML flight payload (skip if ViralTry just timed out/failed)
  if (!skipSsr && Date.now() >= ssrDisabledUntilMs) {
    try {
      const params = new URLSearchParams();
      if (query) params.set('q', query);
      if (industry && industry !== 'All') params.set('industry', industry);
      params.set('sort', sort);
      params.set('page', String(page));

      const { status, text: html } = await fetchTextWithTimeout(
        `${VIRALTRY_BASE}/movies?${params.toString()}`,
        { Accept: 'text/html', 'User-Agent': BROWSER_UA },
        1800
      );

      if (status < 200 || status >= 300 || !html) {
        if (shouldTripCircuit(status)) {
          ssrDisabledUntilMs = Date.now() + 45_000;
        }
      } else {
        const flight = extractNextFlightPayload(html);
        const marker = '"initial":{"movies":';
        const idx = flight.indexOf(marker);
        if (idx !== -1) {
          const objStart = idx + '"initial":'.length;
          const jsonStr = extractBalancedJson(flight, objStart);
          if (jsonStr) {
            const parsed = JSON.parse(jsonStr) as {
              movies?: RawViralTryItem[];
              total?: number;
              limit?: number;
            };
            const list = Array.isArray(parsed.movies) ? parsed.movies : [];
            if (list.length > 0) {
              const mapped = list
                .map((it) => mapViralTryItem(it, 'movie'))
                .filter((it): it is CatalogItem => it !== null);
              const merged = dedupeAndMergeMultiAudio(mapped);
              const total = typeof parsed.total === 'number' ? parsed.total : merged.length;
              const result: CatalogResponse = {
                items: merged,
                page,
                limit: typeof parsed.limit === 'number' ? parsed.limit : limit,
                total,
                hasMore: (page - 1) * limit + list.length < total,
                source: 'viraltry',
                industry,
              };
              catalogCache.set(cacheKey, result, TTL.CATALOG_MS);
              return result;
            }
          }
        }
      }
    } catch {
      ssrDisabledUntilMs = Date.now() + 45_000;
    }
  }

  // 3. Fall back to MovieBox TV Search (subjectType = 1)
  const fallback = await movieBoxFallbackList('movie', page, limit, query, industry);
  if (fallback.items.length > 0) {
    catalogCache.set(cacheKey, fallback, TTL.CATALOG_MS);
  }
  return fallback;
}

async function fetchViralTrySeriesBucket(industry: string, sort: string): Promise<CatalogItem[]> {
  const params = new URLSearchParams();
  if (industry && industry !== 'All') params.set('industry', industry);
  params.set('sort', sort);

  const { status, data: json } = await fetchJsonWithTimeout<{
    series?: RawViralTryItem[];
    items?: RawViralTryItem[];
  }>(
    `${VIRALTRY_BASE}/api/catalog/series?${params.toString()}`,
    { Accept: 'application/json', 'User-Agent': BROWSER_UA },
    1800
  );
  if (status < 200 || status >= 300 || !json) {
    if (shouldTripCircuit(status)) {
      browseDisabledUntilMs = Date.now() + 60_000;
    }
    throw new Error(`ViralTry series HTTP ${status}`);
  }
  const list = Array.isArray(json.series)
    ? json.series
    : Array.isArray(json.items)
    ? json.items
    : [];

  return list
    .map((it) => mapViralTryItem(it, 'series'))
    .filter((it): it is CatalogItem => it !== null);
}

export async function getSeries(options: {
  page?: number;
  limit?: number;
  query?: string;
  industry?: string;
  sort?: string;
}): Promise<CatalogResponse> {
  const page = Math.max(1, options.page ?? 1);
  const limit = Math.min(50, Math.max(1, options.limit ?? PAGE_SIZE));
  const query = (options.query ?? '').trim();
  const industry = (options.industry ?? 'All').trim() || 'All';
  const sort = (options.sort ?? 'new').trim() === 'trending' ? 'trending' : 'new';

  const cacheKey = `vt:series:${page}:${limit}:${query}:${industry}:${sort}`;
  const cached = catalogCache.get<CatalogResponse>(cacheKey);
  if (cached) return cached;

  if (Date.now() >= browseDisabledUntilMs) {
    try {
      let rawItems: CatalogItem[] = [];
      if (industry.toLowerCase() === 'south indian') {
        const subIndustries = ['Tollywood', 'Kollywood', 'Malayalam', 'Sandalwood'];
        const buckets = await Promise.all(
          subIndustries.map((sub) => fetchViralTrySeriesBucket(sub, sort).catch(() => []))
        );
        rawItems = buckets.flat();
      } else {
        rawItems = await fetchViralTrySeriesBucket(industry, sort);
      }

      if (query) {
        const tokens = query
          .toLowerCase()
          .split(/\s+/)
          .filter(Boolean);
        rawItems = rawItems.filter((item) => {
          const hay = `${item.title} ${item.genre ?? ''} ${item.language ?? ''} ${item.industry ?? ''}`.toLowerCase();
          return tokens.every((t) => hay.includes(t));
        });
      }

      const merged = dedupeAndMergeMultiAudio(rawItems);
      if (merged.length > 0) {
        const start = (page - 1) * limit;
        const slice = merged.slice(start, start + limit);
        const result: CatalogResponse = {
          items: slice,
          page,
          limit,
          total: merged.length,
          hasMore: start + limit < merged.length,
          source: 'viraltry',
          industry,
        };
        catalogCache.set(cacheKey, result, TTL.CATALOG_MS);
        return result;
      }
    } catch {
      // Fall through to MovieBox
    }
  }

  // Fallback to MovieBox TV Search (subjectType = 2)
  const fallback = await movieBoxFallbackList('series', page, limit, query, industry);
  if (fallback.items.length > 0) {
    catalogCache.set(cacheKey, fallback, TTL.CATALOG_MS);
  }
  return fallback;
}

export async function getMovieDetail(id: string): Promise<CatalogItem | null> {
  const cleanId = id.trim();
  if (!cleanId) return null;

  const cacheKey = `vt:movie:${cleanId}`;
  const cached = detailCache.get<CatalogItem>(cacheKey);
  if (cached) return cached;

  // MovieBox-native numeric subjectId: fetch directly from MovieBox TV API (fast & complete)
  if (/^\d{10,}$/.test(cleanId)) {
    const raw = await tvSubjectGet(cleanId);
    if (raw) {
      const mapped = mapMovieBoxItemToCatalog(raw);
      if (mapped) {
        detailCache.set(cacheKey, mapped, TTL.DETAIL_MS);
        return mapped;
      }
    }
  }

  try {
    const { status, data: json } = await fetchJsonWithTimeout<{ movie?: RawViralTryItem } & RawViralTryItem>(
      `${VIRALTRY_BASE}/api/catalog/movie/${encodeURIComponent(cleanId)}`,
      { Accept: 'application/json', 'User-Agent': BROWSER_UA },
      1800
    );
    if (status < 200 || status >= 300 || !json) return null;
    const mapped = mapViralTryItem(json.movie ?? json, 'movie');
    if (mapped) {
      detailCache.set(cacheKey, mapped, TTL.DETAIL_MS);
    }
    return mapped;
  } catch {
    return null;
  }
}

export async function getFacets(): Promise<string[]> {
  const cacheKey = 'vt:facets';
  const cached = catalogCache.get<string[]>(cacheKey);
  if (cached) return cached;

  try {
    const { status, data: json } = await fetchJsonWithTimeout<{ industries?: string[] }>(
      `${VIRALTRY_BASE}/api/catalog/facets`,
      { Accept: 'application/json', 'User-Agent': BROWSER_UA },
      1500
    );
    if (status >= 200 && status < 300 && json && Array.isArray(json.industries) && json.industries.length > 0) {
      const list = ['All', ...json.industries.filter((i) => i && i !== 'All')];
      catalogCache.set(cacheKey, list, TTL.FACETS_MS);
      return list;
    }
  } catch {
    // Use default fallback list
  }
  return [...DEFAULT_INDUSTRIES];
}

function buildSearchKeywords(title: string, originalTitle?: string): string[] {
  const base = decodeHtmlEntities(title)
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(?:s\d+\s*[-–]\s*s?\d+|season\s*\d+)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const words = base.split(' ').filter(Boolean);
  const beforeColon = base.includes(':') ? base.split(':')[0].trim() : '';

  const candidates = [
    base,
    originalTitle ? decodeHtmlEntities(originalTitle).trim() : '',
    beforeColon,
    words.length > 5 ? words.slice(0, 5).join(' ') : '',
    words.length > 3 ? words.slice(0, 3).join(' ') : '',
  ];

  return Array.from(new Set(candidates.map((c) => c.trim()).filter((c) => c.length >= 2)));
}

function scoreCandidate(
  candidate: MovieBoxRawItem,
  targetTitle: string,
  targetType: 'movie' | 'series',
  targetYear?: number | null,
  targetLang?: string | null
): number {
  let score = 0;
  const wantType = targetType === 'series' ? 2 : 1;

  // Exact subjectType match
  if (candidate.subjectType === wantType) score += 60;
  else if (candidate.subjectType === 1 || candidate.subjectType === 2) score -= 50;

  // Title similarity
  const normA = normalizeBaseTitle(targetTitle);
  const normB = normalizeBaseTitle(candidate.title || '');
  if (normA && normB) {
    if (normA === normB) {
      score += 120;
    } else if (normA.includes(normB) || normB.includes(normA)) {
      const minLen = Math.min(normA.length, normB.length);
      const maxLen = Math.max(normA.length, normB.length);
      score += 70 * (minLen / maxLen);
    } else {
      const setA = new Set(normA.split(' ').filter(Boolean));
      const setB = new Set(normB.split(' ').filter(Boolean));
      let inter = 0;
      for (const w of setA) {
        if (setB.has(w)) inter++;
      }
      const denom = Math.max(setA.size, setB.size, 1);
      score += (45 * inter) / denom;
    }
  }

  // Release year diff
  const candYear = extractYear(candidate.releaseDate);
  if (targetYear && candYear) {
    const diff = Math.abs(targetYear - candYear);
    if (diff === 0) score += 25;
    else if (diff === 1) score += 10;
    else if (diff === 2) score += 2;
    else score -= 12;
  }

  // Language tag inside brackets/parens
  const targetLangCode = languageCodeFromText(targetLang);
  if (targetLangCode) {
    const bracketText = ((candidate.title || '').match(/[\[\(]([^\]\)]+)[\]\)]/g) || []).join(' ');
    const candLangCode = languageCodeFromText(bracketText);
    if (candLangCode) {
      if (candLangCode === targetLangCode) score += 20;
      else score -= 25;
    }
  }

  if (candidate.hasResource === false) score -= 15;
  if (candidate.isVip) score -= 2;

  return score;
}

export interface RankedCandidate {
  subjectId: string;
  dubs: DubOption[];
  preferredSubjectId: string;
  language: string;
  score: number;
}

export async function mapTitleCandidates(params: {
  title: string;
  originalTitle?: string;
  type: 'movie' | 'series';
  year?: number | null;
  language?: string | null;
}): Promise<RankedCandidate[]> {
  const keywords = buildSearchKeywords(params.title, params.originalTitle);
  if (keywords.length === 0) return [];

  const wantType: 1 | 2 = params.type === 'series' ? 2 : 1;
  let found: MovieBoxRawItem[] = [];

  for (const kw of keywords.slice(0, 3)) {
    try {
      const res = await tvSearch(kw, 1, 20, wantType);
      if (res.items.length > 0) {
        found = res.items;
        break;
      }
    } catch {
      // continue
    }
  }

  // Retry with no subjectType if zero results
  if (found.length === 0) {
    for (const kw of keywords.slice(0, 2)) {
      try {
        const res = await tvSearch(kw, 1, 20, undefined);
        if (res.items.length > 0) {
          found = res.items;
          break;
        }
      } catch {
        // continue
      }
    }
  }

  if (found.length === 0) return [];

  const scored = found
    .filter((c) => c.subjectId !== undefined && c.subjectId !== null)
    .map((c) => ({
      item: c,
      subjectId: String(c.subjectId).trim(),
      score: scoreCandidate(c, params.title, params.type, params.year, params.language),
      typeMatched: c.subjectType === wantType,
    }))
    .sort((a, b) => {
      if (a.typeMatched !== b.typeMatched) return a.typeMatched ? -1 : 1;
      return b.score - a.score;
    })
    .slice(0, 8);

  const targetLangCode = languageCodeFromText(params.language);

  const withDubs = await Promise.all(
    scored.map(async (entry) => {
      const dubs = await tvDubInfo(entry.subjectId);
      let chosen = dubs[0];
      if (targetLangCode && dubs.length > 0) {
        chosen =
          dubs.find((d) => d.lanCode === targetLangCode) ??
          dubs.find((d) => d.original) ??
          dubs.find((d) => d.subjectId === entry.subjectId) ??
          dubs[0];
      } else if (dubs.length > 0) {
        chosen =
          dubs.find((d) => d.original) ??
          dubs.find((d) => d.subjectId === entry.subjectId) ??
          dubs[0];
      }
      return {
        subjectId: entry.subjectId,
        dubs,
        preferredSubjectId: chosen?.subjectId || entry.subjectId,
        language: chosen?.lanName || params.language || 'Original',
        score: entry.score,
      };
    })
  );

  return withDubs;
}

export async function getSeriesDetail(
  id: string,
  options: { subjectId?: string; title?: string } = {}
): Promise<SeriesDetailResponse | null> {
  const cleanId = id.trim();
  const explicitSid = (options.subjectId || '').trim();
  const cacheKey = `vt:series-detail:${cleanId}:${explicitSid}`;
  const cached = detailCache.get<SeriesDetailResponse>(cacheKey);
  if (cached) return cached;

  // 1. If MovieBox-native (id === subjectId or purely numeric long subjectId)
  if ((explicitSid && explicitSid === cleanId) || /^\d{10,}$/.test(cleanId)) {
    const sid = explicitSid || cleanId;
    const detail = await tvSubjectDetail(sid);
    if (detail) {
      detailCache.set(cacheKey, detail, TTL.DETAIL_MS);
      return detail;
    }
  }

  // 2. Try ViralTry SSR HTML /series/{id}
  let vtMeta: Partial<SeriesDetailResponse> | null = null;
  if (Date.now() >= ssrDisabledUntilMs) {
    try {
      const { status, text: html } = await fetchTextWithTimeout(
        `${VIRALTRY_BASE}/series/${encodeURIComponent(cleanId)}`,
        { Accept: 'text/html', 'User-Agent': BROWSER_UA },
        1800
      );
      if (status < 200 || status >= 300 || !html) {
        if (shouldTripCircuit(status)) ssrDisabledUntilMs = Date.now() + 45_000;
      } else {
        const flight = extractNextFlightPayload(html);
        const marker = '"series":{';
        const idx = flight.indexOf(marker);
        if (idx !== -1) {
          const objStart = idx + '"series":'.length;
          const jsonStr = extractBalancedJson(flight, objStart);
          if (jsonStr) {
            const parsed = JSON.parse(jsonStr) as RawViralTryItem & {
              seasons?: Array<{
                seasonNumber?: number;
                season?: number;
                episodes?: Array<{
                  episodeNumber?: number;
                  episode?: number;
                  title?: string;
                  name?: string;
                  overview?: string;
                  stillUrl?: string;
                  thumbnail?: string;
                  thumbnailUrl?: string;
                  runtime?: number;
                  duration?: number;
                }>;
              }>;
            };

            const baseItem = mapViralTryItem(parsed, 'series');
            const seasons: SeasonInfo[] = (Array.isArray(parsed.seasons) ? parsed.seasons : [])
              .map((s) => {
                const seasonNum = Number(s.seasonNumber ?? s.season ?? 1);
                const eps: EpisodeItem[] = (Array.isArray(s.episodes) ? s.episodes : [])
                  .map((e, i) => ({
                    season: seasonNum,
                    episode: Number(e.episodeNumber ?? e.episode ?? i + 1),
                    title: decodeHtmlEntities(e.title ?? e.name ?? `Episode ${i + 1}`),
                    overview: e.overview ? decodeHtmlEntities(e.overview) : null,
                    thumbnailUrl:
                      normalizeImageUrl(e.thumbnailUrl ?? e.thumbnail ?? e.stillUrl) ??
                      baseItem?.backdropUrl ??
                      baseItem?.posterUrl ??
                      null,
                    durationSec:
                      typeof (e.duration ?? e.runtime) === 'number'
                        ? Number(e.duration ?? e.runtime) < 400
                          ? Number(e.duration ?? e.runtime) * 60
                          : Number(e.duration ?? e.runtime)
                        : null,
                    subjectId: explicitSid || baseItem?.subjectId || null,
                  }))
                  .sort((a, b) => a.episode - b.episode);

                return {
                  season: seasonNum,
                  maxEp: eps.length,
                  episodes: eps,
                };
              })
              .filter((s) => s.episodes.length > 0)
              .sort((a, b) => a.season - b.season);

            if (baseItem) {
              vtMeta = {
                id: baseItem.id,
                subjectId: explicitSid || baseItem.subjectId || null,
                title: baseItem.title,
                overview: baseItem.overview,
                year: baseItem.year,
                releaseDate: baseItem.releaseDate,
                industry: baseItem.industry,
                language: baseItem.language,
                genre: baseItem.genre,
                rating: baseItem.rating,
                posterUrl: baseItem.posterUrl,
                backdropUrl: baseItem.backdropUrl,
                seasons,
                source: 'viraltry',
              };
            }

            if (vtMeta && seasons.length > 0) {
              detailCache.set(cacheKey, vtMeta, TTL.DETAIL_MS);
              return vtMeta as SeriesDetailResponse;
            }
          }
        }
      }
    } catch {
      ssrDisabledUntilMs = Date.now() + 45_000;
    }
  }

  // 3. Fallback to MovieBox TV season-info using explicitSid or title lookup
  let fallbackSid = explicitSid || vtMeta?.subjectId || '';
  const searchTitle = options.title || vtMeta?.title || '';

  if (!fallbackSid && searchTitle) {
    const candidates = await mapTitleCandidates({
      title: searchTitle,
      type: 'series',
      year: vtMeta?.year,
      language: vtMeta?.language,
    });
    if (candidates.length > 0) {
      fallbackSid = candidates[0].preferredSubjectId || candidates[0].subjectId;
    }
  }

  if (fallbackSid) {
    const mbDetail = await tvSubjectDetail(fallbackSid);
    if (mbDetail) {
      const merged: SeriesDetailResponse = {
        id: fallbackSid,
        subjectId: fallbackSid,
        title: vtMeta?.title || mbDetail.title,
        overview: vtMeta?.overview || mbDetail.overview,
        year: vtMeta?.year || mbDetail.year,
        releaseDate: vtMeta?.releaseDate || mbDetail.releaseDate,
        industry: vtMeta?.industry || mbDetail.industry,
        language: vtMeta?.language || mbDetail.language,
        genre: vtMeta?.genre || mbDetail.genre,
        rating: vtMeta?.rating || mbDetail.rating,
        posterUrl: vtMeta?.posterUrl || mbDetail.posterUrl,
        backdropUrl: vtMeta?.backdropUrl || mbDetail.backdropUrl,
        seasons: mbDetail.seasons.map((s) => ({
          ...s,
          episodes: s.episodes.map((ep) => ({
            ...ep,
            thumbnailUrl: ep.thumbnailUrl ?? vtMeta?.backdropUrl ?? vtMeta?.posterUrl ?? mbDetail.posterUrl,
            subjectId: fallbackSid,
          })),
        })),
        source: vtMeta ? 'viraltry' : 'moviebox',
        fallback: true,
      };
      detailCache.set(cacheKey, merged, TTL.DETAIL_MS);
      return merged;
    }
  }

  return null;
}

export async function getSuggestions(query: string, limit = 12): Promise<SuggestionItem[]> {
  const q = query.trim();
  if (!q) return [];

  const cacheKey = `sug:${q.toLowerCase()}:${limit}`;
  const cached = catalogCache.get<SuggestionItem[]>(cacheKey);
  if (cached) return cached;

  const seen = new Set<string>();
  const out: SuggestionItem[] = [];

  // 1. Query MovieBox TV first (rich dubbed/localized variants)
  try {
    const mb = await tvSearch(q, 1, limit, undefined);
    for (const item of mb.items) {
      const mapped = mapMovieBoxItemToCatalog(item);
      if (!mapped) continue;
      const key = `${mapped.type}|${mapped.title.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        id: mapped.id,
        title: mapped.title,
        type: mapped.type,
        year: mapped.year,
        language: mapped.language,
        subjectId: mapped.subjectId,
        posterUrl: mapped.posterUrl,
        fallback: true,
      });
      if (out.length >= limit) break;
    }
  } catch {
    // Continue to ViralTry supplement
  }

  // 2. Supplement with ViralTry movies if under limit
  if (out.length < limit) {
    try {
      const vt = await getMovies({ page: 1, limit: limit - out.length, query: q });
      for (const item of vt.items) {
        const key = `${item.type}|${item.title.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          id: item.id,
          title: item.title,
          type: item.type,
          year: item.year,
          language: item.language,
          subjectId: item.subjectId,
          posterUrl: item.posterUrl,
          fallback: item.fallback,
        });
        if (out.length >= limit) break;
      }
    } catch {
      // Ignore
    }
  }

  catalogCache.set(cacheKey, out, 2 * 60 * 1000);
  return out;
}

export async function resolvePlay(params: {
  movieId?: string;
  seriesId?: string;
  season?: number;
  episode?: number;
  subjectId?: string;
  title?: string;
  fresh?: boolean;
}): Promise<PlayResponse> {
  const isSeries = Boolean(params.seriesId);
  const season = isSeries ? Math.max(1, params.season ?? 1) : 0;
  const episode = isSeries ? Math.max(1, params.episode ?? 1) : 0;

  let catalog: CatalogItem | null = null;
  let episodeTitle: string | null = null;
  let searchTitle = (params.title || '').trim();
  const explicitSid = (params.subjectId || '').trim();

  if (!isSeries && params.movieId) {
    catalog = await getMovieDetail(params.movieId);
    if (catalog && !searchTitle) searchTitle = catalog.title;
  } else if (isSeries && params.seriesId) {
    const detail = await getSeriesDetail(params.seriesId, {
      subjectId: explicitSid || undefined,
      title: searchTitle || undefined,
    });
    if (detail) {
      catalog = {
        id: detail.id,
        subjectId: detail.subjectId,
        title: detail.title,
        type: 'series',
        year: detail.year,
        releaseDate: detail.releaseDate,
        industry: detail.industry,
        language: detail.language,
        genre: detail.genre,
        rating: detail.rating,
        overview: detail.overview,
        posterUrl: detail.posterUrl,
        backdropUrl: detail.backdropUrl,
        source: detail.source,
        fallback: detail.fallback,
      };
      const seasonObj = detail.seasons.find((s) => s.season === season);
      const epObj = seasonObj?.episodes.find((e) => e.episode === episode);
      if (epObj?.title) episodeTitle = epObj.title;
      if (!searchTitle) searchTitle = detail.title;
    }
  }

  const candidateSubjectIds: Array<{ sid: string; dubs: DubOption[]; language: string }> = [];
  const seenSid = new Set<string>();

  const pushCandidate = (sid: string, dubs: DubOption[], language: string) => {
    const clean = sid.trim();
    if (!clean || seenSid.has(clean)) return;
    seenSid.add(clean);
    candidateSubjectIds.push({ sid: clean, dubs, language });
  };

  // Prioritize explicit subjectId first
  if (explicitSid) {
    const dubs = await tvDubInfo(explicitSid);
    const matchedDub = dubs.find((d) => d.subjectId === explicitSid);
    pushCandidate(explicitSid, dubs, matchedDub?.lanName || catalog?.language || 'Original');
    for (const d of dubs) {
      pushCandidate(d.subjectId, dubs, d.lanName);
    }
  }

  // Next try catalog.subjectId or numeric movieId/seriesId
  const rawPrimaryId = (params.movieId || params.seriesId || '').trim();
  if (catalog?.subjectId) {
    const dubs = await tvDubInfo(catalog.subjectId);
    const matchedDub = dubs.find((d) => d.subjectId === catalog?.subjectId);
    pushCandidate(catalog.subjectId, dubs, matchedDub?.lanName || catalog.language || 'Original');
    for (const d of dubs) pushCandidate(d.subjectId, dubs, d.lanName);
  } else if (/^\d{10,}$/.test(rawPrimaryId)) {
    const dubs = await tvDubInfo(rawPrimaryId);
    const matchedDub = dubs.find((d) => d.subjectId === rawPrimaryId);
    pushCandidate(rawPrimaryId, dubs, matchedDub?.lanName || 'Original');
    for (const d of dubs) pushCandidate(d.subjectId, dubs, d.lanName);
  }

  // Finally try title matching if we still need candidates
  if (candidateSubjectIds.length === 0 && searchTitle) {
    const ranked = await mapTitleCandidates({
      title: searchTitle,
      originalTitle: catalog?.originalTitle,
      type: isSeries ? 'series' : 'movie',
      year: catalog?.year,
      language: catalog?.language,
    });
    for (const r of ranked) {
      pushCandidate(r.preferredSubjectId, r.dubs, r.language);
      pushCandidate(r.subjectId, r.dubs, r.language);
      for (const d of r.dubs) {
        pushCandidate(d.subjectId, r.dubs, d.lanName);
      }
    }
  }

  let resolvedSubjectId = explicitSid || catalog?.subjectId || rawPrimaryId || '';
  let resolvedLanguage = catalog?.language || 'Original';
  let availableLanguages: DubOption[] = [];
  let resolvedStreams: PlayResponse['streams'] = [];

  for (const cand of candidateSubjectIds) {
    const streams = await tvPlayInfo(cand.sid, {
      season,
      episode,
      fresh: params.fresh,
      isSeries,
    });
    if (streams.length > 0) {
      resolvedSubjectId = cand.sid;
      resolvedStreams = streams;
      resolvedLanguage = cand.language;
      availableLanguages = cand.dubs;
      break;
    }
    if (availableLanguages.length === 0 && cand.dubs.length > 0) {
      availableLanguages = cand.dubs;
    }
  }

  // If explicit subjectId returned no streams and we haven't tried title matching yet, do one more pass
  if (resolvedStreams.length === 0 && explicitSid && searchTitle) {
    const ranked = await mapTitleCandidates({
      title: searchTitle,
      originalTitle: catalog?.originalTitle,
      type: isSeries ? 'series' : 'movie',
      year: catalog?.year,
      language: catalog?.language,
    });
    for (const r of ranked) {
      for (const sid of [r.preferredSubjectId, r.subjectId, ...r.dubs.map((d) => d.subjectId)]) {
        if (!sid || seenSid.has(sid)) continue;
        seenSid.add(sid);
        const streams = await tvPlayInfo(sid, {
          season,
          episode,
          fresh: params.fresh,
          isSeries,
        });
        if (streams.length > 0) {
          resolvedSubjectId = sid;
          resolvedStreams = streams;
          resolvedLanguage = r.language;
          availableLanguages = r.dubs.length > 0 ? r.dubs : availableLanguages;
          break;
        }
      }
      if (resolvedStreams.length > 0) break;
    }
  }

  // Hydrate catalog metadata if we resolved a MovieBox subjectId and catalog is still missing
  if (!catalog && resolvedSubjectId && /^\d{10,}$/.test(resolvedSubjectId)) {
    const raw = await tvSubjectGet(resolvedSubjectId);
    if (raw) {
      catalog = mapMovieBoxItemToCatalog(raw);
    }
  }

  // Ensure availableLanguages includes resolvedSubjectId when dub-info returned items or fallback label
  const matchedActiveDub = availableLanguages.find((d) => d.subjectId === resolvedSubjectId);
  if (matchedActiveDub?.lanName) {
    resolvedLanguage = matchedActiveDub.lanName;
  } else if (catalog?.title) {
    const bracketLang = (catalog.title.match(/\[([^\]]+)\]/g) || [])
      .map((m) => m.slice(1, -1).trim())
      .find((t) => /hindi|english|tamil|telugu|malayalam|kannada|bengali|bangla|punjabi|spanish|korean|japanese|chinese|arabic|french/i.test(t));
    if (bracketLang && resolvedLanguage === 'Original') {
      resolvedLanguage = bracketLang;
    }
  }

  const captions =
    resolvedSubjectId && resolvedStreams.length > 0
      ? await tvExtCaptions(resolvedSubjectId, resolvedStreams)
      : [];

  return {
    catalog,
    subjectId: resolvedSubjectId,
    language: resolvedLanguage,
    availableLanguages,
    streams: resolvedStreams,
    stream: resolvedStreams[0] ?? null,
    captions,
    season: isSeries ? season : undefined,
    episode: isSeries ? episode : undefined,
    episodeTitle,
  };
}

export async function pingViralTry(): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const start = Date.now();
  try {
    const { status } = await fetchJsonWithTimeout(
      `${VIRALTRY_BASE}/api/catalog/facets`,
      { Accept: 'application/json', 'User-Agent': BROWSER_UA },
      3500
    );
    if (status < 200 || status >= 300) throw new Error(`HTTP ${status}`);
    return { ok: true, latencyMs: Date.now() - start };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
