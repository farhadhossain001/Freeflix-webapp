import type {
  CatalogResponse,
  HealthResponse,
  PlayResponse,
  SeriesDetailResponse,
  SuggestionItem,
} from '../types';

const responseCache = new Map<string, { expiresAt: number; value: unknown }>();
const inflightRequests = new Map<string, Promise<unknown>>();
const MAX_CACHE_ENTRIES = 120;

const CLIENT_TTL = {
  CATALOG_MS: 5 * 60 * 1000,
  FACETS_MS: 10 * 60 * 1000,
  SUGGESTIONS_MS: 2 * 60 * 1000,
  DETAIL_MS: 5 * 60 * 1000,
};

function setCacheEntry(key: string, value: unknown, ttlMs: number): void {
  if (responseCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey !== undefined) responseCache.delete(oldestKey);
  }
  responseCache.set(key, { expiresAt: Date.now() + ttlMs, value });
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body?.error) msg = body.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

async function fetchJsonCached<T>(
  url: string,
  ttlMs: number,
  shouldCache?: (data: T) => boolean
): Promise<T> {
  const cached = responseCache.get(url);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value as T;
  }

  const inflight = inflightRequests.get(url);
  if (inflight) {
    return inflight as Promise<T>;
  }

  const promise = fetchJson<T>(url)
    .then((data) => {
      if (!shouldCache || shouldCache(data)) {
        setCacheEntry(url, data, ttlMs);
      }
      return data;
    })
    .finally(() => {
      inflightRequests.delete(url);
    });

  inflightRequests.set(url, promise);
  return promise;
}

export const api = {
  getMovies(params: {
    page?: number;
    limit?: number;
    q?: string;
    industry?: string;
    sort?: 'new' | 'trending';
  }): Promise<CatalogResponse> {
    const qs = new URLSearchParams();
    qs.set('page', String(params.page ?? 1));
    qs.set('limit', String(params.limit ?? 30));
    if (params.q) qs.set('q', params.q);
    if (params.industry) qs.set('industry', params.industry);
    if (params.sort) qs.set('sort', params.sort);
    return fetchJsonCached<CatalogResponse>(
      `/api/movies?${qs.toString()}`,
      CLIENT_TTL.CATALOG_MS,
      (d) => Array.isArray(d.items) && d.items.length > 0
    );
  },

  getSeries(params: {
    page?: number;
    limit?: number;
    q?: string;
    industry?: string;
    sort?: 'new' | 'trending';
  }): Promise<CatalogResponse> {
    const qs = new URLSearchParams();
    qs.set('page', String(params.page ?? 1));
    qs.set('limit', String(params.limit ?? 30));
    if (params.q) qs.set('q', params.q);
    if (params.industry) qs.set('industry', params.industry);
    if (params.sort) qs.set('sort', params.sort);
    return fetchJsonCached<CatalogResponse>(
      `/api/series?${qs.toString()}`,
      CLIENT_TTL.CATALOG_MS,
      (d) => Array.isArray(d.items) && d.items.length > 0
    );
  },

  getFacets(): Promise<{ industries: string[] }> {
    return fetchJsonCached<{ industries: string[] }>(
      '/api/facets',
      CLIENT_TTL.FACETS_MS,
      (d) => Array.isArray(d.industries) && d.industries.length > 0
    );
  },

  getSuggestions(q: string, limit = 12): Promise<{ suggestions: SuggestionItem[] }> {
    const qs = new URLSearchParams({ q, limit: String(limit) });
    return fetchJsonCached<{ suggestions: SuggestionItem[] }>(
      `/api/search/suggestions?${qs.toString()}`,
      CLIENT_TTL.SUGGESTIONS_MS
    );
  },

  getSeriesDetail(id: string, options?: { subjectId?: string; title?: string }): Promise<SeriesDetailResponse> {
    const qs = new URLSearchParams();
    if (options?.subjectId) qs.set('subjectId', options.subjectId);
    if (options?.title) qs.set('title', options.title);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return fetchJsonCached<SeriesDetailResponse>(
      `/api/series/${encodeURIComponent(id)}${suffix}`,
      CLIENT_TTL.DETAIL_MS
    );
  },

  resolvePlay(params: {
    movieId?: string;
    seriesId?: string;
    season?: number;
    episode?: number;
    subjectId?: string;
    title?: string;
    fresh?: boolean;
  }): Promise<PlayResponse> {
    const qs = new URLSearchParams();
    if (params.movieId) qs.set('movieId', params.movieId);
    if (params.seriesId) qs.set('seriesId', params.seriesId);
    if (params.season) qs.set('season', String(params.season));
    if (params.episode) qs.set('episode', String(params.episode));
    if (params.subjectId) qs.set('subjectId', params.subjectId);
    if (params.title) qs.set('title', params.title);
    if (params.fresh) qs.set('fresh', '1');
    return fetchJson<PlayResponse>(`/api/play?${qs.toString()}`);
  },

  clearClientCache(): void {
    responseCache.clear();
  },

  clearServerCache(): Promise<{ ok: boolean }> {
    responseCache.clear();
    return fetchJson<{ ok: boolean }>('/api/cache/clear', { method: 'POST' });
  },

  getHealth(): Promise<HealthResponse> {
    return fetchJson<HealthResponse>('/api/health');
  },
};
