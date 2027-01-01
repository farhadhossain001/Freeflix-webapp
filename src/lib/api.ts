import type {
  CatalogResponse,
  HealthResponse,
  PlayResponse,
  SeriesDetailResponse,
  SuggestionItem,
} from '../types';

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
    return fetchJson<CatalogResponse>(`/api/movies?${qs.toString()}`);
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
    return fetchJson<CatalogResponse>(`/api/series?${qs.toString()}`);
  },

  getFacets(): Promise<{ industries: string[] }> {
    return fetchJson<{ industries: string[] }>('/api/facets');
  },

  getSuggestions(q: string, limit = 12): Promise<{ suggestions: SuggestionItem[] }> {
    const qs = new URLSearchParams({ q, limit: String(limit) });
    return fetchJson<{ suggestions: SuggestionItem[] }>(`/api/search/suggestions?${qs.toString()}`);
  },

  getSeriesDetail(id: string, options?: { subjectId?: string; title?: string }): Promise<SeriesDetailResponse> {
    const qs = new URLSearchParams();
    if (options?.subjectId) qs.set('subjectId', options.subjectId);
    if (options?.title) qs.set('title', options.title);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return fetchJson<SeriesDetailResponse>(`/api/series/${encodeURIComponent(id)}${suffix}`);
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

  clearServerCache(): Promise<{ ok: boolean }> {
    return fetchJson<{ ok: boolean }>('/api/cache/clear', { method: 'POST' });
  },

  getHealth(): Promise<HealthResponse> {
    return fetchJson<HealthResponse>('/api/health');
  },
};
