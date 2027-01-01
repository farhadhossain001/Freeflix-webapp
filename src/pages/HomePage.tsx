import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Flame,
  Play,
  RefreshCw,
  Search,
  Settings,
  Tv,
} from 'lucide-react';
import type { CatalogItem } from '../types';
import { HOME_TABS } from '../types';
import { api } from '../lib/api';
import { cn, getItemHref, normalizeImageUrl, shortLanguageLabel } from '../lib/utils';
import { AppShell } from '../components/AppShell';
import { FreeflixLogo } from '../components/FreeflixLogo';
import { PosterCard } from '../components/PosterCard';
import { ResilientPosterImage } from '../components/ResilientPosterImage';
import { ShimmerGrid, ShimmerRow } from '../components/ShimmerRow';

type HomeTab = (typeof HOME_TABS)[number];

interface TrendingSections {
  trendingMovies: CatalogItem[];
  trendingSeries: CatalogItem[];
  bollywood: CatalogItem[];
  hollywood: CatalogItem[];
  southIndian: CatalogItem[];
  anime: CatalogItem[];
  newReleases: CatalogItem[];
}

interface CustomTabSections {
  hero: CatalogItem[];
  primaryRow: CatalogItem[];
  secondaryRow: CatalogItem[];
  gridItems: CatalogItem[];
}

const TRENDING_MOVIE_CHIPS = ['All', 'Bollywood', 'Hollywood', 'South Indian', 'Anime'] as const;
const TRENDING_SERIES_CHIPS = ['All', 'Bollywood', 'Hollywood', 'Anime', 'South Indian'] as const;

const VISUAL_CATEGORIES: Array<{
  label: string;
  to: string;
  gradient: string;
  industry?: string;
}> = [
  { label: 'All Movies', to: '/browse?tab=movies', gradient: 'from-[#00E084]/40 via-[#0A3323]/80 to-[#0A0D10]' },
  { label: 'All Series', to: '/browse?tab=series', gradient: 'from-[#3B82F6]/40 via-[#0E1E38]/80 to-[#0A0D10]' },
  { label: 'Bollywood', to: '/browse?tab=movies&industry=Bollywood', industry: 'Bollywood', gradient: 'from-[#F59E0B]/40 via-[#382408]/80 to-[#0A0D10]' },
  { label: 'Hollywood', to: '/browse?tab=movies&industry=Hollywood', industry: 'Hollywood', gradient: 'from-[#EF4444]/40 via-[#3A1114]/80 to-[#0A0D10]' },
  { label: 'South Indian', to: '/browse?tab=movies&industry=South%20Indian', industry: 'South Indian', gradient: 'from-[#F97316]/40 via-[#3B1B0A]/80 to-[#0A0D10]' },
  { label: 'Anime', to: '/browse?tab=series&industry=Anime', industry: 'Anime', gradient: 'from-[#8B5CF6]/40 via-[#22163D]/80 to-[#0A0D10]' },
  { label: 'Tollywood', to: '/browse?tab=movies&industry=Tollywood', industry: 'Tollywood', gradient: 'from-[#14B8A6]/40 via-[#0A2E2B]/80 to-[#0A0D10]' },
  { label: 'Punjabi', to: '/browse?tab=movies&industry=Punjabi', industry: 'Punjabi', gradient: 'from-[#EC4899]/35 via-[#361126]/80 to-[#0A0D10]' },
];

// Module-level cache storing ONLY complete tab payloads
let cachedTrending: TrendingSections | null = null;
const cachedTabs = new Map<HomeTab, CustomTabSections>();

function isTrendingComplete(s: TrendingSections): boolean {
  return (
    s.trendingMovies.length > 0 &&
    s.trendingSeries.length > 0 &&
    s.bollywood.length > 0 &&
    s.hollywood.length > 0
  );
}

