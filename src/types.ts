export type MediaType = 'movie' | 'series';

export interface CatalogItem {
  id: string;
  title: string;
  originalTitle?: string;
  type: MediaType;
  year?: number | null;
  releaseDate?: string | null;
  industry?: string | null;
  language?: string | null;
  languages?: string[];
  isMultiAudio?: boolean;
  genre?: string | null;
  country?: string | null;
  rating?: number | null;
  durationSec?: number | null;
  overview?: string | null;
  posterUrl?: string | null;
  backdropUrl?: string | null;
  subjectId?: string | null;
  totalEpisodes?: number | null;
  currentEpisode?: number | null;
  fallback?: boolean;
  source?: 'viraltry' | 'moviebox';
}

export interface CatalogResponse {
  items: CatalogItem[];
  page: number;
  limit: number;
  total: number;
  hasMore: boolean;
  source: 'viraltry' | 'moviebox';
  industry?: string;
}

export interface EpisodeItem {
  episode: number;
  season: number;
  title: string;
  overview?: string | null;
  thumbnailUrl?: string | null;
  durationSec?: number | null;
  subjectId?: string | null;
}

export interface SeasonInfo {
  season: number;
  maxEp: number;
  episodes: EpisodeItem[];
}

export interface SeriesDetailResponse {
  id: string;
  subjectId?: string | null;
  title: string;
  overview?: string | null;
  year?: number | null;
  releaseDate?: string | null;
  industry?: string | null;
  language?: string | null;
  genre?: string | null;
  rating?: number | null;
  posterUrl?: string | null;
  backdropUrl?: string | null;
  seasons: SeasonInfo[];
  source: 'viraltry' | 'moviebox';
  fallback?: boolean;
}

export interface DubOption {
  subjectId: string;
  lanName: string;
  lanCode: string;
  original?: boolean;
}

export interface StreamSource {
  id: string;
  url: string;
  format: 'mp4' | 'dash';
  quality: string;
  resolution: number;
  sizeBytes?: number | null;
  durationSec?: number | null;
  codec?: string | null;
  signCookie?: string | null;
  resourceId?: string | null;
  needsProxy?: boolean;
  proxyUrl?: string | null;
}

export interface CaptionTrack {
  captionId: string;
  language: string;
  languageCode: string;
  url: string;
  format: string;
  proxyUrl: string;
}

export interface PlayResponse {
  catalog: CatalogItem | null;
  subjectId: string;
  language: string;
  availableLanguages: DubOption[];
  streams: StreamSource[];
  stream: StreamSource | null;
  captions: CaptionTrack[];
  season?: number;
  episode?: number;
  episodeTitle?: string | null;
}

export interface SuggestionItem {
  id: string;
  title: string;
  type: MediaType;
  year?: number | null;
  language?: string | null;
  subjectId?: string | null;
  posterUrl?: string | null;
  fallback?: boolean;
}

export interface HealthResponse {
  ok: boolean;
  viraltry: { ok: boolean; latencyMs: number; error?: string };
  moviebox: { ok: boolean; latencyMs: number; error?: string };
  timestamp: string;
}

export type PreferredQuality = 'auto' | '1080' | '720' | '480' | '360';

export const DEFAULT_INDUSTRIES = [
  'All',
  'Anime',
  'Bollywood',
  'Chinese Cinema',
  'Hollywood',
  'International',
  'Kollywood',
  'Lollywood',
  'Malayalam',
  'Punjabi',
  'Sandalwood',
  'South Indian',
  'Tollywood',
] as const;

export const HOME_TABS = [
  'Trending',
  'Movies',
  'Series',
  'Short TV',
  'Kids',
  'Music',
  'Indian',
  'Bangla',
  'Anime',
  'Bollywood',
  'Hollywood',
  'South Indian',
] as const;