async function fetchWithRetryOnce<T>(fn: () => Promise<T[]>, fallback: T[] = []): Promise<T[]> {
  try {
    const first = await fn();
    if (first.length > 0) return first;
  } catch {
    // retry once
  }
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

export function HomePage() {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<HomeTab>('Trending');
  const [sections, setSections] = useState<TrendingSections>(
    () =>
      cachedTrending ?? {
        trendingMovies: [],
        trendingSeries: [],
        bollywood: [],
        hollywood: [],
        southIndian: [],
        anime: [],
        newReleases: [],
      }
  );
  const [isLoadingSections, setIsLoadingSections] = useState(!cachedTrending);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [tabData, setTabData] = useState<CustomTabSections | null>(null);
  const [isLoadingTab, setIsLoadingTab] = useState(false);

  const [movieFilter, setMovieFilter] = useState<(typeof TRENDING_MOVIE_CHIPS)[number]>('All');
  const [seriesFilter, setSeriesFilter] = useState<(typeof TRENDING_SERIES_CHIPS)[number]>('All');
  const [filteredMovies, setFilteredMovies] = useState<CatalogItem[] | null>(null);
  const [filteredSeries, setFilteredSeries] = useState<CatalogItem[] | null>(null);

  const [heroIndex, setHeroIndex] = useState(0);
  const [heroPaused, setHeroPaused] = useState(false);
  const touchStartX = useRef<number | null>(null);

  const loadTrending = useCallback(async (force = false) => {
    if (!force && cachedTrending && isTrendingComplete(cachedTrending)) {
      setSections(cachedTrending);
      setIsLoadingSections(false);
      return;
    }

    if (force) {
      api.clearClientCache();
      setIsRefreshing(true);
    } else {
      setIsLoadingSections(true);
    }

    const next: TrendingSections = force
      ? {
          trendingMovies: [],
          trendingSeries: [],
          bollywood: [],
          hollywood: [],
          southIndian: [],
          anime: [],
          newReleases: [],
        }
      : { ...(cachedTrending ?? {
          trendingMovies: [],
          trendingSeries: [],
          bollywood: [],
          hollywood: [],
          southIndian: [],
          anime: [],
          newReleases: [],
        }) };

    const updateSlot = <K extends keyof TrendingSections>(key: K, items: TrendingSections[K]) => {
      if (items.length === 0) return;
      next[key] = items;
      setSections((prev) => ({ ...prev, [key]: items }));
      if (key === 'trendingMovies' || key === 'trendingSeries') {
        setIsLoadingSections(false);
      }
      if (isTrendingComplete(next)) {
        cachedTrending = { ...next };
      }
    };

    const tasks: Array<Promise<void>> = [
      fetchWithRetryOnce(async () => (await api.getMovies({ limit: 16, sort: 'trending' })).items).then((items) =>
        updateSlot('trendingMovies', items)
      ),
      fetchWithRetryOnce(async () => (await api.getSeries({ limit: 16, sort: 'trending' })).items).then((items) =>
        updateSlot('trendingSeries', items)
      ),
      fetchWithRetryOnce(
        async () => (await api.getMovies({ limit: 14, industry: 'Bollywood', sort: 'trending' })).items
      ).then((items) => updateSlot('bollywood', items)),
      fetchWithRetryOnce(
        async () => (await api.getMovies({ limit: 14, industry: 'Hollywood', sort: 'trending' })).items
      ).then((items) => updateSlot('hollywood', items)),
      fetchWithRetryOnce(
        async () => (await api.getMovies({ limit: 14, industry: 'South Indian', sort: 'trending' })).items
      ).then((items) => updateSlot('southIndian', items)),
      fetchWithRetryOnce(
        async () => (await api.getMovies({ limit: 14, industry: 'Anime', sort: 'trending' })).items
      ).then((items) => updateSlot('anime', items)),
      fetchWithRetryOnce(async () => (await api.getMovies({ limit: 16, sort: 'new' })).items).then((items) =>
        updateSlot('newReleases', items)
      ),
    ];

    await Promise.all(tasks);

    if (isTrendingComplete(next)) {
      cachedTrending = { ...next };
    }
    setIsLoadingSections(false);
    setIsRefreshing(false);
  }, []);

  const loadCustomTab = useCallback(async (tab: HomeTab, force = false) => {
    if (tab === 'Trending') return;
    if (!force && cachedTabs.has(tab)) {
      setTabData(cachedTabs.get(tab) ?? null);
      setIsLoadingTab(false);
      return;
    }

    if (force) {
      api.clearClientCache();
    }
    setIsLoadingTab(true);
    setTabData(null);

    try {
      let moviesRes: CatalogItem[] = [];
      let seriesRes: CatalogItem[] = [];

      if (tab === 'Movies') {
        [moviesRes, seriesRes] = await Promise.all([
          fetchWithRetryOnce(async () => (await api.getMovies({ limit: 24, sort: 'trending' })).items),
          fetchWithRetryOnce(async () => (await api.getMovies({ limit: 24, sort: 'new' })).items),
        ]);
      } else if (tab === 'Series') {
        [moviesRes, seriesRes] = await Promise.all([
          fetchWithRetryOnce(async () => (await api.getSeries({ limit: 24, sort: 'trending' })).items),
          fetchWithRetryOnce(async () => (await api.getSeries({ limit: 24, sort: 'new' })).items),
        ]);
      } else if (tab === 'Short TV' || tab === 'Kids' || tab === 'Music') {
        const kw = tab === 'Short TV' ? 'Short' : tab === 'Kids' ? 'Kids Animation' : 'Music';
        [moviesRes, seriesRes] = await Promise.all([
          fetchWithRetryOnce(async () => (await api.getMovies({ limit: 20, q: kw })).items),
          fetchWithRetryOnce(async () => (await api.getSeries({ limit: 16, q: kw })).items),
        ]);
      } else if (tab === 'Indian') {
        [moviesRes, seriesRes] = await Promise.all([
          fetchWithRetryOnce(async () => (await api.getMovies({ limit: 20, industry: 'Bollywood', sort: 'trending' })).items),
          fetchWithRetryOnce(async () => (await api.getMovies({ limit: 20, industry: 'South Indian', sort: 'new' })).items),
        ]);
      } else if (tab === 'Bangla') {
        [moviesRes, seriesRes] = await Promise.all([
          fetchWithRetryOnce(async () => (await api.getMovies({ limit: 20, q: 'Bangla' })).items),
          fetchWithRetryOnce(async () => (await api.getSeries({ limit: 16, q: 'Bangla' })).items),
        ]);
      } else {
        // Anime, Bollywood, Hollywood, South Indian
        [moviesRes, seriesRes] = await Promise.all([
          fetchWithRetryOnce(async () => (await api.getMovies({ limit: 24, industry: tab, sort: 'trending' })).items),
          fetchWithRetryOnce(async () => (await api.getSeries({ limit: 20, industry: tab, sort: 'trending' })).items),
        ]);
      }

      const heroPool = [...moviesRes, ...seriesRes].filter(
        (it) => normalizeImageUrl(it.backdropUrl) || normalizeImageUrl(it.posterUrl)
      );
      const data: CustomTabSections = {
        hero: heroPool.slice(0, 6),
        primaryRow: moviesRes.slice(0, 12),
        secondaryRow: seriesRes.slice(0, 12),
        gridItems: [...moviesRes.slice(0, 18), ...seriesRes.slice(0, 12)],
      };

      // Cache ONLY complete payloads
      if (data.primaryRow.length > 0 && data.hero.length > 0) {
        cachedTabs.set(tab, data);
      }
      setTabData(data);
    } finally {
      setIsLoadingTab(false);
    }
  }, []);

  useEffect(() => {
    void loadTrending(false);
  }, [loadTrending]);

  useEffect(() => {
    setHeroIndex(0);
    if (activeTab !== 'Trending') {
      void loadCustomTab(activeTab, false);
    }
  }, [activeTab, loadCustomTab]);

  // Filter chips for Trending Movies row
  useEffect(() => {
    if (movieFilter === 'All') {
      setFilteredMovies(null);
      return;
    }
    let cancelled = false;
    api
      .getMovies({ limit: 14, industry: movieFilter, sort: 'trending' })
      .then((res) => {
        if (!cancelled) setFilteredMovies(res.items);
      })
      .catch(() => {
        if (!cancelled) setFilteredMovies([]);
      });
    return () => {
      cancelled = true;
    };
  }, [movieFilter]);

  // Filter chips for Trending Series row
  useEffect(() => {
    if (seriesFilter === 'All') {
      setFilteredSeries(null);
      return;
    }
    let cancelled = false;
    api
      .getSeries({ limit: 14, industry: seriesFilter, sort: 'trending' })
      .then((res) => {
        if (!cancelled) setFilteredSeries(res.items);
      })
      .catch(() => {
        if (!cancelled) setFilteredSeries([]);
      });
    return () => {
      cancelled = true;
    };
  }, [seriesFilter]);

  const heroItems = useMemo(() => {
    const sourcePool =
      activeTab === 'Trending'
        ? [...sections.trendingMovies, ...sections.trendingSeries, ...sections.bollywood]
        : tabData?.hero ?? [];
    const valid = sourcePool.filter(
      (it) => normalizeImageUrl(it.backdropUrl) || normalizeImageUrl(it.posterUrl)
    );
    const seen = new Set<string>();
    const out: CatalogItem[] = [];
    for (const item of valid) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
      if (out.length >= 6) break;
    }
    return out;
  }, [activeTab, sections, tabData]);

  // Continuous 5s auto-slide for Hero carousel (paused on hover/drag)
  useEffect(() => {
    if (heroItems.length <= 1 || heroPaused) return;
    const timer = window.setInterval(() => {
      setHeroIndex((prev) => (prev + 1) % heroItems.length);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [heroItems.length, heroPaused]);

  const activeHero = heroItems[heroIndex % Math.max(1, heroItems.length)] ?? null;

  // Backdrop pool for Visual Categories strip (valid URLs only)
  const categoryBackdrops = useMemo(() => {
    const pool = [
      ...sections.trendingMovies,
      ...sections.bollywood,
      ...sections.hollywood,
      ...sections.southIndian,
      ...sections.anime,
      ...sections.trendingSeries,
    ].filter((it) => normalizeImageUrl(it.backdropUrl) || normalizeImageUrl(it.posterUrl));

    return VISUAL_CATEGORIES.map((cat, idx) => {
      const match = cat.industry
        ? pool.find((it) => (it.industry || '').toLowerCase() === cat.industry!.toLowerCase())
        : null;
      const chosen = match ?? pool[idx % Math.max(1, pool.length)];
      return {
        ...cat,
        imageUrl: chosen ? normalizeImageUrl(chosen.backdropUrl) ?? normalizeImageUrl(chosen.posterUrl) : null,
      };
    });
  }, [sections]);

  const displayedTrendingMovies = filteredMovies ?? sections.trendingMovies;
  const displayedTrendingSeries = filteredSeries ?? sections.trendingSeries;

  return (
    <AppShell transparentHeaderOnDesktop>
      <div className="relative w-full">
        {/* Hero Backdrop Section */}
        <section
          className="relative w-full min-h-[430px] sm:min-h-[480px] lg:min-h-[540px] flex flex-col justify-end overflow-hidden"
          onMouseEnter={() => setHeroPaused(true)}
          onMouseLeave={() => setHeroPaused(false)}
          onTouchStart={(e) => {
            setHeroPaused(true);
            touchStartX.current = e.touches[0]?.clientX ?? null;
          }}
          onTouchEnd={(e) => {
            setHeroPaused(false);
            if (touchStartX.current === null || heroItems.length <= 1) return;
            const dx = (e.changedTouches[0]?.clientX ?? 0) - touchStartX.current;
            touchStartX.current = null;
            if (Math.abs(dx) > 40) {
              setHeroIndex((prev) =>
                dx < 0 ? (prev + 1) % heroItems.length : (prev - 1 + heroItems.length) % heroItems.length
              );
            }
          }}
        >
          {/* Full-bleed Backdrop Image */}
          <div className="absolute inset-0">
            {activeHero ? (
              <ResilientPosterImage
                key={activeHero.id}
                primaryUrl={activeHero.backdropUrl || activeHero.posterUrl}
                fallbackUrl={activeHero.posterUrl}
                alt={activeHero.title}
                priority={heroIndex === 0}
                imgWidth={1080}
                className="w-full h-full"
              />
            ) : (
              <div className="w-full h-full ff-shimmer" />
            )}
            {/* Top & bottom obsidian fade scrims */}
            <div className="absolute inset-0 bg-gradient-to-b from-[#0A0D10]/85 via-[#0A0D10]/20 to-[#0A0D10]" />
            <div className="absolute inset-0 bg-gradient-to-r from-[#0A0D10]/70 via-transparent to-[#0A0D10]/40" />
          </div>

          {/* Floating Mobile Top Bar (hidden on md+ where AppShell renders desktop nav) */}
          <div className="md:hidden absolute top-0 left-0 right-0 z-20 flex items-center gap-2.5 px-3.5 pt-3">
            <Link to="/" aria-label="FREEFLIX Home" className="shrink-0">
              <FreeflixLogo size="md" />
            </Link>

            <button
              type="button"
              onClick={() => navigate('/search')}
              className="flex-1 h-11 min-w-0 flex items-center gap-2 pl-3.5 pr-1.5 rounded-full bg-[#13171D]/78 backdrop-blur-md border border-white/12 text-left"
            >
              <Search className="w-4 h-4 text-[#9AA3B2] shrink-0" />
              <span className="flex-1 text-xs text-[#9AA3B2] truncate">Search movies &amp; series</span>
              <span className="h-8 px-3 rounded-full bg-[#00E084] text-[#041A11] text-[11px] font-bold flex items-center shrink-0">
                Search
              </span>
            </button>

            <Link
              to="/settings"
              aria-label="Settings"
              className="w-11 h-11 rounded-full shrink-0 flex items-center justify-center bg-[#13171D]/78 backdrop-blur-md border border-white/12 text-[#F5F7FA]"
            >
              <Settings className="w-[19px] h-[19px]" />
            </Link>
          </div>

          {/* 12 Horizontal Top Category Tabs */}
          <div className="absolute top-[64px] md:top-[68px] left-0 right-0 z-20">
            <div className="flex items-center gap-5 overflow-x-auto no-scrollbar px-4 md:px-6 lg:px-10 pb-2">
              {HOME_TABS.map((tab) => {
                const isActive = activeTab === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setActiveTab(tab)}
                    className={cn(
                      'relative pb-1.5 text-[13px] md:text-sm whitespace-nowrap shrink-0 transition-colors min-h-[36px] flex items-center',
                      isActive ? 'font-bold text-[#F5F7FA]' : 'font-medium text-[#9AA3B2] hover:text-[#F5F7FA]'
                    )}
                  >
                    {tab}
                    {isActive && (
                      <span className="absolute bottom-0 left-0 right-0 h-[2.5px] rounded-full bg-[#00E084] transition-all" />
                    )}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() =>
                  activeTab === 'Trending' ? void loadTrending(true) : void loadCustomTab(activeTab, true)
                }
                aria-label="Refresh feed"
                className="ml-auto shrink-0 p-1.5 rounded-full text-[#9AA3B2] hover:text-[#00E084] transition-colors"
                title="Refresh catalog"
              >
                <RefreshCw className={cn('w-4 h-4', (isRefreshing || isLoadingTab) && 'animate-spin text-[#00E084]')} />
              </button>
            </div>
          </div>

          {/* Overlapping Floating Mini Preview Card + Slide Indicators */}
          <div className="relative z-10 px-4 md:px-6 lg:px-10 pb-6 pt-32">
            {activeHero ? (
              <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
                <div className="relative flex items-center gap-3.5 sm:gap-4 rounded-2xl bg-[#1A2029]/88 backdrop-blur-md border border-white/[0.08] p-3 pr-4 max-w-xl shadow-[0_18px_40px_rgba(0,0,0,0.55)]">
                  {/* Tall portrait poster popping above the mini card */}
                  <div className="-mt-10 sm:-mt-12 w-[78px] sm:w-[92px] aspect-[2/3] rounded-xl overflow-hidden shrink-0 ring-1 ring-white/15 shadow-xl bg-[#090E12]">
                    <ResilientPosterImage
                      primaryUrl={activeHero.posterUrl}
                      fallbackUrl={activeHero.backdropUrl}
                      alt={activeHero.title}
                      priority
                      imgWidth={260}
                      className="w-full h-full"
                    />
                  </div>

                  <div className="flex-1 min-w-0">
                    <h1 className="font-display text-lg sm:text-xl md:text-2xl font-bold text-[#F5F7FA] leading-tight line-clamp-2">
                      {activeHero.title}
                    </h1>
                    <div className="mt-1.5 flex items-center flex-wrap gap-1.5 text-xs text-[#9AA3B2]">
                      {activeHero.type === 'series' ? (
                        <Tv className="w-3.5 h-3.5 text-[#00E084] shrink-0" />
                      ) : (
                        <Clapperboard className="w-3.5 h-3.5 text-[#00E084] shrink-0" />
                      )}
                      <span>
                        {[
                          activeHero.year,
                          shortLanguageLabel(activeHero),
                          activeHero.industry,
                        ]
                          .filter(Boolean)
                          .join(' · ') || (activeHero.type === 'series' ? 'TV Series' : 'Movie')}
                      </span>
                    </div>
                  </div>

                  <Link
                    to={getItemHref(activeHero)}
                    aria-label={activeHero.type === 'series' ? `Open ${activeHero.title}` : `Play ${activeHero.title}`}
                    className="w-12 h-12 rounded-full shrink-0 bg-[#00E084] hover:bg-[#00B86B] text-[#041A11] flex items-center justify-center shadow-[0_6px_22px_rgba(0,224,132,0.35)] transition-transform active:scale-95"
                  >
                    <Play className="w-5 h-5 fill-[#041A11] ml-0.5" />
                  </Link>
                </div>

                {/* Slide controls & dots */}
                {heroItems.length > 1 && (
                  <div className="flex items-center gap-2 self-start md:self-end">
                    <button
                      type="button"
                      onClick={() => setHeroIndex((prev) => (prev - 1 + heroItems.length) % heroItems.length)}
                      aria-label="Previous slide"
                      className="hidden sm:flex w-8 h-8 rounded-full items-center justify-center bg-[#1A2029]/80 border border-white/10 text-[#F5F7FA] hover:border-[#00E084]/50"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <div className="flex items-center gap-1.5 px-2">
                      {heroItems.map((it, idx) => (
                        <button
                          key={it.id}
                          type="button"
                          onClick={() => setHeroIndex(idx)}
                          aria-label={`Slide ${idx + 1}`}
                          className={cn(
                            'h-1.5 rounded-full transition-all',
                            idx === heroIndex ? 'w-6 bg-[#00E084]' : 'w-1.5 bg-white/30 hover:bg-white/50'
                          )}
                        />
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => setHeroIndex((prev) => (prev + 1) % heroItems.length)}
                      aria-label="Next slide"
                      className="hidden sm:flex w-8 h-8 rounded-full items-center justify-center bg-[#1A2029]/80 border border-white/10 text-[#F5F7FA] hover:border-[#00E084]/50"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="h-24 max-w-xl rounded-2xl ff-shimmer" />
            )}
          </div>
        </section>

        {/* Main Feed Body */}
        {activeTab === 'Trending' ? (
          <div className="space-y-8 pt-2">
            {isLoadingSections && sections.trendingMovies.length === 0 ? (
              <>
                <ShimmerRow />
                <ShimmerRow />
                <ShimmerRow />
              </>
            ) : (
              <>
                {/* 2. Trending Movies */}
                {displayedTrendingMovies.length > 0 || movieFilter !== 'All' ? (
                  <SectionCarousel
                    title="Trending Movies"
                    items={displayedTrendingMovies.slice(0, 12)}
                    ranked
                    priorityCount={4}
                    moreTo="/browse?tab=movies&sort=trending"
                    filterChips={[...TRENDING_MOVIE_CHIPS]}
                    activeChip={movieFilter}
                    onSelectChip={(c) => setMovieFilter(c as (typeof TRENDING_MOVIE_CHIPS)[number])}
                  />
                ) : (
                  <ShimmerRow />
                )}

                {/* 3. Trending TV Series */}
                {displayedTrendingSeries.length > 0 || seriesFilter !== 'All' ? (
                  <SectionCarousel
                    title="Trending TV Series"
                    items={displayedTrendingSeries.slice(0, 12)}
                    moreTo="/browse?tab=series&sort=trending"
                    filterChips={[...TRENDING_SERIES_CHIPS]}
                    activeChip={seriesFilter}
                    onSelectChip={(c) => setSeriesFilter(c as (typeof TRENDING_SERIES_CHIPS)[number])}
                  />
                ) : (
                  <ShimmerRow />
                )}

                {/* 4. Visual Categories Strip */}
                <section className="space-y-3">
                  <div className="px-4 md:px-6 lg:px-10">
                    <h2 className="font-display text-[18px] font-bold text-[#F5F7FA]">Browse Categories</h2>
                  </div>
                  <div className="flex gap-3 overflow-x-auto no-scrollbar px-4 md:px-6 lg:px-10 pb-1">
                    {categoryBackdrops.map((cat) => (
                      <Link
                        key={cat.label}
                        to={cat.to}
                        className="group relative w-[142px] sm:w-[164px] h-[86px] rounded-xl overflow-hidden shrink-0 border border-white/[0.08] bg-[#13171D]"
                      >
                        {cat.imageUrl && (
                          <ResilientPosterImage
                            primaryUrl={cat.imageUrl}
                            alt={cat.label}
                            imgWidth={320}
                            className="w-full h-full opacity-55 group-hover:opacity-75 group-hover:scale-105 transition-all duration-300"
                          />
                        )}
                        <div className={cn('absolute inset-0 bg-gradient-to-br', cat.gradient)} />
                        <span className="absolute bottom-2.5 left-3 right-3 font-display text-sm font-bold text-[#F5F7FA] drop-shadow">
                          {cat.label}
                        </span>
                      </Link>
                    ))}
                  </div>
                </section>

                {/* 5. Bollywood (flame icon, All > switches top tab) */}
                {sections.bollywood.length > 0 && (
                  <SectionCarousel
                    title="Bollywood"
                    flame
                    items={sections.bollywood.slice(0, 12)}
                    onMoreClick={() => {
                      setActiveTab('Bollywood');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                  />
                )}

                {/* 6. Hollywood */}
                {sections.hollywood.length > 0 && (
                  <SectionCarousel
                    title="Hollywood"
                    items={sections.hollywood.slice(0, 12)}
                    onMoreClick={() => {
                      setActiveTab('Hollywood');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                  />
                )}

                {/* 7. South Indian (flame icon) */}
                {sections.southIndian.length > 0 && (
                  <SectionCarousel
                    title="South Indian"
                    flame
                    items={sections.southIndian.slice(0, 12)}
                    onMoreClick={() => {
                      setActiveTab('South Indian');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                  />
                )}

                {/* 8. Anime & Animation */}
                {sections.anime.length > 0 && (
                  <SectionCarousel
                    title="Anime & Animation"
                    items={sections.anime.slice(0, 12)}
                    onMoreClick={() => {
                      setActiveTab('Anime');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                  />
                )}

                {/* 9. New Releases */}
                {sections.newReleases.length > 0 && (
                  <SectionCarousel
                    title="New Releases"
                    items={sections.newReleases.slice(0, 12)}
                    moreTo="/browse?tab=movies&sort=new"
                  />
                )}
              </>
            )}
          </div>
        ) : (
          /* Non-Trending Tab Content */
          <div className="space-y-8 pt-2">
            {isLoadingTab || !tabData ? (
              <div className="space-y-8">
                <ShimmerRow />
                <div className="px-4 md:px-6 lg:px-10">
                  <ShimmerGrid count={12} />
                </div>
              </div>
            ) : (
              <>
                {tabData.primaryRow.length > 0 && (
                  <SectionCarousel
                    title={activeTab === 'Series' ? 'Latest Series' : `Latest ${activeTab === 'Movies' ? 'Movies' : `${activeTab} Movies`}`}
                    items={tabData.primaryRow}
                    ranked
                    moreTo={`/browse?tab=${activeTab === 'Series' ? 'series' : 'movies'}${
                      ['Anime', 'Bollywood', 'Hollywood', 'South Indian'].includes(activeTab)
                        ? `&industry=${encodeURIComponent(activeTab)}`
                        : ''
                    }`}
                  />
                )}

                {tabData.secondaryRow.length > 0 && (
                  <SectionCarousel
                    title={activeTab === 'Movies' ? 'New Movie Drops' : `Latest ${activeTab === 'Series' ? 'Series' : `${activeTab} Series`}`}
                    items={tabData.secondaryRow}
                    moreTo={`/browse?tab=series${
                      ['Anime', 'Bollywood', 'Hollywood', 'South Indian'].includes(activeTab)
                        ? `&industry=${encodeURIComponent(activeTab)}`
                        : ''
                    }`}
                  />
                )}

                {tabData.gridItems.length > 0 && (
                  <section className="px-4 md:px-6 lg:px-10 space-y-4">
                    <h2 className="font-display text-[18px] font-bold text-[#F5F7FA]">
                      Explore {activeTab}
                    </h2>
                    <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7 gap-3 sm:gap-4">
                      {tabData.gridItems.map((item) => (
                        <PosterCard key={`${item.type}-${item.id}`} item={item} />
                      ))}
                    </div>
                  </section>
                )}

                {tabData.primaryRow.length === 0 && tabData.secondaryRow.length === 0 && (
                  <div className="px-4 py-16 text-center space-y-3">
                    <p className="text-sm text-[#9AA3B2]">No titles found for {activeTab} right now.</p>
                    <button
                      type="button"
                      onClick={() => void loadCustomTab(activeTab, true)}
                      className="px-4 py-2 rounded-full bg-[#00E084] text-[#041A11] text-sm font-bold"
                    >
                      Retry
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </AppShell>
  );
}

interface SectionCarouselProps {
  title: string;
  items: CatalogItem[];
  ranked?: boolean;
  flame?: boolean;
  priorityCount?: number;
  moreTo?: string;
  onMoreClick?: () => void;
  filterChips?: string[];
  activeChip?: string;
  onSelectChip?: (chip: string) => void;
}

function SectionCarousel({
  title,
  items,
  ranked = false,
  flame = false,
  priorityCount = 0,
  moreTo,
  onMoreClick,
  filterChips,
  activeChip,
  onSelectChip,
}: SectionCarouselProps) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-4 px-4 md:px-6 lg:px-10">
        <div className="flex items-center gap-1.5 min-w-0">
          {flame && <Flame className="w-[18px] h-[18px] text-[#FF5A4E] fill-[#FF5A4E]/80 shrink-0" />}
          <h2 className="font-display text-[18px] font-bold text-[#F5F7FA] truncate">{title}</h2>
        </div>

        {moreTo ? (
          <Link
            to={moreTo}
            className="inline-flex items-center gap-0.5 text-xs font-semibold text-[#9AA3B2] hover:text-[#00E084] transition-colors whitespace-nowrap shrink-0"
          >
            All
            <ChevronRight className="w-3.5 h-3.5" />
          </Link>
        ) : onMoreClick ? (
          <button
            type="button"
            onClick={onMoreClick}
            className="inline-flex items-center gap-0.5 text-xs font-semibold text-[#9AA3B2] hover:text-[#00E084] transition-colors whitespace-nowrap shrink-0"
          >
            All
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        ) : null}
      </div>

      {filterChips && filterChips.length > 0 && onSelectChip && (
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar px-4 md:px-6 lg:px-10">
          {filterChips.map((chip) => {
            const active = chip === activeChip;
            return (
              <button
                key={chip}
                type="button"
                onClick={() => onSelectChip(chip)}
                className={cn(
                  'h-8 px-3.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-colors border',
                  active
                    ? 'bg-[#0A3323] text-[#00E084] border-[#00E084]/45'
                    : 'bg-[#13171D] text-[#9AA3B2] border-white/[0.06] hover:text-[#F5F7FA] hover:border-white/15'
                )}
              >
                {chip}
              </button>
            );
          })}
        </div>
      )}

      {items.length > 0 ? (
        <div className="flex gap-3 sm:gap-3.5 overflow-x-auto no-scrollbar px-4 md:px-6 lg:px-10 pb-1 snap-x">
          {items.map((item, idx) => (
            <PosterCard
              key={`${item.type}-${item.id}`}
              item={item}
              rank={ranked ? idx + 1 : undefined}
              priority={idx < priorityCount}
              className="w-[126px] sm:w-[144px] lg:w-[164px] shrink-0 snap-start"
            />
          ))}
        </div>
      ) : (
        <div className="px-4 md:px-6 lg:px-10 py-6 text-xs text-[#6B7382]">
          No titles available in this filter right now.
        </div>
      )}
    </section>
  );
}
